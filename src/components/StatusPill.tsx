import { RUN_STATUS, TASK_STATUS, type StatusMeta } from '../lib/format';

interface StatusPillProps {
  status: string;
  kind?: 'task' | 'run';
  pulse?: boolean;
}

export function StatusPill({ status, kind = 'task', pulse = false }: StatusPillProps) {
  const meta: StatusMeta = (kind === 'run' ? RUN_STATUS[status] : TASK_STATUS[status as keyof typeof TASK_STATUS]) || {
    label: status,
    tone: 'quiet',
    hint: '',
  };
  return (
    <span className={`status-pill tone-${meta.tone} ${pulse ? 'status-pulse' : ''}`} title={meta.hint}>
      <span className="status-pill-dot" />
      {meta.label}
    </span>
  );
}
