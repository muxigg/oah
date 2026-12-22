import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PlanDraft, PlanDraftApplied, PlanDraftSchedule, PlanDraftTask } from '../shared/types';
import { getAgent, listActiveAgents, listTaskSummaries, nextTaskCode, nowIso, type DB } from './db';
import { HttpError } from './errors';
import { nextScheduleRun } from './scheduleTime';

const cadenceSchema = z.object({
  type: z.enum(['daily', 'weekdays', 'weekly', 'interval']),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间请使用 24 小时制 HH:mm').optional(),
  weekday: z.number().int().min(0).max(6).optional(),
  intervalHours: z.number().min(0.001).max(168).optional(),
});

const taskSchema = z.object({
  key: z.string().trim().regex(/^[A-Za-z0-9_-]{1,32}$/, 'key 只能使用字母、数字、下划线或连字符').optional(),
  title: z.string().trim().min(1, '任务标题不能为空').max(100, '任务标题不能超过 100 个字'),
  brief: z.string().trim().max(20_000).optional().default(''),
  acceptance: z.string().trim().max(12_000).optional().default(''),
  assignee: z.string().trim().max(100).optional(),
  assigneeAgentId: z.string().trim().max(100).optional(),
  priority: z.enum(['low', 'normal', 'high']).optional().default('normal'),
  dependsOn: z.array(z.string().trim().min(1)).max(20).optional().default([]),
});

const scheduleSchema = z.object({
  name: z.string().trim().min(1, '请给定时计划起个名字').max(60, '名字不要超过 60 个字'),
  title: z.string().trim().min(1, '请填写定时任务标题').max(100, '任务标题不要超过 100 个字'),
  brief: z.string().trim().max(20_000).optional().default(''),
  acceptance: z.string().trim().max(12_000).optional().default(''),
  assignee: z.string().trim().max(100).optional(),
  assigneeAgentId: z.string().trim().max(100).optional(),
  priority: z.enum(['low', 'normal', 'high']).optional().default('normal'),
  autoStart: z.boolean().optional().default(true),
  cadence: cadenceSchema,
  timezone: z.string().trim().max(80).optional().default(''),
});

export const planDraftSchema = z
  .object({
    title: z.string().trim().min(1, '请填写草案标题').max(100, '草案标题不要超过 100 个字'),
    summary: z.string().trim().max(3000, '草案说明不要超过 3,000 个字').optional().default(''),
    tasks: z.array(taskSchema).max(12, '草案最多包含 12 项后续任务').optional().default([]),
    schedules: z.array(scheduleSchema).max(4, '草案最多包含 4 条定时计划').optional().default([]),
  })
  .refine((value) => value.tasks.length + value.schedules.length > 0, { message: '草案至少需要包含一项后续任务或一条定时计划' });

type DraftInput = z.infer<typeof planDraftSchema>;
type DraftTaskInput = z.infer<typeof taskSchema>;

function normalizeCadence(cadence: z.infer<typeof cadenceSchema>): PlanDraftSchedule['cadence'] {
  if (cadence.type === 'interval') return { type: 'interval', intervalHours: cadence.intervalHours ?? 1 };
  if (cadence.type === 'weekly') return { type: 'weekly', time: cadence.time ?? '09:00', weekday: cadence.weekday ?? 1 };
  return { type: cadence.type, time: cadence.time ?? '09:00' };
}

function resolveAssignee(db: DB, projectId: string, raw: string | undefined, label: string, required: boolean): string | null {
  const wanted = raw?.trim();
  if (!wanted) {
    if (required) throw new HttpError(400, `${label}需要指定一位在职同事。`);
    return null;
  }
  const active = listActiveAgents(db, projectId);
  const matches = active.filter((agent) => agent.id === wanted || agent.name === wanted || agent.name.toLowerCase() === wanted.toLowerCase());
  if (matches.length === 0) throw new HttpError(400, `${label}找不到同事「${wanted}」。可以先运行 team 查看可用的名字和 id。`);
  if (matches.length > 1) throw new HttpError(400, `${label}的同事名字「${wanted}」不唯一，请改用 team 里显示的 id。`);
  return matches[0].id;
}

function normalizeProposal(db: DB, projectId: string, input: DraftInput): { tasks: PlanDraftTask[]; schedules: PlanDraftSchedule[] } {
  const existing = listTaskSummaries(db, projectId);
  const existingByCode = new Map(existing.map((task) => [task.code.toUpperCase(), task]));
  const keys = input.tasks.map((task, index) => task.key?.trim() || `step-${index + 1}`);
  const keyByLower = new Map<string, string>();
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (keyByLower.has(lower) || existingByCode.has(key.toUpperCase())) {
      throw new HttpError(400, `key「${key}」重复，或者和已有任务编号冲突。`);
    }
    keyByLower.set(lower, key);
  }

  const tasks: PlanDraftTask[] = input.tasks.map((spec: DraftTaskInput, index) => {
    const key = keys[index];
    const dependsOn: string[] = [];
    for (const rawReference of spec.dependsOn) {
      const reference = rawReference.trim();
      if (!reference) continue;
      const byCode = existingByCode.get(reference.toUpperCase());
      if (byCode) {
        dependsOn.push(byCode.code);
        continue;
      }
      const byKey = keyByLower.get(reference.toLowerCase());
      if (byKey) {
        if (byKey.toLowerCase() === key.toLowerCase()) throw new HttpError(400, `任务「${spec.title}」不能把自己的 key 当作前置依赖。`);
        dependsOn.push(byKey);
        continue;
      }
      throw new HttpError(400, `前置依赖「${reference}」不存在。请使用现有任务编号（例如 T-004）或同一份草案中的 key。`);
    }
    return {
      key,
      title: spec.title,
      brief: spec.brief,
      acceptance: spec.acceptance,
      assigneeAgentId: resolveAssignee(db, projectId, spec.assigneeAgentId || spec.assignee, `任务「${spec.title}」`, false),
      priority: spec.priority,
      dependsOn: [...new Set(dependsOn)],
    };
  });

  // Validate cycles among tasks in this draft before anything is saved.
  const graph = new Map<string, string[]>();
  for (const task of tasks) graph.set(task.key, task.dependsOn.filter((ref) => keyByLower.has(ref.toLowerCase())));
  const marks = new Map<string, 1 | 2>();
  const visit = (key: string) => {
    const mark = marks.get(key);
    if (mark === 1) throw new HttpError(400, '草案中的后续任务 dependsOn 形成了一个循环，请调整前置关系。');
    if (mark === 2) return;
    marks.set(key, 1);
    for (const dependency of graph.get(key) || []) visit(dependency);
    marks.set(key, 2);
  };
  for (const task of tasks) visit(task.key);

  const schedules: PlanDraftSchedule[] = input.schedules.map((spec) => ({
    name: spec.name,
    title: spec.title,
    brief: spec.brief,
    acceptance: spec.acceptance,
    assigneeAgentId: resolveAssignee(db, projectId, spec.assigneeAgentId || spec.assignee, `定时计划「${spec.name}」`, true)!,
    priority: spec.priority,
    autoStart: spec.autoStart,
    cadence: normalizeCadence(spec.cadence),
    timezone: spec.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
  }));
  return { tasks, schedules };
}

function mapPlanDraft(row: any): PlanDraft {
  let payload: { tasks?: PlanDraftTask[]; schedules?: PlanDraftSchedule[] } = {};
  let applied: PlanDraftApplied | null = null;
  try {
    payload = JSON.parse(row.payload || '{}');
  } catch {
    /* keep an empty proposal if stored data is malformed */
  }
  if (row.applied) {
    try {
      applied = JSON.parse(row.applied);
    } catch {
      applied = null;
    }
  }
  return {
    id: row.id,
    projectId: row.project_id,
    agentId: row.agent_id ?? null,
    agentName: row.agent_name || '一位同事',
    title: row.title,
    summary: row.summary || '',
    tasks: Array.isArray(payload.tasks) ? payload.tasks : [],
    schedules: Array.isArray(payload.schedules) ? payload.schedules : [],
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at ?? null,
    applied,
  };
}

const DRAFT_SELECT = `SELECT d.*, a.name AS agent_name FROM plan_drafts d LEFT JOIN agents a ON a.id = d.agent_id`;

export function listPlanDrafts(db: DB, projectId: string, limit = 20): PlanDraft[] {
  return (
    db.prepare(`${DRAFT_SELECT} WHERE d.project_id = ? ORDER BY CASE WHEN d.status = 'pending' THEN 0 ELSE 1 END, d.created_at DESC LIMIT ?`).all(projectId, limit) as any[]
  ).map(mapPlanDraft);
}

export function getPlanDraft(db: DB, draftId: string): PlanDraft | null {
  const row = db.prepare(`${DRAFT_SELECT} WHERE d.id = ?`).get(draftId) as any;
  return row ? mapPlanDraft(row) : null;
}

export function createPlanDraft(db: DB, projectId: string, agentId: string, input: unknown): PlanDraft {
  const parsed = planDraftSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path?.length ? `${issue.path.join('.')}：` : '';
    throw new HttpError(400, `${where}${issue?.message || '草案内容不符合要求'}`);
  }
  const normalized = normalizeProposal(db, projectId, parsed.data);
  const id = randomUUID();
  const stamp = nowIso();
  db.prepare(
    'INSERT INTO plan_drafts (id, project_id, agent_id, title, summary, payload, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, projectId, agentId, parsed.data.title, parsed.data.summary, JSON.stringify(normalized), 'pending', stamp);
  return getPlanDraft(db, id)!;
}

export function approvePlanDraft(
  db: DB,
  draftId: string,
  now = new Date(),
): { draft: PlanDraft; applied: PlanDraftApplied; projectId: string; workOrderId: string | null } {
  const row = db.prepare('SELECT * FROM plan_drafts WHERE id = ?').get(draftId) as any;
  if (!row) throw new HttpError(404, '没有找到这份计划草案。');
  if (row.status !== 'pending') throw new HttpError(409, '这份计划草案已经处理过了。');
  const draft = mapPlanDraft({ ...row, agent_name: (db.prepare('SELECT name FROM agents WHERE id = ?').get(row.agent_id) as any)?.name });
  const projectId = row.project_id;
  const existing = listTaskSummaries(db, projectId);
  const existingByCode = new Map(existing.map((task) => [task.code.toUpperCase(), task]));
  const taskIds = draft.tasks.map(() => randomUUID());
  const keyToId = new Map<string, string>();
  draft.tasks.forEach((task, index) => keyToId.set(task.key.toLowerCase(), taskIds[index]));
  const lowerKeyToId = new Map(keyToId);

  const preparedTasks = draft.tasks.map((task, index) => {
    let assigneeId: string | null = null;
    if (task.assigneeAgentId) {
      const agent = getAgent(db, task.assigneeAgentId);
      if (!agent || agent.projectId !== projectId || agent.retiredAt) {
        throw new HttpError(409, `不能启用草案：同事「${agent?.name || '未知'}」已经不在岗。`);
      }
      assigneeId = agent.id;
    }
    const dependencyIds: string[] = [];
    for (const reference of task.dependsOn) {
      const byCode = existingByCode.get(reference.toUpperCase());
      if (byCode) {
        dependencyIds.push(byCode.id);
        continue;
      }
      const byKey = lowerKeyToId.get(reference.toLowerCase());
      if (byKey) {
        if (byKey === taskIds[index]) throw new HttpError(400, '草案中的任务不能依赖自己。');
        dependencyIds.push(byKey);
      } else {
        throw new HttpError(409, `不能启用草案：前置「${reference}」已经不存在。`);
      }
    }
    return { ...task, assigneeId, dependencyIds: [...new Set(dependencyIds)] };
  });

  const preparedSchedules = draft.schedules.map((schedule) => {
    const agent = getAgent(db, schedule.assigneeAgentId);
    if (!agent || agent.projectId !== projectId || agent.retiredAt) {
      throw new HttpError(409, `不能启用草案：定时计划「${schedule.name}」的同事已经不在岗。`);
    }
    return schedule;
  });

  const stamp = now.toISOString();
  const workOrderId = preparedTasks.length > 0 ? randomUUID() : null;
  const appliedTasks: PlanDraftApplied['tasks'] = [];
  const appliedSchedules: PlanDraftApplied['schedules'] = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    const codeById = new Map<string, string>();
    for (let index = 0; index < preparedTasks.length; index += 1) {
      const task = preparedTasks[index];
      const id = taskIds[index];
      const code = nextTaskCode(db, projectId);
      db.prepare(
        `INSERT INTO tasks (id, project_id, code, title, brief, acceptance, assignee_agent_id, priority, status, depends_on, work_order_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, ?, ?)`,
      ).run(id, projectId, code, task.title, task.brief, task.acceptance, task.assigneeId, task.priority, JSON.stringify(task.dependencyIds), workOrderId, stamp, stamp);
      codeById.set(id, code);
    }
    if (workOrderId) {
      db.prepare(
        `INSERT INTO work_orders (id, project_id, title, summary, lead_agent_id, created_from_draft_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      ).run(workOrderId, projectId, draft.title, draft.summary, draft.agentId, draft.id, stamp, stamp);
    }
    for (let index = 0; index < preparedTasks.length; index += 1) {
      const task = preparedTasks[index];
      appliedTasks.push({
        id: taskIds[index],
        code: codeById.get(taskIds[index])!,
        title: task.title,
        assigneeName: task.assigneeId ? getAgent(db, task.assigneeId)?.name || null : null,
        dependsOn: task.dependencyIds.map((id) => existing.find((item) => item.id === id)?.code || codeById.get(id) || id),
      });
    }
    for (const schedule of preparedSchedules) {
      const id = randomUUID();
      const nextRunAt = nextScheduleRun(schedule.cadence, now);
      db.prepare(
        `INSERT INTO schedules (id, project_id, name, title, brief, acceptance, assignee_agent_id, priority, auto_start, enabled, cadence, timezone, next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
      ).run(id, projectId, schedule.name, schedule.title, schedule.brief, schedule.acceptance, schedule.assigneeAgentId, schedule.priority, schedule.autoStart ? 1 : 0, JSON.stringify(schedule.cadence), schedule.timezone, nextRunAt, stamp, stamp);
      appliedSchedules.push({ id, name: schedule.name, nextRunAt });
    }
    const applied: PlanDraftApplied = { tasks: appliedTasks, schedules: appliedSchedules };
    db.prepare("UPDATE plan_drafts SET status = 'approved', decided_at = ?, applied = ? WHERE id = ? AND status = 'pending'").run(stamp, JSON.stringify(applied), draft.id);
    db.exec('COMMIT');
    return { draft: getPlanDraft(db, draft.id)!, applied, projectId, workOrderId };
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* transaction may already be closed */
    }
    throw error instanceof HttpError ? error : new HttpError(409, `确认草案失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

export function dismissPlanDraft(db: DB, draftId: string, now = new Date()): PlanDraft {
  const row = db.prepare('SELECT * FROM plan_drafts WHERE id = ?').get(draftId) as any;
  if (!row) throw new HttpError(404, '没有找到这份计划草案。');
  if (row.status !== 'pending') throw new HttpError(409, '这份计划草案已经处理过了。');
  db.prepare("UPDATE plan_drafts SET status = 'dismissed', decided_at = ? WHERE id = ?").run(now.toISOString(), draftId);
  return getPlanDraft(db, draftId)!;
}
