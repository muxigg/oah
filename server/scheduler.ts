import { randomUUID } from 'node:crypto';
import type {
  Priority,
  Project,
  Schedule,
  ScheduleCadence,
  ScheduleOccurrence,
  SchedulingReport,
} from '../shared/types';
import { addActivity, getAgent, getProject, getTask, listProjects, mapTask, nextTaskCode, type DB } from './db';
import type { AutoStartError, Publish, RunManager } from './runner';

const MISSED_GRACE_MS = 5 * 60 * 1000;
const TICK_INTERVAL_MS = Math.max(1000, Number(process.env.OAH_SCHEDULER_INTERVAL_MS) || 15_000);
const PRIORITY_WEIGHT: Record<string, number> = { high: 0, normal: 1, low: 2 };

function parseCadence(raw: string): ScheduleCadence {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && ['daily', 'weekdays', 'weekly', 'interval'].includes(parsed.type)) {
      return {
        type: parsed.type,
        time: typeof parsed.time === 'string' ? parsed.time : undefined,
        weekday: typeof parsed.weekday === 'number' ? parsed.weekday : undefined,
        intervalHours: typeof parsed.intervalHours === 'number' ? parsed.intervalHours : undefined,
      };
    }
  } catch {
    /* fall through to a valid default */
  }
  return { type: 'daily', time: '09:00' };
}

export function mapSchedule(row: any): Schedule {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    title: row.title,
    brief: row.brief || '',
    acceptance: row.acceptance || '',
    assigneeAgentId: row.assignee_agent_id ?? null,
    priority: (row.priority || 'normal') as Priority,
    autoStart: Boolean(row.auto_start),
    enabled: Boolean(row.enabled),
    cadence: parseCadence(row.cadence),
    timezone: row.timezone || '',
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at ?? null,
    lastTaskId: row.last_task_id ?? null,
    lastStatus: row.last_status ?? null,
    lastError: row.last_error || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapScheduleOccurrence(row: any): ScheduleOccurrence {
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    scheduledFor: row.scheduled_for,
    status: row.status,
    taskId: row.task_id ?? null,
    error: row.error || '',
    createdAt: row.created_at,
  };
}

export function listSchedules(db: DB, projectId: string): Schedule[] {
  return (db.prepare('SELECT * FROM schedules WHERE project_id = ? ORDER BY created_at ASC').all(projectId) as any[]).map(mapSchedule);
}

export function nextScheduleRun(cadence: ScheduleCadence, from: Date = new Date()): string {
  if (cadence.type === 'interval') {
    const hours = Math.max(0.001, Number(cadence.intervalHours) || 1);
    return new Date(from.getTime() + hours * 3_600_000).toISOString();
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(cadence.time || '09:00');
  const hour = match ? Number(match[1]) : 9;
  const minute = match ? Number(match[2]) : 0;
  const candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate(), hour, minute, 0, 0);
  if (cadence.type === 'daily') {
    if (candidate <= from) candidate.setDate(candidate.getDate() + 1);
    return candidate.toISOString();
  }
  if (cadence.type === 'weekdays') {
    while (candidate <= from || candidate.getDay() === 0 || candidate.getDay() === 6) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }
  const weekday = Math.min(6, Math.max(0, Number(cadence.weekday) || 1));
  candidate.setDate(candidate.getDate() + ((weekday - candidate.getDay() + 7) % 7));
  if (candidate <= from) candidate.setDate(candidate.getDate() + 7);
  return candidate.toISOString();
}

export interface MonthlyBudgetState {
  blocked: boolean;
  message: string;
  runs: number;
}

function getMonthlyBudgetState(db: DB, project: Project, now: Date): MonthlyBudgetState {
  const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
  const rows = db
    .prepare(
      `SELECT r.total_tokens, r.cost_usd
       FROM runs r JOIN tasks t ON t.id = r.task_id
       WHERE t.project_id = ? AND r.created_at >= ? AND r.created_at < ?`,
    )
    .all(project.id, start, end) as any[];
  let totalTokens = 0;
  let tokenRuns = 0;
  let costUsd = 0;
  let costRuns = 0;
  for (const row of rows) {
    if (row.total_tokens !== null && row.total_tokens !== undefined) {
      totalTokens += Number(row.total_tokens) || 0;
      tokenRuns += 1;
    }
    if (row.cost_usd !== null && row.cost_usd !== undefined) {
      costUsd += Number(row.cost_usd) || 0;
      costRuns += 1;
    }
  }
  const problems: string[] = [];
  if (project.budgetRuns !== null && rows.length >= project.budgetRuns) {
    problems.push(`本月运行 ${rows.length}/${project.budgetRuns} 轮，已到预算`);
  }
  if (project.budgetTokens !== null && tokenRuns > 0 && totalTokens >= project.budgetTokens) {
    problems.push(`本月 Token ${totalTokens.toLocaleString('en-US')}/${project.budgetTokens.toLocaleString('en-US')}，已到预算`);
  }
  if (project.budgetCostUsd !== null && costRuns > 0 && costUsd >= project.budgetCostUsd) {
    problems.push(`本月费用 $${costUsd.toFixed(2)}/$${project.budgetCostUsd.toFixed(2)}，已到预算`);
  }
  return { blocked: problems.length > 0, message: problems.join('；'), runs: rows.length };
}

function dependenciesDone(db: DB, task: ReturnType<typeof mapTask>): boolean {
  return task.dependsOn.every((dependencyId) => getTask(db, dependencyId)?.status === 'done');
}

function countReadyTasks(db: DB, projectId: string): number {
  const rows = db
    .prepare("SELECT * FROM tasks WHERE project_id = ? AND archived_at IS NULL AND status = 'todo' AND assignee_agent_id IS NOT NULL")
    .all(projectId) as any[];
  return rows
    .map(mapTask)
    .filter((task) => {
      const agent = task.assigneeAgentId ? getAgent(db, task.assigneeAgentId) : null;
      return Boolean(agent && !agent.retiredAt) && dependenciesDone(db, task);
    }).length;
}

export function getSchedulingReport(db: DB, manager: RunManager, projectId: string, now = new Date()): SchedulingReport | null {
  const project = getProject(db, projectId);
  if (!project) return null;
  const budget = getMonthlyBudgetState(db, project, now);
  const occurrences = db
    .prepare(
      `SELECT o.* FROM schedule_occurrences o
       JOIN schedules s ON s.id = o.schedule_id
       WHERE s.project_id = ? ORDER BY o.created_at DESC LIMIT 40`,
    )
    .all(projectId) as any[];
  return {
    config: {
      autoDispatchEnabled: project.autoDispatchEnabled,
      maxConcurrentRuns: project.maxConcurrentRuns,
      schedulerPaused: project.schedulerPaused,
    },
    schedules: listSchedules(db, projectId),
    recentOccurrences: occurrences.map(mapScheduleOccurrence),
    state: {
      activeRuns: manager.activeRunCountForProject(projectId),
      readyCount: countReadyTasks(db, projectId),
      budgetBlocked: budget.blocked,
      budgetMessage: budget.message,
    },
  };
}

export interface ScheduleRunResult {
  task: ReturnType<typeof getTask>;
  occurrence: ScheduleOccurrence;
}

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private db: DB,
    private manager: RunManager,
    private publish: Publish,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (error) {
        console.error('[woodland] schedule tick failed', error);
      }
    }, TICK_INTERVAL_MS);
    this.timer.unref?.();
    const initial = setTimeout(() => {
      try {
        this.tick();
      } catch (error) {
        console.error('[woodland] initial schedule tick failed', error);
      }
    }, 300);
    initial.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(now = new Date()): void {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const stamp = now.toISOString();
      const due = this.db
        .prepare(
          `SELECT s.*, p.scheduler_paused AS project_paused
           FROM schedules s JOIN projects p ON p.id = s.project_id
           WHERE s.enabled = 1 AND s.next_run_at <= ? ORDER BY s.next_run_at ASC`,
        )
        .all(stamp) as any[];
      for (const row of due) {
        const schedule = mapSchedule(row);
        const project = getProject(this.db, schedule.projectId);
        if (!project) continue;
        if (project.schedulerPaused) {
          this.skipDue(schedule, now, '自动调度已暂停');
        } else if (now.getTime() - new Date(schedule.nextRunAt).getTime() > MISSED_GRACE_MS) {
          this.skipDue(schedule, now, '林地未在计划时间运行，已错过本次计划');
        } else {
          this.fireDue(schedule, now);
        }
      }
      for (const project of listProjects(this.db)) {
        if (project.autoDispatchEnabled && !project.schedulerPaused) this.dispatchReadyTasks(project.id, now);
      }
    } finally {
      this.ticking = false;
    }
  }

  private skipDue(schedule: Schedule, now: Date, message: string): void {
    const stamp = now.toISOString();
    const next = nextScheduleRun(schedule.cadence, now);
    const claimed = this.db
      .prepare(
        `UPDATE schedules SET next_run_at = ?, last_run_at = ?, last_status = 'skipped', last_error = ?, last_task_id = NULL, updated_at = ?
         WHERE id = ? AND next_run_at = ?`,
      )
      .run(next, stamp, message, stamp, schedule.id, schedule.nextRunAt);
    if (Number(claimed.changes) === 0) return;
    this.db
      .prepare('INSERT OR IGNORE INTO schedule_occurrences (id, schedule_id, scheduled_for, status, task_id, error, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)')
      .run(randomUUID(), schedule.id, schedule.nextRunAt, 'skipped', message, stamp);
    this.publish('scheduling.updated', { projectId: schedule.projectId });
  }

  private fireDue(schedule: Schedule, now: Date): void {
    const stamp = now.toISOString();
    const next = nextScheduleRun(schedule.cadence, now);
    const claimed = this.db
      .prepare('UPDATE schedules SET next_run_at = ?, updated_at = ? WHERE id = ? AND next_run_at = ? AND enabled = 1')
      .run(next, stamp, schedule.id, schedule.nextRunAt);
    if (Number(claimed.changes) === 0) return;
    const occurrenceId = randomUUID();
    this.db
      .prepare('INSERT OR IGNORE INTO schedule_occurrences (id, schedule_id, scheduled_for, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(occurrenceId, schedule.id, schedule.nextRunAt, 'pending', '', stamp);
    this.createTaskForOccurrence(schedule, occurrenceId, now, false);
  }

  runNow(scheduleId: string, now = new Date()): ScheduleRunResult | null {
    const row = this.db.prepare('SELECT * FROM schedules WHERE id = ?').get(scheduleId) as any;
    if (!row) return null;
    const schedule = mapSchedule(row);
    const occurrenceId = randomUUID();
    this.db
      .prepare('INSERT INTO schedule_occurrences (id, schedule_id, scheduled_for, status, task_id, error, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)')
      .run(occurrenceId, schedule.id, `manual:${occurrenceId}`, 'pending', '', now.toISOString());
    return this.createTaskForOccurrence(schedule, occurrenceId, now, true);
  }

  private createTaskForOccurrence(schedule: Schedule, occurrenceId: string, now: Date, manual: boolean): ScheduleRunResult | null {
    const stamp = now.toISOString();
    const project = getProject(this.db, schedule.projectId);
    const assignee = schedule.assigneeAgentId ? getAgent(this.db, schedule.assigneeAgentId) : null;
    if (!project || !assignee || assignee.projectId !== project.id || assignee.retiredAt) {
      const message = assignee?.retiredAt ? `同事「${assignee.name}」已经离开林地` : '指定的同事不存在或已经离开林地';
      this.finishOccurrence(occurrenceId, 'skipped', null, message);
      this.setScheduleLast(schedule.id, now, 'skipped', message, null);
      return null;
    }
    const taskId = randomUUID();
    let code = '';
    try {
      this.db.exec('BEGIN IMMEDIATE');
      code = nextTaskCode(this.db, project.id);
      this.db
        .prepare(
          `INSERT INTO tasks (id, project_id, code, title, brief, acceptance, assignee_agent_id, priority, status, depends_on, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'todo', '[]', ?, ?)`,
        )
        .run(taskId, project.id, code, schedule.title, schedule.brief, schedule.acceptance, assignee.id, schedule.priority, stamp, stamp);
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* transaction may already be closed */
      }
      const message = error instanceof Error ? error.message : String(error);
      this.finishOccurrence(occurrenceId, 'error', null, message);
      this.setScheduleLast(schedule.id, now, 'error', message, null);
      return null;
    }
    addActivity(this.db, project.id, 'task', `定时计划「${schedule.name}」创建了任务「${schedule.title}」，交给 ${assignee.name}。`, {
      taskId,
      agentId: assignee.id,
      at: stamp,
    });
    this.publish('task.created', { taskId, projectId: project.id });
    let status = 'created';
    let error = '';
    if (schedule.autoStart) {
      const started = this.tryStartTask(taskId, project, now, manual);
      if (started.ok) status = 'started';
      else error = started.reason || '未能自动开工';
    }
    this.finishOccurrence(occurrenceId, status, taskId, error);
    this.setScheduleLast(schedule.id, now, status, error, taskId);
    return { task: getTask(this.db, taskId), occurrence: mapScheduleOccurrence(this.db.prepare('SELECT * FROM schedule_occurrences WHERE id = ?').get(occurrenceId)) };
  }

  private finishOccurrence(id: string, status: string, taskId: string | null, error: string): void {
    this.db.prepare('UPDATE schedule_occurrences SET status = ?, task_id = ?, error = ? WHERE id = ?').run(status, taskId, error, id);
  }

  private setScheduleLast(id: string, now: Date, status: string, error: string, taskId: string | null): void {
    const stamp = now.toISOString();
    this.db
      .prepare('UPDATE schedules SET last_run_at = ?, last_status = ?, last_error = ?, last_task_id = ?, updated_at = ? WHERE id = ?')
      .run(stamp, status, error, taskId, stamp, id);
    const row = this.db.prepare('SELECT project_id FROM schedules WHERE id = ?').get(id) as any;
    if (row) this.publish('scheduling.updated', { projectId: row.project_id });
  }

  private tryStartTask(taskId: string, project: Project, now: Date, manual: boolean): { ok: boolean; reason?: string } {
    if (!manual && project.schedulerPaused) return { ok: false, reason: '自动调度已暂停' };
    const budget = getMonthlyBudgetState(this.db, project, now);
    if (budget.blocked) return { ok: false, reason: budget.message };
    if (this.manager.activeRunCountForProject(project.id) >= Math.max(1, project.maxConcurrentRuns)) {
      return { ok: false, reason: '并发名额已满，任务留在待办' };
    }
    const task = getTask(this.db, taskId);
    if (!task || !task.assigneeAgentId) return { ok: false, reason: '任务还没有指定同事' };
    const agent = getAgent(this.db, task.assigneeAgentId);
    if (!agent || agent.retiredAt) return { ok: false, reason: '指定的同事不在岗' };
    if (this.manager.activeCountForAgent(agent.id) > 0) {
      return { ok: false, reason: `${agent.name} 正在处理另一项任务` };
    }
    try {
      this.manager.startTask(taskId, 'dispatch');
      this.db.prepare("UPDATE schedule_occurrences SET status = 'started' WHERE task_id = ? AND status = 'created'").run(taskId);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  dispatchReadyTasks(projectId: string, now = new Date()): { started: Array<{ id: string; code: string; title: string; agentName: string }>; errors: AutoStartError[] } {
    const project = getProject(this.db, projectId);
    if (!project || !project.autoDispatchEnabled || project.schedulerPaused) return { started: [], errors: [] };
    let capacity = Math.max(0, Math.max(1, project.maxConcurrentRuns) - this.manager.activeRunCountForProject(projectId));
    const started: Array<{ id: string; code: string; title: string; agentName: string }> = [];
    const errors: AutoStartError[] = [];
    if (capacity === 0) return { started, errors };
    if (getMonthlyBudgetState(this.db, project, now).blocked) return { started, errors };
    const rows = this.db
      .prepare("SELECT * FROM tasks WHERE project_id = ? AND archived_at IS NULL AND status = 'todo' AND assignee_agent_id IS NOT NULL")
      .all(projectId) as any[];
    const candidates = rows.map(mapTask).sort(
      (a, b) =>
        (PRIORITY_WEIGHT[a.priority] ?? 1) - (PRIORITY_WEIGHT[b.priority] ?? 1) ||
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
    for (const task of candidates) {
      if (capacity <= 0) break;
      if (!dependenciesDone(this.db, task)) continue;
      const agent = task.assigneeAgentId ? getAgent(this.db, task.assigneeAgentId) : null;
      if (!agent || agent.retiredAt) continue;
      if (this.manager.activeCountForAgent(agent.id) > 0) continue;
      const result = this.tryStartTask(task.id, project, now, false);
      if (result.ok) {
        started.push({ id: task.id, code: task.code, title: task.title, agentName: agent.name });
        capacity -= 1;
      } else if (result.reason) {
        errors.push({ id: task.id, code: task.code, title: task.title, message: result.reason });
      }
    }
    if (started.length > 0) this.publish('scheduling.dispatch', { projectId, started: started.map((item) => item.id) });
    return { started, errors };
  }
}
