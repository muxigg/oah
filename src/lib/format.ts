import type { RuntimeInfo } from '../../shared/types';

export type TaskStatus = 'todo' | 'in_progress' | 'awaiting_review' | 'done' | 'blocked';

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '—';
  const diff = Math.max(0, Date.now() - then);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days === 1) return '昨天';
  if (days < 7) return `${days} 天前`;
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(new Date(iso));
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date(iso));
}

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} 毫秒`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} 秒`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} 分 ${seconds} 秒`;
}

export function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return '';
  return `$${usd.toFixed(usd < 0.01 ? 4 : 2)}`;
}

export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5) return '夜还深，林地很安静。';
  if (hour < 11) return '早上好，护林人。';
  if (hour < 14) return '午间好，护林人。';
  if (hour < 18) return '下午好，护林人。';
  return '晚上好，护林人。';
}

export interface StatusMeta {
  label: string;
  tone: 'moss' | 'amber' | 'blue' | 'ink' | 'rust' | 'quiet';
  hint: string;
}

export const TASK_STATUS: Record<TaskStatus, StatusMeta> = {
  todo: { label: '待开始', tone: 'quiet', hint: '任务已安排，等待开工' },
  in_progress: { label: '进行中', tone: 'moss', hint: '一位同事正在工作' },
  awaiting_review: { label: '待验收', tone: 'amber', hint: '交付物已经交回，等你看一眼' },
  done: { label: '已完成', tone: 'blue', hint: '已经验收通过' },
  blocked: { label: '卡住了', tone: 'rust', hint: '这一轮工作没有顺利完成' },
};

export const RUN_STATUS: Record<string, StatusMeta> = {
  queued: { label: '准备中', tone: 'quiet', hint: '工作即将开始' },
  running: { label: '工作中', tone: 'moss', hint: '这一轮正在工作' },
  succeeded: { label: '已交回', tone: 'amber', hint: '等待护林人验收' },
  failed: { label: '中断了', tone: 'rust', hint: '这一轮工作没有完成' },
  cancelled: { label: '已叫停', tone: 'quiet', hint: '护林人叫停了这一轮' },
};

export const PRIORITY: Record<string, { label: string; tone: string }> = {
  high: { label: '要紧', tone: 'high' },
  normal: { label: '寻常', tone: 'normal' },
  low: { label: '从容', tone: 'low' },
};

export const RUNTIME_LABEL: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex CLI',
  dsh: 'DeepSeek Harness',
  demo: '彩排模式',
};

export function runtimeShort(runtime: string): string {
  return (
    {
      claude: 'Claude Code',
      codex: 'Codex CLI',
      dsh: 'DSH',
      demo: '彩排',
    }[runtime] || runtime
  );
}

export function runtimeModelLabel(runtime: RuntimeInfo | undefined, model: string | null | undefined): string | null {
  if (!runtime) return model || null;
  const options = runtime.modelOptions ?? [];
  if (model) {
    return options.find((option) => option.id === model)?.label || model;
  }
  if (runtime.defaultModel) {
    return options.find((option) => option.id === runtime.defaultModel)?.label || runtime.defaultModel;
  }
  return null;
}

export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);
}

export function plural(count: number, word: string): string {
  return `${count} ${word}`;
}

export function taskStatusOrder(status: string): number {
  return { in_progress: 0, awaiting_review: 1, blocked: 2, todo: 3, done: 4 }[status] ?? 9;
}

export function compactPath(p: string, max = 44): string {
  if (p.length <= max) return p;
  return `…${p.slice(-(max - 1))}`;
}
