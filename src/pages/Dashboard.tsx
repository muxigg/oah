import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  CircleSlash2,
  ClipboardPlus,
  CloudOff,
  Feather,
  Leaf,
  LoaderCircle,
  MessageSquareText,
  PackageCheck,
  Play,
  Sparkles,
  Sprout,
  UserPlus,
  X,
} from 'lucide-react';
import { api, errorMessage } from '../api';
import type { Activity, Agent, Role, TaskSummary } from '../../shared/types';
import { useBootstrap, useDocumentTitle, useProjectBundle, useUsageReport } from '../data';
import { useUi } from '../ui-context';
import { agentNow, roleForAgent } from '../lib/agents';
import { formatDate, greeting, taskStatusOrder, timeAgo } from '../lib/format';
import { AgentCard, RecruitCard } from '../components/AgentCard';
import { TaskRow } from '../components/TaskCard';
import { FieldStamp, SproutMark } from '../components/FieldStamp';
import { AnimalGlyph } from '../components/AnimalPortrait';
import { ContourBackdrop } from '../components/FieldStamp';
import { BadgeWall } from '../components/BadgeWall';
import { TEAM_BADGES, evaluateBadges } from '../../shared/badges';

function PageSkeleton() {
  return (
    <div className="page dashboard-page" aria-busy="true">
      <div className="hero">
        <div className="hero-copy">
          <div className="skeleton skeleton-line w-30" />
          <div className="skeleton skeleton-title w-75" />
          <div className="skeleton skeleton-title w-55" />
          <div className="skeleton skeleton-line w-65" />
        </div>
        <div className="skeleton skeleton-panel" />
      </div>
      <div className="skeleton skeleton-ribbon" />
      <p className="loading-caption">林地正在醒来…</p>
    </div>
  );
}

function EmptyHabitat() {
  const { openDialog, setCurrentProjectId, toast } = useUi();
  const queryClient = useQueryClient();
  const [demoBusy, setDemoBusy] = useState(false);
  async function previewDemo() {
    setDemoBusy(true);
    try {
      const result = await api<{ projectId: string }>('POST', '/api/demo-project', {});
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      setCurrentProjectId(result.projectId);
      toast('示例林地已经准备好。跟着第一项任务，看看同事怎样工作。', 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setDemoBusy(false);
    }
  }
  return (
    <div className="page empty-habitat">
      <div className="empty-habitat-art">
        <FieldStamp size={310} />
      </div>
      <div className="empty-habitat-copy">
        <div className="eyebrow">A QUIET CLEARING</div>
        <h1>先找一块地，<br />把同事们的椅子摆好。</h1>
        <p>连接一个本机已有的 Git 仓库，或者回到示例林地看看。每位同事都会在独立的工作树里工作，不会踩到彼此的花圃。</p>
        <div className="empty-onboarding-steps">
          <div><span>01</span><strong>连接 Git 仓库</strong><small>选一个本机的文件夹，主分支里的内容会作为起点。</small></div>
          <div><span>02</span><strong>招募一位同事</strong><small>从岗位图鉴里找搭档，再决定用哪种运行方式。</small></div>
          <div><span>03</span><strong>安排任务、看交付</strong><small>同事在独立工作树里工作，验收后才会合入主分支。</small></div>
        </div>
        <div className="button-row">
          <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'add-project' })}>
            <Sprout size={17} /> 连接一个 Git 仓库
          </button>
          <button type="button" className="btn btn-quiet" disabled={demoBusy} onClick={() => void previewDemo()}>
            {demoBusy ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />} 先看看示例林地
          </button>
        </div>
        <p className="empty-demo-hint">示例林地会在本机生成一个小仓库；不需要先准备任何东西，也不会把数据传到别处。</p>
      </div>
    </div>
  );
}

const ACTIVITY_ICONS: Record<string, typeof Leaf> = {
  join: UserPlus,
  task: ClipboardPlus,
  start: Play,
  finish: PackageCheck,
  fail: CloudOff,
  approve: BadgeCheck,
  feedback: MessageSquareText,
  stop: CircleSlash2,
  leave: CircleSlash2,
  note: Leaf,
};

function ActivityFeed({ items, agents, roles }: { items: Activity[]; agents: Agent[]; roles: Role[] }) {
  if (items.length === 0) {
    return (
      <div className="quiet-empty">
        <Feather size={22} strokeWidth={1.5} />
        <p>林子里还很安静。迎接一位同事，或者安排第一项任务吧。</p>
      </div>
    );
  }
  return (
    <ol className="activity-list">
      {items.slice(0, 10).map((item) => {
        const Icon = ACTIVITY_ICONS[item.kind] || Leaf;
        const agent = item.agentId ? agents.find((a) => a.id === item.agentId) : undefined;
        const role = roleForAgent(agent, roles);
        return (
          <li key={item.id} className={`activity-item activity-${item.kind}`}>
            <span className="activity-mark">
              {agent && role ? <AnimalGlyph species={role.species} size={27} /> : <Icon size={17} strokeWidth={1.65} />}
            </span>
            <div className="activity-copy">
              {item.taskId ? (
                <Link to={`/tasks/${item.taskId}`} className="activity-text activity-link">
                  {item.text}
                </Link>
              ) : item.agentId ? (
                <Link to={`/colleagues/${item.agentId}`} className="activity-text activity-link">
                  {item.text}
                </Link>
              ) : (
                <span className="activity-text">{item.text}</span>
              )}
              <time dateTime={item.createdAt}>{timeAgo(item.createdAt)}</time>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const ONBOARDING_DISMISSED_KEY = 'woodland:onboarding-dismissed';

interface GettingStartedProps {
  hasAgent: boolean;
  taskCount: number;
  hasStarted: boolean;
  hasDone: boolean;
  onHire: () => void;
  onNewTask: () => void;
}

function GettingStarted({ hasAgent, taskCount, hasStarted, hasDone, onHire, onNewTask }: GettingStartedProps) {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const steps = [
    {
      done: hasAgent,
      title: '招募第一位同事',
      text: '从岗位图鉴请一位搭档来，它会带着自己的岗位、权限和工作方式。',
      action: hasAgent ? null : { label: '去招募', onClick: onHire },
    },
    {
      done: taskCount > 0,
      title: '把第一项任务挂上任务板',
      text: '写清想做的事和验收标准；可以指定一位同事，也可以稍后再分配。',
      action: taskCount > 0 ? null : { label: '去安排', onClick: onNewTask },
    },
    {
      done: hasStarted,
      title: '让同事在独立工作树里开工',
      text: '过程中可以看实时野外记录、工具动作和差异；主分支不会被打扰。',
      action: taskCount > 0 && !hasStarted ? { label: '去任务板', to: '/tasks' } : null,
    },
    {
      done: hasDone,
      title: '验收第一份交付',
      text: '对照验收标准看过差异与交付说明后验收通过，修改才会合进主分支。',
      action: hasStarted && !hasDone ? { label: '去验收', to: '/tasks' } : null,
    },
  ];
  if (dismissed || steps.every((step) => step.done)) return null;
  const currentIndex = steps.findIndex((step) => !step.done);

  function dismiss() {
    try {
      window.localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1');
    } catch {
      /* dismissal is optional */
    }
    setDismissed(true);
  }

  return (
    <section className="getting-started reveal reveal-delay-1" aria-labelledby="getting-started-title">
      <div className="getting-started-head">
        <div>
          <div className="eyebrow">START HERE · 新手路线</div>
          <h2 id="getting-started-title">从第一颗种子开始</h2>
        </div>
        <button type="button" className="getting-started-dismiss" aria-label="关闭新手路线" onClick={dismiss}>
          <X size={15} />
        </button>
      </div>
      <ol className="getting-started-steps">
        {steps.map((step, index) => (
          <li key={step.title} className={`${step.done ? 'is-done' : ''} ${index === currentIndex ? 'is-current' : ''}`}>
            <span className="getting-started-mark">
              {step.done ? <CheckCircle2 size={18} /> : String(index + 1).padStart(2, '0')}
            </span>
            <div className="getting-started-copy">
              <strong>{step.title}</strong>
              <p>{step.text}</p>
            </div>
            {step.action && 'to' in step.action && step.action.to ? (
              <Link to={step.action.to} className="getting-started-action">{step.action.label} <ArrowRight size={13} /></Link>
            ) : step.action && 'onClick' in step.action && step.action.onClick ? (
              <button type="button" className="getting-started-action" onClick={step.action.onClick}>{step.action.label} <ArrowRight size={13} /></button>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function Dashboard() {
  useDocumentTitle('栖息地');
  const bootstrap = useBootstrap();
  const { currentProjectId, openDialog } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const usageQuery = useUsageReport(currentProjectId);

  if (!currentProjectId && !bootstrap.isLoading) return <EmptyHabitat />;
  if (bootstrap.isLoading || bundle.isLoading) return <PageSkeleton />;
  if (bootstrap.isError || bundle.isError || !bundle.data || !bootstrap.data) {
    return (
      <div className="page error-page">
        <h1>这片林地暂时联系不上。</h1>
        <p>确认本地服务正在运行，然后刷新页面。</p>
      </div>
    );
  }

  const { project, agents, tasks, activity } = bundle.data;
  const activeAgents = agents.filter((agent) => !agent.retiredAt);
  const retiredCount = agents.length - activeAgents.length;
  const roles = bootstrap.data.roles;
  const today = new Date();
  const inProgress = tasks.filter((t) => t.status === 'in_progress');
  const awaiting = tasks.filter((t) => t.status === 'awaiting_review');
  const done = tasks.filter((t) => t.status === 'done');
  const blocked = tasks.filter((t) => t.status === 'blocked');
  const teamBadges = evaluateBadges(TEAM_BADGES, {
    doneTasks: done.length,
    activeAgents: activeAgents.length,
    totalRuns: usageQuery.data?.totals.runs ?? 0,
    succeededRuns: usageQuery.data?.totals.succeeded ?? 0,
    totalTokens: usageQuery.data?.totals.totalTokens ?? 0,
  });
  const openTasks = tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => taskStatusOrder(a.status) - taskStatusOrder(b.status) || new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const doingParts: string[] = [];
  if (inProgress.length) doingParts.push(`${inProgress.length} 件事正在发生`);
  if (awaiting.length) doingParts.push(`${awaiting.length} 份交付正等你过目`);
  if (doingParts.length === 0) {
    doingParts.push(openTasks.length ? `${openTasks.length} 件事等着开工` : '任务板上还空着');
  }
  const subtitle =
    activeAgents.length === 0
      ? '这片林地刚刚醒来。去图鉴里迎接第一位同事，再把第一项任务挂上任务板。'
      : `${activeAgents.length} 位同事在林地，${doingParts.join('，')}。`;

  return (
    <div className="page dashboard-page">
      <header className="hero reveal">
        <ContourBackdrop />
        <div className="hero-copy">
          <div className="eyebrow hero-eyebrow">
            <span>{formatDate(today.toISOString())}</span>
            <i />
            <span>{project.isDemo ? '示例栖息地' : '我的栖息地'}</span>
          </div>
          <h1 className="hero-title">
            <span className="hero-greeting">{greeting(today)}</span>
            <span className="hero-tagline">让好想法，慢慢长成。</span>
          </h1>
          <p className="hero-sub">
            <strong>{project.name}</strong>的林地，{subtitle}
          </p>
          <div className="button-row hero-actions">
            <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'new-task' })}>
              <ClipboardPlus size={17} strokeWidth={1.8} /> 安排一项新任务
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => openDialog({ type: 'hire' })}>
              <UserPlus size={17} strokeWidth={1.8} /> 招募一位同事
            </button>
          </div>
        </div>
        <aside className="hero-note" aria-label="栖息地档案">
          <span className="hero-note-tape tape-one" aria-hidden="true" />
          <span className="hero-note-tape tape-two" aria-hidden="true" />
          <div className="hero-note-stamp">
            <FieldStamp size={246} />
          </div>
          <div className="hero-note-info">
            <span className="eyebrow">FIELD STATION · 档案</span>
            <strong>{project.name}</strong>
            <code title={project.repoPath}>{project.repoPath}</code>
            <span className="hero-note-branch">基础分支 · {project.baseBranch}</span>
          </div>
        </aside>
      </header>

      <section className="stats-ribbon reveal reveal-delay-1" aria-label="林地概况">
        <div className="stat-cell">
          <span className="stat-label"><SproutMark size={16} /> 在岗同事</span>
          <span className="stat-value">{String(activeAgents.length).padStart(2, '0')}</span>
          <span className="stat-note">各有各的天性</span>
        </div>
        <div className="stat-cell stat-moss">
          <span className="stat-label"><span className="stat-dot" /> 进行中</span>
          <span className="stat-value">{String(inProgress.length).padStart(2, '0')}</span>
          <span className="stat-note">{inProgress.length ? '林地里正热闹' : '此时很安静'}</span>
        </div>
        <div className="stat-cell stat-amber">
          <span className="stat-label"><span className="stat-dot" /> 待你过目</span>
          <span className="stat-value">{String(awaiting.length).padStart(2, '0')}</span>
          <span className="stat-note">{awaiting.length ? '交付物在等验收' : '没有积压的交付'}</span>
        </div>
        <div className="stat-cell stat-ink">
          <span className="stat-label"><BadgeCheck size={16} strokeWidth={1.7} /> 已验收</span>
          <span className="stat-value">{String(done.length).padStart(2, '0')}</span>
          <span className="stat-note">{done.length ? '落进了主分支' : '第一枚果子还没熟'}</span>
        </div>
      </section>

      <GettingStarted
        hasAgent={activeAgents.length > 0}
        taskCount={tasks.length}
        hasStarted={tasks.some((task) => ['in_progress', 'awaiting_review', 'done', 'blocked'].includes(task.status))}
        hasDone={done.length > 0}
        onHire={() => openDialog({ type: 'hire' })}
        onNewTask={() => openDialog({ type: 'new-task' })}
      />

      <section className="section roster-section reveal reveal-delay-2">
        <div className="section-head">
          <div>
            <div className="eyebrow">THE WOODLAND</div>
            <h2 className="section-title">林地里的同事</h2>
            <p className="section-sub">每位同事都有自己的天性、岗位和正在忙的事。{retiredCount > 0 ? `另有 ${retiredCount} 位已离职同事，档案与历史仍保留。` : ''}</p>
          </div>
          <Link to="/roles" className="text-link">
            去岗位图鉴看看 <ArrowRight size={16} />
          </Link>
        </div>
        {activeAgents.length === 0 ? (
          <div className="roster-empty">
            <RecruitCard onClick={() => openDialog({ type: 'hire' })} />
            <div className="roster-empty-note">
              <FieldStamp size={122} />
              <p>建议先迎接一只<strong>河狸</strong>。它适合把一件具体的事情，变成可以验收的改动。</p>
            </div>
          </div>
        ) : (
          <div className="roster-grid">
            {activeAgents.map((agent) => {
              const role = roleForAgent(agent, roles);
              if (!role) return null;
              return <AgentCard key={agent.id} agent={agent} role={role} tasks={tasks} />;
            })}
            <RecruitCard onClick={() => openDialog({ type: 'hire' })} />
          </div>
        )}
      </section>

      <section className="section badge-section reveal reveal-delay-2">
        <div className="section-head">
          <div>
            <div className="eyebrow">FIELD HONORS · 林地徽章</div>
            <h2 className="section-title">时间会给认真留下印章</h2>
            <p className="section-sub">每枚徽章都来自真实的验收、运行和用量记录；还没点亮的是下一段路。</p>
          </div>
          <span className="badge-section-count">{teamBadges.filter((badge) => badge.earned).length} / {teamBadges.length} 已获得</span>
        </div>
        <BadgeWall badges={teamBadges} />
      </section>

      <div className="dashboard-lower reveal reveal-delay-3">
        <section className="glance-panel">
          <div className="section-head section-head-tight">
            <div>
              <div className="eyebrow">ON THE BOARD</div>
              <h2 className="section-title section-title-small">此刻的任务</h2>
            </div>
            <Link to="/tasks" className="text-link">
              整个任务板 <ArrowRight size={15} />
            </Link>
          </div>
          {openTasks.length === 0 ? (
            <div className="quiet-empty quiet-empty-large">
              <Leaf size={25} strokeWidth={1.4} />
              <p>{tasks.length === 0 ? '任务板上还没有便签。' : '手头的任务都验收完了，林地可以歇一会儿。'}</p>
              <button type="button" className="text-button" onClick={() => openDialog({ type: 'new-task' })}>
                安排下一件事 <ArrowRight size={14} />
              </button>
            </div>
          ) : (
            <div className="task-rows">
              {openTasks.slice(0, 5).map((task) => {
                const agent = agents.find((a) => a.id === task.assigneeAgentId);
                return (
                  <TaskRow key={task.id} task={task} assignee={agent} role={roleForAgent(agent, roles) ?? undefined} />
                );
              })}
              {openTasks.length > 5 ? (
                <Link to="/tasks" className="more-link">
                  还有 {openTasks.length - 5} 项在任务板上 <ArrowRight size={14} />
                </Link>
              ) : null}
            </div>
          )}
          {blocked.length > 0 ? (
            <Link to="/tasks" className="dashboard-warning">
              <CloudOff size={15} /> {blocked.length} 项任务卡住了，去看看它们需要什么。
            </Link>
          ) : null}
        </section>

        <section className="activity-panel">
          <div className="section-head section-head-tight">
            <div>
              <div className="eyebrow">FIELD JOURNAL</div>
              <h2 className="section-title section-title-small">林地日志</h2>
            </div>
            <span className="section-side-note">最近的动静</span>
          </div>
          <ActivityFeed items={activity} agents={agents} roles={roles} />
        </section>
      </div>
      <footer className="dashboard-foot">
        <span>WOODLAND · FIELD NOTES FROM A LOCAL GROVE</span>
        <span>把 Agent 当同事，而不是终端。</span>
      </footer>
    </div>
  );
}
