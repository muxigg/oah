import { acceptanceItems } from './checklist';
import type { Agent, Project, Role, Run, Task, TaskDiff } from './types';

const STATUS_LABEL: Record<string, string> = {
  todo: '待办',
  in_progress: '进行中',
  awaiting_review: '待验收',
  done: '已完成',
  blocked: '卡住',
};

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`;
}

export interface DeliverySummaryInput {
  task: Task;
  agent: Agent | null;
  role: Role | null;
  project: Project;
  runs: Run[];
  diff: TaskDiff;
}

/** Build a Markdown delivery summary that can be pasted into a review or chat. */
export function buildDeliverySummary({ task, agent, role, project, runs, diff }: DeliverySummaryInput): string {
  const lines: string[] = [];
  const latestRun = runs[runs.length - 1];
  const criteria = acceptanceItems(task.acceptance);
  const checked = new Set(task.acceptanceChecks);
  const successful = runs.filter((run) => run.status === 'succeeded').length;
  const failed = runs.filter((run) => run.status === 'failed').length;
  const cancelled = runs.filter((run) => run.status === 'cancelled').length;

  lines.push(`# ${task.code} · ${task.title}`, '');
  lines.push(`- 状态：${STATUS_LABEL[task.status] || task.status}`);
  lines.push(`- 项目：${project.name}`);
  lines.push(`- 负责人：${agent ? `${agent.name}${role ? `（${role.title}）` : ''}` : '未指派'}`);
  lines.push(`- 任务分支：${task.branch ? `\`${task.branch}\`` : '—'}`);
  lines.push(`- 合并提交：${task.mergeCommit ? `\`${task.mergeCommit}\`` : '—'}`);
  lines.push(`- 更新时间：${task.updatedAt}`, '');

  lines.push('## 任务说明', '', task.brief.trim() || '（没有额外说明）', '');
  lines.push('## 验收标准', '');
  if (criteria.length > 0) {
    criteria.forEach((item, index) => lines.push(`- [${checked.has(index) ? 'x' : ' '}] ${item}`));
  } else {
    lines.push('（没有填写验收标准）');
  }
  lines.push('', '## 最新交付说明', '', latestRun?.summary?.trim() || '（还没有交付说明）', '');

  lines.push('## 运行概览', '');
  lines.push(`- 共 ${runs.length} 轮运行：${successful} 成功、${failed} 失败、${cancelled} 取消`);
  if (latestRun) {
    lines.push(`- 最新一轮：第 ${String(latestRun.seq).padStart(2, '0')} 轮 · ${latestRun.status} · ${formatDuration(latestRun.durationMs)}${latestRun.numTurns !== null ? ` · ${latestRun.numTurns} 回合` : ''}`);
    if (latestRun.error) lines.push(`- 失败原因：${latestRun.error.replace(/\s+/g, ' ').trim()}`);
  }
  lines.push('');

  if (diff.exists && (diff.hasChanges || diff.files.length > 0)) {
    lines.push('## 文件改动', '');
    for (const file of diff.files) lines.push(`- \`${file.path}\`（+${file.additions} / -${file.deletions}）`);
    if (diff.ahead > 0) lines.push(`- 任务分支上有 ${diff.ahead} 个提交`);
    if (diff.truncated) lines.push('- 差异较长，摘要只列出了文件清单。');
    lines.push('');
  }

  if (latestRun && (latestRun.totalTokens !== null || latestRun.costUsd !== null)) {
    lines.push('## 最近一轮用量', '');
    if (latestRun.totalTokens !== null) {
      lines.push(`- Token：${latestRun.totalTokens.toLocaleString('en-US')}（输入 ${latestRun.inputTokens ?? 0} / 输出 ${latestRun.outputTokens ?? 0} / 缓存读 ${latestRun.cacheReadTokens ?? 0} / 缓存写 ${latestRun.cacheWriteTokens ?? 0}）`);
    }
    if (latestRun.costUsd !== null) lines.push(`- 费用：$${latestRun.costUsd.toFixed(4)}`);
    lines.push('');
  }

  lines.push('---', '由林地工作台生成的交付摘要');
  return lines.join('\n');
}
