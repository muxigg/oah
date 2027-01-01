import { randomUUID } from 'node:crypto';
import type { ConfirmationRequest, GroupChatReport, GroupMessage, Task } from '../shared/types';
import { parseExecutionSnapshot } from '../shared/execution-snapshot';
import { addActivity, getAgent, getRole, getTask, nextTaskCode, nowIso, type DB } from './db';
import { HttpError } from './errors';
import { listWorkOrders } from './workOrders';

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function mapGroupMessage(row: any): GroupMessage {
  return {
    id: row.id,
    projectId: row.project_id,
    authorType: row.author_type,
    authorAgentId: row.author_agent_id ?? null,
    authorName: row.author_type === 'keeper' ? '护林人（你）' : row.author_type === 'system' ? '林地系统' : row.author_name || '一位同事',
    authorRoleTitle: row.author_type === 'agent' ? row.author_role_title || '' : '',
    kind: row.kind,
    body: row.body || '',
    mentions: parseStringArray(row.mentions),
    taskId: row.task_id ?? null,
    confirmationId: row.confirmation_id ?? null,
    workOrderId: row.work_order_id ?? null,
    replyToMessageId: row.reply_to_message_id ?? null,
    draftId: row.draft_id ?? null,
    teamAction: row.team_action ?? null,
    planOnly: Boolean(row.plan_only),
    executionSnapshot: parseExecutionSnapshot(row.execution_snapshot_json),
    createdAt: row.created_at,
  };
}

function mapConfirmation(row: any): ConfirmationRequest {
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id ?? null,
    agentId: row.agent_id,
    agentName: row.agent_name || '一位同事',
    question: row.question,
    detail: row.detail || '',
    options: parseStringArray(row.options),
    allowFreeText: Boolean(row.allow_free_text),
    status: row.status,
    answer: row.answer || '',
    answerMessageId: row.answer_message_id ?? null,
    createdAt: row.created_at,
    answeredAt: row.answered_at ?? null,
  };
}

const MESSAGE_SELECT = `SELECT m.*, a.name AS author_name, r.title AS author_role_title,
  (SELECT ct.snapshot_json FROM chat_turns ct WHERE ct.reply_message_id = m.id AND ct.snapshot_json IS NOT NULL ORDER BY ct.created_at DESC LIMIT 1) AS execution_snapshot_json
  FROM group_messages m
  LEFT JOIN agents a ON a.id = m.author_agent_id
  LEFT JOIN roles r ON r.id = a.role_id`;

const CONFIRMATION_SELECT = `SELECT c.*, a.name AS agent_name
  FROM confirmation_requests c
  LEFT JOIN agents a ON a.id = c.agent_id`;

export function getConfirmationRequest(db: DB, id: string): ConfirmationRequest | null {
  const row = db.prepare(`${CONFIRMATION_SELECT} WHERE c.id = ?`).get(id) as any;
  return row ? mapConfirmation(row) : null;
}

export function getGroupMessage(db: DB, id: string): GroupMessage | null {
  const row = db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(id) as any;
  return row ? mapGroupMessage(row) : null;
}

export function listGroupChat(db: DB, projectId: string): GroupChatReport {
  const messages = (db.prepare(`${MESSAGE_SELECT} WHERE m.project_id = ? ORDER BY m.created_at ASC, m.rowid ASC`).all(projectId) as any[]).map(mapGroupMessage);
  const confirmations = (db.prepare(`${CONFIRMATION_SELECT} WHERE c.project_id = ? ORDER BY c.created_at ASC`).all(projectId) as any[]).map(mapConfirmation);
  const turns = db.prepare("SELECT kind, task_id, work_order_id FROM chat_turns WHERE project_id=? AND status IN ('queued','running')").all(projectId);
  return {
    messages, confirmations, workOrders: listWorkOrders(db, projectId),
    reviewing: turns.filter(t => t.kind === 'review').map(t => String(t.task_id)),
    summarizing: turns.filter(t => t.kind === 'delivery').map(t => String(t.work_order_id)),
  };
}

export interface ConfirmationInput {
  taskId?: string | null;
  question: string;
  detail?: string;
  options?: string[];
  allowFreeText?: boolean;
}

export function createConfirmationRequest(
  db: DB,
  projectId: string,
  agentId: string,
  input: ConfirmationInput,
): { confirmation: ConfirmationRequest; message: GroupMessage } {
  const agent = getAgent(db, agentId);
  if (!agent || agent.projectId !== projectId) throw new HttpError(400, '请先选择一位本群的在岗同事。');
  const question = String(input.question || '').trim();
  if (!question) throw new HttpError(400, '要确认的问题不能为空');
  if (question.length > 300) throw new HttpError(400, '要确认的问题不要超过 300 个字');
  const detail = String(input.detail || '').trim().slice(0, 3000);
  const options = [...new Set((Array.isArray(input.options) ? input.options : []).map((option) => String(option).trim()).filter(Boolean))].slice(0, 5);
  if (options.some((option) => option.length > 80)) throw new HttpError(400, '选项不要超过 80 个字');
  const taskId = input.taskId ?? null;
  if (taskId) {
    const task = db.prepare('SELECT id, project_id FROM tasks WHERE id = ?').get(taskId) as any;
    if (!task || task.project_id !== projectId) throw new HttpError(400, '这项任务不属于当前群。');
  }
  const id = randomUUID();
  const messageId = randomUUID();
  const stamp = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO confirmation_requests (id, project_id, task_id, agent_id, question, detail, options, allow_free_text, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).run(id, projectId, taskId, agentId, question, detail, JSON.stringify(options), input.allowFreeText === false ? 0 : 1, stamp);
    db.prepare(
      `INSERT INTO group_messages (id, project_id, author_type, author_agent_id, kind, body, mentions, task_id, confirmation_id, created_at)
       VALUES (?, ?, 'agent', ?, 'confirmation', ?, '[]', ?, ?, ?)`,
    ).run(messageId, projectId, agentId, question, taskId, id, stamp);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* transaction may already be closed */
    }
    throw error;
  }
  addActivity(db, projectId, 'note', `${agent.name} 在群里请你确认：${question.slice(0, 80)}`, { agentId, taskId });
  return { confirmation: getConfirmationRequest(db, id)!, message: getGroupMessage(db, messageId)! };
}

export interface KeeperMessageInput {
  body: string;
  mentions?: string[];
  replyToConfirmationId?: string | null;
  requestId?: string;
  planOnly?: boolean;
  workOrderId?: string;
}

export interface KeeperMessageResult {
  message: GroupMessage;
  routedTo: 'coordinator' | 'agent' | 'confirmation' | 'plan';
  duplicate?: boolean;
  task?: Task;
  confirmation?: ConfirmationRequest;
}

export function postKeeperMessage(db: DB, projectId: string, input: KeeperMessageInput): KeeperMessageResult {
  const body = String(input.body || '').trim();
  if (!body) throw new HttpError(400, '请写点内容再发送。');
  if (body.length > 4000) throw new HttpError(400, '一条群消息不要超过 4,000 个字。');
  if (input.requestId) {
    const prior = db.prepare(`${MESSAGE_SELECT} WHERE m.project_id=? AND m.request_id=?`).get(projectId, input.requestId);
    if (prior) {
      const message = mapGroupMessage(prior);
      if (message.body !== body || message.planOnly !== Boolean(input.planOnly) ||
          message.confirmationId !== (input.replyToConfirmationId ?? null) ||
          JSON.stringify(message.mentions) !== JSON.stringify([...new Set(input.mentions || [])])) throw new HttpError(409, '请求编号已被另一条群消息使用。');
      return { message, duplicate: true, routedTo: message.taskId ? 'agent' : message.confirmationId ? 'confirmation' : message.draftId ? 'plan' : 'coordinator' };
    }
  }
  const mentionIds = [...new Set((input.mentions || []).filter((id): id is string => typeof id === 'string' && id.length > 0))];
  const mentionedAgents = mentionIds.map((id) => {
    const agent = getAgent(db, id);
    if (!agent || agent.projectId !== projectId) throw new HttpError(400, '消息里 @ 的同事不属于这个群。');
    if (agent.retiredAt) throw new HttpError(400, `@${agent.name} 已经离开林地，不能再派发任务。`);
    return agent;
  });
  const nonCoordinator = mentionedAgents.filter((agent) => getRole(db, agent.roleId)?.species !== 'goose');
  if (input.planOnly && (nonCoordinator.length || input.replyToConfirmationId)) throw new HttpError(400, '仅在交给协调者时可以选择先看计划。');
  if (nonCoordinator.length > 1) {
    throw new HttpError(400, '一条消息只能直接派给一位同事；要多人协作，请交给大雁拆解。');
  }
  const stamp = nowIso();

  if (nonCoordinator.length === 1) {
    const assignee = nonCoordinator[0];
    let titleText = body;
    for (const agent of mentionedAgents) titleText = titleText.split(`@${agent.name}`).join('');
    titleText = titleText.replace(/\s+/g, ' ').trim();
    if (!titleText) throw new HttpError(400, `请写清要交给 ${assignee.name} 的任务。`);
    const title = titleText.length > 100 ? `${titleText.slice(0, 99)}…` : titleText;
    const taskId = randomUUID();
    const messageId = randomUUID();
    let code = '';
    db.exec('BEGIN IMMEDIATE');
    try {
      code = nextTaskCode(db, projectId);
      db.prepare(
        `INSERT INTO tasks (id, project_id, code, title, brief, acceptance, assignee_agent_id, priority, status, depends_on, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '', ?, 'normal', 'todo', '[]', ?, ?)`,
      ).run(taskId, projectId, code, title, body, assignee.id, stamp, stamp);
      db.prepare(
        `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, task_id, created_at, request_id)
         VALUES (?, ?, 'keeper', 'task', ?, ?, ?, ?, ?)`,
      ).run(messageId, projectId, body, JSON.stringify(mentionIds), taskId, stamp, input.requestId ?? null);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    addActivity(db, projectId, 'task', `护林人 @${assignee.name} 派发了任务「${title}」。`, { agentId: assignee.id, taskId, at: stamp });
    return { message: getGroupMessage(db, messageId)!, routedTo: 'agent', task: getTask(db, taskId) ?? undefined };
  }

  if (input.replyToConfirmationId && mentionIds.length === 0) {
    const confirmation = getConfirmationRequest(db, input.replyToConfirmationId);
    if (!confirmation || confirmation.projectId !== projectId) throw new HttpError(404, '这条确认问题已经不存在了。');
    if (confirmation.status !== 'pending') throw new HttpError(409, '这条确认已经回答过了。');
    if (!confirmation.allowFreeText && !confirmation.options.includes(body)) throw new HttpError(400, '请使用确认卡上的选项。');
    const confirmationMessage = db.prepare("SELECT id FROM group_messages WHERE confirmation_id = ? AND kind = 'confirmation' ORDER BY created_at ASC LIMIT 1").get(confirmation.id) as any;
    const messageId = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, confirmation_id, reply_to_message_id, created_at, request_id)
         VALUES (?, ?, 'keeper', 'text', ?, '[]', ?, ?, ?, ?)`,
      ).run(messageId, projectId, body, confirmation.id, confirmationMessage?.id ?? null, stamp, input.requestId ?? null);
      db.prepare("UPDATE confirmation_requests SET status = 'answered', answer = ?, answer_message_id = ?, answered_at = ? WHERE id = ?").run(body, messageId, stamp, confirmation.id);
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* transaction may already be closed */
      }
      throw error;
    }
    addActivity(db, projectId, 'note', `护林人回复了 ${confirmation.agentName}：${body.slice(0, 80)}`, { agentId: confirmation.agentId, taskId: confirmation.taskId });
    return { message: getGroupMessage(db, messageId)!, routedTo: 'confirmation', confirmation: getConfirmationRequest(db, confirmation.id)! };
  }

  const messageId = randomUUID();
  db.prepare(
    `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, created_at, request_id, work_order_id, plan_only)
     VALUES (?, ?, 'keeper', 'text', ?, ?, ?, ?, ?, ?)`,
  ).run(messageId, projectId, body, JSON.stringify(mentionIds), stamp, input.requestId ?? null, input.workOrderId ?? null, input.planOnly ? 1 : 0);
  return { message: getGroupMessage(db, messageId)!, routedTo: 'coordinator' };
}

/**
 * A task assignee speaking in the group. These progress notes belong to the
 * worker, not the coordinator: the coordinator remains the only author of
 * final delivery cards.
 */
export function postAgentTaskUpdate(
  db: DB,
  input: { projectId: string; agentId: string; taskId: string; workOrderId?: string | null; body: string },
  now = new Date(),
): GroupMessage {
  const body = input.body.trim();
  if (!body) throw new HttpError(400, '群里的话不能是空的。');
  const id = randomUUID();
  db.prepare(
    `INSERT INTO group_messages (id, project_id, author_type, author_agent_id, kind, body, mentions, task_id, work_order_id, created_at)
     VALUES (?, ?, 'agent', ?, 'task_update', ?, '[]', ?, ?, ?)`,
  ).run(id, input.projectId, input.agentId, body, input.taskId, input.workOrderId ?? null, now.toISOString());
  return getGroupMessage(db, id)!;
}
