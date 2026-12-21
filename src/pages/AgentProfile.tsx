import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, ChevronRight, Clock3, Pencil, Plus, ShieldCheck, Sprout } from 'lucide-react';
import { useAgentDetail, useBootstrap, useDocumentTitle } from '../data';
import { useUi } from '../ui-context';
import { agentNow, speciesMeta } from '../lib/agents';
import { formatDate, runtimeModelLabel, runtimeShort, splitLines, timeAgo } from '../lib/format';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { TaskRow } from '../components/TaskCard';
import { Prose } from '../components/Prose';

export default function AgentProfile() {
  const { agentId } = useParams();
  const detailQuery = useAgentDetail(agentId);
  const bootstrap = useBootstrap();
  const { openDialog } = useUi();
  useDocumentTitle(detailQuery.data ? `${detailQuery.data.agent.name} · ${detailQuery.data.role.title}` : '同事档案');

  if (detailQuery.isLoading) {
    return (
      <div className="page agent-page" aria-busy="true">
        <div className="skeleton skeleton-title w-40" />
        <div className="skeleton skeleton-ribbon" />
      </div>
    );
  }
  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="page simple-empty">
        <h1>这位同事的档案找不到了。</h1>
        <p>可能已经不在当前林地。回到栖息地看看其他同事吧。</p>
        <Link to="/" className="btn btn-primary">回到栖息地</Link>
      </div>
    );
  }

  const { agent, role, project, tasks, stats, recentActivity } = detailQuery.data;
  const species = speciesMeta(role)!;
  const now = agentNow(agent.id, tasks);
  const deliverables = splitLines(role.deliverables);
  const boundaries = splitLines(role.boundaries);
  const runtime = bootstrap.data?.runtimes.find((r) => r.id === agent.runtime);
  const modelLabel = runtimeModelLabel(runtime, agent.model);

  return (
    <div
      className="page agent-page"
      style={{ '--agent-accent': species.accent, '--agent-soft': species.soft } as React.CSSProperties}
    >
      <nav className="crumbs" aria-label="面包屑">
        <Link to="/"><ArrowLeft size={14} /> 栖息地</Link>
        <ChevronRight size={13} />
        <span>{project.name}</span>
        <ChevronRight size={13} />
        <span>{agent.name} 的档案</span>
      </nav>

      <header className="agent-hero">
        <div className="agent-hero-art">
          <span className="agent-file-number">COLLEAGUE FILE · {agent.id.slice(0, 4).toUpperCase()}</span>
          <span className="agent-hero-ring" />
          <AnimalPortrait species={role.species} size={224} />
          <span className="agent-hero-latin">{species.latin}</span>
        </div>
        <div className="agent-hero-copy">
          <div className="eyebrow">{species.callName} · {role.title}</div>
          <h1 className="agent-hero-name">{agent.name}</h1>
          <p className="agent-hero-tagline">“{role.tagline}”</p>
          <p className="agent-hero-meta">
            <span className={`agent-now tone-${now.tone}`}><span className="agent-now-dot" />{now.label}</span>
            <span className="runtime-chip">{runtimeShort(agent.runtime)}</span>
            {modelLabel ? <span className="model-chip" title={agent.model || runtime?.defaultModel || undefined}>{modelLabel}</span> : null}
            <span className="joined-chip"><CalendarDays size={13} /> {timeAgo(agent.createdAt)}加入</span>
          </p>
          <div className="button-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openDialog({ type: 'new-task', assigneeId: agent.id })}
            >
              <Plus size={17} /> 给 {agent.name} 安排新任务
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => openDialog({ type: 'edit-agent', agentId: agent.id })}>
              <Pencil size={15} /> 调整工牌
            </button>
          </div>
        </div>
        <div className="agent-hero-stats">
          <div>
            <strong>{String(stats.done).padStart(2, '0')}</strong>
            <span>已验收</span>
          </div>
          <div>
            <strong>{String(stats.open).padStart(2, '0')}</strong>
            <span>手里的任务</span>
          </div>
          <div>
            <strong>{String(stats.awaitingReview).padStart(2, '0')}</strong>
            <span>待你过目</span>
          </div>
        </div>
      </header>

      <div className="agent-grid">
        <div className="agent-main">
          <section className="paper-sheet agent-tasks-panel">
            <div className="panel-heading">
              <div>
                <div className="eyebrow">ON THE DESK</div>
                <h2>手里的任务</h2>
              </div>
              <Link to="/tasks" className="text-link">整个任务板 <ChevronRight size={15} /></Link>
            </div>
            {tasks.length === 0 ? (
              <div className="quiet-empty">
                <Sprout size={23} strokeWidth={1.4} />
                <p>{agent.name} 还没有接到任务。把一件合适的事交给它吧。</p>
                <button type="button" className="text-button" onClick={() => openDialog({ type: 'new-task', assigneeId: agent.id })}>
                  安排第一项任务
                </button>
              </div>
            ) : (
              <div className="task-rows">
                {tasks.map((task) => (
                  <TaskRow key={task.id} task={task} assignee={agent} role={role} />
                ))}
              </div>
            )}
          </section>

          <section className="paper-sheet agent-role-panel">
            <div className="panel-heading">
              <div>
                <div className="eyebrow">ROLE CONTRACT · 岗位说明</div>
                <h2>{species.callName} · {role.title}</h2>
              </div>
              <button type="button" className="text-button" onClick={() => openDialog({ type: 'edit-role', roleId: role.id })}>
                编辑岗位
              </button>
            </div>
            <p className="agent-role-mission">{role.mission}</p>
            <div className="agent-role-columns">
              <div>
                <h3><Sprout size={15} /> 它会带来</h3>
                <ul className="leaf-list">{deliverables.map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
              <div>
                <h3><ShieldCheck size={15} /> 它不会</h3>
                <ul className="dash-list">{boundaries.map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
            </div>
            <details className="role-manual">
              <summary>工作手册 · 交给它的工作方式</summary>
              <div className="role-manual-body"><Prose text={role.prompt} /></div>
            </details>
          </section>
        </div>

        <aside className="agent-side">
          <section className="paper-sheet agent-card-note">
            <div className="eyebrow">HOW IT WORKS</div>
            <h2>它的工作方式</h2>
            <p>{runtime?.description || '在本机通过独立工作区执行任务。'}</p>
            <dl className="fact-list">
              <div><dt>运行器</dt><dd>{runtime?.label || runtimeShort(agent.runtime)}</dd></div>
              <div><dt>模型</dt><dd title={agent.model || runtime?.defaultModel || undefined}>{modelLabel || '使用默认模型'}</dd></div>
              <div><dt>状态</dt><dd>{runtime?.statusLabel || '本地运行'}</dd></div>
              <div><dt>栖息地</dt><dd>{project.name}</dd></div>
            </dl>
            {runtime && runtime.experimental ? <p className="small-note">实验性运行方式 · 反馈会带着上一轮上下文重新开始。</p> : null}
          </section>

          <section className="paper-sheet agent-activity-note">
            <div className="panel-heading">
              <div>
                <div className="eyebrow">FIELD JOURNAL</div>
                <h2>这位同事的动静</h2>
              </div>
            </div>
            {recentActivity.length === 0 ? (
              <p className="muted-note">还没有留下日志。</p>
            ) : (
              <ul className="mini-activity">
                {recentActivity.slice(0, 6).map((item) => (
                  <li key={item.id}>
                    <span className="mini-activity-dot" />
                    <div>
                      {item.taskId ? <Link to={`/tasks/${item.taskId}`}>{item.text}</Link> : <span>{item.text}</span>}
                      <time dateTime={item.createdAt}><Clock3 size={11} /> {formatDate(item.createdAt)} · {timeAgo(item.createdAt)}</time>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
