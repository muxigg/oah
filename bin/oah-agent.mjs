#!/usr/bin/env node
/**
 * 林地 · 协调者的受控团队工具。
 * The workbench injects OAH_CONTROL_URL and an ephemeral OAH_AGENT_BADGE into a coordinator run.
 * This CLI can inspect the team/tasks, create assigned todo tasks with dependencies,
 * and submit follow-up plan/schedule drafts for the keeper to confirm.
 */
import fs from 'node:fs';

const base = (process.env.OAH_CONTROL_URL || '').replace(/\/$/, '');
// DSH's shell sandbox scrubs variable names containing TOKEN/KEY/SECRET/PASSWORD; BADGE survives.
const token = process.env.OAH_AGENT_BADGE || process.env.OAH_AGENT_TOKEN || '';
const args = process.argv.slice(2);

function usage(exitCode = 0) {
  const text = [
    '林地 · 协调者工具',
    '',
    '用法：',
    '  node oah-agent.mjs send-message "进展"          发到当前任务群聊',
    '  node oah-agent.mjs handoff "同事名" "产物说明"  交接给下游同事',
    '  node oah-agent.mjs ask-agent "同事名" "问题"    等待同事答复',
    '  node oah-agent.mjs report-blocker "阻塞原因"    等待协调者建议',
    '  node oah-agent.mjs reply-message "消息ID" "答复" 关联原消息回复',
    '  node oah-agent.mjs team                         查看林地里的同事（名字、岗位、运行方式）',
    '  node oah-agent.mjs tasks                        查看任务板（编号、状态、负责人、前置依赖）',
    '  node oah-agent.mjs task T-004                   查看一项任务的说明、验收标准与最近交付摘要',
    '  node oah-agent.mjs create-task --title "..." --assignee "名字" [--brief "..."] [--acceptance "..."]',
    '                                  [--depends-on "T-004,T-005"] [--priority low|normal|high]',
    '  node oah-agent.mjs create-tasks                 从 stdin 读取 { "tasks": [...] } 或任务数组，批量创建',
    '  node oah-agent.mjs propose-plan                 从 stdin 读取后续计划/调度草案，提交给护林人确认',
    '                                                  格式：{ "title": "...", "summary": "...", "tasks": [...], "schedules": [...] }',
    '  node oah-agent.mjs accept-task T-002             内审通过群委托里等待验收的子任务（合入集成分支）',
    '',
    '说明：',
    '  - dependsOn 可填现有任务编号（如 T-004）或同一批任务的 key。',
    '  - 返工已交付的群委托：用 create-tasks，至少一项 dependsOn 填原群委托里的任务编号；系统会自动把整批挂回原群委托、复用集成分支并重新开启自动内审。',
    '  - 也可以用 --brief-file / --acceptance-file 指定 UTF-8 文本文件。',
    '  - 只能创建待办任务并指派同事；accept-task 只用于群委托内等待内审的子任务，改动只进集成分支，主分支仍由护林人最终验收。',
    '  - propose-plan 只会提交草案，护林人确认前不会创建任务，也不会启用定时计划。',
  ].join('\n');
  (exitCode === 0 ? process.stdout : process.stderr).write(text + '\n');
  process.exit(exitCode);
}

async function api(method, pathname, body) {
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
  if (!response.ok) {
    throw new Error(typeof data === 'object' && data?.error ? data.error : text || `请求失败（${response.status}）`);
  }
  return data;
}

function taskSummaryLine(task) {
  const owner = task.assignee?.name || '还没有指定同事';
  const order = task.workOrderId ? '｜委托 ' + task.workOrderId : '';
  const waiting = task.dependsOn?.length ? `；等待：${task.dependsOn.join('、')}` : '';
  return `${task.code} [${task.status}] ${task.title} — 负责人：${owner}${waiting}${order}`;
}

function readOption(argv, i, name) {
  const value = argv[i + 1];
  if (value === undefined) {
    console.error(`缺少 ${name} 的参数值`);
    process.exit(2);
  }
  return value;
}

function parseCreateFlags(argv) {
  const task = { title: '', brief: '', acceptance: '', priority: 'normal', dependsOn: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--title') task.title = readOption(argv, i++, flag);
    else if (flag === '--assignee') task.assignee = readOption(argv, i++, flag);
    else if (flag === '--brief') task.brief = readOption(argv, i++, flag);
    else if (flag === '--acceptance') task.acceptance = readOption(argv, i++, flag);
    else if (flag === '--brief-file') task.brief = fs.readFileSync(readOption(argv, i++, flag), 'utf8');
    else if (flag === '--acceptance-file') task.acceptance = fs.readFileSync(readOption(argv, i++, flag), 'utf8');
    else if (flag === '--depends-on') {
      task.dependsOn = readOption(argv, i++, flag).split(',').map((part) => part.trim()).filter(Boolean);
    } else if (flag === '--priority') task.priority = readOption(argv, i++, flag);
    else {
      console.error(`不认识的参数：${flag}`);
      usage(2);
    }
  }
  if (!task.title.trim()) {
    console.error('create-task 需要 --title。可以先运行 node oah-agent.mjs --help。');
    process.exit(2);
  }
  if (!task.assignee) delete task.assignee;
  return task;
}

async function main() {
  const command = args[0] || 'help';
  if (command === 'help' || command === '--help' || command === '-h') usage(0);
  if (!base || !token) {
    console.error('没有找到林地协作工具的环境变量。请只在工作台派发的协调者任务里使用这个命令。');
    process.exit(2);
  }

  if (['send-message','handoff','ask-agent','report-blocker','reply-message'].includes(command)) {
    const directed = ['handoff','ask-agent','reply-message'].includes(command);
    const target = directed ? args[1] : undefined;
    const body = args.slice(directed ? 2 : 1).join(' ').trim();
    if (!body || (directed && !target)) usage(2);
    const result = await api('POST', '/api/agent-tools/messages', {action: command, target, body});
    console.log('已发到群里，消息 ID ' + result.id);
    if (!result.waiting) return;
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 900));
      const response = await api('GET', '/api/agent-tools/messages/' + result.id);
      if (response.waiting) continue;
      if (!response.answer) throw new Error(response.error || '同事未能回复，请在交付说明中记录待办事项。');
      console.log('同事的回答：' + response.answer);
      return;
    }
  }

  if (command === 'team') {
    const context = await api('GET', '/api/agent-tools/context');
    console.log(`${context.project.name} 的同事：`);
    for (const member of context.team) {
      console.log(`- ${member.name}｜${member.callName} · ${member.title}｜${member.runtimeLabel}${member.modelLabel ? ` · ${member.modelLabel}` : ''}${member.busyWith ? `｜正在做 ${member.busyWith}` : '｜现在空闲'}｜id=${member.id}`);
    }
    return;
  }

  if (command === 'tasks') {
    const context = await api('GET', '/api/agent-tools/context');
    if (!context.tasks.length) {
      console.log('任务板还是空的。');
      return;
    }
    for (const task of context.tasks) console.log(taskSummaryLine(task));
    return;
  }

  if (command === 'task') {
    const code = args[1];
    if (!code) {
      console.error('用法：node oah-agent.mjs task T-004');
      process.exit(2);
    }
    const context = await api('GET', '/api/agent-tools/context');
    const task = context.tasks.find((item) => item.code.toLowerCase() === code.toLowerCase());
    if (!task) {
      console.error(`没有找到任务 ${code}。可以先运行 tasks 查看现有任务。`);
      process.exit(1);
    }
    console.log(`${task.code} · ${task.title}`);
    console.log(`状态：${task.status}｜负责人：${task.assignee?.name || '未指定'}｜急缓：${task.priority}`);
    console.log(`前置任务：${task.dependsOn?.length ? task.dependsOn.join('、') : '无'}`);
    console.log('\n任务说明：\n' + (task.brief || '（没有额外说明）'));
    console.log('\n验收标准：\n' + (task.acceptance || '（没有填写）'));
    if (task.latestSummary) console.log('\n最近一轮交付摘要：\n' + task.latestSummary);
    return;
  }

  if (command === 'create-task') {
    const task = parseCreateFlags(args.slice(1));
    const result = await api('POST', '/api/agent-tools/tasks', { tasks: [task] });
    for (const created of result.tasks) {
      console.log(`已创建 ${created.code} · ${created.title}｜负责人：${created.assignee?.name || '未指定'}${created.dependsOn?.length ? `｜等待：${created.dependsOn.join('、')}` : ''}`);
    }
    return;
  }

  if (command === 'create-tasks') {
    const raw = fs.readFileSync(0, 'utf8').trim();
    if (!raw) {
      console.error('create-tasks 需要从 stdin 读取 JSON。');
      process.exit(2);
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      console.error('stdin 里的 JSON 无法解析：' + error.message);
      process.exit(2);
    }
    const tasks = Array.isArray(parsed) ? parsed : parsed?.tasks;
    if (!Array.isArray(tasks) || tasks.length === 0) {
      console.error('JSON 应为 { "tasks": [...] } 或非空任务数组。');
      process.exit(2);
    }
    const result = await api('POST', '/api/agent-tools/tasks', {
      tasks,
      ...(!Array.isArray(parsed) && parsed?.workOrderId ? { workOrderId: parsed.workOrderId } : {}),
    });
    for (const created of result.tasks) {
      console.log(`已创建 ${created.code} · ${created.title}｜负责人：${created.assignee?.name || '未指定'}${created.dependsOn?.length ? `｜等待：${created.dependsOn.join('、')}` : ''}${created.workOrderId ? '｜已关联群委托' : ''}`);
    }
    return;
  }

  if (command === 'propose-plan') {
    const raw = fs.readFileSync(0, 'utf8').trim();
    if (!raw) {
      console.error('propose-plan 需要从 stdin 读取 JSON 草案。');
      process.exit(2);
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      console.error('stdin 里的 JSON 无法解析：' + error.message);
      process.exit(2);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      console.error('草案应为 JSON 对象：{ "title": "...", "summary": "...", "tasks": [...], "schedules": [...] }。');
      process.exit(2);
    }
    const draft = await api('POST', '/api/agent-tools/plan-drafts', parsed);
    console.log(`已提交计划草案「${draft.title}」，等待护林人确认启用。`);
    console.log(`草案 ID：${draft.id}`);
    console.log(`包含后续任务 ${draft.tasks.length} 项、定时计划 ${draft.schedules.length} 条。确认前不会创建任务或启用计划。`);
    return;
  }

  if (command === 'accept-task') {
    const code = args[1];
    if (!code) {
      console.error('用法：node oah-agent.mjs accept-task T-002');
      process.exit(2);
    }
    const result = await api('POST', `/api/agent-tools/tasks/${encodeURIComponent(code)}/accept`, {});
    console.log(`内审通过 ${result.task.code}「${result.task.title}」；改动已合入群委托「${result.workOrder?.title || ''}」的集成分支，最终仍等护林人验收。`);
    if (result.workOrder?.status === 'delivered') console.log('这是最后一项子任务，最终交付卡已发到群里。');
    return;
  }

  console.error(`不认识的命令：${command}`);
  usage(2);
}

main().catch((error) => {
  console.error(`操作失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
