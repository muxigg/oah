import { Link } from 'react-router-dom';
import { Clock3, GitBranch } from 'lucide-react';
import type { Agent, Role, TaskSummary } from '../../shared/types';
import { SPECIES } from '../../shared/species';
import { PRIORITY, timeAgo } from '../lib/format';
import { AnimalGlyph } from './AnimalPortrait';
import { StatusPill } from './StatusPill';

interface TaskCardProps {
  task: TaskSummary;
  assignee?: Agent;
  role?: Role;
  compact?: boolean;
  allTasks?: TaskSummary[];
}

export function TaskCard({ task, assignee, role, compact = false, allTasks = [] }: TaskCardProps) {
  const priority = PRIORITY[task.priority] ?? PRIORITY.normal;
  const excerpt = (task.brief || '').split('\n').find((line) => line.trim()) || '';
  const waitingDependencies = task.dependsOn
    .map((dependencyId) => allTasks.find((candidate) => candidate.id === dependencyId))
    .filter((candidate): candidate is TaskSummary => Boolean(candidate && candidate.status !== 'done'));
  return (
    <Link
      to={`/tasks/${task.id}`}
      className={`task-card ${compact ? 'task-card-compact' : ''} task-card-${task.status} priority-${task.priority}`}
      style={role ? ({ '--task-accent': SPECIES[role.species].accent } as React.CSSProperties) : undefined}
    >
      <div className="task-card-topline">
        <span className="task-code">{task.code}</span>
        {task.priority === 'high' ? <span className="priority-tag">{priority.label}</span> : null}
        {task.status === 'blocked' ? <span className="priority-tag priority-blocked">卡住了</span> : null}
        <span className="task-updated">
          <Clock3 size={12} strokeWidth={1.8} />
          {timeAgo(task.updatedAt)}
        </span>
      </div>
      <h3 className="task-card-title">{task.title}</h3>
      {excerpt && !compact ? <p className="task-card-excerpt">{excerpt}</p> : null}
      {waitingDependencies.length > 0 && task.status !== 'done' ? (
        <div className="task-card-deps">
          <Clock3 size={11} strokeWidth={1.8} /> 等 {waitingDependencies.map((dependency) => dependency.code).join('、')} 完成后开工
        </div>
      ) : null}
      <div className="task-card-foot">
        {assignee && role ? (
          <span className="task-assignee">
            <span className="task-assignee-avatar">
              <AnimalGlyph species={role.species} size={26} />
            </span>
            <span>{assignee.name}</span>
          </span>
        ) : (
          <span className="task-unassigned">等一位同事</span>
        )}
        {task.branch ? (
          <span className="task-branch" title={task.branch}>
            <GitBranch size={12} strokeWidth={1.8} />
            {task.branch.replace(/^oah\//, '')}
          </span>
        ) : compact ? (
          <StatusPill status={task.status} pulse={task.status === 'in_progress'} />
        ) : null}
      </div>
    </Link>
  );
}

interface TaskRowProps {
  task: TaskSummary;
  assignee?: Agent;
  role?: Role;
}

export function TaskRow({ task, assignee, role }: TaskRowProps) {
  return (
    <Link to={`/tasks/${task.id}`} className="task-row">
      <span className="task-row-code">{task.code}</span>
      <span className="task-row-main">
        <span className="task-row-title">{task.title}</span>
        <span className="task-row-meta">
          {assignee && role ? (
            <>
              <AnimalGlyph species={role.species} size={20} />
              {assignee.name}
            </>
          ) : (
            '尚未指定同事'
          )}
          <span className="dot-sep">·</span>
          {timeAgo(task.updatedAt)}
        </span>
      </span>
      <StatusPill status={task.status} pulse={task.status === 'in_progress'} />
    </Link>
  );
}
