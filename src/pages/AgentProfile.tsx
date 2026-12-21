import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, CalendarDays, ChevronRight, Clock3, Pencil, Plus, ShieldCheck, Sprout, Undo2, UserMinus } from 'lucide-react';
import { api, errorMessage } from '../api';
import { useAgentDetail, useBootstrap, useDocumentTitle, useUsageReport } from '../data';
import { useUi } from '../ui-context';
import { agentNow, speciesMeta } from '../lib/agents';
import { formatCost, formatDate, formatDuration, runtimeModelLabel, runtimeShort, splitLines, timeAgo } from '../lib/format';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { TaskRow } from '../components/TaskCard';
import { Prose } from '../components/Prose';
import { BadgeWall } from '../components/BadgeWall';
import { CREW_BADGES, evaluateBadges } from '../../shared/badges';

export default function AgentProfile() {
  const { agentId } = useParams();
  const detailQuery = useAgentDetail(agentId);
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { openDialog, toast } = useUi();
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState('');
  const monthRange = useMemo(() => {
    const now = new Date();
    return {
      from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
      to: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString(),
      label: `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}`,
    };
  }, []);
  const usageQuery = useUsageReport(detailQuery.data?.project.id ?? null, monthRange);
  const lifetimeUsageQuery = useUsageReport(detailQuery.data?.project.id ?? null);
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
  const retired = Boolean(agent.retiredAt);
  const monthly = usageQuery.data?.byAgent.find((item) => item.agentId === agent.id);
  const recentDeliveries = tasks
    .filter((task) => task.status === 'done')
    .sort((a, b) => new Date(b.completedAt || b.updatedAt).getTime() - new Date(a.completedAt || a.updatedAt).getTime())
    .slice(0, 3);
  const lifetimeStats = lifetimeUsageQuery.data?.byAgent.find((item) => item.agentId === agent.id);
  const crewBadges = evaluateBadges(CREW_BADGES, {
    doneTasks: stats.done,
    activeAgents: 0,
    totalRuns: lifetimeStats?.runs ?? 0,
    succeededRuns: lifetimeStats?.succeeded ?? 0,
    totalTokens: lifetimeStats?.totalTokens ?? 0,
  });

  async function retireAgent() {
    const confirmed = window.confirm(
      `让 ${agent.name} 离开林地？\n\n档案、历史交付和用量会保留，可以随时重新邀请；未完成的在职任务需要先改派或完成。`,
    );
    if (!confirmed) return;
    setActionPending(true);
    setActionError('');
    try {
      await api('POST', `/api/agents/${agent.id}/retire`, {});
      await queryClient.invalidateQueries();
      toast(`${agent.name} 已离职，历史任务与用量仍然保留。`);
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setActionPending(false);
    }
  }

  async function reinstateAgent() {
    setActionPending(true);
    setActionError('');
    try {
      await api('POST', `/api/agents/${agent.id}/reinstate`, {});
      await queryClient.invalidateQueries();
      toast(`${agent.name} 已经回到林地。`);
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setActionPending(false);
    }
  }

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
            <span className={`agent-now tone-${retired ? 'quiet' : now.tone}`}><span className="agent-now-dot" />{retired ? '已离职' : now.label}</span>
            <span className="runtime-chip">{runtimeShort(agent.runtime)}</span>
            {modelLabel ? <span className="model-chip" title={agent.model || runtime?.defaultModel || undefined}>{modelLabel}</span> : null}
            <span className="joined-chip"><CalendarDays size={13} /> {timeAgo(agent.createdAt)}加入</span>
          </p>
          <div className="button-row">
            {retired ? (
              <button type="button" className="btn btn-primary" disabled={actionPending} onClick={() => void reinstateAgent()}>
                <Undo2 size={16} /> {actionPending ? '正在邀请…' : '重新邀请回林地'}
              </button>
            ) : (
              <>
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
                <button type="button" className="btn btn-quiet agent-retire-button" disabled={actionPending} onClick={() => void retireAgent()}>
                  <UserMinus size={15} /> {actionPending ? '正在办理…' : '让同事离职'}
                </button>
              </>
            )}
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

      {retired ? (
        <div className="agent-retired-banner" role="status">
          <UserMinus size={19} />
          <div>
            <strong>{agent.name} 已经离开林地</strong>
            <p>档案、历史任务、交付与用量都还在。想继续一起做事，可以随时重新邀请。</p>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <div className="task-action-error agent-action-error" role="alert">
          <AlertCircle size={17} />
          <div>
            <strong>这件事没有办成</strong>
            <p>{actionError}</p>
          </div>
        </div>
      ) : null}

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
                <p>{retired ? '这位同事没有留下任务记录。' : `${agent.name} 还没有接到任务。把一件合适的事交给它吧。`}</p>
                {!retired ? (
                  <button type="button" className="text-button" onClick={() => openDialog({ type: 'new-task', assigneeId: agent.id })}>
                    安排第一项任务
                  </button>
                ) : null}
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
          <section className="paper-sheet agent-monthly-card">
            <div className="panel-heading">
              <div>
                <div className="eyebrow">MONTHLY LEDGER · {monthRange.label}</div>
                <h2>本月足迹</h2>
              </div>
              <Link to="/usage" className="text-link">用量账本 <ChevronRight size={14} /></Link>
            </div>
            {usageQuery.isLoading ? (
              <p className="muted-note">正在翻本月账本…</p>
            ) : usageQuery.isError ? (
              <p className="muted-note">本月账本暂时没有回应。</p>
            ) : monthly ? (
              <>
                <div className="agent-monthly-grid">
                  <div><strong>{monthly.runs}</strong><span>轮运行</span></div>
                  <div><strong>{monthly.runs ? `${Math.round(monthly.successRate * 100)}%` : '—'}</strong><span>成功率</span></div>
                  <div><strong>{monthly.totalTokens > 0 ? monthly.totalTokens.toLocaleString('zh-CN') : '—'}</strong><span>Token</span></div>
                  <div><strong>{monthly.costAvailableRuns > 0 ? formatCost(monthly.costUsd) : '—'}</strong><span>费用</span></div>
                </div>
                <p className="agent-monthly-foot">
                  {monthly.runs
                    ? `累计耗时 ${formatDuration(monthly.durationMs)} · ${monthly.numTurns} 个回合${monthly.failed ? ` · ${monthly.failed} 轮未成功` : ''}`
                    : '本月还没有留下运行记录。'}
                </p>
              </>
            ) : (
              <p className="muted-note">本月还没有留下运行记录。</p>
            )}
            {recentDeliveries.length > 0 ? (
              <div className="agent-monthly-deliveries">
                <span className="agent-monthly-label">最近交付</span>
                {recentDeliveries.map((task) => (
                  <Link key={task.id} to={`/tasks/${task.id}`}>
                    <span>{task.code}</span>
                    <strong>{task.title}</strong>
                    <small>{task.completedAt ? timeAgo(task.completedAt) : timeAgo(task.updatedAt)}</small>
                  </Link>
                ))}
              </div>
            ) : null}
          </section>

          <section className="paper-sheet agent-badges-panel">
            <div className="panel-heading">
              <div>
                <div className="eyebrow">FIELD HONORS · 林地徽章</div>
                <h2>它收集的徽章</h2>
              </div>
              <span className="badge-section-count">{crewBadges.filter((badge) => badge.earned).length} / {crewBadges.length} 已获得</span>
            </div>
            <BadgeWall badges={crewBadges} />
          </section>

          <section className="paper-sheet agent-card-note">
            <div className="eyebrow">HOW IT WORKS</div>
            <h2>它的工作方式</h2>
            <p>{runtime?.description || '在本机通过独立工作区执行任务。'}</p>
            <dl className="fact-list">
              <div><dt>任职</dt><dd>{retired ? '已离职' : '在岗'}</dd></div>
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
