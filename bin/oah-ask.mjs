#!/usr/bin/env node
/**
 * 林地 · 向护林人确认一件事。
 * Posts a structured confirmation card to the group and waits for the keeper's answer.
 * Only works with the ephemeral OAH_AGENT_BADGE injected into a running colleague task.
 */
const base = (process.env.OAH_CONTROL_URL || '').replace(/\/$/, '');
const token = process.env.OAH_AGENT_BADGE || process.env.OAH_AGENT_TOKEN || '';
const args = process.argv.slice(2);

function usage(exitCode = 0) {
  const text = [
    '林地 · 向护林人确认',
    '',
    '用法：',
    '  node oah-ask.mjs --question "发布前要删除旧版接口吗？"',
    '                   [--detail "删除后会少一个兼容路径。"]',
    '                   [--options "允许删除|保留旧接口"]',
    '',
    '说明：',
    '  - 确认卡会出现在群聊里，并等待护林人的回答；回答打印到 stdout 后命令退出。',
    '  - 只在你确实需要护林人决定才能继续时使用；普通进展请写进交付说明。',
    '  - 最长等待默认 20 分钟，可用 OAH_ASK_TIMEOUT_MS 调整。',
  ].join('\n');
  (exitCode === 0 ? process.stdout : process.stderr).write(text + '\n');
  process.exit(exitCode);
}

function readOption(argv, index, name) {
  const value = argv[index + 1];
  if (value === undefined) {
    console.error(`缺少 ${name} 的参数值`);
    process.exit(2);
  }
  return value;
}

function parseFlags(argv) {
  const result = { question: '', detail: '', options: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--help' || flag === '-h') usage(0);
    else if (flag === '--question') result.question = readOption(argv, i++, flag);
    else if (flag === '--detail') result.detail = readOption(argv, i++, flag);
    else if (flag === '--options') {
      result.options = readOption(argv, i++, flag).split('|').map((part) => part.trim()).filter(Boolean).slice(0, 5);
    } else {
      console.error(`不认识的参数：${flag}`);
      usage(2);
    }
  }
  if (!result.question.trim()) {
    console.error('ask-user 需要 --question。可以先运行 node oah-ask.mjs --help。');
    process.exit(2);
  }
  return result;
}

async function request(method, pathname, body) {
  const response = await fetch(base + pathname, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) throw new Error(typeof data === 'object' && data?.error ? data.error : text || `请求失败（${response.status}）`);
  return data;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  if (args[0] === 'help' || args[0] === '--help' || args[0] === '-h') usage(0);
  if (!base || !token) {
    console.error('没有找到林地协作环境变量。请只在工作台派发的同事任务里使用这个命令。');
    process.exit(2);
  }
  const input = parseFlags(args);
  const confirmation = await request('POST', '/api/agent-tools/confirmations', input);
  console.log(`已把确认卡发到群里：${confirmation.question}`);
  if (input.options.length) console.log(`选项：${input.options.join(' / ')}`);
  console.log('等待护林人的回答…');
  const timeout = Math.max(500, Number(process.env.OAH_ASK_TIMEOUT_MS) || 20 * 60 * 1000);
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    await wait(Math.min(1500, Math.max(100, timeout / 3)));
    const current = await request('GET', `/api/agent-tools/confirmations/${confirmation.id}`);
    if (current.status === 'answered') {
      console.log(`护林人的回答：${current.answer}`);
      return;
    }
    if (current.status === 'dismissed') {
      console.error('护林人忽略了这张确认卡，没有给出回答。');
      process.exit(3);
    }
  }
  while ((await request('POST', `/api/agent-tools/confirmations/${confirmation.id}/expire`, {})).waiting) {
    await wait(1000);
  }
  console.error(`等待护林人回答超时（${Math.round(timeout / 1000)} 秒）。可以先结束并说明还在等确认，不要假定答案。`);
  process.exit(4);
}

main().catch((error) => {
  console.error(`操作失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
