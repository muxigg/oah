import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, CalendarClock, ChevronDown, ClipboardPlus, Feather, Inbox, Leaf, ScrollText, Search, Sprout } from 'lucide-react';
import type { TaskSummary } from '../../shared/types';
import { useBootstrap, useDocumentTitle, useProjectBundle } from '../data';
import { useUi } from '../ui-context';
import { roleForAgent } from '../lib/agents';
import { TaskCard } from '../components/TaskCard';
import { FieldStamp } from '../components/FieldStamp';
import { SchedulingPanel } from '../components/SchedulingPanel';
import { GroupTabs } from '../components/GroupTabs';

const PRIORITY_WEIGHT: Record<string, number> = { high: 0, normal: 1, low: 2 };
const COLUMN_PREVIEW_LIMIT = 3;
const PRIORITY_FILTERS = [
  { value: 'all', label: '全部急缓' },
  { value: 'high', label: '要紧' },
  { value: 'normal', label: '寻常' },
  { value: 'low', label: '从容' },
];

interface ColumnDef {
  id: string;
  number: string;
  title: string;
  caption: string;
  empty: string;
  icon: typeof Sprout;
  accepts: (task: TaskSummary) => boolean;
  order?: (a: TaskSummary, b: TaskSummary) => number;
}

const COLUMNS: ColumnDef[] = [
  {
    id: 'todo',
    number: '01',
    title: '待办',
    caption: '还没动身的事，先在这里排队。',
    empty: '空的。挂一件想做的事上来吧。',
    icon: Feather,
    accepts: (t) => t.status === 'todo' || t.status === 'blocked',
  },
  {
    id: 'in_progress',
    number: '02',
    title: '进行中',
    caption: '有同事正在自己的树洞里忙活。',
    empty: '此刻没有谁在忙。把待办里的事交给一位同事吧。',
    icon: Sprout,
    accepts: (t) => t.status === 'in_progress',
  },
  {
    id: 'awaiting_review',
    number: '03',
    title: '待验收',
    caption: '交付物已经交回，轮到你过目。',
    empty: '没有等待验收的交付。',
    icon: ScrollText,
    accepts: (t) => t.status === 'awaiting_review',
  },
  {
    id: 'done',
    number: '04',
    title: '已完成',
    caption: '被认真验收过的果子，落袋为安。',
    empty: '第一项完成的任务，会在这里留下一枚印章。',
    icon: Leaf,
    accepts: (t) => t.status === 'done',
    order: (a, b) => new Date(b.completedAt || b.updatedAt).getTime() - new Date(a.completedAt || a.updatedAt).getTime(),
  },
];

function BoardSkeleton() {
  return (
    <div className="page tasks-page" aria-busy="true">
      <div className="skeleton skeleton-title w-55" />
      <div className="skeleton skeleton-line w-40" />
      <div className="board-skeleton">
        {[0, 1, 2, 3].map((i) => (
          <div className="skeleton skeleton-column" key={i} />
        ))}
      </div>
    </div>
  );
}

export default function TaskBoard() {
  useDocumentTitle('任务板');
  const bootstrap = useBootstrap();
  const { currentProjectId, openDialog } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const assigneeFilter = searchParams.get('assignee') ?? 'all';
  const priorityFilter = searchParams.get('priority') ?? 'all';
  const [expandedColumns, setExpandedColumns] = useState<Record<string, boolean>>({});
  const [showScheduling, setShowScheduling] = useState(searchParams.get('schedule') === '1');

  if (!currentProjectId && !bootstrap.isLoading) {
    return (
      <div className="page simple-empty">
        <FieldStamp size={190} />
        <h1>还没有可以挂任务的地方。</h1>
        <p>先连接一个 Git 仓库，再回来安排工作。</p>
        <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'add-project' })}>
          连接一个 Git 仓库
        </button>
      </div>
    );
  }
  if (bootstrap.isLoading || bundle.isLoading) return <BoardSkeleton />;
  if (bundle.isError || !bundle.data || !bootstrap.data) {
    return (
      <div className="page error-page">
        <h1>任务板暂时没有回应。</h1>
        <p>确认本地服务正在运行，然后刷新页面。</p>
      </div>
    );
  }

  const { project, agents, tasks, archivedTasks } = bundle.data;
  const roles = bootstrap.data.roles;
  const assigneeOf = (task: TaskSummary) => agents.find((a) => a.id === task.assigneeAgentId);
  const normalizedQuery = query.trim().toLowerCase();
  const hasFilters = Boolean(normalizedQuery) || assigneeFilter !== 'all' || priorityFilter !== 'all';
  const filteredTasks = tasks.filter((task) => {
    if (assigneeFilter === 'unassigned' && task.assigneeAgentId) return false;
    if (assigneeFilter !== 'all' && assigneeFilter !== 'unassigned' && task.assigneeAgentId !== assigneeFilter) return false;
    if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
    if (!normalizedQuery) return true;
    return [task.code, task.title, task.brief, task.acceptance, assigneeOf(task)?.name ?? '']
      .join('\n')
      .toLowerCase()
      .includes(normalizedQuery);
  });

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'all') next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  }

  return (
    <div className="page tasks-page">
      <GroupTabs />
      <header className="board-header reveal">
        <div>
          <div className="eyebrow">TASK BOARD · {project.isDemo ? '示例栖息地' : '我的栖息地'}</div>
          <h1 className="page-title">
            把要做的事，<br />
            <em>挂在看得见的地方。</em>
          </h1>
          <p className="page-lede">
            「{project.name}」的任务都在这里。点开任意一项，可以查看它的独立工作区、交付物、工作记录，还有验收按钮。
          </p>
        </div>
        <div className="board-header-actions">
          <Link to="/archive" className="btn btn-quiet">归档架</Link>
          <div className="board-total">
            <span>在途</span>
            <strong>{String(tasks.filter((t) => t.status !== 'done').length).padStart(2, '0')}</strong>
            <small>件任务</small>
          </div>
          <button type="button" className={`btn btn-quiet board-scheduling-button ${showScheduling ? 'is-active' : ''}`} aria-expanded={showScheduling} onClick={() => setShowScheduling((value) => !value)}>
            <CalendarClock size={17} /> 调度与计划
          </button>
          <button type="button" className="btn btn-primary btn-large" onClick={() => openDialog({ type: 'new-task' })}>
            <ClipboardPlus size={19} strokeWidth={1.8} /> 安排新任务
          </button>
        </div>
      </header>

      {showScheduling ? <SchedulingPanel projectId={project.id} agents={agents} onClose={() => setShowScheduling(false)} /> : null}

      <div className="board-filters reveal reveal-delay-1">
        <label className="board-search">
          <Search size={15} />
          <input
            value={query}
            onChange={(event) => setFilter('q', event.target.value)}
            placeholder="搜索标题、编号、说明或负责人…"
            aria-label="搜索任务"
          />
        </label>
        <select className="board-filter-select" aria-label="按负责人筛选" value={assigneeFilter} onChange={(event) => setFilter('assignee', event.target.value)}>
          <option value="all">全部负责人</option>
          <option value="unassigned">未指派</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>{agent.name}{agent.retiredAt ? '（已离职）' : ''}</option>
          ))}
        </select>
        <div className="board-priority-filter" role="group" aria-label="按急缓筛选">
          {PRIORITY_FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={priorityFilter === option.value ? 'is-selected' : ''}
              aria-pressed={priorityFilter === option.value}
              onClick={() => setFilter('priority', option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        {hasFilters ? (
          <button type="button" className="text-button board-clear-filter" onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}>
            清除筛选
          </button>
        ) : null}
        <span className="board-filter-count">{hasFilters ? `显示 ${filteredTasks.length} / ${tasks.length} 项` : `${tasks.length} 项任务`}</span>
      </div>

      {hasFilters && filteredTasks.length === 0 ? (
        <div className="board-filter-empty paper-sheet">
          <Search size={26} strokeWidth={1.4} />
          <h2>没有符合条件的任务</h2>
          <p>换一个更短的关键词，或者把负责人、急缓筛选放宽一些。</p>
          <button type="button" className="btn btn-quiet" onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}>清除全部筛选</button>
        </div>
      ) : (
      <div className="board-columns reveal reveal-delay-1">
        {COLUMNS.map((column) => {
          const Icon = column.icon;
          const columnTasks = filteredTasks
            .filter(column.accepts)
            .sort(
              column.order ||
                ((a, b) =>
                  (PRIORITY_WEIGHT[a.priority] ?? 1) - (PRIORITY_WEIGHT[b.priority] ?? 1) ||
                  new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
            );
          const expanded = Boolean(expandedColumns[column.id]);
          const hiddenCount = Math.max(0, columnTasks.length - COLUMN_PREVIEW_LIMIT);
          const items = expanded ? columnTasks : columnTasks.slice(0, COLUMN_PREVIEW_LIMIT);
          return (
            <section key={column.id} className={`board-column board-column-${column.id}`} aria-labelledby={`column-${column.id}`}>
              <header className="board-column-head">
                <div className="board-column-top">
                  <span className="board-column-number">{column.number}</span>
                  <span className="board-column-icon">
                    <Icon size={17} strokeWidth={1.7} />
                  </span>
                  <h2 id={`column-${column.id}`}>{column.title}</h2>
                  <span className="board-column-count">{columnTasks.length}</span>
                </div>
                <p>{column.caption}</p>
              </header>
              <div className="board-column-body">
                {items.length === 0 ? (
                  <div className="board-empty">
                    <span className="board-empty-mark">
                      <Inbox size={22} strokeWidth={1.4} />
                    </span>
                    <p>{hasFilters ? '这一列没有符合条件的任务。' : column.empty}</p>
                    {column.id === 'todo' ? (
                      <button type="button" className="text-button" onClick={() => openDialog({ type: 'new-task' })}>
                        放下第一件想做的事 <ArrowRight size={14} />
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <>
                    {items.map((task) => {
                      const agent = assigneeOf(task);
                      return (
                        <TaskCard
                          key={task.id}
                          task={task}
                          assignee={agent}
                          role={roleForAgent(agent, roles) ?? undefined}
                          allTasks={[...tasks, ...archivedTasks]}
                        />
                      );
                    })}
                    {hiddenCount > 0 ? (
                      <div className="board-column-more">
                        <button
                          type="button"
                          className="board-column-toggle"
                          aria-expanded={expanded}
                          onClick={() => setExpandedColumns((current) => ({ ...current, [column.id]: !expanded }))}
                        >
                          {expanded ? '收起，只看最近三项' : `展开其余 ${hiddenCount} 项`}
                          <ChevronDown size={14} className={expanded ? 'chevron-open' : ''} />
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>
      )}
      <div className="board-footnote">
        <Leaf size={15} strokeWidth={1.6} />
        <span>每项任务开工时都会得到自己的 Git 工作树。验收通过后，改动才会合入 {project.baseBranch} 分支。</span>
        <Link to="/roles" className="text-link">
          看看谁适合做什么 <ArrowRight size={14} />
        </Link>
      </div>
    </div>
  );
}
