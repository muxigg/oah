#!/usr/bin/env node
/**
 * 林地 · 受控测试执行器客户端。
 * Runs the current project's configured test command through the workbench,
 * using the ephemeral OAH_AGENT_BADGE injected for the current run.
 */
const base = (process.env.OAH_CONTROL_URL || '').replace(/\/$/, '');
const badge = process.env.OAH_AGENT_BADGE || process.env.OAH_AGENT_TOKEN || '';

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('用法：node oah-test.mjs\n在当前任务工作树里通过工作台运行项目设置的受控测试命令（默认 npm test），并返回退出码与输出。可在「项目设置」里修改命令和依赖安装方式。');
  process.exit(0);
}
if (!base || !badge) {
  console.error('没有找到受控测试执行器的运行期凭据。请只在工作台派发的任务里使用这个命令。');
  process.exit(2);
}

async function main() {
  const response = await fetch(`${base}/api/agent-tools/tests/run`, {
    method: 'POST',
    headers: { authorization: `Bearer ${badge}`, 'content-type': 'application/json' },
    body: '{}',
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = payload && payload.error ? payload.error : text || `请求失败（${response.status}）`;
    throw new Error(message);
  }
  const result = payload.result;
  const isolationLabel = result.isolation === 'wsl-temp-copy' ? 'WSL 隔离副本' : '本机工作树';
  console.log(`受控测试（${isolationLabel}）：${result.command}（${result.durationMs} ms）`);
  if (result.installCommand) console.log(`依赖安装：${result.installCommand}`);
  if (result.isolationNote) console.log(result.isolationNote);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.timedOut) {
    console.log('结果：超时，测试进程已终止。');
    process.exitCode = 124;
    return;
  }
  console.log(`\n结果：${result.ok ? '通过' : '失败'}（退出码 ${result.exitCode ?? '无'}）`);
  process.exitCode = result.ok ? 0 : result.exitCode || 1;
}

main().catch((error) => {
  console.error(`受控测试失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
