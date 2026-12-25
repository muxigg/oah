import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronRight, FileCheck2, Inbox } from 'lucide-react';
import type { TaskSummary } from '../../shared/types';
import { useBootstrap, useDocumentTitle, useGroupChat, useProjectBundle } from '../data';
import { useUi } from '../ui-context';
import { roleForAgent } from '../lib/agents';
import { formatDateTime, timeAgo } from '../lib/format';
import { GroupTabs } from '../components/GroupTabs';
import { FieldStamp } from '../components/FieldStamp';

function summaryExcerpt(task: TaskSummary): string {
  const summary = task.latestRun?.summary?.replace(/\s+/g, ' ').trim();
  if (!summary) return '这一轮没有留下文字交付说明，打开任务查看差异与工作记录。';
  return summary.length > 180 ? `${summary.slice(0, 179)}…` : summary;
}

export default function DeliveriesPage() {
  useDocumentTitle('交付');
  const bootstrap = useBootstrap();
  const { currentProjectId, openDialog } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const chat = useGroupChat(currentProjectId);

  if (!currentProjectId && !bootstrap.isLoading) {
    return (
      <div className="page simple-empty">
        <FieldStamp size={180} />
        <h1>还没有可以验收的交付。</h1>
        <p>先连接一个本地项目，它就是一个群。</p>
        <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'add-project' })}>连接一个 Git 仓库</button>
      </div>
    );
  }
  if (bootstrap.isLoading || bundle.isLoading) {
    return (
      <div className="page deliveries-page" aria-busy="true">
        <div className="skeleton skeleton-title w-45" />
        <div className="skeleton skeleton-line w-55" />
        <div className="skeleton skeleton-panel" style={{ marginTop: 24, minHeight: 260 }} />
      </div>
    );
  }
  if (bundle.isError || !bundle.data || !bootstrap.data) {
    return <div className="page error-page"><h1>交付页暂时没有回应。</h1><p>确认本地服务正在运行，然后再试一次。</p></div>;
  }

  const { project, agents, tasks, archivedTasks } = bundle.data;
  const roles = bootstrap.data.roles;
  const deliveries = chat.data?.workOrders.filter(order => order.status === 'delivered') ?? [];
  const internal = tasks.filter(t => t.workOrderId && t.status === 'awaiting_review');
  const awaiting = tasks.filter((task) => task.status === 'awaiting_review' && !task.workOrderId).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  const count = deliveries.length + awaiting.length;
  const done = [...tasks, ...archivedTasks]
    .filter((task) => task.status === 'done')
    .sort((a, b) => new Date(b.completedAt || b.updatedAt).getTime() - new Date(a.completedAt || a.updatedAt).getTime())
    .slice(0, 12);
  const ownerOf = (task: TaskSummary) => agents.find((agent) => agent.id === task.assigneeAgentId) ?? null;

  return (
    <div className="page deliveries-page">
      <GroupTabs />
      <header className="deliveries-header reveal">
        <div>
          <div className="eyebrow">DELIVERABLES · 群的交付</div>
          <h1 className="page-title">把交付物，<br /><em>一件件接回来。</em></h1>
          <p className="page-lede">群委托由协调者内审并汇总。你确认最终交付后，改动才会合入基础分支。</p>
        </div>
        <div className="deliveries-total">
          <span>待你验收</span>
          <strong>{String(count).padStart(2, '0')}</strong>
          <small>份交付</small>
        </div>
      </header>

      <section className="paper-sheet delivery-panel reveal reveal-delay-1">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">AWAITING REVIEW</div>
            <h2>等你过目的交付</h2>
          </div>
          <span className="usage-section-note">共 {count} 份</span>
        </div>
        {deliveries.map(order => (
          <Link key={order.id} className="delivery-card is-awaiting group-final-link" to={`/group#message-${order.deliveryMessageId}`}>
            <span className="delivery-badge is-awaiting"><FileCheck2 size={12} /> 最终交付 · {order.leadAgentName}</span>
            <h3>{order.title}</h3>
            <p>{order.taskIds.length} 项子任务 · 查看交付并验收 <ChevronRight size={13} /></p>
          </Link>
        ))}
        {internal.length > 0 && <div className="group-internal">
          <strong>协调者内审 · {internal.length}</strong>
          {internal.map(task => <Link key={task.id} to={`/tasks/${task.id}`}>{task.code}　{task.title}</Link>)}
        </div>}
        {count === 0 ? (
          <div className="deliveries-empty">
            <span className="deliveries-empty-icon"><Inbox size={23} strokeWidth={1.5} /></span>
            <p>暂时没有等你验收的交付。大雁和同事交回结果后，会出现在这里。</p>
            <Link to="/group" className="text-link">回到群聊 <ChevronRight size={13} /></Link>
          </div>
        ) : (
          <div className="delivery-card-list">
            {awaiting.map((task) => {
              const owner = ownerOf(task);
              const role = owner ? roleForAgent(owner, roles) : null;
              return (
                <article key={task.id} className="delivery-card is-awaiting">
                  <div className="delivery-card-top">
                    <span className="delivery-code">{task.code}</span>
                    <span className="delivery-badge is-awaiting"><FileCheck2 size={12} /> 待验收</span>
                    <time dateTime={task.updatedAt}>{task.latestRun?.endedAt ? timeAgo(task.latestRun.endedAt) : timeAgo(task.updatedAt)}</time>
                  </div>
                  <h3>{task.title}</h3>
                  <p>{summaryExcerpt(task)}</p>
                  <div className="delivery-card-foot">
                    <span>{owner ? `${owner.name}${role ? ` · ${role.title}` : ''}` : '未指派同事'}</span>
                    <Link to={`/tasks/${task.id}`} className="btn btn-primary delivery-review-button">查看差异并验收 <ChevronRight size={14} /></Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="paper-sheet delivery-panel delivery-done-panel reveal reveal-delay-2">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">SETTLED · 已经落袋</div>
            <h2>最近验收过的成果</h2>
          </div>
          <span className="usage-section-note">最近 {done.length} 项</span>
        </div>
        {done.length === 0 ? (
          <p className="muted-note">还没有验收完成的交付。第一份被认真验收的成果，会出现在这里。</p>
        ) : (
          <div className="delivery-done-list">
            {done.map((task) => (
              <Link key={task.id} to={`/tasks/${task.id}`} className="delivery-done-row">
                <span className="delivery-done-mark"><CheckCircle2 size={16} /></span>
                <span className="delivery-done-copy">
                  <strong>{task.code} · {task.title}</strong>
                  <small>{task.completedAt ? formatDateTime(task.completedAt) : '已验收'}{task.latestRun?.summary ? ` · ${summaryExcerpt(task).slice(0, 64)}` : ''}</small>
                </span>
                <ChevronRight size={15} />
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
