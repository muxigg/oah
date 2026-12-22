import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AtSign, LoaderCircle, Send, Sparkles, X } from 'lucide-react';
import type { Agent, ConfirmationRequest, GroupMessage, Task, WorkOrder } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle, useGroupChat, useProjectBundle } from '../data';
import { useScheduling } from '../data';
import { useUi } from '../ui-context';
import { roleForAgent } from '../lib/agents';
import { timeAgo } from '../lib/format';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { FieldStamp } from '../components/FieldStamp';
import { GroupTabs } from '../components/GroupTabs';

const TASK_STATUS: Record<string, string> = {
  todo: '待办',
  in_progress: '进行中',
  awaiting_review: '待验收',
  done: '已完成',
  blocked: '卡住',
};

interface SendMessageResult {
  message: GroupMessage;
  routedTo: 'coordinator' | 'agent' | 'confirmation';
  task?: Task;
  confirmation?: ConfirmationRequest;
}

export default function GroupRoom() {
  useDocumentTitle('群聊');
  const bootstrap = useBootstrap();
  const { currentProjectId, openDialog, toast } = useUi();
  const bundle = useProjectBundle(currentProjectId);
  const chat = useGroupChat(currentProjectId);
  const scheduling = useScheduling(currentProjectId);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [replyId, setReplyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const agents = bundle.data?.agents ?? [];
  const activeAgents = agents.filter((agent) => !agent.retiredAt);
  const roles = bootstrap.data?.roles ?? [];
  const coordinator = activeAgents.find((agent) => roleForAgent(agent, roles)?.species === 'goose') ?? null;
  const coordinatorRole = coordinator ? roleForAgent(coordinator, roles) : null;
  const pending = useMemo(() => (chat.data?.confirmations ?? []).filter((item) => item.status === 'pending'), [chat.data?.confirmations]);
  const pendingKey = pending.map((item) => item.id).join(',');
  const pendingPlans = (scheduling.data?.planDrafts ?? []).filter((draft) => draft.status === 'pending');
  const awaitingTasks = (bundle.data?.tasks ?? []).filter((task) => task.status === 'awaiting_review');
  const allTasks = [...(bundle.data?.tasks ?? []), ...(bundle.data?.archivedTasks ?? [])];

  useEffect(() => {
    setReplyId((current) => {
      if (current && pending.some((item) => item.id === current)) return current;
      return pending.length ? pending[pending.length - 1].id : null;
    });
  }, [pendingKey]); // only react when the waiting set changes, not while the keeper is typing

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [chat.data?.messages.length]);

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
    const targetConfirmationId = quickConfirmationId ?? (mentions.length === 0 ? replyId : undefined);
    setBusy(true);
    try {
      const result = await api<SendMessageResult>('POST', `/api/projects/${project.id}/messages`, {
        body,
        mentions,
        replyToConfirmationId: targetConfirmationId ?? undefined,
      });
      if (!quickConfirmationId) {
        setDraft('');
        setReplyId(null);
      }
      await refresh();
      if (result.task) {
        const owner = agents.find((agent) => agent.id === result.task?.assigneeAgentId);
        toast(`已派发给 ${owner?.name ?? '同事'}：${result.task.title}`, 'success');
      } else if (result.routedTo === 'confirmation') {
        toast('回答已记录，等同事继续处理。', 'success');
      } else {
        toast('消息已发到群里。', 'success');
      }
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelivery(orderId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api('POST', `/api/work-orders/${orderId}/accept`, {});
      await refresh();
      toast('最终交付已确认验收。', 'success');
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
    const authorRole = message.authorAgentId ? agents.find((agent) => agent.id === message.authorAgentId) : null;
    const authorRoleMeta = authorRole ? roleForAgent(authorRole, roles) : null;
    return (
      <div className={`group-message ${message.authorType === 'keeper' ? 'from-keeper' : message.authorType === 'agent' ? 'from-agent' : 'from-system'} ${message.kind === 'task' ? 'is-task' : ''}`}>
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
            <span>{message.body}</span>
          </div>
          {message.kind === 'task' && message.taskId ? <TaskCardInline taskId={message.taskId} /> : null}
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
      <div className={`group-confirmation-card ${confirmation.status === 'pending' ? 'is-pending' : 'is-answered'} ${replyId === confirmation.id ? 'is-selected' : ''}`}>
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
          <p className="group-confirmation-answer">你的回答：{confirmation.answer}</p>
        )}
        {confirmation.taskId ? <Link to={`/tasks/${confirmation.taskId}`} className="text-link group-confirmation-task">相关任务 {taskById.get(confirmation.taskId)?.code ?? ''} →</Link> : null}
      </div>
    );
  }

  function WorkOrderDeliveryCard({ order, message }: { order: WorkOrder; message: GroupMessage }) {
    const orderTasks = allTasks.filter((task) => task.workOrderId === order.id);
    const lead = order.leadAgentId ? agentById.get(order.leadAgentId) : null;
    const leadRole = lead ? roleForAgent(lead, roles) : null;
    return (
      <div className={`group-workorder-card ${order.status === 'accepted' ? 'is-accepted' : 'is-delivered'}`}>
        <div className="group-message-meta">
          {lead && leadRole ? <AnimalPortrait species={leadRole.species} size={28} decorative /> : null}
          <strong>{order.leadAgentName}</strong>
          <span>{leadRole?.title ?? '协调者'} · 群委托最终交付</span>
          <time dateTime={message.createdAt}>{timeAgo(message.createdAt)}</time>
        </div>
        <div className="group-workorder-kicker">FINAL DELIVERY · 群委托最终交付</div>
        <h3>{order.title}</h3>
        {order.summary ? <p className="group-workorder-summary">{order.summary}</p> : null}
        <p className="group-workorder-body">{message.body}</p>
        <div className="group-workorder-tasks">
          {orderTasks.map((task) => (
            <Link key={task.id} to={`/tasks/${task.id}`} className="group-workorder-task">
              <span>{task.code}</span>{task.title}
            </Link>
          ))}
        </div>
        {order.status === 'delivered' ? (
          <div className="group-workorder-actions">
            <span>子任务都已验收，等你确认这次群委托的最终交付。</span>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirmDelivery(order.id)}>
              {busy ? <LoaderCircle size={14} className="spin" /> : null} 确认最终交付
            </button>
          </div>
        ) : (
          <div className="group-workorder-done">已确认验收{order.acceptedAt ? ` · ${timeAgo(order.acceptedAt)}` : ''}</div>
        )}
      </div>
    );
  }

  return (
    <div className="page group-room-page">
      <GroupTabs />
      <header className="group-room-header reveal">
        <div>
          <div className="eyebrow">GROUP ROOM · {project.name}</div>
          <h1 className="page-title">有事先在群里说，<br /><em>让对的人接住。</em></h1>
          <p className="page-lede">直接说话会交给大雁；输入 @ 选中同事，就是直接派一项任务。有人在等你确认时，直接回复就会回到提问的同事。</p>
        </div>
        <div className="group-room-header-actions">
          <Link to="/tasks" className="btn btn-quiet"><Sparkles size={16} /> 任务板</Link>
          <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'new-task' })}>发布结构化任务</button>
        </div>
      </header>
      {!coordinator ? (
        <div className="group-no-coordinator">
          <span>这个群还没有协调者，群里的普通发言暂时没人接。</span>
          <Link to="/roles" className="btn btn-quiet">去邀请一位大雁</Link>
        </div>
      ) : null}

      <div className="group-room-grid reveal reveal-delay-1">
        <section className="paper-sheet group-chat-panel" aria-label="群聊消息">
          <div className="group-chat-top">
            <div>
              <span className="eyebrow">CONVERSATION</span>
              <h2>群的对话</h2>
            </div>
            <span className="group-chat-presence">{activeAgents.length} 位在岗同事{coordinator ? ` · 协调者 ${coordinator.name}` : ''}</span>
          </div>
          <div className="group-message-list" ref={listRef}>
            {messages.length === 0 ? (
              <div className="group-chat-empty">
                <FieldStamp size={98} />
                <p>群里还安静。说点什么，或者输入 <b>@</b> 给一位同事派任务。</p>
              </div>
            ) : (
              messages.map((message) => <MessageBody key={message.id} message={message} />)
            )}
            {chat.data.coordinatorReplying ? (
              <div className="group-message from-agent group-coordinator-typing" role="status" aria-live="polite">
                {coordinator && coordinatorRole ? <AnimalPortrait species={coordinatorRole.species} size={32} decorative /> : <span className="group-message-mark">雁</span>}
                <div className="group-message-copy">
                  <div className="group-message-meta"><strong>{coordinator?.name ?? '协调者'}</strong><span>正在看群消息</span></div>
                  <div className="group-typing-bubble"><i /><i /><i /><span>正在整理回复…</span></div>
                </div>
              </div>
            ) : null}
          </div>
          <form className="group-composer" onSubmit={submit}>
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
            <div className="group-composer-row">
              <textarea
                ref={inputRef}
                aria-label="群消息"
                value={draft}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft(value);
                  if (activeAgents.some((agent) => value.includes(`@${agent.name}`))) setReplyId(null);
                }}
                placeholder={replyTarget ? `回复 ${replyTarget.agentName}…` : '说点什么给大雁，或输入 @ 直接派任务给同事…'}
                rows={2}
              />
              <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>
                {busy ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />} 发送
              </button>
            </div>
            <p className="group-composer-hint">
              {hasMention ? '已 @ 同事：发送后会直接创建并指派任务。' : replyTarget ? `直接发送会回复 ${replyTarget.agentName}；输入 @ 可改发给其他同事。` : '没有 @ 时默认发给大雁；输入 @ 选中同事可直接派任务。'}
            </p>
          </form>
        </section>

        <aside className="group-room-side">
          {pendingPlans.length > 0 ? (
            <section className="paper-sheet group-plan-panel">
              <div className="eyebrow">PROPOSED PLANS · 待确认计划</div>
              <h2>大雁递来了计划</h2>
              {pendingPlans.map((draft) => (
                <Link key={draft.id} to="/tasks?schedule=1" className="group-plan-item">
                  <strong>{draft.title}</strong>
                  <span>{draft.agentName} 提议 · {draft.tasks.length} 项任务 · {draft.schedules.length} 条定时计划</span>
                  <small>去任务板的自动调度面板确认或调整 →</small>
                </Link>
              ))}
            </section>
          ) : null}
          {awaitingTasks.length > 0 ? (
            <section className="paper-sheet group-delivery-panel">
              <div className="eyebrow">DELIVERABLES · 待你验收</div>
              <h2>有交付等你过目</h2>
              {awaitingTasks.map((task) => (
                <Link key={task.id} to={`/tasks/${task.id}`} className="group-delivery-item">
                  <strong>{task.code} · {task.title}</strong>
                  <span>查看差异、验收清单和交付说明 →</span>
                </Link>
              ))}
              <Link to="/deliveries" className="text-link group-delivery-link">全部交付 →</Link>
            </section>
          ) : null}
          {pending.length > 0 ? (
            <section className="paper-sheet group-pending-panel">
              <div className="eyebrow">WAITING FOR YOU · 待你确认</div>
              <h2>同事在等你回话</h2>
              {pending.map((confirmation) => (
                <button key={confirmation.id} type="button" className={`group-pending-item ${replyId === confirmation.id ? 'is-selected' : ''}`} onClick={() => startReply(confirmation)}>
                  <strong>{confirmation.agentName} 的问号</strong>
                  <span>{confirmation.question}</span>
                  <small>直接回复会发给 {confirmation.agentName}</small>
                </button>
              ))}
            </section>
          ) : null}
          <section className="paper-sheet group-members-panel">
            <div className="eyebrow">THE CREW · 群成员</div>
            <h2>群里的人</h2>
            <div className="group-member-list">
              {activeAgents.map((agent) => {
                const role = roleForAgent(agent, roles);
                const working = allTasks.find((task) => task.assigneeAgentId === agent.id && task.status === 'in_progress');
                return (
                  <Link key={agent.id} to={`/colleagues/${agent.id}`} className="group-member-row">
                    {role ? <AnimalPortrait species={role.species} size={32} decorative /> : <span className="group-member-mark">{agent.name.slice(0, 1)}</span>}
                    <span><strong>{agent.name}{coordinator?.id === agent.id ? ' · 协调者' : ''}</strong><small>{role?.title ?? '同事'}{working ? ` · 正在做 ${working.code}` : ''}</small></span>
                  </Link>
                );
              })}
            </div>
            <Link to="/roles" className="text-link group-members-link">去岗位图鉴邀请更多同事 →</Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
