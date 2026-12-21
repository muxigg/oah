import { Link } from 'react-router-dom';
import { ArrowUpRight, Plus } from 'lucide-react';
import type { Agent, Role, TaskSummary } from '../../shared/types';
import { SPECIES } from '../../shared/species';
import { agentNow } from '../lib/agents';
import { runtimeShort } from '../lib/format';
import { AnimalPortrait } from './AnimalPortrait';

interface AgentCardProps {
  agent: Agent;
  role: Role;
  tasks: TaskSummary[];
}

export function AgentCard({ agent, role, tasks }: AgentCardProps) {
  const now = agentNow(agent.id, tasks);
  const species = SPECIES[role.species];
  return (
    <Link
      to={`/colleagues/${agent.id}`}
      className={`agent-card agent-card-${now.kind}`}
      style={{ '--agent-accent': species.accent, '--agent-soft': species.soft } as React.CSSProperties}
    >
      <span className="agent-card-wash" aria-hidden="true" />
      <div className="agent-card-top">
        <span className="agent-portrait-wrap">
          <AnimalPortrait species={role.species} size={88} decorative />
        </span>
        <span className={`agent-now tone-${now.tone}`}>
          <span className="agent-now-dot" />
          {now.label}
        </span>
      </div>
      <div className="agent-identity">
        <h3 className="agent-name">{agent.name}</h3>
        <p className="agent-role">
          <span>{species.callName}</span>
          <span className="dot-sep">·</span>
          {role.title}
        </p>
      </div>
      <div className="agent-current">
        {now.task ? (
          <>
            <span className="agent-current-kicker">{now.taskLabel}</span>
            <span className="agent-current-title">{now.task.title}</span>
          </>
        ) : (
          <span className="agent-current-empty">
            {now.kind === 'idle' ? '上一项交付已经落袋，手头没有新任务。' : '林地很安静，还没有任务。'}
          </span>
        )}
      </div>
      <div className="agent-card-foot">
        <span className="runtime-chip">{runtimeShort(agent.runtime)}</span>
        <span className="agent-arrow" aria-hidden="true">
          <ArrowUpRight size={18} />
        </span>
      </div>
    </Link>
  );
}

export function RecruitCard({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="recruit-card" onClick={onClick}>
      <span className="recruit-plus" aria-hidden="true">
        <Plus size={22} />
      </span>
      <span className="recruit-copy">
        <strong>招募一位新同事</strong>
        <small>从八种林地天性里，挑一位合适的搭档。</small>
      </span>
      <span className="recruit-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </button>
  );
}
