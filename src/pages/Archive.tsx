import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, ArrowRight, Feather, LoaderCircle } from 'lucide-react';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle, useProjectBundle } from '../data';
import { useUi } from '../ui-context';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { StatusPill } from '../components/StatusPill';
import { SPECIES } from '../../shared/species';
import { roleForAgent } from '../lib/agents';
import { formatDateTime } from '../lib/format';
import type { TaskSummary } from '../../shared/types';

export default function ArchivePage() {
  useDocumentTitle('归档架');
  const bootstrap = useBootstrap();
  const { currentProjectId, toast } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (bootstrap.isLoading || bundle.isLoading) {
    return (
      <div className="page archive-page" aria-busy="true">
        <div className="skeleton skeleton-title w-50" />
        <div className="skeleton skeleton-line w-35" />
        <div className="skeleton skeleton-panel" style={{ marginTop: 28 }} />
      </div>
    );
  }
  if (bundle.isError || !bundle.data || !bootstrap.data) {
    return (
      <div className="page error-page">
        <h1>归档架暂时没有回应。</h1>
        <p>确认本地服务正在运行，然后刷新页面。</p>
      </div>
    );
  }

  const { project, agents, archivedTasks } = bundle.data;
  const roles = bootstrap.data.roles;
  const archivedCount = String(archivedTasks.length).padStart(2, '0');

  async function restore(task: TaskSummary) {
    setBusyId(task.id);
    setActionError(null);
    try {
      await api('POST', `/api/tasks/${task.id}/unarchive`, {});
      await queryClient.invalidateQueries();
      toast(`「${task.code}」已经回到任务板。`, 'success');
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="page archive-page">
      <header className="archive-header reveal">
        <div>
          <div className="eyebrow">ARCHIVE · {project.isDemo ? '示例栖息地' : '我的栖息地'}</div>
          <h1 className="page-title">
            把已经落定的，<br />
            <em>轻轻收好。</em>
          </h1>
          <p className="page-lede">
            「{project.name}」已经完成或不再推进的任务会收在这里。归档不删除交付说明、野外记录和 Git 分支，随时可以把它们带回任务板。
          </p>
        </div>
        <div className="archive-tally">
          <span>归档</span>
          <strong>{archivedCount}</strong>
          <small>件任务</small>
        </div>
      </header>

      {actionError ? <div className="task-action-error" role="alert"><strong>归档架没有整理好</strong><p>{actionError}</p></div> : null}

      {archivedTasks.length === 0 ? (
        <div className="quiet-empty quiet-empty-large archive-empty reveal reveal-delay-1">
          <Archive size={30} strokeWidth={1.4} />
          <h2>归档架还是空的。</h2>
          <p>在任务页把已经完成或不再推进的任务收进来，它就会出现在这里。</p>
          <Link to="/tasks" className="btn btn-quiet">回到任务板 <ArrowRight size={15} /></Link>
        </div>
      ) : (
        <div className="archive-list reveal reveal-delay-1">
          {archivedTasks.map((task) => {
            const agent = agents.find((candidate) => candidate.id === task.assigneeAgentId);
            const role = agent ? roleForAgent(agent, roles) : undefined;
            const excerpt = (task.brief || '').split('\n').find((line) => line.trim());
            return (
              <article className="archive-item" key={task.id}>
                <div className="archive-item-main">
                  <div className="archive-item-top">
                    <span className="archive-code">{task.code}</span>
                    <StatusPill status={task.status} />
                    <span className="archive-date">归档于 {formatDateTime(task.archivedAt || task.updatedAt)}</span>
                  </div>
                  <Link to={`/tasks/${task.id}`} className="archive-title">{task.title}</Link>
                  {excerpt ? <p className="archive-excerpt">{excerpt}</p> : null}
                  <div className="archive-owner">
                    {agent && role ? (
                      <>
                        <AnimalPortrait species={role.species} size={26} decorative />
                        <span>{agent.name} · {SPECIES[role.species].callName} · {role.title}</span>
                      </>
                    ) : (
                      <><Feather size={14} /><span>没有指定同事</span></>
                    )}
                    {task.completedAt ? <span className="archive-done-date">完成于 {formatDateTime(task.completedAt)}</span> : null}
                  </div>
                </div>
                <button type="button" className="btn btn-quiet archive-restore" disabled={busyId !== null} onClick={() => restore(task)}>
                  {busyId === task.id ? <LoaderCircle size={15} className="spin" /> : <ArchiveRestore size={15} />}
                  恢复到任务板
                </button>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
