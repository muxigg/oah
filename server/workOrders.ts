import { randomUUID } from 'node:crypto';
import type { Project, Task, TaskSummary, WorkOrder } from '../shared/types';
import { addActivity, getAgent, getProject, getRole, getTask, listActiveAgents, listTaskSummaries, nextTaskCode, nowIso, type DB } from './db';
import { HttpError } from './errors';
import { getBranchSha, gitStatusShort, ensureWorkOrderWorktree, mergeIntegrationIntoBase, removeWorkOrderWorktree, type WorkOrderWorkspace } from './git';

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
    sourceMessageId: row.source_message_id ?? null,
    deliverySha: row.delivery_sha ?? null,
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

export function reviewVerdict(summary: string): 'passed' | 'changes' | 'missing' {
  const headings = summary.matchAll(/^[\t #*_【-]*(?:交付|验收|测试|评审)结论[\s*_】]*[：:][\s*_]*(需修改|需要修改|未通过|不通过|失败|通过)/gmu);
  let passed = false;
  for (const [, result] of headings) {
    // A positive heading must not mask a later failed test or review.
    if (result !== '通过') return 'changes';
    passed = true;
  }
  return passed ? 'passed' : 'missing';
}

export function needsChanges(summary: string): boolean {
  return reviewVerdict(summary) === 'changes';
}

export function readyToDeliver(tasks: TaskSummary[]): boolean {
  return tasks.length > 0 && tasks.every(t => t.status === 'done' && !needsChanges(t.latestRun?.summary ?? ''));
}

export function integrationHead(db: DB, order: WorkOrder) {
  return order.integrationBranch ? getBranchSha(getProject(db, order.projectId)!.repoPath, order.integrationBranch) : null;
}

export function isVerifier(db: DB, task: Task) {
  const owner = task.assigneeAgentId && getAgent(db, task.assigneeAgentId);
  return !!owner && ['woodpecker', 'owl'].includes(getRole(db, owner.roleId)?.species ?? '');
}

// If another implementation lands after the test, its old verdict cannot cover
// that new head. Keep the accepted task intact and create a fresh verification.
export function ensureCurrentVerification(db: DB, order: WorkOrder, tasks: TaskSummary[], head: string | null) {
  if (!head) return true;
  const checks = tasks.filter(t => isVerifier(db,t)).sort((a,b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  if (!checks.length || checks.some(t => (t.mergeCommit ?? t.baseSha) === head)) return true;
  const check = checks[0];
  const owner = getAgent(db,check.assigneeAgentId!);
  if (!owner || owner.retiredAt) throw new HttpError(409, '原复验负责人已不在岗，请重新邀请或指派复验任务。');
  const id = randomUUID();
  const stamp = nowIso();
  const code = nextTaskCode(db,order.projectId);
  const title = `复验 ${check.code} · 集成版本 ${head.slice(0,8)}`;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO tasks(id,project_id,code,title,brief,acceptance,assignee_agent_id,priority,status,depends_on,work_order_id,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'high','todo',?,?,?,?)`).run(id,order.projectId,code,title,
        `在最新集成版本上复验，给出明确结论。\n${check.brief.slice(0,12000)}`,check.acceptance,owner.id,JSON.stringify(tasks.map(t=>t.id)),order.id,stamp,stamp);
    db.prepare(`INSERT INTO group_messages(id,project_id,author_type,kind,body,task_id,work_order_id,created_at)
      VALUES(?,?,'system','system',?,?,?,?)`).run(randomUUID(),order.projectId,`上次验证后又有改动，已安排 ${owner.name} 复验（${code}）。`,id,order.id,stamp);
    db.exec('COMMIT');
    return false;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// The original reviewer returns to todo, depending on the repair. Its next run tests
// the new integration head and supersedes the failing verdict without erasing it.
export function requestRevision(db: DB, task: TaskSummary, feedback: string, leadId: string, refreshOnly = false) {
  if (!task.workOrderId || task.status !== 'awaiting_review' || !task.latestRun || task.archivedAt) throw new HttpError(409, '任务已不在待内审状态。');
  const order = getWorkOrder(db, task.workOrderId);
  if (order?.status !== 'active') throw new HttpError(409, '群委托不在进行中。');
  const state = db.prepare('SELECT revisions FROM tasks WHERE id=?').get(task.id)!;
  if (Number(state.revisions) >= 3) throw new HttpError(409, '已连续返工 3 次，请人工核对后退回修改。');
  const stamp = nowIso();
  const deps = [...task.dependsOn];
  const detail = feedback.trim().slice(0, 6000);
  const isCheck = isVerifier(db, task);
  let note = `请修正 ${task.code} 后重新验证。`;
  const developers = listActiveAgents(db, task.projectId).filter(a => getRole(db, a.roleId)?.species === 'beaver');
  const developer = developers.find(a => deps.some(id => getTask(db, id)?.assigneeAgentId === a.id)) ?? developers[0];
  db.exec('BEGIN IMMEDIATE');
  try {
    if (refreshOnly) note = `请在最新集成版本重新验证 ${task.code} 并给出明确结论。`;
    else if (isCheck) {
      if (!developer) throw new HttpError(409, '没有在岗开发工程师，无法自动修复，请人工指派。');
      const id = randomUUID();
      const code = nextTaskCode(db, task.projectId);
      db.prepare(`INSERT INTO tasks(id,project_id,code,title,brief,acceptance,assignee_agent_id,priority,status,depends_on,work_order_id,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,'high','todo',?,?,?,?)`).run(id, task.projectId, code,
          `修复 ${task.code} 发现的问题（第 ${Number(state.revisions) + 1} 轮）`,
          `${task.title}\n${detail}`, '修复上述问题，补充回归验证并列出验证结果。', developer.id, JSON.stringify(deps), order.id, stamp, stamp);
      deps.push(id);
      note = `已将修复任务 ${code} 交给 ${developer.name}，合入后自动复验 ${task.code}。`;
    }
    const changed = db.prepare(`UPDATE tasks SET status='todo',revisions=revisions+1,depends_on=?,pending_feedback=?,updated_at=?
      WHERE id=? AND status='awaiting_review' AND ?=(SELECT id FROM runs WHERE task_id=? ORDER BY seq DESC LIMIT 1)`)
      .run(JSON.stringify(deps), `${note}\n${detail}`, stamp, task.id, task.latestRun.id, task.id);
    if (!changed.changes) throw new HttpError(409, '已经有新的交付轮次。');
    db.prepare(`INSERT INTO group_messages(id,project_id,author_type,author_agent_id,kind,body,task_id,work_order_id,created_at)
      VALUES(?,?,'agent',?,'task_update',?,?,?,?)`).run(randomUUID(), task.projectId, leadId, `${note}\n${detail.slice(0, 600)}`, task.id, order.id, stamp);
    db.exec('COMMIT');
    return note;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Called after a task is accepted. Once every task in the work order is done,
 * the coordinator posts one final delivery card in the group.
 */
export function syncWorkOrderForTask(db: DB, taskId: string, now = new Date(), summary?: string, expectedSha?: string | null): { workOrder: WorkOrder; messageId: string } | null {
  const task = getTask(db, taskId);
  if (!task?.workOrderId) return null;
  const row = db.prepare(`${ORDER_SELECT} WHERE w.id = ?`).get(task.workOrderId) as any;
  if (!row || row.status !== 'active') return null;
  const tasks = listTaskSummaries(db, task.projectId).filter((item) => item.workOrderId === row.id);
  if (!readyToDeliver(tasks)) return null;
  const sha = integrationHead(db, mapWorkOrder(db, row));
  if (expectedSha !== undefined && sha !== expectedSha) throw new HttpError(409, '集成版本已改变，请重新汇总。');
  const stamp = now.toISOString();
  const messageId = randomUUID();
  const lines = tasks.map((item) => {
    const summary = (item.latestRun?.summary || '').replace(/\s+/g, ' ').trim();
    return `- ${item.code}「${item.title}」${summary ? `：${summary.slice(0, 220)}` : ''}`;
  });
  const body = summary?.trim() || [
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
      "UPDATE work_orders SET status = 'delivered', delivered_at = ?, updated_at = ?, delivery_message_id = ?, delivery_sha = ? WHERE id = ? AND status = 'active'",
    ).run(stamp, stamp, messageId, sha, row.id);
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
  if (!readyToDeliver(listTaskSummaries(db, row.project_id).filter(task => task.workOrderId === id))) {
    throw new HttpError(409, '仍有未通过的任务，不能最终验收。');
  }
  if (row.integration_branch && targetProject) {
    if (!row.delivery_sha || getBranchSha(targetProject.repoPath, row.integration_branch) !== row.delivery_sha ||
        (row.integration_worktree_path && gitStatusShort(row.integration_worktree_path))) {
      throw new HttpError(409, '交付版本有变动或存在未提交修改，请退回后重新核对。');
    }
    mergeIntegrationIntoBase(targetProject, row.delivery_sha, `merge: 群委托「${row.title}」`, targetProject.baseBranch);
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
  if (order?.status === 'delivered') throw new HttpError(409, '请先在群里退回这份最终交付，再安排返工。');
  if (order?.status === 'accepted') {
    throw new HttpError(409, '这份群委托已经最终验收，不能再往它下面添加返工任务。');
  }
  return order;
}
