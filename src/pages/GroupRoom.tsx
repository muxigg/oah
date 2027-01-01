import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, AtSign, ClipboardPlus, LoaderCircle, Send, ShieldCheck, Sparkles, UserPlus, X } from 'lucide-react';
import type { Agent, ConfirmationRequest, GroupMessage, PlanDraft, Task, WorkOrder } from '../../shared/types';
import { SANDBOX_OPTIONS, TOOL_GROUP_OPTIONS } from '../../shared/policy';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle, useGroupChat, useProjectBundle, useScheduling, useUsageReport } from '../data';
import { useUi } from '../ui-context';
import { roleForAgent } from '../lib/agents';
import { formatCost, formatDate, runtimeModelLabel, timeAgo } from '../lib/format';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { FieldStamp } from '../components/FieldStamp';
import { GroupPlan } from '../components/GroupPlan';
import { Prose } from '../components/Prose';
import { GroupTabs } from '../components/GroupTabs';

const TASK_STATUS: Record<string, string> = {
  todo: '待办',
  in_progress: '进行中',
  awaiting_review: '待验收',
  done: '已完成',
  blocked: '卡住',
};

function executionTools(tools: string[]): string {
  const labels = TOOL_GROUP_OPTIONS.filter((option) => tools.includes(option.value)).map((option) => option.label);
  return labels.length ? labels.join('、') : '无工具';
}

interface SendMessageResult {
  message: GroupMessage;
  routedTo: 'coordinator' | 'agent' | 'confirmation' | 'plan';
  task?: Task;
  confirmation?: ConfirmationRequest;
}

function chatDayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return '今天';
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  return formatDate(iso);
}

function compactTokens(value: number | null | undefined): string {
  const count = value ?? 0;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1)}m`;
  if (count >= 1000) return `${(count / 1000).toFixed(count >= 100_000 ? 0 : 1)}k`;
  return String(count);
}

export default function GroupRoom() {
  useDocumentTitle('群聊');
  const bootstrap = useBootstrap();
  const { currentProjectId, openDialog, toast } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const chat = useGroupChat(currentProjectId);
  const scheduling = useScheduling(currentProjectId);
  const usage = useUsageReport(currentProjectId);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [planOnly, setPlanOnly] = useState(false);
  const [replyId, setReplyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const { hash } = useLocation();

  const agents = bundle.data?.agents ?? [];
  const activeAgents = agents.filter((agent) => !agent.retiredAt);
  const roles = bootstrap.data?.roles ?? [];
  const coordinator = activeAgents.find((agent) => roleForAgent(agent, roles)?.species === 'goose') ?? null;
  const coordinatorRole = coordinator ? roleForAgent(coordinator, roles) : null;
  const pending = useMemo(() => (chat.data?.confirmations ?? []).filter((item) => item.status === 'pending'), [chat.data?.confirmations]);

  const pendingPlans = (scheduling.data?.planDrafts ?? []).filter((draft) => draft.status === 'pending');
  const awaitingTasks = (bundle.data?.tasks ?? []).filter(task => task.status === 'awaiting_review' && !task.workOrderId);
  const internal = (bundle.data?.tasks ?? []).filter(task => task.status === 'awaiting_review' && task.workOrderId);
  const deliveries = (chat.data?.workOrders ?? []).filter(order => order.status === 'delivered');
  const allTasks = [...(bundle.data?.tasks ?? []), ...(bundle.data?.archivedTasks ?? [])];
  const liveTasks = bundle.data?.tasks ?? [];
  const taskCounts = {
    todo: liveTasks.filter((task) => task.status === 'todo').length,
    in_progress: liveTasks.filter((task) => task.status === 'in_progress').length,
    awaiting_review: liveTasks.filter((task) => task.status === 'awaiting_review').length,
    done: liveTasks.filter((task) => task.status === 'done').length,
  };
  const focusTasks = liveTasks
    .filter((task) => task.status === 'in_progress' || task.status === 'todo')
    .sort((a, b) => (a.status === 'in_progress' ? 0 : 1) - (b.status === 'in_progress' ? 0 : 1) || a.code.localeCompare(b.code))
    .slice(0, 3);
  const activeOrders = (chat.data?.workOrders ?? []).filter((order) => order.status === 'active' || order.status === 'rework');
  const pendingActionCount = pending.length + pendingPlans.length + awaitingTasks.length + deliveries.length;
  const thisMonth = usage.data?.thisMonth;

  useEffect(() => {
    setReplyId(null);
    setDraft('');
    setPlanOnly(false);
  }, [currentProjectId]);

  useEffect(() => {
    if (replyId && !pending.some(item => item.id === replyId)) {
      // Never silently send a stale confirmation as a new work request.
      setReplyId(null);
      setDraft('');
    }
  }, [pending, replyId]);

  useEffect(() => {
    const target = hash && document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView({block:'center'});
    else if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [hash, chat.data?.messages.length, pendingPlans.length, currentProjectId]);

  const replyTarget = replyId ? pending.find((item) => item.id === replyId) ?? null : null;
  const mentionMatch = draft.match(/(?:^|\s)@([^\s@]*)$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates = mentionQuery !== null
    ? activeAgents.filter((agent) => agent.name.toLowerCase().includes(mentionQuery)).slice(0, 8)
    : [];

  if (!currentProjectId && !bootstrap.isLoading) {
    return (
      <div className="page simple-empty">
        <FieldStamp size={180} />
        <h1>还没有可以聊天的群。</h1>
        <p>先连接一个本地项目，它就是你的第一个群。</p>
        <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'add-project' })}>连接一个 Git 仓库</button>
      </div>
    );
  }
  if (chat.isLoading || bundle.isLoading || bootstrap.isLoading) {
    return (
      <div className="page group-room-page" aria-busy="true">
        <div className="skeleton skeleton-title w-45" />
        <div className="skeleton skeleton-line w-55" />
        <div className="skeleton skeleton-panel" style={{ marginTop: 24, minHeight: 360 }} />
      </div>
    );
  }
  if (chat.isError || !chat.data || bundle.isError || !bundle.data) {
    return (
      <div className="page error-page">
        <h1>群聊暂时没有回应。</h1>
        <p>确认本地服务正在运行，然后再试一次。</p>
        <button type="button" className="btn btn-quiet" onClick={() => void chat.refetch()}>重新连接</button>
      </div>
    );
  }

  const { project } = bundle.data;
  const messages = chat.data.messages;
  const messageById = new Map(messages.map(m => [m.id,m]));
  const planById = new Map(pendingPlans.map(plan => [plan.id,plan]));
  const linkedPlans = new Set(messages.map(m => m.draftId));
  const pendingById = new Map(chat.data.confirmations.map((item) => [item.id, item]));
  const workOrderById = new Map(chat.data.workOrders.map((item) => [item.id, item]));
  const taskById = new Map(allTasks.map((task) => [task.id, task]));
  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  const hasMention = activeAgents.some((agent) => draft.includes(`@${agent.name}`));

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['group-chat', currentProjectId] }),
      queryClient.invalidateQueries({ queryKey: ['project', currentProjectId] }),
      queryClient.invalidateQueries({ queryKey: ['bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['scheduling', currentProjectId] }),
    ]);
  }

  async function send(text: string, quickConfirmationId?: string) {
    const body = text.trim();
    if (!body || busy) return;
    const mentions = quickConfirmationId ? [] : activeAgents.filter((agent) => body.includes(`@${agent.name}`)).map((agent) => agent.id);
    const targetConfirmationId = quickConfirmationId ?? (mentions.length === 0 ? replyTarget?.id : undefined);
    const requirePlan = planOnly && !targetConfirmationId && !mentions.length;
    const key = JSON.stringify([project.id,body,mentions,targetConfirmationId,requirePlan]);
    if (request.current?.key !== key) request.current = {key, id:crypto.randomUUID()};
    setBusy(true);
    try {
      const result = await api<SendMessageResult>('POST', `/api/projects/${project.id}/messages`, {
        body,
        mentions,
        replyToConfirmationId: targetConfirmationId ?? undefined,
        requestId: request.current.id,
        planOnly: requirePlan,
      });
      request.current = null;
      if (!quickConfirmationId) {
        setPlanOnly(false);
        setDraft('');
        setReplyId(null);
      }
      await refresh();
      if (result.task) {
        const owner = agents.find((agent) => agent.id === result.task?.assigneeAgentId);
        toast(`已派发给 ${owner?.name ?? '同事'}：${result.task.title}`, 'success');
      } else if (result.routedTo === 'confirmation') {
        toast('回答已记录，等同事继续处理。', 'success');
      }
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function act(path: string, body: object, success: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api('POST',path,body);
      await refresh();
      toast(success,'success');
    } catch (error) {
      toast(errorMessage(error),'error');
    } finally {
      setBusy(false);
    }
  }

  function decide(plan: PlanDraft, approve: boolean) {
    if (approve && plan.adoption && !window.confirm(`保留 ${plan.adoption.map(t=>t.code).join('、')} 的实际内容并交由协调者接管？系统将继续内审和调度，不会创建重复任务。`)) return;
    void act(`/api/plan-drafts/${plan.id}/${approve ? 'approve' : 'dismiss'}`,
      approve ? {adopt: plan.adoption} : {}, !approve ? '已忽略计划。' : plan.adoption ? '已接管已有任务。' : '计划已启用。');
  }

  async function confirmDelivery(orderId: string, messageId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api('POST', `/api/work-orders/${orderId}/accept`, {messageId});
      await refresh();
      toast('最终交付已确认验收。', 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function returnDelivery(orderId: string, messageId: string) {
    if (busy) return;
    const feedback = window.prompt('请写下哪些地方需要返工（会发给大雁安排修复）：', '');
    if (feedback === null) return;
    if (!feedback.trim()) {
      toast('请写明需要返工的内容。', 'error');
      return;
    }
    setBusy(true);
    try {
      await api('POST', `/api/work-orders/${orderId}/return`, { feedback, messageId });
      await refresh();
      toast('已退回返工，大雁会安排修复。', 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  function insertMention(agent: Agent) {
    setDraft((current) => current.replace(/@([^\s@]*)$/, '') + `@${agent.name} `);
    setReplyId(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  function beginMention() {
    setDraft((current) => `${current}${current && !/\s$/.test(current) ? ' ' : ''}@`);
    setReplyId(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  function inviteMember() {
    openDialog({ type: 'hire', invite: true });
  }

  function startReply(confirmation: ConfirmationRequest) {
    setReplyId(confirmation.id);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(draft);
  }

  function MessageBody({ message }: { message: GroupMessage }) {
    if (message.kind === 'delivery') {
      const order = message.workOrderId ? workOrderById.get(message.workOrderId) : null;
      if (order) return <WorkOrderDeliveryCard order={order} message={message} />;
    }
    if (message.kind === 'confirmation') {
      const confirmation = message.confirmationId ? pendingById.get(message.confirmationId) : null;
      if (!confirmation) return null;
      return <ConfirmationCard confirmation={confirmation} message={message} />;
    }
    const plan = message.draftId && planById.get(message.draftId);
    if (plan && message.authorType === 'agent') return <GroupPlan plan={plan} tasks={allTasks} agents={agents} busy={busy} decide={decide} />;
    const original = message.replyToMessageId && messageById.get(message.replyToMessageId);
    const authorRole = message.authorAgentId ? agents.find((agent) => agent.id === message.authorAgentId) : null;
    const authorRoleMeta = authorRole ? roleForAgent(authorRole, roles) : null;
    const linkedTask = message.kind === 'task_update' && message.taskId ? taskById.get(message.taskId) : null;
    const execution = message.executionSnapshot;
    const executionRuntime = execution ? bootstrap.data?.runtimes.find((item) => item.id === execution.profile.adapterId) : undefined;
    const executionModel = runtimeModelLabel(executionRuntime, execution?.profile.effectiveModel);
    return (
      <div id={`message-${message.id}`} className={`group-message ${message.authorType === 'keeper' ? 'from-keeper' : message.authorType === 'agent' ? 'from-agent' : 'from-system'} ${message.kind === 'task' ? 'is-task' : ''} ${message.kind === 'task_update' ? 'is-task-update' : ''}`}>
        {message.authorType === 'agent' && authorRoleMeta ? (
          <AnimalPortrait species={authorRoleMeta.species} size={32} decorative />
        ) : (
          <span className="group-message-mark">{message.authorType === 'keeper' ? '你' : '·'}</span>
        )}
        <div className="group-message-copy">
          <div className="group-message-meta">
            <strong>{message.authorName}</strong>
            {message.authorRoleTitle ? <span>{message.authorRoleTitle}</span> : null}
            <time dateTime={message.createdAt}>{timeAgo(message.createdAt)}</time>
          </div>
          <div className="group-message-bubble">
            {original && <button type="button" className="group-quote" onClick={() => document.getElementById('message-' + original.id)?.scrollIntoView({block:'center'})}>
              {original.authorName} · {original.body.slice(0,80)}</button>}
            {message.planOnly && <small>先看计划 · </small>}<span>{message.body}</span>
          </div>
          {execution ? (
            <div className="group-message-execution" title={execution.permissions.adapterPolicy}>
              <ShieldCheck size={11} />
              <span>{execution.profile.id ? `${execution.profile.name || '未命名配置'}${execution.profile.revision ? ` · v${execution.profile.revision}` : ''}` : '未绑定 Agent 配置'}</span>
              <span>{executionRuntime?.label || execution.profile.adapterId}{executionModel ? ` · ${executionModel}` : ''}</span>
              <span>{executionTools(execution.permissions.allowedTools)} · {SANDBOX_OPTIONS.find((option) => option.value === execution.permissions.sandboxMode)?.label || execution.permissions.sandboxMode}</span>
            </div>
          ) : null}
          {message.kind === 'task' && message.taskId ? <TaskCardInline taskId={message.taskId} /> : null}
          {linkedTask ? <Link to={`/tasks/${linkedTask.id}`} className="group-message-task-link">查看 {linkedTask.code} 任务 →</Link> : null}
        </div>
      </div>
    );
  }

  function TaskCardInline({ taskId }: { taskId: string }) {
    const task = taskById.get(taskId);
    if (!task) return <span className="group-task-missing">任务已经归档或不存在。</span>;
    const owner = task.assigneeAgentId ? agentById.get(task.assigneeAgentId) : null;
    return (
      <Link to={`/tasks/${task.id}`} className="group-task-card">
        <span className="group-task-code">{task.code}</span>
        <span className="group-task-main"><strong>{task.title}</strong><small>{owner?.name ?? '未指派'} · {TASK_STATUS[task.status] ?? task.status}</small></span>
        <span className="group-task-arrow">查看 →</span>
      </Link>
    );
  }

  function ConfirmationCard({ confirmation, message }: { confirmation: ConfirmationRequest; message: GroupMessage }) {
    const asker = agentById.get(confirmation.agentId);
    return (
      <div id={`message-${message.id}`} className={`group-confirmation-card ${confirmation.status === 'pending' ? 'is-pending' : 'is-answered'} ${replyId === confirmation.id ? 'is-selected' : ''}`}>
        <div className="group-message-meta">
          <strong>{confirmation.agentName}</strong>
          <span>{asker ? roleForAgent(asker, roles)?.title : '同事'} · 需要你确认</span>
          <time dateTime={message.createdAt}>{timeAgo(message.createdAt)}</time>
        </div>
        <p className="group-confirmation-question">{confirmation.question}</p>
        {confirmation.detail ? <p className="group-confirmation-detail">{confirmation.detail}</p> : null}
        {confirmation.status === 'pending' ? (
          <div className="group-confirmation-options">
            {confirmation.options.map((option) => (
              <button key={option} type="button" className="btn btn-quiet" disabled={busy} onClick={() => void send(option, confirmation.id)}>{option}</button>
            ))}
            {confirmation.allowFreeText ? <button type="button" className="text-button" disabled={busy} onClick={() => startReply(confirmation)}>直接回复…</button> : null}
          </div>
        ) : (
          <p className="group-confirmation-answer">{confirmation.status === 'dismissed' ? '本轮等待已结束' : '你的回答：' + confirmation.answer}</p>
        )}
        {confirmation.taskId ? <Link to={`/tasks/${confirmation.taskId}`} className="text-link group-confirmation-task">相关任务 {taskById.get(confirmation.taskId)?.code ?? ''} →</Link> : null}
      </div>
    );
  }

  function WorkOrderDeliveryCard({ order, message }: { order: WorkOrder; message: GroupMessage }) {
    const orderTasks = allTasks.filter((task) => task.workOrderId === order.id);
    const lead = order.leadAgentId ? agentById.get(order.leadAgentId) : null;
    const leadRole = lead ? roleForAgent(lead, roles) : null;
    const isCurrentDelivery = message.id === order.deliveryMessageId;
    const isDelivered = isCurrentDelivery && order.status === 'delivered';
    const isAccepted = isCurrentDelivery && order.status === 'accepted';
    return (
      <div id={`message-${message.id}`} className={`group-workorder-card ${isAccepted ? 'is-accepted' : isDelivered ? 'is-delivered' : 'is-returned'}`}>
        <div className="group-message-meta">
          {lead && leadRole ? <AnimalPortrait species={leadRole.species} size={28} decorative /> : null}
          <strong>{order.leadAgentName}</strong>
          <span>{leadRole?.title ?? '协调者'} · 群委托最终交付</span>
          <time dateTime={message.createdAt}>{timeAgo(message.createdAt)}</time>
        </div>
        <div className="group-workorder-kicker">{isCurrentDelivery ? 'FINAL DELIVERY · 群委托最终交付' : 'HISTORICAL DELIVERY · 已退回返工的交付'}</div>
        <h3>{order.title}</h3>
        {order.summary ? <p className="group-workorder-summary">{order.summary}</p> : null}
        <Prose className="group-workorder-body" text={message.body} />
        {isCurrentDelivery && order.deliverySha && <small className="group-version">集成版本 {order.deliverySha.slice(0,10)}</small>}
        <div className="group-workorder-tasks">
          {orderTasks.map((task) => (
            <Link key={task.id} to={`/tasks/${task.id}`} className="group-workorder-task">
              <span>{task.code}</span>{task.title}
            </Link>
          ))}
        </div>
        {isDelivered ? (
          <div className="group-workorder-actions">
            <span>请先核对测试与验收结论；还有未修问题就退回返工，确认无误后再最终验收。</span>
            <div className="group-workorder-action-buttons">
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void returnDelivery(order.id,message.id)}>退回返工</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirmDelivery(order.id,message.id)}>
                {busy ? <LoaderCircle size={14} className="spin" /> : null} 确认最终交付
              </button>
            </div>
          </div>
        ) : isAccepted ? (
          <div className="group-workorder-done">已确认验收{order.acceptedAt ? ` · ${timeAgo(order.acceptedAt)}` : ''}</div>
        ) : (
          <div className="group-workorder-done">这次交付已退回返工，等待修复后的新交付。</div>
        )}
      </div>
    );
  }

  return (
    <div className="page group-room-page group-stage-page">
      <GroupTabs />
      <header className="group-stage-bar">
        <div className="group-stage-identity">
          <div className="group-stage-emblem" aria-hidden="true">
            {activeAgents.slice(0, 3).map((agent) => {
              const role = roleForAgent(agent, roles);
              return role ? <AnimalPortrait key={agent.id} species={role.species} size={42} decorative /> : null;
            })}
            {activeAgents.length > 3 ? <span className="group-stage-emblem-more">+{activeAgents.length - 3}</span> : null}
          </div>
          <div className="group-stage-title">
            <div className="group-stage-kicker">GROUP CHAT · {project.isDemo ? '示例群' : '本地项目群'}</div>
            <h1>{project.name}</h1>
            <div className="group-stage-meta">
              <span className="group-meta-dot" aria-hidden="true" />
              <span>{activeAgents.length} 位成员</span>
              <span>{coordinator ? `协调者 · ${coordinator.name}` : '还没有协调者'}</span>
              {taskCounts.in_progress > 0 ? <span>{taskCounts.in_progress} 项进行中</span> : null}
            </div>
          </div>
        </div>
        <div className="group-stage-actions">
          <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'new-task' })}>
            <ClipboardPlus size={17} /> 发布任务
          </button>
        </div>
      </header>

      {!coordinator ? (
        <div className="group-no-coordinator">
          <span>这个群还没有协调者，普通发言暂时没人接；在群成员卡片里点「邀请」，请一位大雁进群就能开始由它统一协调。</span>
        </div>
      ) : null}

      <div className="group-stage-layout">
        <section className="group-chat-stage" aria-label="群聊消息">
          <div className="group-message-list group-flow" ref={listRef}>
            {messages.length === 0 ? (
              <div className="group-chat-empty group-chat-empty-rich">
                <FieldStamp size={106} />
                <h2>把想做的事，直接说给群里。</h2>
                <p>
                  没有 @ 时，<strong>{coordinator?.name ?? '协调者'}</strong> 会根据需求答复或安排协作，<br />
                  输入 <kbd>@</kbd> 选中同事，可以直接派任务。点击确认卡可回复提问的同事。
                </p>
                <div className="group-prompt-chips">
                  <button
                    type="button"
                    className="group-prompt-chip"
                    onClick={() => {
                      setDraft('帮我梳理一下群里现在的进展，并告诉我下一步最该做什么。');
                      window.setTimeout(() => inputRef.current?.focus(), 0);
                    }}
                  >
                    <Sparkles size={14} /> 梳理当前进展
                  </button>
                  <button type="button" className="group-prompt-chip" onClick={() => openDialog({ type: 'new-task' })}>
                    <ClipboardPlus size={14} /> 发布结构化任务
                  </button>
                </div>
              </div>
            ) : (
              messages.map((message, index) => {
                const previous = messages[index - 1];
                const newDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
                return (
                  <Fragment key={message.id}>
                    {newDay ? <div className="group-day-divider"><span>{chatDayLabel(message.createdAt)}</span></div> : null}
                    <MessageBody message={message} />
                  </Fragment>
                );
              })
            )}
            {pendingPlans.filter(plan => !linkedPlans.has(plan.id)).map(plan =>
              <GroupPlan key={plan.id} plan={plan} tasks={allTasks} agents={agents} busy={busy} decide={decide} />)}
            {chat.data.coordinatorReplying ? (
              <div className="group-message from-agent group-coordinator-typing" role="status" aria-live="polite">
                {coordinator && coordinatorRole ? <AnimalPortrait species={coordinatorRole.species} size={36} decorative /> : <span className="group-message-mark">雁</span>}
                <div className="group-message-copy">
                  <div className="group-message-meta"><strong>{coordinator?.name ?? '协调者'}</strong><span>正在看群消息</span></div>
                  <div className="group-typing-bubble"><i /><i /><i /><span>{chat.data.summarizing?.length ? '正在汇总最终交付…' : chat.data.reviewing?.length ? '正在内审…' : '正在整理回复…'}</span></div>
                </div>
              </div>
            ) : null}
          </div>

          <form className="group-composer group-composer-floating" onSubmit={submit}>
            <div className="group-composer-shell">
              {replyTarget ? (
                <div className="group-reply-context">
                  <span><b>正在回复 {replyTarget.agentName}</b> · {replyTarget.question}</span>
                  <button type="button" aria-label="取消回复这个确认" onClick={() => setReplyId(null)}><X size={13} /></button>
                </div>
              ) : null}
              {mentionQuery !== null && mentionCandidates.length > 0 ? (
                <div className="group-mention-menu" role="listbox" aria-label="选择要 @ 的同事">
                  {mentionCandidates.map((agent) => (
                    <button key={agent.id} type="button" role="option" aria-selected={false} onMouseDown={(event) => event.preventDefault()} onClick={() => insertMention(agent)}>
                      <AtSign size={13} /> {agent.name} <small>{roleForAgent(agent, roles)?.title ?? '同事'}</small>
                    </button>
                  ))}
                </div>
              ) : null}
              <textarea
                ref={inputRef}
                aria-label="群消息"
                value={draft}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft(value);
                  if (activeAgents.some((agent) => value.includes(`@${agent.name}`))) setReplyId(null);
                }}
                placeholder={replyTarget ? `回复 ${replyTarget.agentName}…` : `对群里的 ${activeAgents.length} 位成员说点什么…`}
                rows={2}
              />
              <div className="group-composer-toolbar">
                <div className="group-composer-tools">
                  <button type="button" className="group-composer-tool" onClick={beginMention}>
                    <AtSign size={15} /> 提及同事
                  </button>
                  <button type="button" className="group-composer-tool" onClick={() => openDialog({ type: 'new-task' })}>
                    <ClipboardPlus size={15} /> 发布任务
                  </button>
                  {!replyTarget && !hasMention && <button type="button" className="group-composer-tool group-plan-toggle"
                    aria-pressed={planOnly} onClick={() => setPlanOnly(v => !v)}>
                    <Sparkles size={14} /> 先看计划
                  </button>}
                  <span className="group-composer-hint">
                    {hasMention
                      ? '交给指定同事，普通任务由你验收。'
                      : replyTarget
                        ? `直接发送会回复 ${replyTarget.agentName}；输入 @ 可以改发给别人。`
                        : planOnly ? '先审阅计划，确认后再开工。' : `交给 ${coordinator?.name ?? '协调者'}，明确需求可直接开工。`}
                  </span>
                </div>
                <button type="submit" className="btn btn-primary group-send-button" disabled={busy || !draft.trim()}>
                  {busy ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />} 发送
                </button>
              </div>
            </div>
          </form>
        </section>

        <aside className="group-workbench" aria-label="群工作台">
          <section className="paper-sheet group-rail-card group-rail-tasks">
            <div className="group-rail-head">
              <div>
                <div className="eyebrow">TASK BOARD</div>
                <h2>任务进度</h2>
              </div>
              <Link to="/tasks" className="group-rail-more">全部 <ArrowUpRight size={13} /></Link>
            </div>
            <div className="group-rail-stats">
              <div><span>待办</span><strong>{String(taskCounts.todo).padStart(2, '0')}</strong></div>
              <div><span>进行中</span><strong>{String(taskCounts.in_progress).padStart(2, '0')}</strong></div>
              <div><span>待验收</span><strong>{String(taskCounts.awaiting_review).padStart(2, '0')}</strong></div>
              <div><span>已完成</span><strong>{String(taskCounts.done).padStart(2, '0')}</strong></div>
            </div>
            {activeOrders.length > 0 ? (
              <Link to="/deliveries" className="group-rail-order">
                <span><i /> {activeOrders.length} 个群委托进行中</span>
                <ArrowUpRight size={13} />
              </Link>
            ) : null}
            {internal.map(t => <div key={t.id} className="group-review-row">
              <Link to={`/tasks/${t.id}`}>{t.code} · {chat.data?.reviewing?.includes(t.id) ? '协调者内审中' : '等待内审处理'}</Link>
              {!chat.data?.reviewing?.includes(t.id) && <button className="text-button" disabled={busy}
                onClick={() => void act(`/api/tasks/${t.id}/review`,{},'已请求重新内审。')}>重新内审</button>}
            </div>)}
            {activeOrders.filter(o => o.status==='active' && o.taskIds.length && o.taskIds.every(id=>taskById.get(id)?.status==='done')).map(o =>
              <div key={o.id} className="group-review-row">
                <span>{o.title}</span>
                {chat.data?.summarizing?.includes(o.id) ? <small>正在汇总</small> : <button className="text-button" disabled={busy}
                  onClick={() => void act(`/api/work-orders/${o.id}/summarize`,{},'已安排重新汇总。')}>重新汇总</button>}
              </div>)}
            {focusTasks.length > 0 ? (
              <div className="group-rail-task-list">
                {focusTasks.map((task) => {
                  const owner = task.assigneeAgentId ? agentById.get(task.assigneeAgentId) : null;
                  return (
                    <Link key={task.id} to={`/tasks/${task.id}`} className="group-rail-task">
                      <span className={`group-task-status is-${task.status}`} aria-hidden="true" />
                      <span>
                        <strong>{task.code} · {task.title}</strong>
                        <small>{owner?.name ?? '未指派'} · {TASK_STATUS[task.status] ?? task.status}</small>
                      </span>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <p className="group-rail-empty">
                {liveTasks.length === 0
                  ? '任务板上还是空的。发布一件事，大家就能开始分工。'
                  : '现在没有待办或进行中的任务，完成的成果可以在交付页和任务板查看。'}
              </p>
            )}
            <Link to="/tasks?schedule=1" className="group-rail-link group-rail-schedule"><span>调度与计划</span><ArrowUpRight size={12} /></Link>
          </section>

          {pendingActionCount > 0 ? (
            <section className={`paper-sheet group-rail-card group-rail-attention ${pendingPlans.length > 0 ? 'group-plan-panel' : ''}`}>
              <div className="group-rail-head">
                <div>
                  <div className="eyebrow">WAITING FOR YOU</div>
                  <h2>等你处理</h2>
                </div>
                <span className="group-rail-count">{pendingActionCount}</span>
              </div>
              {deliveries.length > 0 && <div className="group-rail-attention-group">
                <div className="group-rail-attention-label">最终交付</div>
                {deliveries.map(order => <button key={order.id} className="group-attention-item" onClick={() => document.getElementById('message-' + order.deliveryMessageId)?.scrollIntoView({block:'center'})}>
                  <span className="group-attention-mark is-delivery">验</span><span><strong>{order.title}</strong><small>查看最终成果并验收</small></span>
                </button>)}
              </div>}
              {pending.length > 0 ? (
                <div className="group-rail-attention-group">
                  <div className="group-rail-attention-label">同事在等你确认</div>
                  {pending.slice(0, 3).map((confirmation) => (
                    <button key={confirmation.id} type="button" className={`group-attention-item ${replyId === confirmation.id ? 'is-selected' : ''}`} onClick={() => startReply(confirmation)}>
                      <span className="group-attention-mark">?</span>
                      <span><strong>{confirmation.agentName}</strong><small>{confirmation.question}</small></span>
                    </button>
                  ))}
                </div>
              ) : null}
              {pendingPlans.length > 0 ? (
                <div className="group-rail-attention-group">
                  <div className="group-rail-attention-label">大雁递来的计划</div>
                  {pendingPlans.slice(0, 2).map((draft) => (
                    <button type="button" key={draft.id} className="group-attention-item" onClick={() => document.getElementById('plan-' + draft.id)?.scrollIntoView({block:'center'})}>
                      <span className="group-attention-mark is-plan">策</span>
                      <span><strong>{draft.title}</strong><small>{draft.agentName} 提议 · {draft.tasks.length} 项任务 · {draft.schedules.length} 条定时计划</small></span>
                    </button>
                  ))}
                </div>
              ) : null}
              {awaitingTasks.length > 0 ? (
                <div className="group-rail-attention-group">
                  <div className="group-rail-attention-label">等你验收的交付</div>
                  {awaitingTasks.slice(0, 2).map((task) => (
                    <Link key={task.id} to={`/tasks/${task.id}`} className="group-attention-item">
                      <span className="group-attention-mark is-delivery">验</span>
                      <span><strong>{task.code} · {task.title}</strong><small>查看差异、验收清单和交付说明</small></span>
                    </Link>
                  ))}
                </div>
              ) : null}
              <Link to="/deliveries" className="group-rail-link">打开交付页 <ArrowUpRight size={12} /></Link>
            </section>
          ) : null}

          <section className="paper-sheet group-rail-card group-rail-ledger">
            <div className="group-rail-head">
              <div>
                <div className="eyebrow">LEDGER</div>
                <h2>本月账本</h2>
              </div>
              <Link to="/usage" className="group-rail-more">账本 <ArrowUpRight size={13} /></Link>
            </div>
            <div className="group-ledger-grid">
              <div><span>运行轮次</span><strong>{thisMonth?.runs ?? 0}</strong></div>
              <div><span>成功交付</span><strong>{thisMonth?.succeeded ?? 0}</strong></div>
              <div><span>Token 用量</span><strong>{compactTokens(thisMonth?.totalTokens)}</strong></div>
              <div><span>费用记录</span><strong>{thisMonth && thisMonth.costAvailableRuns > 0 ? formatCost(thisMonth.costUsd) : '—'}</strong></div>
            </div>
            <p className="group-rail-note">含任务、群聊、同事答复、内审和最终汇总。</p>
          </section>

          <section className="paper-sheet group-rail-card group-rail-crew">
            <div className="group-rail-head">
              <div>
                <div className="eyebrow">THE CREW</div>
                <h2>群成员</h2>
              </div>
              <button type="button" className="group-rail-action" onClick={inviteMember}>
                <UserPlus size={13} /> 邀请
              </button>
            </div>
            <div className="group-rail-members">
              {activeAgents.map((agent) => {
                const role = roleForAgent(agent, roles);
                const working = allTasks.find((task) => task.assigneeAgentId === agent.id && task.status === 'in_progress');
                return (
                  <Link key={agent.id} to={`/colleagues/${agent.id}`} className="group-rail-member">
                    {role ? <AnimalPortrait species={role.species} size={30} decorative /> : <span className="group-member-mark">{agent.name.slice(0, 1)}</span>}
                    <span>
                      <strong>{agent.name}{coordinator?.id === agent.id ? <em>协调者</em> : null}</strong>
                      <small>{role?.title ?? '同事'}{working ? ` · 正在做 ${working.code}` : ''}</small>
                    </span>
                  </Link>
                );
              })}
            </div>
            <Link to="/roles" className="text-link group-rail-link">打开岗位图鉴 <ArrowUpRight size={12} /></Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
