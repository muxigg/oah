import { randomUUID } from 'node:crypto';
import type { Project, WorkOrder } from '../shared/types';
import { addActivity, getProject, getTask, listTaskSummaries, nowIso, type DB } from './db';
import { HttpError } from './errors';
import { ensureWorkOrderWorktree, mergeIntegrationIntoBase, removeWorkOrderWorktree, type WorkOrderWorkspace } from './git';

function mapWorkOrder(db: DB, row: any): WorkOrder {
  const taskIds = (db.prepare('SELECT id FROM tasks WHERE work_order_id = ? ORDER BY created_at ASC').all(row.id) as any[]).map((item) => item.id);
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    summary: row.summary || '',
    status: row.status,
    leadAgentId: row.lead_agent_id ?? null,
    leadAgentName: row.lead_agent_name || '大雁',
    createdFromDraftId: row.created_from_draft_id ?? null,
    taskIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deliveredAt: row.delivered_at ?? null,
    acceptedAt: row.accepted_at ?? null,
    deliveryMessageId: row.delivery_message_id ?? null,
    integrationBranch: row.integration_branch ?? null,
    integrationWorktreePath: row.integration_worktree_path ?? null,
    integrationBaseSha: row.integration_base_sha ?? null,
  };
}

const ORDER_SELECT = `SELECT w.*, a.name AS lead_agent_name FROM work_orders w LEFT JOIN agents a ON a.id = w.lead_agent_id`;

export function listWorkOrders(db: DB, projectId: string): WorkOrder[] {
  return (db.prepare(`${ORDER_SELECT} WHERE w.project_id = ? ORDER BY w.created_at DESC`).all(projectId) as any[]).map((row) => mapWorkOrder(db, row));
}

export function getWorkOrder(db: DB, id: string): WorkOrder | null {
  const row = db.prepare(`${ORDER_SELECT} WHERE w.id = ?`).get(id) as any;
  return row ? mapWorkOrder(db, row) : null;
}

export function ensureWorkOrderWorkspace(db: DB, orderId: string, project: Project, dataDir: string): WorkOrderWorkspace {
  const row = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(orderId) as any;
  if (!row) throw new HttpError(404, '没有找到这份群委托。');
  const workspace = ensureWorkOrderWorktree(
    {
      id: row.id,
      integrationBranch: row.integration_branch ?? null,
      integrationWorktreePath: row.integration_worktree_path ?? null,
      integrationBaseSha: row.integration_base_sha ?? null,
    },
    project,
    dataDir,
  );
  db.prepare('UPDATE work_orders SET integration_branch = ?, integration_worktree_path = ?, integration_base_sha = ?, updated_at = ? WHERE id = ?').run(
    workspace.branch,
    workspace.worktreePath,
    workspace.baseSha,
    nowIso(),
    orderId,
  );
  return workspace;
}

/**
 * Called after a task is accepted. Once every task in the work order is done,
 * the coordinator posts one final delivery card in the group.
 */
export function syncWorkOrderForTask(db: DB, taskId: string, now = new Date()): { workOrder: WorkOrder; messageId: string } | null {
  const task = getTask(db, taskId);
  if (!task?.workOrderId) return null;
  const row = db.prepare(`${ORDER_SELECT} WHERE w.id = ?`).get(task.workOrderId) as any;
  if (!row || row.status !== 'active') return null;
  const tasks = listTaskSummaries(db, task.projectId).filter((item) => item.workOrderId === row.id);
  if (tasks.length === 0 || tasks.some((item) => item.status !== 'done')) return null;
  const stamp = now.toISOString();
  const messageId = randomUUID();
  const lines = tasks.map((item) => {
    const summary = (item.latestRun?.summary || '').replace(/\s+/g, ' ').trim();
    return `- ${item.code}「${item.title}」${summary ? `：${summary.slice(0, 220)}` : ''}`;
  });
  const body = [
    `群委托「${row.title}」的 ${tasks.length} 项子任务已完成并交付。请核对测试与验收结论，再决定是否确认最终交付。`,
    ...lines,
  ].join('\n');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO group_messages (id, project_id, author_type, author_agent_id, kind, body, mentions, work_order_id, created_at)
       VALUES (?, ?, ?, ?, 'delivery', ?, '[]', ?, ?)`,
    ).run(messageId, row.project_id, row.lead_agent_id ? 'agent' : 'system', row.lead_agent_id ?? null, body, row.id, stamp);
    db.prepare(
      "UPDATE work_orders SET status = 'delivered', delivered_at = ?, updated_at = ?, delivery_message_id = ? WHERE id = ? AND status = 'active'",
    ).run(stamp, stamp, messageId, row.id);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* transaction may already be closed */
    }
    throw error;
  }
  addActivity(db, row.project_id, 'note', `大雁把群委托「${row.title}」的最终交付发到了群里，等你确认。`, {
    agentId: row.lead_agent_id ?? null,
    at: stamp,
  });
  return { workOrder: getWorkOrder(db, row.id)!, messageId };
}

export function acceptWorkOrder(db: DB, id: string, now = new Date(), project?: Project): WorkOrder {
  const row = db.prepare(`${ORDER_SELECT} WHERE w.id = ?`).get(id) as any;
  if (!row) throw new HttpError(404, '没有找到这份群委托。');
  if (row.status !== 'delivered') {
    throw new HttpError(
      409,
      row.status === 'accepted'
        ? '这份最终交付已经验收过了。'
        : row.status === 'rework'
          ? '这份群委托已退回返工，等待新的最终交付。'
          : '这份群委托还没有到最终交付阶段。',
    );
  }
  const stamp = now.toISOString();
  const targetProject = project ?? getProject(db, row.project_id);
  if (row.integration_branch && targetProject) {
    mergeIntegrationIntoBase(targetProject, row.integration_branch, `merge: 群委托「${row.title}」`, targetProject.baseBranch);
    removeWorkOrderWorktree(targetProject, row.integration_worktree_path ?? null);
  }
  db.prepare("UPDATE work_orders SET status = 'accepted', accepted_at = ?, updated_at = ? WHERE id = ?").run(stamp, stamp, id);
  db.prepare(
    `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, work_order_id, created_at)
     VALUES (?, ?, 'keeper', 'text', ?, '[]', ?, ?)`,
  ).run(randomUUID(), row.project_id, `我确认验收了群委托「${row.title}」的最终交付。`, row.id, stamp);
  addActivity(db, row.project_id, 'approve', `护林人验收通过了群委托「${row.title}」的最终交付${row.integration_branch ? `，已合入 ${targetProject?.baseBranch || '主分支'}` : ''}。`, { agentId: row.lead_agent_id ?? null, at: stamp });
  return getWorkOrder(db, id)!;
}

/**
 * The keeper can return a final delivery for rework. The old delivery card
 * stays in the timeline as history, but can no longer be accepted. New tasks
 * that depend on a task from this order are attached back to it and reopen it
 * for active work (see the coordinator task endpoint).
 */
export function returnWorkOrder(db: DB, id: string, feedback: string, now = new Date()): WorkOrder {
  const row = db.prepare(`${ORDER_SELECT} WHERE w.id = ?`).get(id) as any;
  if (!row) throw new HttpError(404, '没有找到这份群委托。');
  const note = feedback.trim();
  if (!note) throw new HttpError(400, '请写下需要返工的内容。');
  if (row.status === 'accepted') throw new HttpError(409, '这份群委托已经验收通过，不能再退回。');
  if (row.status === 'rework') throw new HttpError(409, '这份群委托已经在返工中了。');
  if (row.status !== 'delivered') throw new HttpError(409, '只有已发出最终交付卡的群委托才能退回返工。');
  const stamp = now.toISOString();
  db.prepare(
    "UPDATE work_orders SET status = 'rework', delivered_at = NULL, delivery_message_id = NULL, updated_at = ? WHERE id = ? AND status = 'delivered'",
  ).run(stamp, id);
  addActivity(db, row.project_id, 'note', `护林人退回了群委托「${row.title}」的最终交付：${note.slice(0, 220)}`, {
    agentId: row.lead_agent_id ?? null,
    at: stamp,
  });
  return getWorkOrder(db, id)!;
}

/**
 * Decide whether a batch of coordinator-created tasks is rework for an
 * existing order. An explicit workOrderId wins; otherwise a dependency on any
 * task of exactly one work order attaches the whole batch to that order.
 */
export function resolveWorkOrderForNewTasks(
  db: DB,
  projectId: string,
  dependencyIds: string[],
  newTaskIds: ReadonlySet<string>,
  requestedWorkOrderId?: string,
): WorkOrder | null {
  let order = requestedWorkOrderId ? getWorkOrder(db, requestedWorkOrderId) : null;
  if (requestedWorkOrderId && (!order || order.projectId !== projectId)) {
    throw new HttpError(400, '指定的群委托不在这个项目里。');
  }
  if (!order) {
    const orderIds = new Set<string>();
    for (const dependencyId of dependencyIds) {
      if (newTaskIds.has(dependencyId)) continue;
      const dependency = db.prepare('SELECT work_order_id FROM tasks WHERE id = ? AND project_id = ?').get(dependencyId, projectId) as any;
      if (dependency?.work_order_id) orderIds.add(dependency.work_order_id);
    }
    if (orderIds.size > 1) {
      throw new HttpError(400, '这批任务的前置分属多个群委托，请拆成多批，或用 workOrderId 明确指定返工对象。');
    }
    if (orderIds.size === 1) order = getWorkOrder(db, [...orderIds][0]!);
  }
  if (order?.status === 'accepted') {
    throw new HttpError(409, '这份群委托已经最终验收，不能再往它下面添加返工任务。');
  }
  return order;
}
