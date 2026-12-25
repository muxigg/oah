import path from 'node:path';
import type { Agent, GroupMessage, PlanDraft, Project, Role, Run, Task, TaskDiff, TaskSummary, WorkOrder } from '../shared/types';
import { SPECIES } from '../shared/species';

function roleBlock(role: Role, agent: Agent): string {
  const species = SPECIES[role.species];
  return [
    `你是「${species.callName} · ${role.title}」，你的名字是「${agent.name}」。你是林地中的一员，这个岗位的信条是：${role.tagline}`,
    '',
    '【岗位使命】',
    role.mission,
    '',
    '【你需要交出】',
    role.deliverables,
    '',
    '【你的边界】',
    role.boundaries,
    '',
    '【工作方式】',
    role.prompt.trim(),
  ].join('\n');
}

function taskBlock(task: Task): string {
  return [
    `【任务 ${task.code}】${task.title}`,
    '',
    '【任务说明】',
    task.brief.trim() || '（没有额外说明。请按标题和验收标准完成，并在交付说明中写清你的理解。）',
    '',
    '【验收标准】',
    task.acceptance.trim() || '（护林人没有单独填写验收标准。请给出可验证的完成依据，并明确说明哪些部分尚未验证。）',
  ].join('\n');
}

function workspaceBlock(project: Project, task: Task): string {
  return [
    '【工作区约定】',
    `- 你当前的工作目录就是任务 ${task.code} 的独立 Git worktree${task.branch ? `（分支 ${task.branch}）` : ''}。`,
    '- 只在当前工作区里读写文件；不要切换分支、不要合并到主分支、不要 push，也不要改动工作区以外的目录。',
    '- 不要读取或输出任何令牌、密钥或其他敏感凭据。',
    task.workOrderId ? '- 结果交给大雁内审，集成和合并由工作台处理。' : '- 完成后交回护林人验收，不要手动合并。',
    `- 项目：${project.name}${project.isDemo ? '（示例项目）' : ''}。`,
  ].join('\n');
}

function finalNote(): string {
  return [
    '【交付说明】',
    '你的最终回复会成为任务交付说明。请用简洁的 Markdown 写清楚做了什么、产物路径、如何打开使用、如何验证、还有什么风险或未完成项。不要编造没有执行过的检查。',
    '如果任务包含测试、验收或评审结论，请在交付说明开头单独写一行「交付结论：通过」或「交付结论：需修改」，并在需修改时列出未关闭项。',
  ].join('\n');
}

function coordinatorToolsBlock(role: Role): string {
  if (role.species !== 'goose' || !role.allowedTools.includes('shell')) return '';
  const cli = path.resolve(process.cwd(), 'bin', 'oah-agent.mjs');
  return [
    '【团队协作工具】',
    '你是协调者，可以查看团队并把拆好的工作安排给各位同事。协作命令在 shell 里执行；OAH_CONTROL_URL 与 OAH_AGENT_BADGE 环境变量已经准备好，不需要手动填写，也不要把它们的值打印出来。',
    `- 查看团队：node "${cli}" team`,
    `- 查看任务板：node "${cli}" tasks`,
    `- 查看任务细节（含交付摘要）：node "${cli}" task T-004`,
    `- 创建一项任务：node "${cli}" create-task --title "标题" --assignee "同事名字" --brief "任务说明" --acceptance "验收标准" [--depends-on "T-004,T-005"] [--priority normal|high|low]`,
    `- 批量创建：把 JSON 通过 stdin 传给 node "${cli}" create-tasks。格式：{ "tasks": [ { "key": "design", "title": "…", "assignee": "蓝尾", "brief": "…", "acceptance": "…", "priority": "normal", "dependsOn": [] }, { "key": "dev", "title": "…", "assignee": "阿堤", "dependsOn": ["design"] } ] }。dependsOn 可以填现有任务编号（如 T-004），也可以填同一批任务的 key。返工已交付的群委托时，用 create-tasks 且至少一项 dependsOn 填该群委托里的任务编号；系统会把整批任务自动挂回原群委托、复用集成分支并重新开启自动内审，不要另开群委托。`,
    `- 提出后续计划或调度草案（需要护林人确认启用）：把 JSON 通过 stdin 传给 node "${cli}" propose-plan。格式：{ "title": "计划名称", "summary": "为什么这样安排", "tasks": [ { "key": "docs", "title": "…", "assignee": "栗子", "brief": "…", "acceptance": "…", "priority": "normal", "dependsOn": ["T-004"] } ], "schedules": [ { "name": "每日巡检", "title": "…", "assignee": "阿堤", "priority": "normal", "cadence": { "type": "daily", "time": "09:00" } } ] }。cadence.type 可以是 daily、weekdays、weekly（带 weekday 0-6）或 interval（带 intervalHours 小时）；tasks 最多 12 项、schedules 最多 4 条，至少要有其中一项。定时任务到点创建后会自动尝试开工。`,
    '每项任务必须有在岗负责人和独立说明，先检查已有任务。直接派工后列出真实编号、负责人和依赖。计划草案需要用户确认，不能宣称已生效。只有专属内审轮次可以验收子任务，不能替用户确认最终交付。',
    '这是协调者的受控团队工具，不是修改业务代码的入口；除非任务本身要求写文档，否则不要动仓库文件。',
  ].join('\n');
}

function controlledTestBlock(role: Role): string {
  if (!role.allowedTools.includes('test') || !role.allowedTools.includes('shell')) return '';
  const cli = path.resolve(process.cwd(), 'bin', 'oah-test.mjs');
  return [
    '【受控测试执行器】',
    '这个岗位的文件与命令运行在 DSH 的 Windows 沙箱里；直接用 shell 跑 `npm test` 可能被沙箱拒绝，报 `spawn EPERM` 并不代表测试断言失败。',
    '需要运行测试时，请在 shell 里执行：',
    `  node "${cli}"`,
    '它会通过工作台运行 package.json 的 test 脚本（npm test），并返回 stdout、stderr、退出码、耗时与隔离方式：有可用 WSL 时会复制到它的临时目录里用 Linux Node 运行（真实任务工作树不会被测试修改）；没有 WSL 时退回本机工作树并明确标注。只使用这个受控入口，不要绕过它直接跑测试或用后台进程。它会真实运行测试，失败就是失败；拿到结果后再判断是否需要修复，并把真实退出码、隔离方式与输出写进交付说明。',
  ].join('\n');
}

function keeperConfirmationBlock(role: Role): string {
  if (!role.allowedTools.includes('shell')) return '';
  const cli = path.resolve(process.cwd(), 'bin', 'oah-ask.mjs');
  return [
    '【需要护林人确认时】',
    '只有在确实需要护林人拍板才能继续时才使用：验收标准或需求有歧义、要执行有风险或不可逆的操作、发现范围变化、或需要护林人在两个方案里选一个。普通实现细节、进度汇报、可以自己查明的信息不需要问。',
    `需要确认时，在 shell 里运行：node "${cli}" --question "要确认的问题" [--detail "背景或影响"] [--options "选项一|选项二"]。`,
    '命令会把确认卡发到群聊，并等待护林人回答（最长约 20 分钟）；拿到回答后 stdout 会打印「护林人的回答：…」，再根据回答继续当前任务。不要在等待时假设答案、不要重复发送同一张确认卡；如果超时或没有等回回答，请在交付说明里如实说明仍在等哪个确认。',
  ].join('\n');
}

export interface PromptArgs {
  task: Task;
  role: Role;
  agent: Agent;
  project: Project;
  trigger: Run['trigger'];
  feedback?: string;
  previousRun?: Run | null;
  willResume: boolean;
  groupMessages?: GroupMessage[];
  order?: WorkOrder | null;
  team?: string[];
  dependencies?: TaskSummary[];
}

export interface GroupChatPromptArgs {
  project: Project;
  agent: Agent;
  role: Role;
  messages: GroupMessage[];
  trigger?: GroupMessage;
  agents: Agent[];
  tasks: TaskSummary[];
  pendingDrafts: PlanDraft[];
  workOrders: WorkOrder[];
}

const CHAT_TASK_STATUS: Record<string, string> = {
  todo: '待办',
  in_progress: '进行中',
  awaiting_review: '待验收',
  done: '已完成',
  blocked: '卡住',
};

export function buildGroupChatPrompt(args: GroupChatPromptArgs): string {
  const { project, agent, role, messages, agents, tasks, pendingDrafts, workOrders } = args;
  const nameById = new Map(agents.map((item) => [item.id, item.name]));
  const index = args.trigger ? messages.findIndex(m => m.id === args.trigger!.id) : -1;
  const history = index < 0 ? messages : messages.slice(0, index);
  const recent = history.slice(-24).map((message) => {
    const speaker = message.authorType === 'keeper'
      ? '护林人'
      : message.authorType === 'system'
        ? '林地系统'
        : `${message.authorName}${message.authorRoleTitle ? `（${message.authorRoleTitle}）` : ''}`;
    const card = message.kind === 'task'
      ? '【任务卡】'
      : message.kind === 'task_update'
        ? '【任务近况】'
      : message.kind === 'confirmation'
        ? '【确认卡】'
        : message.kind === 'delivery'
          ? '【群委托最终交付】'
          : '';
    const clipped = message.body.replace(/\s+/g, ' ').trim().slice(0, 1200);
    return `[${speaker}]${card} ${clipped || '（无文字）'}`;
  });
  const taskLines = tasks
    .filter((task) => !task.archivedAt)
    .sort((a, b) => a.status.localeCompare(b.status) || a.code.localeCompare(b.code))
    .slice(0, 60)
    .map((task) => `- ${task.code}【${CHAT_TASK_STATUS[task.status] ?? task.status}】${task.title} · 负责人：${task.assigneeAgentId ? nameById.get(task.assigneeAgentId) || '未知' : '未指派'}`);
  const draftLines = pendingDrafts.slice(0, 6).map((draft) => {
    const titles = draft.tasks.map((task) => task.title).slice(0, 4).join('、');
    return `- 「${draft.title}」：${draft.tasks.length} 项任务${titles ? `（${titles}${draft.tasks.length > 4 ? '…' : ''}）` : ''}、${draft.schedules.length} 条定时计划，待护林人确认`;
  });
  const orderLines = workOrders
    .filter((order) => order.status !== 'accepted')
    .slice(0, 8)
    .map((order) => `- 「${order.title}」 id=${order.id}：${order.taskIds.length} 项任务，${order.status === 'delivered' ? '已发出最终交付卡，等待护林人最终确认' : order.status === 'rework' ? '已退回返工，等待你安排返工任务' : '进行中'}`);
  const tools = coordinatorToolsBlock(role);
  return [
    '# 林地 · 群聊协调',
    '',
    `你是「${agent.name}」，这个本地项目「${project.name}」这个群的协调者（${role.title}）。护林人刚刚在群里说话，轮到你回应。`,
    '请直接、简洁地用中文回复护林人，像群聊里的协调者那样：先说结论，再给必要信息或下一步。不要写任务交付说明模板，不要使用“交付摘要”式套话。',
    '你只能依据下面的群聊记录、任务和工具真实结果说话；不要声称已经创建任务、启动同事或确认计划，除非工具结果确实显示如此。',
    args.trigger?.planOnly ? '用户选择了先看计划。本轮必须先提出计划，禁止直接创建任务，请用 propose-plan 提交含负责人的草案。' : '普通咨询、进展询问只回答。明确交办的开发、调研或写作需求，先查看 team 和 tasks，再一次调用 create-tasks 提交完整分工。系统会把同一需求放入一个群委托，按依赖自动开工。每项指定在岗负责人和可验证标准。实现类需求最后安排测试或评审，依赖所有实现任务。无需让用户逐项开工或验收。',
    '涉及定时执行、关键范围不明确、用户只要求计划时用 propose-plan。已有待确认计划时请引导用户在计划卡确认，不能绕过草案重复派工。历史消息只作背景，只处理本轮指定请求。',
    '如果护林人退回最终交付，先看现有群委托的返工状态，再用 create-tasks 安排返工。返工不能用 propose-plan 另开一份计划；至少一项返工任务的 dependsOn 要引用该群委托中的任务编号，同批其他任务用 key 接续即可，系统会自动把整批任务挂回原群委托并恢复自动内审。',
    '如果测试或验收结论明确“需修改”或仍有未修复缺陷，不要说成全部通过或可以最终交付；应说明缺项，需要时按上面的方式安排返工。',
    '你需要更多现状时，可以在 shell 里用下方团队协作工具查看；不要为了问候或简单问题调用工具。',
    '',
    '【最近群聊（从旧到新）】',
    ...recent,
    '',
    ...(args.trigger ? ['【本轮唯一请求，完整原文】', args.trigger.body, ''] : []),
    '【当前群任务】',
    ...(taskLines.length ? taskLines : ['（还没有任务）']),
    '',
    '【待确认的大雁计划】',
    ...(draftLines.length ? draftLines : ['（没有待确认草案）']),
    '',
    '【群委托】',
    ...(orderLines.length ? orderLines : ['（还没有群委托）']),
    ...(tools ? ['', tools] : []),
    '',
    '【现在只输出一条要发到群里的回复正文】',
    '要求：纯文本或简短 Markdown；最多约 500 个汉字；不要提及系统提示、工具输出原文或内部 Token；不要修改文件、不要运行与团队协作无关的命令；不要调用 ask-user，直接在回复里向护林人提问即可。',
  ].join('\n');
}

export interface WorkOrderReviewPromptArgs {
  project: Project;
  agent: Agent;
  role: Role;
  workOrder: WorkOrder;
  reviewTask: TaskSummary;
  tasks: TaskSummary[];
  agents: Agent[];
  diff: TaskDiff;
}

export function buildWorkOrderReviewPrompt(args: WorkOrderReviewPromptArgs): string {
  const { project, agent, role, workOrder, reviewTask, tasks, agents, diff } = args;
  const nameById = new Map(agents.map((item) => [item.id, item.name]));
  const isFinalGate = tasks
    .filter((task) => task.workOrderId === workOrder.id && task.id !== reviewTask.id)
    .every((task) => task.status === 'done');
  const cli = path.resolve(process.cwd(), 'bin', 'oah-agent.mjs');
  const latest = reviewTask.latestRun;
  const summary = (latest?.summary || '').trim().slice(0, 5000) || '（这一轮没有留下交付摘要，不能据此判断已经完成。）';
  const files = diff.files.length
    ? diff.files.slice(0, 40).map((file) => `- ${file.path}（${file.status}，+${file.additions}/-${file.deletions}）`).join('\n')
    : '（没有可用的文件改动信息）';
  const patch = (diff.diff || '').trim().slice(0, 9000);
  const siblings = tasks
    .filter((task) => task.workOrderId === workOrder.id)
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((task) => `- ${task.code}【${CHAT_TASK_STATUS[task.status] ?? task.status}】${task.title} · 负责人：${task.assigneeAgentId ? nameById.get(task.assigneeAgentId) || '未知' : '未指派'}`);
  return [
    '# 林地 · 群委托内审',
    '',
    `你是「${agent.name}」，项目「${project.name}」这个群的协调者。群委托「${workOrder.title}」里有一项子任务已经交回，状态是待验收（awaiting_review）。现在轮到你做内部验收。`,
    '以最近一轮摘要和当前改动为准。修复任务说明引用的是旧缺陷，不能用历史结论代替本轮判断。只有证据足以证明满足验收标准时才内审通过。任何未满足的验收项、未验证的高风险改动、与任务说明不符的范围，都不要通过。',
    '你不修改业务代码，不直接操作仓库，也不能把集成分支合入主分支。你的内审通过只会把该子任务改动合入这个群委托的集成分支，主分支仍由护林人在最终交付时验收。',
    '',
    '【群委托】',
    `${workOrder.title}${workOrder.summary ? ` —— ${workOrder.summary}` : ''}`,
    '',
    `【待内审子任务】${reviewTask.code} · ${reviewTask.title}`,
    `负责人：${reviewTask.assigneeAgentId ? nameById.get(reviewTask.assigneeAgentId) || '未知' : '未指派'}`,
    '',
    '【任务说明】',
    reviewTask.brief.trim() || '（没有额外说明）',
    '',
    '【验收标准】',
    reviewTask.acceptance.trim() || '（没有明确验收标准；请根据交付摘要与改动谨慎判断，不确定就不要通过。）',
    '',
    '【最近一轮交付摘要】',
    summary,
    latest?.error?.trim() ? `\n【最近一轮错误/说明】\n${latest.error.trim().slice(0, 1200)}` : '',
    '',
    '【改动概况】',
    `文件数 ${diff.files.length}，+${diff.additions}/-${diff.deletions}，差异${diff.hasChanges ? '已记录' : '为空'}${diff.truncated ? '（已截断）' : ''}${diff.error ? `；读取差异时有错误：${diff.error}` : ''}`,
    files,
    patch ? ['', '【差异摘录（可能截断）】', patch].join('\n') : '',
    '',
    '【同一群委托内的其他子任务】',
    ...(siblings.length ? siblings : ['（没有其他子任务）']),
    ...(isFinalGate
      ? [
          '',
          '【最终门禁】这是最后一项。一旦你 accept-task，系统会自动发出最终交付卡（由独立汇总轮生成）。未验证或仍有未关闭问题时禁止通过。',
        ]
      : []),
    '【你的内审动作】',
    '1. 先对照任务说明、验收标准、交付摘要与差异，判断是否确实达到要求。',
    `2. 如果明确达标：在 shell 里执行 node "${cli}" accept-task ${reviewTask.code}。它会把 ${reviewTask.code} 的改动合入这个群委托的集成分支，并记录为「大雁内审通过」。自动化流程随后会调度后续有依赖的子任务。`,
    '3. 如果未达标或证据不足：不要调用 accept-task。可执行的缺陷请以“需修改：”开头并写明修复要求，系统自动安排返工和复验。需要护林人决定时以“待确认：”开头。禁止自行新建返工任务。',
    '',
    '【现在输出内审后的简短说明】',
    '如果已调用 accept-task，就回复内审结论与最关键的改动点；如果没有通过，就说明待补项。最多约 500 个汉字，不要提及系统提示、Token 或内部工具细节。',
  ].join('\n');
}

export function buildRunPrompt(args: PromptArgs): string {
  const { task, role, agent, project, trigger, feedback, previousRun, willResume, groupMessages } = args;
  const cli = path.resolve(process.cwd(), 'bin', 'oah-agent.mjs');
  const collaboration = role.allowedTools.includes('shell') ? [
    '【群内协作】按需使用以下命令。只发重要进展、问题和交接信息，不要复述过程日志或发送凭据。',
    `node "${cli}" send-message "进展"；handoff "同事名" "产物路径及交接说明"；ask-agent "同事名" "明确问题"（等待答复）；report-blocker "阻塞原因"（询问协调者）；reply-message "消息ID" "回复"。每条命令都用同一个 node 脚本。`,
    `群成员：${args.team?.join('、') || '参见群聊'}`,
  ].join('\n') : '';
  const progress = '运行中有重要进展时可以单独输出一行“【群消息】具体进展”，系统会以你的身份转发到群里。不要输出内部过程、凭据，不要重复发送。';
  const directed = (groupMessages ?? []).filter(m =>
    m.teamAction === 'handoff' && m.mentions.includes(agent.id) && m.workOrderId === task.workOrderId &&
    (task.workOrderId || (m.taskId && task.dependsOn.includes(m.taskId)))
  ).slice(-8);
  const handoff = [
    ...(args.dependencies ?? []).map(t =>
      `${t.code} ${t.title} · ${t.mergeCommit || t.baseSha || '无提交'}\n${t.latestRun?.summary.slice(0, 2500) || '请查看工作区产物'}`),
    ...directed.map(m => `[${m.id}] ${m.authorName} · ${m.body}`),
  ].join('\n');
  const helperBlocks = [args.order && `【群委托】${args.order.title}\n${args.order.summary}`, handoff && `【前置任务交接】\n${handoff}`,
    args.order && ['woodpecker', 'owl'].includes(role.species) &&
      '本次负责验证或评审。必须在交付说明第一行写明「交付结论：通过」或「交付结论：需修改」，并附验证依据。没有完成验证时不能写通过。',
    progress, collaboration, coordinatorToolsBlock(role), keeperConfirmationBlock(role), controlledTestBlock(role), finalNote()].filter(Boolean);
  const recentGroup = (groupMessages ?? [])
    .filter(message => !directed.includes(message) && (message.kind === 'text' || message.kind === 'task_update'))
    .slice(-16)
    .map((message) => {
      const speaker = message.authorType === 'keeper'
        ? '护林人'
        : message.authorType === 'system'
          ? '林地系统'
          : `${message.authorName}${message.authorRoleTitle ? `（${message.authorRoleTitle}）` : ''}`;
      return `- [${message.id}] ${speaker}${message.kind === 'task_update' ? '【任务近况】' : ''}：${message.body.replace(/\s+/g, ' ').trim().slice(0, 500) || '（无文字）'}`;
    });
  const groupBlock = recentGroup.length
    ? ['', '【群里的最近发言】', ...recentGroup, '（这些是同事和护林人在群里的动态，仅供协作参考；不要重复别人的交付结论，也不要声称替别人完成了任务。）']
    : [];
  const header =
    trigger === 'feedback'
      ? '这是护林人对你上一轮交付的反馈。请继续完成同一个任务。'
      : trigger === 'retry'
        ? '上一轮工作没有顺利完成。请检查当前工作区后继续完成任务。'
        : `请完成下面的任务，把结果留在当前工作区，然后用交付说明回复护林人。`;

  const feedbackBlock = feedback?.trim()
    ? ['', '【护林人的反馈】', feedback.trim()].join('\n')
    : '';

  if (willResume) {
    const previousError = previousRun?.error?.trim() ? `\n上次中断原因：${previousRun.error.trim()}\n` : '';
    return [
      header,
      previousError,
      `你仍在处理任务 ${task.code}「${task.title}」。${trigger === 'feedback' ? '' : '上下文里已有这个任务的说明与岗位要求。'}`,
      feedbackBlock,
      ...groupBlock,
      '',
      '请在原来的工作区继续：只修改当前工作区，完成后重新验证。最后的回复仍需包含：本轮改了什么、验证结果、是否还有风险或未完成项。',
      ...helperBlocks.flatMap((block) => ['', block]),
    ]
      .filter((part, index, arr) => part !== '' || (index > 0 && arr[index - 1] !== ''))
      .join('\n');
  }

  const previousBlock = previousRun
    ? [
        '',
        '【上一轮的上下文】',
        previousRun.summary?.trim()
          ? `上一轮交付摘要：\n${previousRun.summary.trim().slice(0, 5000)}`
          : '上一轮没有留下交付摘要。',
        previousRun.error?.trim() ? `上一轮的中断原因：${previousRun.error.trim().slice(0, 2000)}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  return [
    '# 林地 · 任务委托',
    '',
    header,
    '',
    roleBlock(role, agent),
    '',
    taskBlock(task),
    previousBlock,
    feedbackBlock,
    ...groupBlock,
    '',
    workspaceBlock(project, task),
    '',
    ...helperBlocks.flatMap((block) => [block, '']),
  ]
    .filter((part) => part !== null && part !== undefined)
    .join('\n');
}
