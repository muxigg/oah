import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getRole, getTask, listActiveAgents, nowIso, type DB } from './db';
import { HttpError } from './errors';
import { getGroupMessage } from './groupChat';
import type { CoordinatorChat } from './groupChatRunner';
import type { AgentToolContext, RunManager } from './runner';

export const teamMessageSchema = z.object({
  action: z.enum(['send-message', 'ask-agent', 'handoff', 'report-blocker', 'reply-message']),
  body: z.string().trim().min(1).max(3000),
  target: z.string().trim().min(1).max(100).optional(),
});

export function sendTeamMessage(db: DB, chat: CoordinatorChat, manager: RunManager,
  session: AgentToolContext, input: z.infer<typeof teamMessageSchema>) {
  const task = getTask(db, session.taskId);
  if (session.turnKind || !task || task.status !== 'in_progress' || task.assigneeAgentId !== session.agentId ||
      task.projectId !== session.projectId || !manager.isRunning(session.runId)) throw new HttpError(409, '仅在当前任务运行期间可以发言。');
  const { action, target } = input;
  const ask = action === 'ask-agent' || action === 'report-blocker';
  const agents = listActiveAgents(db, task.projectId);
  const parent = action === 'reply-message' && target ? getGroupMessage(db, target) : null;
  if (action === 'reply-message' && (!parent || parent.projectId !== task.projectId ||
      parent.workOrderId !== task.workOrderId || (!task.workOrderId && parent.taskId !== task.id))) {
    throw new HttpError(400, '请选择本次委托中的消息。');
  }
  let recipient;
  if (ask || action === 'handoff') {
    const matches = agents.filter(a => a.id !== session.agentId && (action === 'report-blocker'
      ? getRole(db, a.roleId)?.species === 'goose' : a.name === target || a.id === target));
    if (!matches.length || (matches.length > 1 && action !== 'report-blocker')) throw new HttpError(400, '找不到唯一的在岗接收人，请核对同事名或 ID。');
    recipient = matches[0];
  }
  const count = db.prepare('SELECT COUNT(*) AS n FROM group_messages WHERE run_id=?').get(session.runId)!;
  if (Number(count.n) >= 12) throw new HttpError(429, '本轮发言已达 12 条，请将后续进展整理到交付说明。');
  const id = randomUUID();
  const label = { 'ask-agent': '请教', 'report-blocker': '遇到阻塞', handoff: '交接', 'send-message': '进展', 'reply-message': '回复' }[action];
  const body = `${task.code} · ${label}  ${recipient ? '@' + recipient.name + ' ' : ''}${input.body}`;
  if (ask) manager.waitForAnswer(session.runId, id);
  try {
    db.prepare(`INSERT INTO group_messages(id,project_id,author_type,author_agent_id,kind,body,mentions,task_id,work_order_id,reply_to_message_id,run_id,team_action,created_at)
      VALUES(?,?,'agent',?,'task_update',?,?,?,?,?,?,?,?)`).run(id, task.projectId, session.agentId, body,
        JSON.stringify(recipient ? [recipient.id] : []), task.id, task.workOrderId, parent?.id ?? null, session.runId, action, nowIso());
    if (ask && recipient) chat.enqueueQuestion(task.id, id, recipient.id, session.runId);
    return { id, waiting: ask };
  } catch (error) {
    if (ask) manager.resumeAfterAnswer(session.runId, id);
    throw error;
  }
}

export function teamAnswer(db: DB, manager: RunManager, session: AgentToolContext, id: string) {
  const row = db.prepare(`SELECT c.status,c.error,r.body FROM chat_turns c LEFT JOIN group_messages r ON r.id=c.reply_message_id
    WHERE c.kind='peer' AND c.trigger_message_id=? AND c.subject_run_id=? AND c.project_id=?`).get(id,session.runId,session.projectId);
  if (!row) throw new HttpError(404, '没有找到本轮提问。');
  if (row.status === 'queued' || row.status === 'running' || !manager.resumeAfterAnswer(session.runId,id)) return { waiting: true };
  return { waiting: false, answer: row.body, error: row.error };
}
