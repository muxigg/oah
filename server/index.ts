import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { APP_VERSION, dataDir, port } from './config';
import {
  addActivity,
  getAgent,
  getProject,
  getRole,
  getRun,
  getTask,
  listActivity,
  listAgents,
  listActiveAgents,
  listProjects,
  listRoles,
  listRunEvents,
  listTaskSummaries,
  mapAgent,
  mapReviewComment,
  mapRun,
  mapTask,
  nextTaskCode,
  nowIso,
  openDatabase,
  type DB,
} from './db';
import { HttpError } from './errors';
import { getTaskDiff, validateRepo } from './git';
import { RunManager } from './runner';
import { probeRuntimes, runtimeMeta } from './runtimes';
import {
  credentialKindForAdapter,
  deleteRuntimeCredential,
  getRuntimeCredential,
  getRuntimeProfileEnv,
  isValidCredentialKind,
  prepareRuntimeCredentials,
  saveRuntimeCredential,
} from './credentialVault';
import { connectDesktopCredentialBridge } from './desktopCredentialBridge';
import { adapterPluginsDir, discoverAgentAdapters } from './adapterPlugins';
import { probeAcpStdio } from './acpStdio';
import {
  createRuntimeProfile,
  exportRuntimeProfileTemplate,
  getRuntimeProfile,
  importRuntimeProfileTemplate,
  listRuntimeProfileVersions,
  listRuntimeProfiles,
  restoreRuntimeProfileVersion,
  updateRuntimeProfile,
} from './runtimeProfiles';
import { ensureDemoProject, getOrCreateDemoProject, seedBuiltinRoles } from './seed';
import { runProjectTests } from './testRunner';
import {
  backupFilePath,
  backupsReport,
  createBackup,
  deleteBackup,
  isBackupName,
  pruneBackups,
  restoreBackup,
  startDailyBackupSchedule,
} from './backups';
import { cleanupWorktrees, getWorkspaceReport } from './workspaces';
import { deleteProjectData } from './projectDeletion';
import { getDiagnostics } from './diagnostics';
import { Scheduler, getSchedulingReport, listSchedules, mapSchedule, nextScheduleRun } from './scheduler';
import { approvePlanDraft, createPlanDraft, dismissPlanDraft, getPlanDraft, listPlanDrafts } from './planDrafts';
import { createConfirmationRequest, getConfirmationRequest, getGroupMessage, listGroupChat, postKeeperMessage } from './groupChat';
import { acceptWorkOrder, getWorkOrder, resolveWorkOrderForNewTasks, returnWorkOrder } from './workOrders';
import { sendTeamMessage, teamAnswer, teamMessageSchema } from './teamMessages';
import { CoordinatorChat } from './groupChatRunner';
import { SPECIES, SPECIES_ORDER, isSpeciesId } from '../shared/species';
import { acceptanceItems } from '../shared/checklist';
import { diffLineAnchor, parseUnifiedDiff } from '../shared/diff-view';
import { defaultRolePolicy } from '../shared/policy';
import type { SandboxMode, ToolGroup } from '../shared/policy';
import type {
  ProjectBundle,
  ScheduleCadence,
  TaskDetail,
  TaskDiff,
  UsageByAgent,
  UsageByModel,
  UsageBudget,
  UsageCounts,
  UsageAlert,
  UsageDay,
  UsageReport,
  UsageRun,
} from '../shared/types';

const dir = dataDir();
const listenPort = port();
const db: DB = openDatabase(dir);
seedBuiltinRoles(db);
ensureDemoProject(db, dir);
connectDesktopCredentialBridge();
await prepareRuntimeCredentials(db);
const adaptersDir = adapterPluginsDir(dir);
await discoverAgentAdapters(adaptersDir);

/* ------------------------------- event stream ------------------------------ */

const clients = new Set<Response>();

function broadcast(reason: string, payload: Record<string, unknown> = {}): void {
  const line = `data: ${JSON.stringify({ reason, ...payload, at: nowIso() })}\n\n`;
  for (const res of clients) {
    try {
      res.write(line);
    } catch {
      clients.delete(res);
    }
  }
}

const coordinatorChat = new CoordinatorChat(db, dir, broadcast, projectId => scheduler.dispatchReadyTasks(projectId));
const manager = new RunManager(db, dir, broadcast, (taskId) => {
  coordinatorChat.enqueueWorkOrderReview(taskId);
}, taskId => coordinatorChat.enqueueBlocker(taskId));
const scheduler = new Scheduler(db, manager, broadcast);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// A packaged desktop window receives a per-launch token from Electron. The
// renderer's session attaches it to every API request and to SSE/downloads.
// Agent helper CLIs keep their separate, run-scoped OAH_AGENT_BADGE tokens.
const desktopToken = String(process.env.OAH_DESKTOP_TOKEN || '').trim();
if (desktopToken) {
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') && !req.path.startsWith('/api/agent-tools/')) {
      if (req.get('x-woodland-desktop-token') !== desktopToken) {
        res.status(401).json({ error: '这个窗口没有桌面会话授权。' });
        return;
      }
    }
    next();
  });
}

/* --------------------------------- helpers -------------------------------- */

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path?.length ? `${issue.path.join('.')}：` : '';
    throw new HttpError(400, `${where}${issue?.message || '填写的内容不符合要求'}`);
  }
  return parsed.data;
}

function requireProject(id: string) {
  const project = getProject(db, id);
  if (!project) throw new HttpError(404, '没有找到这个栖息地（项目）。');
  return project;
}

function requireTask(id: string) {
  const task = getTask(db, id);
  if (!task) throw new HttpError(404, '没有找到这项任务。');
  return task;
}

function requireAgent(id: string) {
  const agent = getAgent(db, id);
  if (!agent) throw new HttpError(404, '没有找到这位同事。');
  return agent;
}

function agentLabel(agentId: string | null): string {
  if (!agentId) return '一位同事';
  const agent = getAgent(db, agentId);
  if (!agent) return '一位同事';
  return agent.name;
}

/* ----------------------------------- SSE ---------------------------------- */

app.get('/api/stream', (req: Request, res: Response) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': woodland connected\n\n');
  clients.add(res);
  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      /* cleaned up below */
    }
  }, 15_000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
});

/* --------------------------------- bootstrap ------------------------------- */

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'woodland', version: APP_VERSION });
});

app.get('/api/runtimes', async (req, res) => {
  res.json(await probeRuntimes(req.query.refresh === '1'));
});

app.post('/api/runtime-adapters/discover', async (_req, res) => {
  const report = await discoverAgentAdapters(adaptersDir);
  res.json({ ...report, runtimes: await probeRuntimes(true) });
});

const runtimeProfileSchema = z.object({
  name: z.string().trim().min(1, '请给 Agent 配置起个名字。').max(40, '配置名字不要超过 40 个字'),
  adapterId: z.string().min(1, '请选择运行方式'),
  model: z.string().trim().max(100).nullable().optional(),
  enabled: z.boolean().optional(),
  settings: z.unknown().optional(),
});

const runtimeCredentialSchema = z.object({
  value: z.string().trim().min(1, '请输入要保存的值').max(8192, '凭据值不能超过 8192 个字符'),
});

const runtimeProfileTemplateSchema = z.object({
  format: z.literal('woodland-agent-profile'),
  version: z.literal(1),
  name: z.string().trim().min(1, '模板需要配置名称').max(40, '配置名称不能超过 40 个字'),
  adapterId: z.string().trim().min(1, '模板需要运行方式'),
  model: z.string().trim().max(100, '模型名称不能超过 100 个字符').nullable().optional(),
}).strict();

app.get('/api/runtime-profiles', (_req, res) => {
  res.json(listRuntimeProfiles(db));
});

app.post('/api/runtime-profiles', (req, res) => {
  const body = parse(runtimeProfileSchema, req.body);
  res.status(201).json(createRuntimeProfile(db, body));
});

app.patch('/api/runtime-profiles/:id', (req, res) => {
  const body = parse(runtimeProfileSchema.partial(), req.body);
  res.json(updateRuntimeProfile(db, req.params.id, body));
});

app.put('/api/runtime-profiles/:id/credentials/:kind', async (req, res) => {
  const profile = getRuntimeProfile(db, req.params.id);
  if (!profile) throw new HttpError(404, '没有找到这份 Agent 配置。');
  const kind = credentialKindForAdapter(
    profile.adapterId,
    req.params.kind,
    profile.adapterId === 'cli-stdio' || profile.adapterId === 'acp-stdio' || Boolean(runtimeMeta(profile.adapterId)?.plugin),
  );
  const body = parse(runtimeCredentialSchema, req.body ?? {});
  await saveRuntimeCredential(db, profile.id, kind, body.value);
  res.json(getRuntimeProfile(db, profile.id));
});

app.delete('/api/runtime-profiles/:id/credentials/:kind', (req, res) => {
  const profile = getRuntimeProfile(db, req.params.id);
  if (!profile) throw new HttpError(404, '没有找到这份 Agent 配置。');
  if (!isValidCredentialKind(req.params.kind)) throw new HttpError(400, '不支持的凭据类型。');
  deleteRuntimeCredential(db, profile.id, req.params.kind);
  res.json(getRuntimeProfile(db, profile.id));
});

app.get('/api/runtime-profiles/:id/template', (req, res) => {
  const profile = getRuntimeProfile(db, req.params.id);
  if (!profile) throw new HttpError(404, '没有找到这份 Agent 配置。');
  res.json(exportRuntimeProfileTemplate(profile));
});

app.post('/api/runtime-profile-templates/import', (req, res) => {
  const template = parse(runtimeProfileTemplateSchema, req.body ?? {});
  res.status(201).json(importRuntimeProfileTemplate(db, { ...template, model: template.model ?? null }));
});

app.post('/api/runtime-profiles/:id/probe', async (req, res) => {
  const profile = getRuntimeProfile(db, req.params.id);
  if (!profile) throw new HttpError(404, '没有找到这份 Agent 配置。');
  if (profile.adapterId === 'acp-stdio') {
    const command = profile.settings.command;
    if (!command) {
      res.json({ ok: false, statusLabel: '缺少可执行程序', detail: '请先在配置里填写 ACP Agent 的启动命令。' });
      return;
    }
    let storedEnv: Record<string, string> = {};
    try {
      storedEnv = getRuntimeProfileEnv(db, profile.id);
    } catch (error) {
      res.json({ ok: false, statusLabel: '保存的环境变量无法读取', detail: error instanceof Error ? error.message : String(error) });
      return;
    }
    res.json(await probeAcpStdio(command, profile.settings.args || [], storedEnv));
    return;
  }
  if (profile.adapterId === 'cli-stdio') {
    const command = profile.settings.command;
    if (!command) {
      res.json({ ok: false, statusLabel: '缺少可执行程序', detail: '请先在配置里填写可执行程序路径。' });
      return;
    }
    let storedEnv: Record<string, string> = {};
    try {
      storedEnv = getRuntimeProfileEnv(db, profile.id);
    } catch (error) {
      res.json({ ok: false, statusLabel: '保存的环境变量无法读取', detail: error instanceof Error ? error.message : String(error) });
      return;
    }
    const result = spawnSync(command, ['--version'], {
      encoding: 'utf8',
      timeout: 6000,
      windowsHide: true,
      env: { ...process.env, ...storedEnv },
    });
    const detail = (result.error?.message || result.stderr || result.stdout || '').trim().split(/\r?\n/)[0].slice(0, 500);
    res.json(result.status === 0 && !result.error
      ? { ok: true, statusLabel: '可执行程序可用', detail }
      : { ok: false, statusLabel: result.error ? '无法启动可执行程序' : '程序检查没有通过', detail: detail || `--version 退出码 ${result.status}` });
    return;
  }
  if (profile.adapterId === 'http-chat') {
    const endpoint = profile.settings.endpoint;
    if (!endpoint) {
      res.json({ ok: false, statusLabel: '缺少接口地址', detail: '请先填写 OpenAI 兼容的 chat/completions 地址。' });
      return;
    }
    let storedApiKey: string | null = null;
    try {
      storedApiKey = getRuntimeCredential(db, profile.id, 'apiKey');
    } catch (error) {
      res.json({ ok: false, statusLabel: '保存的 API Key 无法读取', detail: error instanceof Error ? error.message : String(error) });
      return;
    }
    const apiKey = storedApiKey || (profile.settings.apiKeyEnv ? process.env[profile.settings.apiKeyEnv] : '');
    if (profile.settings.apiKeyEnv && !apiKey) {
      res.json({ ok: false, statusLabel: '缺少 API Key 环境变量', detail: `没有找到环境变量 ${profile.settings.apiKeyEnv}。` });
      return;
    }
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model: profile.model || undefined, messages: [{ role: 'user', content: 'Reply with OK. This is a connection check.' }], max_tokens: 1 }),
        signal: AbortSignal.timeout(15000),
      });
      const text = await response.text();
      res.json(response.ok
        ? { ok: true, statusLabel: 'HTTP 接口已响应', detail: text.replace(/\s+/g, ' ').trim().slice(0, 500) }
        : { ok: false, statusLabel: `HTTP ${response.status}`, detail: text.replace(/\s+/g, ' ').trim().slice(0, 800) });
    } catch (error) {
      res.json({ ok: false, statusLabel: '接口连接失败', detail: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  const runtimes = await probeRuntimes(true);
  const runtime = runtimes.find((item) => item.id === profile.adapterId);
  res.json(runtime
    ? { ok: runtime.available, statusLabel: runtime.statusLabel, detail: runtime.detail }
    : { ok: false, statusLabel: '运行方式不可用', detail: '' });
});

app.get('/api/runtime-profiles/:id/versions', (req, res) => {
  if (!getRuntimeProfile(db, req.params.id)) throw new HttpError(404, '没有找到这份 Agent 配置。');
  res.json(listRuntimeProfileVersions(db, req.params.id));
});

app.post('/api/runtime-profiles/:id/rollback', (req, res) => {
  const body = parse(z.object({ revision: z.number().int().min(1) }), req.body ?? {});
  res.json(restoreRuntimeProfileVersion(db, req.params.id, body.revision));
});

app.get('/api/diagnostics', async (_req, res) => {
  res.json(await getDiagnostics(db, dir));
});

app.get('/api/bootstrap', async (_req, res) => {
  res.json({
    projects: listProjects(db),
    roles: listRoles(db),
    runtimes: await probeRuntimes(),
    runtimeProfiles: listRuntimeProfiles(db),
    app: { version: APP_VERSION, dataDir: dir, port: listenPort },
  });
});

/* --------------------------------- projects -------------------------------- */

const projectSchema = z.object({
  name: z.string().trim().min(1, '请给栖息地起个名字').max(40, '名字不要超过 40 个字'),
  repoPath: z.string().trim().min(1, '请填写 Git 仓库路径'),
  baseBranch: z.string().trim().max(100).optional(),
});

app.post('/api/projects', (req, res) => {
  const body = parse(projectSchema, req.body);
  const repo = validateRepo(body.repoPath, body.baseBranch);
  const existing = listProjects(db).find(
    (p) => path.resolve(p.repoPath).toLowerCase() === path.resolve(repo.repoPath).toLowerCase(),
  );
  if (existing) throw new HttpError(409, `这个仓库已经住在「${existing.name}」里了。`);
  const id = randomUUID();
  const stamp = nowIso();
  db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
    id,
    body.name,
    repo.repoPath,
    repo.baseBranch,
    stamp,
  );
  addActivity(db, id, 'note', `栖息地「${body.name}」已经准备好。从这里开始安排第一份工作吧。`, { at: stamp });
  broadcast('project.created', { projectId: id });
  res.status(201).json(getProject(db, id));
});

app.post('/api/demo-project', (_req, res) => {
  const result = getOrCreateDemoProject(db, dir);
  if (!result) throw new HttpError(404, '没有找到示例项目模板（examples/forest-notes）。');
  broadcast('project.updated', { projectId: result.projectId });
  res.status(result.created ? 201 : 200).json(result);
});

app.get('/api/projects/:id', (req, res) => {
  const project = requireProject(req.params.id);
  const allTasks = listTaskSummaries(db, project.id);
  const bundle: ProjectBundle = {
    project,
    agents: listAgents(db, project.id),
    tasks: allTasks.filter((task) => !task.archivedAt),
    archivedTasks: allTasks.filter((task) => Boolean(task.archivedAt)),
    activity: listActivity(db, project.id, 30),
  };
  res.json(bundle);
});

app.delete('/api/projects/:id', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(z.object({ confirmName: z.string() }), req.body ?? {});
  if (body.confirmName.trim() !== project.name) {
    throw new HttpError(400, '输入的名字和这个栖息地的名字不一致。');
  }
  const result = deleteProjectData(db, project, dir);
  broadcast('project.deleted', { projectId: project.id });
  res.json(result);
});

const testSettingsSchema = z.object({
  testCommand: z
    .string()
    .trim()
    .min(1, '请填写测试命令')
    .max(300, '测试命令不要超过 300 个字符')
    .refine((value) => !/[\r\n]/.test(value), '测试命令只能写在一行里'),
  testInstall: z.enum(['auto', 'none', 'npm-ci', 'npm-install', 'pnpm-frozen', 'pnpm-install']),
});

app.patch('/api/projects/:id/test-settings', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(testSettingsSchema, req.body);
  db.prepare('UPDATE projects SET test_command = ?, test_install = ? WHERE id = ?').run(
    body.testCommand,
    body.testInstall,
    project.id,
  );
  broadcast('project.updated', { projectId: project.id });
  res.json(getProject(db, project.id));
});

const scheduleCadenceSchema = z.object({
  type: z.enum(['daily', 'weekdays', 'weekly', 'interval']),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间请使用 24 小时制 HH:mm').optional(),
  weekday: z.number().int().min(0).max(6).optional(),
  intervalHours: z.number().min(0.001).max(168).optional(),
});

const scheduleCreateSchema = z.object({
  name: z.string().trim().min(1, '请给定时计划起个名字').max(60, '名字不要超过 60 个字'),
  title: z.string().trim().min(1, '请填写定时任务标题').max(100, '任务标题不要超过 100 个字'),
  brief: z.string().trim().max(20_000).optional().default(''),
  acceptance: z.string().trim().max(12_000).optional().default(''),
  assigneeAgentId: z.string().min(1, '请选择一位同事'),
  priority: z.enum(['low', 'normal', 'high']).optional().default('normal'),
  cadence: scheduleCadenceSchema,
  timezone: z.string().trim().max(80).optional().default(''),
});

function normalizeScheduleCadence(cadence: z.infer<typeof scheduleCadenceSchema>): ScheduleCadence {
  if (cadence.type === 'interval') return { type: 'interval', intervalHours: cadence.intervalHours ?? 1 };
  if (cadence.type === 'weekly') return { type: 'weekly', time: cadence.time ?? '09:00', weekday: cadence.weekday ?? 1 };
  return { type: cadence.type, time: cadence.time ?? '09:00' };
}

app.get('/api/projects/:id/scheduling', (req, res) => {
  const project = requireProject(req.params.id);
  const report = getSchedulingReport(db, manager, project.id);
  if (!report) throw new HttpError(404, '没有找到这片栖息地。');
  res.json(report);
});

app.patch('/api/projects/:id/scheduling-config', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(
    z.object({
      maxConcurrentRuns: z.number().int().min(1).max(5).optional(),
      schedulerPaused: z.boolean().optional(),
    }),
    req.body ?? {},
  );
  const next = {
    maxConcurrentRuns: body.maxConcurrentRuns ?? project.maxConcurrentRuns,
    schedulerPaused: body.schedulerPaused ?? project.schedulerPaused,
  };
  db.prepare('UPDATE projects SET max_concurrent_runs = ?, scheduler_paused = ? WHERE id = ?').run(
    next.maxConcurrentRuns,
    next.schedulerPaused ? 1 : 0,
    project.id,
  );
  broadcast('project.updated', { projectId: project.id });
  broadcast('scheduling.updated', { projectId: project.id });
  scheduler.tick();
  res.json(getSchedulingReport(db, manager, project.id));
});

app.post('/api/projects/:id/schedules', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(scheduleCreateSchema, req.body);
  const assignee = getAgent(db, body.assigneeAgentId);
  if (!assignee || assignee.projectId !== project.id) throw new HttpError(400, '指定的同事不属于这个栖息地。');
  if (assignee.retiredAt) throw new HttpError(400, `同事「${assignee.name}」已经离开林地，不能再接受定时任务。`);
  const cadence = normalizeScheduleCadence(body.cadence);
  const id = randomUUID();
  const stamp = nowIso();
  const nextRunAt = nextScheduleRun(cadence, new Date());
  const timezone = body.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
  db.prepare(
    `INSERT INTO schedules (id, project_id, name, title, brief, acceptance, assignee_agent_id, priority, enabled, cadence, timezone, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    project.id,
    body.name,
    body.title,
    body.brief,
    body.acceptance,
    assignee.id,
    body.priority,
    JSON.stringify(cadence),
    timezone,
    nextRunAt,
    stamp,
    stamp,
  );
  broadcast('scheduling.updated', { projectId: project.id });
  res.status(201).json(mapSchedule(db.prepare('SELECT * FROM schedules WHERE id = ?').get(id)));
});

app.patch('/api/schedules/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(req.params.id) as any;
  if (!row) throw new HttpError(404, '没有找到这项定时计划。');
  const body = parse(z.object({ enabled: z.boolean() }), req.body ?? {});
  const schedule = mapSchedule(row);
  const stamp = nowIso();
  const nextRunAt = body.enabled ? nextScheduleRun(schedule.cadence, new Date()) : schedule.nextRunAt;
  db.prepare('UPDATE schedules SET enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?').run(body.enabled ? 1 : 0, nextRunAt, stamp, schedule.id);
  broadcast('scheduling.updated', { projectId: schedule.projectId });
  res.json(mapSchedule(db.prepare('SELECT * FROM schedules WHERE id = ?').get(schedule.id)));
});

app.delete('/api/schedules/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(req.params.id) as any;
  if (!row) throw new HttpError(404, '没有找到这项定时计划。');
  db.prepare('DELETE FROM schedules WHERE id = ?').run(row.id);
  broadcast('scheduling.updated', { projectId: row.project_id });
  res.status(204).end();
});

app.post('/api/schedules/:id/run-now', (req, res) => {
  const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(req.params.id) as any;
  if (!row) throw new HttpError(404, '没有找到这项定时计划。');
  const result = scheduler.runNow(row.id);
  if (!result || !result.task) throw new HttpError(409, '这次定时计划没有创建任务；可能是指定的同事已经离开林地。');
  res.status(201).json(result);
});

function activatePlan(draftId: string, adopt?: Array<{id: string; updatedAt: string}>) {
  const draft = getPlanDraft(db,draftId);
  if (draft?.status === 'approved' && draft.applied) {
    const order = db.prepare('SELECT id FROM work_orders WHERE created_from_draft_id=?').get(draft.id);
    return { draft, applied: draft.applied, projectId: draft.projectId, workOrderId: order?.id ?? null };
  }
  const result = approvePlanDraft(db, draftId, new Date(), adopt);
  for (const task of result.applied.tasks) {
    addActivity(db, result.projectId, 'task', `护林人确认启用大雁的计划草案「${result.draft.title}」，${adopt ? '接管' : '创建'}了任务「${task.title}」。`, {
      agentId: result.draft.agentId,
      taskId: task.id,
    });
    broadcast('task.created', { taskId: task.id, projectId: result.projectId });
    if (adopt) coordinatorChat.enqueueWorkOrderReview(task.id);
  }
  if (result.applied.schedules.length > 0) {
    addActivity(db, result.projectId, 'note', `护林人确认启用大雁的计划草案「${result.draft.title}」，新增了 ${result.applied.schedules.length} 条定时计划。`, {
      agentId: result.draft.agentId,
    });
  }
  broadcast('scheduling.updated', { projectId: result.projectId });
  scheduler.dispatchReadyTasks(result.projectId);
  return result;
}

app.post('/api/plan-drafts/:id/approve', (req, res) => {
  const { adopt } = parse(z.object({
    adopt: z.array(z.object({ id: z.string(), updatedAt: z.string() })).min(1).max(12).optional(),
  }),req.body ?? {});
  res.json(activatePlan(req.params.id, adopt));
});

app.post('/api/plan-drafts/:id/dismiss', (req, res) => {
  const draft = dismissPlanDraft(db, req.params.id, new Date());
  broadcast('scheduling.updated', { projectId: draft.projectId });
  res.json(draft);
});

function checkDeliveryVersion(orderId: string, messageId: unknown) {
  const order = getWorkOrder(db, orderId);
  if (!order || !messageId || order.deliveryMessageId !== messageId) throw new HttpError(409, '交付卡已更新，请打开最新卡片后重试。');
}

app.post('/api/work-orders/:id/summarize', (req, res) => {
  const id = coordinatorChat.enqueueDelivery(req.params.id);
  if (!id) throw new HttpError(409, '需要在岗协调者和全部通过的子任务，请勿重复汇总。');
  res.status(202).json({id});
});

app.post('/api/tasks/:id/review', (req,res) => {
  const id = coordinatorChat.enqueueWorkOrderReview(req.params.id);
  if (!id) throw new HttpError(409, '这项任务无法再次发起内审，请检查任务和协调者状态。');
  res.status(202).json({id});
});

app.post('/api/work-orders/:id/accept', (req, res) => {
  checkDeliveryVersion(req.params.id,req.body?.messageId);
  const workOrder = acceptWorkOrder(db, req.params.id, new Date());
  broadcast('group.updated', { projectId: workOrder.projectId, workOrderId: workOrder.id });
  res.json(workOrder);
});

app.post('/api/work-orders/:id/return', (req, res) => {
  checkDeliveryVersion(req.params.id,req.body?.messageId);
  const body = parse(
    z.object({
      feedback: z.string().trim().min(1, '请写下需要返工的内容。').max(2800, '返工说明不要超过 2,800 个字。'),
    }),
    req.body ?? {},
  );
  const workOrder = returnWorkOrder(db, req.params.id, body.feedback, new Date());
  const posted = postKeeperMessage(db, workOrder.projectId, {
    workOrderId: workOrder.id,
    body: `最终交付退回返工：「${workOrder.title}」\n${body.feedback}\n请按原群委托安排返工任务，修复并复验后重新交付；先不要合并主分支。`,
  });
  coordinatorChat.enqueueReply(workOrder.projectId, posted.message.id);
  broadcast('group.updated', { projectId: workOrder.projectId, workOrderId: workOrder.id, messageId: posted.message.id });
  res.json(workOrder);
});

app.get('/api/projects/:id/group-chat', (req, res) => {
  const project = requireProject(req.params.id);
  res.json({ ...listGroupChat(db, project.id), coordinatorReplying: coordinatorChat.isReplying(project.id) });
});

app.post('/api/projects/:id/messages', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(
    z.object({
      body: z.string().trim().min(1, '请写点内容再发送').max(4000),
      mentions: z.array(z.string()).max(20).optional().default([]),
      replyToConfirmationId: z.string().trim().min(1).nullable().optional(),
      requestId: z.string().min(1).max(100).optional(),
      planOnly: z.boolean().optional(),
    }),
    req.body ?? {},
  );
  const result = postKeeperMessage(db, project.id, body);
  if (result.duplicate) return res.status(200).json(result);
  if (result.task) {
    scheduler.dispatchReadyTasks(project.id);
    broadcast('task.created', { taskId: result.task.id, projectId: project.id });
  }
  if (result.routedTo === 'coordinator') {
    const confirm = /^(?:可以|好[的啊]?|同意|确认|行|开始吧|执行吧|就按(?:照)?(?:这个|原)?计划)(?:[，,\s]*就?按(?:照)?(?:这个|该|原)?(?:计划|方案)?(?:开发|执行|开工|开始|做|推进))?[。！!.]*$/u.test(body.body);
    const referToPlan = /^(?:就)?按(?:照)?(?:你推荐的|你建议的|这个|该|原|上述)(?:计划|方案)?(?:执行开发|开发|执行|开工|开始|做|推进)[。！!.]*$/u.test(body.body);
    const hasDraft = referToPlan && db.prepare("SELECT 1 FROM plan_drafts WHERE project_id=? AND status='pending'").get(project.id);
    if ((confirm || hasDraft) && !body.planOnly) {
      const pending = listPlanDrafts(db,project.id).filter(d => d.status === 'pending');
      const draft = pending.length === 1 ? pending[0] : null;
      const last = db.prepare(`SELECT m.draft_id,m.reply_to_message_id,m.author_type,m.kind FROM group_messages m
        WHERE project_id=? AND id<>? ORDER BY m.rowid DESC LIMIT 1`).get(project.id,result.message.id);
      const linked = draft && last?.author_type === 'agent' && (last.draft_id === draft.id ||
        (draft.sourceMessageId && draft.sourceMessageId === last.reply_to_message_id));
      // A free-standing "OK" must never activate a schedule or an unrelated proposal.
      let note = pending.length ? '请在计划卡上核对并确认要启用的计划。' : '没有待确认的计划，不会重复派工。';
      if (draft && linked && !draft.schedules.length && !draft.adoption) {
        try {
          const approved = activatePlan(draft.id);
          db.prepare('UPDATE group_messages SET draft_id=?,work_order_id=? WHERE id=?').run(draft.id,approved.workOrderId,result.message.id);
          note = '';
        } catch (err) { note = err instanceof Error ? err.message : String(err); }
      }
      if (note) db.prepare(`INSERT INTO group_messages(id,project_id,author_type,kind,body,reply_to_message_id,created_at)
        VALUES(?,?,'system','system',?,?,?)`).run(randomUUID(),project.id,note,result.message.id,nowIso());
      result.routedTo='plan';
    } else if (!coordinatorChat.enqueueReply(project.id, result.message.id)) {
      db.prepare(`INSERT INTO group_messages(id,project_id,author_type,kind,body,reply_to_message_id,created_at)
        VALUES(?,?,'system','system',?,?,?)`).run(randomUUID(),project.id,'当前没有在岗协调者，请邀请大雁后重新发起。',result.message.id,nowIso());
    }
  }
  broadcast('group.updated', { projectId: project.id, messageId: result.message.id });
  res.status(201).json(result);
});

app.get('/api/projects/:id/workspaces', (req, res) => {
  const project = requireProject(req.params.id);
  res.json(getWorkspaceReport(db, project));
});

app.post('/api/projects/:id/workspaces/cleanup', (req, res) => {
  const project = requireProject(req.params.id);
  const result = cleanupWorktrees(db, project);
  if (result.cleaned.length > 0) {
    broadcast('workspace.cleaned', { projectId: project.id, taskIds: result.cleaned.map((item) => item.taskId) });
  }
  res.json(result);
});

function emptyUsageCounts(): UsageCounts {
  return {
    runs: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    running: 0,
    successRate: 0,
    durationMs: 0,
    numTurns: 0,
    costUsd: 0,
    costAvailableRuns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    tokenAvailableRuns: 0,
  };
}

interface UsageRunInput {
  status: string;
  durationMs: number | null;
  numTurns: number | null;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
}

function usageValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function rowUsageInput(row: any): UsageRunInput {
  return {
    status: row.status as string,
    durationMs: usageValue(row.duration_ms),
    numTurns: usageValue(row.num_turns),
    costUsd: usageValue(row.cost_usd),
    inputTokens: usageValue(row.input_tokens),
    outputTokens: usageValue(row.output_tokens),
    cacheReadTokens: usageValue(row.cache_read_tokens),
    cacheWriteTokens: usageValue(row.cache_write_tokens),
    reasoningTokens: usageValue(row.reasoning_tokens),
    totalTokens: usageValue(row.total_tokens),
  };
}

function addUsageRun(counts: UsageCounts, run: UsageRunInput) {
  counts.runs += 1;
  if (run.status === 'succeeded') counts.succeeded += 1;
  else if (run.status === 'failed') counts.failed += 1;
  else if (run.status === 'cancelled') counts.cancelled += 1;
  else counts.running += 1;
  counts.durationMs += run.durationMs ?? 0;
  counts.numTurns += run.numTurns ?? 0;
  if (typeof run.costUsd === 'number') {
    counts.costUsd += run.costUsd;
    counts.costAvailableRuns += 1;
  }
  if (
    run.totalTokens !== null ||
    run.inputTokens !== null ||
    run.outputTokens !== null ||
    run.cacheReadTokens !== null ||
    run.cacheWriteTokens !== null
  ) {
    const input = run.inputTokens ?? 0;
    const output = run.outputTokens ?? 0;
    const cacheRead = run.cacheReadTokens ?? 0;
    const cacheWrite = run.cacheWriteTokens ?? 0;
    counts.inputTokens += input;
    counts.outputTokens += output;
    counts.cacheReadTokens += cacheRead;
    counts.cacheWriteTokens += cacheWrite;
    counts.reasoningTokens += run.reasoningTokens ?? 0;
    counts.totalTokens += run.totalTokens ?? input + output + cacheRead + cacheWrite;
    counts.tokenAvailableRuns += 1;
  }
}

function finalizeUsageCounts(counts: UsageCounts) {
  const finished = counts.succeeded + counts.failed + counts.cancelled;
  counts.successRate = finished > 0 ? counts.succeeded / finished : 0;
}

app.get('/api/projects/:id/usage', (req, res) => {
  const project = requireProject(req.params.id);
  const parseBoundary = (value: unknown, label: string): number | null => {
    if (typeof value !== 'string' || !value.trim()) return null;
    const parsed = Date.parse(value);
    if (Number.isNaN(parsed)) throw new HttpError(400, `${label} 不是有效的时间。`);
    return parsed;
  };
  const queryFrom = parseBoundary(req.query.from, '开始时间');
  const queryTo = parseBoundary(req.query.to, '结束时间');
  if (queryFrom !== null && queryTo !== null && queryFrom > queryTo) {
    throw new HttpError(400, '开始时间不能晚于结束时间。');
  }
  const allRows = db
    .prepare(
      `SELECT r.*, t.code AS task_code, t.title AS task_title,
              a.name AS agent_name, a.role_id AS agent_role_id, a.model AS agent_model, a.runtime AS agent_runtime,
              r.model AS usage_model, r.runtime AS usage_runtime,
              CASE WHEN r.snapshot_json IS NOT NULL THEN 1 ELSE 0 END AS usage_has_snapshot
       FROM runs r
       JOIN tasks t ON t.id = r.task_id
       JOIN agents a ON a.id = r.agent_id
       WHERE t.project_id = ?
       ORDER BY r.created_at DESC, r.seq DESC`,
    )
    .all(project.id) as any[];
  const turns = db.prepare(`SELECT c.*, a.name AS agent_name, a.role_id AS agent_role_id,
    COALESCE(c.model,a.model) AS agent_model, COALESCE(c.runtime,a.runtime) AS agent_runtime,
    c.model AS usage_model, c.runtime AS usage_runtime, 1 AS usage_has_snapshot,
    COALESCE(t.code,'群聊') AS task_code,
    CASE c.kind WHEN 'review' THEN '协调者内审' WHEN 'peer' THEN '同事答复' WHEN 'blocker' THEN '阻塞分析'
    WHEN 'delivery' THEN '最终汇总' ELSE '群聊回复' END AS task_title
    FROM chat_turns c JOIN agents a ON a.id=c.agent_id LEFT JOIN tasks t ON t.id=c.task_id
    WHERE c.project_id=? AND c.started_at IS NOT NULL AND c.status!='skipped'`).all(project.id);
  allRows.push(...turns.map(t => ({...t, task_id: t.task_id ?? '', trigger: t.kind })));
  allRows.sort((a,b) => b.created_at.localeCompare(a.created_at));
  const rows = allRows.filter((row) => {
    const at = Date.parse(row.created_at);
    return (queryFrom === null || at >= queryFrom) && (queryTo === null || at <= queryTo);
  });
  const rolesById = new Map(listRoles(db).map((role) => [role.id, role]));
  const projectAgents = listAgents(db, project.id);
  const agentById = new Map(projectAgents.map((agent) => [agent.id, agent]));

  const modelInfo = (runtime: string, model: string | null) => {
    const meta = runtimeMeta(runtime as any);
    const modelId = model || meta?.defaultModel || '';
    return {
      runtime: runtime || 'unknown',
      runtimeLabel: meta?.label || runtime || '未知运行方式',
      model: modelId,
      modelLabel: meta?.modelOptions?.find((option) => option.id === modelId)?.label || modelId || '默认模型',
    };
  };

  const totals = emptyUsageCounts();
  const byAgentMap = new Map<string, UsageByAgent>();
  const byModelMap = new Map<string, UsageByModel>();
  for (const agent of projectAgents) {
    const role = rolesById.get(agent.roleId);
    const info = modelInfo(agent.runtime, agent.model);
    byAgentMap.set(agent.id, {
      ...emptyUsageCounts(),
      agentId: agent.id,
      name: agent.name,
      roleTitle: role?.title || '未分配岗位',
      runtime: info.runtime,
      modelLabel: info.modelLabel,
      avgDurationMs: 0,
    });
  }

  const recentRuns: UsageRun[] = [];
  const dailyMap = new Map<string, UsageDay>();
  const localDateKey = (value: string) => {
    const date = new Date(value);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  for (const row of rows) {
    const agent = agentById.get(row.agent_id);
    const role = agent ? rolesById.get(agent.roleId) : undefined;
    const runtime = row.usage_runtime || row.agent_runtime || agent?.runtime || 'unknown';
    // New runs use their immutable snapshot. Old task runs have no stored
    // model, so only those keep the historical fallback to the current agent.
    const model = row.usage_has_snapshot
      ? row.usage_model || null
      : row.agent_model || agent?.model || null;
    const info = modelInfo(runtime, model);
    const runCounts = rowUsageInput(row);
    addUsageRun(totals, runCounts);
    let agentStats = byAgentMap.get(row.agent_id);
    if (!agentStats) {
      agentStats = {
        ...emptyUsageCounts(),
        agentId: row.agent_id,
        name: row.agent_name || '已离开的同事',
        roleTitle: role?.title || '未知岗位',
        runtime: info.runtime,
        modelLabel: info.modelLabel,
        avgDurationMs: 0,
      };
      byAgentMap.set(row.agent_id, agentStats);
    }
    addUsageRun(agentStats, runCounts);
    const modelKey = `${info.runtime}:${info.model}`;
    let modelStats = byModelMap.get(modelKey);
    if (!modelStats) {
      modelStats = { ...emptyUsageCounts(), key: modelKey, runtime: info.runtime, runtimeLabel: info.runtimeLabel, model: info.model, modelLabel: info.modelLabel };
      byModelMap.set(modelKey, modelStats);
    }
    addUsageRun(modelStats, runCounts);
    const dayKey = localDateKey(row.created_at);
    let dayStats = dailyMap.get(dayKey);
    if (!dayStats) {
      dayStats = { date: dayKey, runs: 0, succeeded: 0, failed: 0, totalTokens: 0, tokenAvailableRuns: 0, durationMs: 0 };
      dailyMap.set(dayKey, dayStats);
    }
    dayStats.runs += 1;
    if (row.status === 'succeeded') dayStats.succeeded += 1;
    else if (row.status === 'failed') dayStats.failed += 1;
    if (runCounts.totalTokens !== null) {
      dayStats.totalTokens += runCounts.totalTokens;
      dayStats.tokenAvailableRuns += 1;
    }
    dayStats.durationMs += runCounts.durationMs || 0;
    if (recentRuns.length < 15) {
      recentRuns.push({
        id: row.id,
        taskId: row.task_id,
        taskCode: row.task_code,
        taskTitle: row.task_title,
        agentId: row.agent_id,
        agentName: row.agent_name || agent?.name || '已离开的同事',
        roleTitle: role?.title || '未知岗位',
        runtime: info.runtime,
        model: info.model,
        modelLabel: info.modelLabel,
        status: row.status,
        trigger: row.trigger,
        durationMs: runCounts.durationMs,
        numTurns: runCounts.numTurns,
        costUsd: runCounts.costUsd,
        inputTokens: runCounts.inputTokens,
        outputTokens: runCounts.outputTokens,
        cacheReadTokens: runCounts.cacheReadTokens,
        cacheWriteTokens: runCounts.cacheWriteTokens,
        reasoningTokens: runCounts.reasoningTokens,
        totalTokens: runCounts.totalTokens,
        createdAt: row.created_at,
        endedAt: row.ended_at ?? null,
      });
    }
  }
  finalizeUsageCounts(totals);
  for (const agent of byAgentMap.values()) {
    finalizeUsageCounts(agent);
    const finished = agent.succeeded + agent.failed + agent.cancelled;
    agent.avgDurationMs = finished > 0 ? Math.round(agent.durationMs / finished) : 0;
  }
  for (const model of byModelMap.values()) finalizeUsageCounts(model);
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const thisMonth = emptyUsageCounts();
  for (const row of allRows) {
    const at = Date.parse(row.created_at);
    if (at >= monthStart.getTime() && at < monthEnd.getTime()) addUsageRun(thisMonth, rowUsageInput(row));
  }
  finalizeUsageCounts(thisMonth);
  const alerts: UsageAlert[] = [];
  const checkBudget = (
    metric: UsageAlert['metric'],
    label: string,
    used: number,
    limit: number | null,
    hasData: boolean,
    format: (value: number) => string,
  ) => {
    if (limit === null || !hasData) return;
    const ratio = limit > 0 ? used / limit : used > 0 ? 1 : 0;
    if (ratio < 0.8) return;
    const level: UsageAlert['level'] = ratio >= 1 ? 'over' : 'warn';
    alerts.push({
      metric,
      level,
      used,
      limit,
      ratio: Math.round(ratio * 1000) / 1000,
      message:
        level === 'over'
          ? `本月${label}已到预算：${format(used)} / ${format(limit)}`
          : `本月${label}已用 ${Math.round(ratio * 100)}%：${format(used)} / ${format(limit)}`,
    });
  };
  checkBudget('runs', '运行轮次', thisMonth.runs, project.budgetRuns, true, (value) => `${value} 轮`);
  checkBudget('tokens', 'Token', thisMonth.totalTokens, project.budgetTokens, thisMonth.tokenAvailableRuns > 0, (value) => value.toLocaleString('en-US'));
  checkBudget('cost', '费用', thisMonth.costUsd, project.budgetCostUsd, thisMonth.costAvailableRuns > 0, (value) => `$${value.toFixed(2)}`);
  const budget: UsageBudget = {
    periodStart: monthStart.toISOString(),
    periodEnd: monthEnd.toISOString(),
    runsLimit: project.budgetRuns,
    tokensLimit: project.budgetTokens,
    costLimitUsd: project.budgetCostUsd,
    alerts,
  };
  const report: UsageReport = {
    totals,
    byAgent: [...byAgentMap.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name, 'zh-Hans-CN')),
    byModel: [...byModelMap.values()].sort((a, b) => b.runs - a.runs),
    daily: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    recentRuns,
    thisMonth,
    budget,
  };
  res.json(report);
});

const projectBudgetSchema = z.object({
  budgetRuns: z.number().int().min(0).max(1_000_000).nullable().optional(),
  budgetTokens: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  budgetCostUsd: z.number().min(0).max(1_000_000).nullable().optional(),
});

app.patch('/api/projects/:id/budget', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(projectBudgetSchema, req.body ?? {});
  const next = {
    budgetRuns: body.budgetRuns !== undefined ? body.budgetRuns : project.budgetRuns,
    budgetTokens: body.budgetTokens !== undefined ? body.budgetTokens : project.budgetTokens,
    budgetCostUsd: body.budgetCostUsd !== undefined ? body.budgetCostUsd : project.budgetCostUsd,
  };
  db.prepare('UPDATE projects SET budget_runs = ?, budget_tokens = ?, budget_cost_usd = ? WHERE id = ?').run(
    next.budgetRuns,
    next.budgetTokens,
    next.budgetCostUsd,
    project.id,
  );
  broadcast('project.budget', { projectId: project.id });
  res.json(getProject(db, project.id));
});

/* ----------------------------------- roles --------------------------------- */

const roleFields = {
  title: z.string().trim().min(1, '请填写岗位名称').max(40, '岗位名称不要超过 40 个字'),
  tagline: z.string().trim().min(1, '请写一句岗位信条').max(80, '信条不要超过 80 个字'),
  mission: z.string().trim().min(1, '请填写岗位使命').max(4000),
  deliverables: z.string().trim().min(1, '请填写需要交出的东西').max(4000),
  boundaries: z.string().trim().min(1, '请填写工作边界').max(4000),
  prompt: z.string().trim().min(1, '请填写工作方式').max(12_000),
  allowedTools: z.array(z.enum(['read', 'write', 'shell', 'test', 'web', 'delegate'])).max(6).optional(),
  sandboxMode: z.enum(['read-only', 'workspace-write', 'danger-full-access']).optional(),
};

const roleCreateSchema = z.object({ species: z.string().trim().min(1, '请选择一种林地动物'), ...roleFields });
const roleUpdateSchema = z.object(roleFields).partial();

app.get('/api/roles', (_req, res) => {
  res.json(listRoles(db));
});

app.post('/api/roles', (req, res) => {
  const body = parse(roleCreateSchema, req.body);
  if (!isSpeciesId(body.species)) throw new HttpError(400, '不认识这种林地动物，请从图鉴中选择。');
  const defaults = defaultRolePolicy(body.species);
  const allowedTools = [...new Set(body.allowedTools ?? defaults.allowedTools)];
  const sandboxMode = body.sandboxMode ?? defaults.sandboxMode;
  const id = randomUUID();
  const stamp = nowIso();
  db.prepare(
    `INSERT INTO roles (id, species, title, tagline, mission, deliverables, boundaries, prompt, allowed_tools, sandbox_mode, is_builtin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(
    id,
    body.species,
    body.title,
    body.tagline,
    body.mission,
    body.deliverables,
    body.boundaries,
    body.prompt,
    JSON.stringify(allowedTools),
    sandboxMode,
    stamp,
    stamp,
  );
  broadcast('role.created', { roleId: id });
  res.status(201).json(getRole(db, id));
});

app.patch('/api/roles/:id', (req, res) => {
  const role = getRole(db, req.params.id);
  if (!role) throw new HttpError(404, '没有找到这个岗位。');
  const body = parse(roleUpdateSchema, req.body);
  const next = {
    title: body.title ?? role.title,
    tagline: body.tagline ?? role.tagline,
    mission: body.mission ?? role.mission,
    deliverables: body.deliverables ?? role.deliverables,
    boundaries: body.boundaries ?? role.boundaries,
    prompt: body.prompt ?? role.prompt,
    allowedTools: body.allowedTools ? [...new Set(body.allowedTools)] : role.allowedTools,
    sandboxMode: body.sandboxMode ?? role.sandboxMode,
  };
  db.prepare(
    'UPDATE roles SET title = ?, tagline = ?, mission = ?, deliverables = ?, boundaries = ?, prompt = ?, allowed_tools = ?, sandbox_mode = ?, updated_at = ? WHERE id = ?',
  ).run(
    next.title,
    next.tagline,
    next.mission,
    next.deliverables,
    next.boundaries,
    next.prompt,
    JSON.stringify(next.allowedTools),
    next.sandboxMode,
    nowIso(),
    role.id,
  );
  broadcast('role.updated', { roleId: role.id });
  res.json(getRole(db, role.id));
});

/* ---------------------------------- agents --------------------------------- */

const runtimeEnum = z.enum(['claude', 'codex', 'dsh', 'demo']);
const agentCreateSchema = z.object({
  roleId: z.string().min(1),
  name: z.string().trim().min(1, '请给这位同事起个名字').max(24, '名字不要超过 24 个字'),
  runtime: runtimeEnum.optional(),
  model: z.string().trim().max(100).optional().nullable(),
  profileId: z.string().trim().min(1).nullable().optional(),
});
const agentUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(24).optional(),
    runtime: runtimeEnum.optional(),
    model: z.string().trim().max(100).optional().nullable(),
    profileId: z.string().trim().min(1).nullable().optional(),
  })
  .partial();

app.post('/api/projects/:id/agents', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(agentCreateSchema, req.body);
  const role = getRole(db, body.roleId);
  if (!role) throw new HttpError(400, '请先从岗位图鉴里选一位同事。');
  const profile = body.profileId ? getRuntimeProfile(db, body.profileId) : null;
  if (body.profileId && (!profile || !profile.enabled)) {
    throw new HttpError(400, profile ? '这份 Agent 配置已经停用。' : '没有找到这份 Agent 配置。');
  }
  const runtime = profile?.adapterId ?? body.runtime;
  const model = profile ? profile.model : body.model?.trim() || null;
  if (!runtime || !runtimeMeta(runtime)) throw new HttpError(400, '请选择一种工作方式或 Agent 配置。');
  const id = randomUUID();
  const stamp = nowIso();
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, model, default_profile_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    id,
    project.id,
    role.id,
    body.name,
    runtime,
    model,
    profile?.id ?? null,
    stamp,
  );
  addActivity(db, project.id, 'join', `${SPECIES[role.species].callName} · ${body.name} 加入了林地，成为${role.title}。`, {
    agentId: id,
    at: stamp,
  });
  db.prepare(
    `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, created_at)
     VALUES (?, ?, 'system', 'system', ?, '[]', ?)`,
  ).run(randomUUID(), project.id, `${SPECIES[role.species].callName} · ${body.name} 加入了群聊，成为「${role.title}」。`, stamp);
  broadcast('agent.created', { projectId: project.id, agentId: id });
  broadcast('group.updated', { projectId: project.id });
  res.status(201).json(getAgent(db, id));
});

app.get('/api/agents/:id', (req, res) => {
  const agent = requireAgent(req.params.id);
  const project = requireProject(agent.projectId);
  const role = getRole(db, agent.roleId);
  if (!role) throw new HttpError(404, '找不到这位同事的岗位说明。');
  const tasks = listTaskSummaries(db, project.id).filter((t) => t.assigneeAgentId === agent.id);
  const activity = listActivity(db, project.id, 200).filter((a) => a.agentId === agent.id).slice(0, 12);
  res.json({
    agent,
    role,
    project,
    tasks,
    stats: {
      done: tasks.filter((t) => t.status === 'done').length,
      open: tasks.filter((t) => t.status !== 'done').length,
      awaitingReview: tasks.filter((t) => t.status === 'awaiting_review').length,
    },
    recentActivity: activity,
  });
});

app.patch('/api/agents/:id', (req, res) => {
  const agent = requireAgent(req.params.id);
  const body = parse(agentUpdateSchema, req.body);
  let nextProfileId = agent.defaultProfileId;
  let nextRuntime = body.runtime ?? agent.runtime;
  let nextModel = body.model === undefined ? agent.model : body.model?.trim() || null;
  if (body.profileId !== undefined) {
    nextProfileId = body.profileId;
    if (body.profileId) {
      const profile = getRuntimeProfile(db, body.profileId);
      if (!profile) throw new HttpError(400, '没有找到这份 Agent 配置。');
      if (!profile.enabled) throw new HttpError(400, '这份 Agent 配置已经停用。');
      nextProfileId = profile.id;
      nextRuntime = profile.adapterId;
      nextModel = profile.model;
    }
  }
  if (nextRuntime !== agent.runtime) {
    const active = db.prepare("SELECT id FROM runs WHERE agent_id = ? AND status IN ('queued','running') LIMIT 1").get(agent.id);
    if (active) throw new HttpError(409, '这位同事还在工作，等它忙完再更换运行方式。');
  }
  const name = body.name ?? agent.name;
  db.prepare('UPDATE agents SET name = ?, runtime = ?, model = ?, default_profile_id = ? WHERE id = ?').run(name, nextRuntime, nextModel, nextProfileId, agent.id);
  broadcast('agent.updated', { agentId: agent.id, projectId: agent.projectId });
  res.json(getAgent(db, agent.id));
});

app.post('/api/agents/:id/retire', (req, res) => {
  const agent = requireAgent(req.params.id);
  if (agent.retiredAt) throw new HttpError(409, '这位同事已经离职了。');
  const pendingRun = db
    .prepare("SELECT id FROM runs WHERE agent_id = ? AND status IN ('queued','running') LIMIT 1")
    .get(agent.id);
  if (pendingRun) throw new HttpError(409, '这位同事还有一轮工作没有结束，先等一等或叫停。');
  const activeTasks = listTaskSummaries(db, agent.projectId).filter(
    (task) => !task.archivedAt && task.assigneeAgentId === agent.id && task.status !== 'done',
  );
  if (activeTasks.length > 0) {
    throw new HttpError(
      409,
      `还有未完成的任务挂在 ${agent.name} 名下：${activeTasks.map((task) => `${task.code}「${task.title}」`).join('、')}。先在任务里改派，或等它们完成并验收后再办理离职。`,
    );
  }
  const stamp = nowIso();
  db.prepare('UPDATE agents SET retired_at = ? WHERE id = ?').run(stamp, agent.id);
  addActivity(db, agent.projectId, 'leave', `护林人让 ${agent.name} 离开了林地，历史交付与用量仍然保留。`, {
    agentId: agent.id,
    at: stamp,
  });
  broadcast('agent.updated', { projectId: agent.projectId, agentId: agent.id });
  res.json(getAgent(db, agent.id));
});

app.post('/api/agents/:id/reinstate', (req, res) => {
  const agent = requireAgent(req.params.id);
  if (!agent.retiredAt) throw new HttpError(409, '这位同事仍在岗，不需要重新邀请。');
  const stamp = nowIso();
  db.prepare('UPDATE agents SET retired_at = NULL WHERE id = ?').run(agent.id);
  addActivity(db, agent.projectId, 'join', `护林人重新邀请了 ${agent.name} 回到林地。`, {
    agentId: agent.id,
    at: stamp,
  });
  broadcast('agent.updated', { projectId: agent.projectId, agentId: agent.id });
  res.json(getAgent(db, agent.id));
});

/* ---------------------------------- backups --------------------------------- */

function requireBackupName(raw: string): string {
  if (!isBackupName(raw)) throw new HttpError(400, '备份文件名不符合林地格式。');
  return raw;
}

app.get('/api/backups', (_req, res) => {
  res.json(backupsReport(dir));
});

app.post('/api/backups', (_req, res) => {
  let info;
  try {
    info = createBackup(db, dir, 'manual');
    pruneBackups(dir);
  } catch (error) {
    throw new HttpError(500, `没能创建备份：${error instanceof Error ? error.message : String(error)}`);
  }
  broadcast('backup.created', { name: info.name });
  res.status(201).json(info);
});

app.get('/api/backups/:name/download', (req, res) => {
  const name = requireBackupName(req.params.name);
  const file = backupFilePath(dir, name);
  if (!fs.existsSync(file)) throw new HttpError(404, '找不到这份备份。');
  res.download(file, name);
});

app.post('/api/backups/:name/restore', (req, res) => {
  const name = requireBackupName(req.params.name);
  if (manager.activeRunCount() > 0 || db.prepare("SELECT 1 FROM chat_turns WHERE status IN ('queued','running')").get() || db.prepare("SELECT id FROM runs WHERE status IN ('queued','running') LIMIT 1").get()) {
    throw new HttpError(409, '还有同事正在工作，等这一轮结束或叫停后再恢复备份。');
  }
  let result;
  try {
    result = restoreBackup(db, dir, name);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, error instanceof Error ? error.message : String(error));
  }
  manager.recoverInterrupted();
  broadcast('backup.restored', { name });
  res.json(result);
});

app.delete('/api/backups/:name', (req, res) => {
  const name = requireBackupName(req.params.name);
  try {
    deleteBackup(dir, name);
  } catch (error) {
    throw new HttpError(404, error instanceof Error ? error.message : '找不到这份备份。');
  }
  broadcast('backup.deleted', { name });
  res.json({ ok: true });
});

/* ---------------------------------- tasks ---------------------------------- */

const priorityEnum = z.enum(['low', 'normal', 'high']);
const taskCreateSchema = z.object({
  title: z.string().trim().min(1, '请写一个任务标题').max(100, '标题不要超过 100 个字'),
  brief: z.string().trim().max(20_000).optional().default(''),
  acceptance: z.string().trim().max(12_000).optional().default(''),
  assigneeAgentId: z.string().nullable().optional(),
  priority: priorityEnum.optional().default('normal'),
  dependsOn: z.array(z.string()).max(20).optional().default([]),
});
const taskUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(100).optional(),
    brief: z.string().trim().max(20_000).optional(),
    acceptance: z.string().trim().max(12_000).optional(),
    assigneeAgentId: z.string().nullable().optional(),
    priority: priorityEnum.optional(),
    dependsOn: z.array(z.string()).max(20).optional(),
  })
  .partial();
const feedbackSchema = z.object({ message: z.string().trim().min(1, '请写下修改意见').max(12_000) });

function validateDependencies(projectId: string, rawDependencies: string[], selfId?: string): string[] {
  const dependencies = [...new Set(rawDependencies)];
  for (const dependencyId of dependencies) {
    if (dependencyId === selfId) throw new HttpError(400, '一项任务不能把未来的自己当作前置任务。');
    const dependency = getTask(db, dependencyId);
    if (!dependency || dependency.projectId !== projectId) {
      throw new HttpError(400, '前置任务不存在，或者不属于当前栖息地。');
    }
    if (selfId) {
      const seen = new Set<string>();
      const stack = [dependencyId];
      while (stack.length) {
        const current = stack.pop()!;
        if (current === selfId) throw new HttpError(400, '这些前置关系会形成一个循环，请检查任务依赖。');
        if (seen.has(current)) continue;
        seen.add(current);
        const currentTask = getTask(db, current);
        if (currentTask) stack.push(...currentTask.dependsOn);
      }
    }
  }
  return dependencies;
}

app.post('/api/projects/:id/tasks', (req, res) => {
  const project = requireProject(req.params.id);
  const body = parse(taskCreateSchema, req.body);
  let assignee: ReturnType<typeof getAgent> = null;
  if (body.assigneeAgentId) {
    assignee = getAgent(db, body.assigneeAgentId);
    if (!assignee || assignee.projectId !== project.id) throw new HttpError(400, '指定的同事不属于这个栖息地。');
    if (assignee.retiredAt) throw new HttpError(400, `同事「${assignee.name}」已经离开林地，不能再接受新任务。`);
  }
  const dependsOn = validateDependencies(project.id, body.dependsOn);
  const id = randomUUID();
  const stamp = nowIso();
  db.exec('BEGIN IMMEDIATE');
  let code = '';
  try {
    code = nextTaskCode(db, project.id);
    db.prepare(
      `INSERT INTO tasks (id, project_id, code, title, brief, acceptance, assignee_agent_id, priority, status, depends_on, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, ?)`,
    ).run(id, project.id, code, body.title, body.brief, body.acceptance, assignee?.id ?? null, body.priority, JSON.stringify(dependsOn), stamp, stamp);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const dependencyCodes = dependsOn.map((depId) => getTask(db, depId)?.code).filter(Boolean);
  addActivity(
    db,
    project.id,
    'task',
    `${assignee ? `新任务「${body.title}」交给了 ${assignee.name}，等待开工` : `新任务「${body.title}」放进了待办，还没指定同事`}${
      dependencyCodes.length ? `；先等 ${dependencyCodes.join('、')} 完成并验收` : ''
    }。`,
    { taskId: id, agentId: assignee?.id ?? null, at: stamp },
  );
  broadcast('task.created', { taskId: id, projectId: project.id });
  scheduler.dispatchReadyTasks(project.id);
  res.status(201).json(getTask(db, id));
});

app.get('/api/tasks/:id', (req, res) => {
  const task = requireTask(req.params.id);
  const project = requireProject(task.projectId);
  const agent = task.assigneeAgentId ? getAgent(db, task.assigneeAgentId) : null;
  const role = agent ? getRole(db, agent.roleId) : null;
  const runRows = db.prepare('SELECT * FROM runs WHERE task_id = ? ORDER BY seq ASC').all(task.id) as any[];
  const runs = runRows.map((r) => ({ ...mapRun(r), events: listRunEvents(db, r.id) }));
  const diff = getTaskDiff(task, 240_000, project.repoPath);
  const latestRunId = runs.length ? runs[runs.length - 1].id : null;
  const reviewComments = latestRunId
    ? (db.prepare('SELECT * FROM review_comments WHERE task_id = ? AND run_id = ? ORDER BY created_at ASC').all(task.id, latestRunId) as any[]).map(mapReviewComment)
    : [];
  const detail: TaskDetail = { task, agent, role, runs, diff, project, reviewComments };
  res.json(detail);
});

const acceptanceChecksSchema = z.object({
  checked: z.array(z.number().int().min(0)).max(200),
});

app.patch('/api/tasks/:id/acceptance-checks', (req, res) => {
  const task = requireTask(req.params.id);
  if (task.archivedAt) throw new HttpError(409, '这项任务已经归档，先在归档页恢复它，再勾选验收清单。');
  if (task.status !== 'awaiting_review') {
    throw new HttpError(409, '只有在待验收的任务上才能勾选验收清单。');
  }
  const body = parse(acceptanceChecksSchema, req.body);
  const count = acceptanceItems(task.acceptance).length;
  const checked = [...new Set(body.checked)].filter((index) => index < count).sort((a, b) => a - b);
  db.prepare('UPDATE tasks SET acceptance_checks = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(checked), nowIso(), task.id);
  broadcast('task.updated', { taskId: task.id, projectId: task.projectId });
  res.json(getTask(db, task.id));
});

const reviewCommentSchema = z.object({
  filePath: z.string().trim().min(1).max(1200),
  side: z.enum(['new', 'old']),
  line: z.number().int().min(1).max(5_000_000),
  body: z.string().trim().min(1, '请写下对这一行的修改意见').max(2000, '行内意见不要超过 2000 个字'),
});

app.post('/api/tasks/:id/review-comments', (req, res) => {
  const task = requireTask(req.params.id);
  if (task.archivedAt) throw new HttpError(409, '这项任务已经归档，先在归档页恢复它，再写行内意见。');
  if (task.status !== 'awaiting_review') throw new HttpError(409, '只有在待验收的任务上才能写行内意见。');
  const body = parse(reviewCommentSchema, req.body);
  const latestRun = db.prepare('SELECT id FROM runs WHERE task_id = ? ORDER BY seq DESC LIMIT 1').get(task.id) as { id: string } | undefined;
  if (!latestRun) throw new HttpError(409, '这项任务还没有交付记录，不能在差异上写意见。');
  const project = requireProject(task.projectId);
  const diff = getTaskDiff(task, 240_000, project.repoPath);
  const anchorExists = parseUnifiedDiff(diff.diff).some((line) => {
    const anchor = diffLineAnchor(line);
    return Boolean(anchor && anchor.filePath === body.filePath && anchor.side === body.side && anchor.line === body.line);
  });
  if (!anchorExists) throw new HttpError(400, '这一行不在当前交付的差异里，可能已经被修改；请刷新后再试。');
  const id = randomUUID();
  const stamp = nowIso();
  db.prepare(
    'INSERT INTO review_comments (id, task_id, run_id, file_path, side, line, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, task.id, latestRun.id, body.filePath, body.side, body.line, body.body, stamp);
  broadcast('task.updated', { taskId: task.id, projectId: task.projectId });
  res.status(201).json(mapReviewComment(db.prepare('SELECT * FROM review_comments WHERE id = ?').get(id)));
});

app.delete('/api/review-comments/:id', (req, res) => {
  const comment = db.prepare('SELECT * FROM review_comments WHERE id = ?').get(req.params.id) as any;
  if (!comment) throw new HttpError(404, '这条行内意见已经不存在了。');
  const task = requireTask(comment.task_id);
  if (task.archivedAt) throw new HttpError(409, '这项任务已经归档，不能删除行内意见。');
  if (task.status !== 'awaiting_review') throw new HttpError(409, '只有在待验收的任务上才能删除行内意见。');
  db.prepare('DELETE FROM review_comments WHERE id = ?').run(comment.id);
  broadcast('task.updated', { taskId: task.id, projectId: task.projectId });
  res.json({ ok: true });
});

app.patch('/api/tasks/:id', (req, res) => {
  const task = requireTask(req.params.id);
  if (task.archivedAt) throw new HttpError(409, '这项任务已经归档，先在归档页恢复它，再修改任务。');
  if (task.status === 'in_progress') throw new HttpError(409, '这位同事正在工作，等这一轮结束再修改任务说明。');
  const body = parse(taskUpdateSchema, req.body);
  let assigneeId = task.assigneeAgentId;
  if (body.assigneeAgentId !== undefined) {
    if (body.assigneeAgentId) {
      const agent = getAgent(db, body.assigneeAgentId);
      if (!agent || agent.projectId !== task.projectId) throw new HttpError(400, '指定的同事不属于这个栖息地。');
      if (agent.retiredAt) throw new HttpError(400, `同事「${agent.name}」已经离开林地，不能再接受新任务。`);
      if (task.status !== 'todo' && task.status !== 'blocked') {
        throw new HttpError(409, '任务已经有过交付，就不能再换负责人了。');
      }
      assigneeId = agent.id;
    } else {
      if (task.status !== 'todo' && task.status !== 'blocked') throw new HttpError(409, '任务已经有过交付，不能撤回负责人。');
      assigneeId = null;
    }
  }
  const dependsOn = body.dependsOn !== undefined ? validateDependencies(task.projectId, body.dependsOn, task.id) : task.dependsOn;
  const next = {
    title: body.title ?? task.title,
    brief: body.brief ?? task.brief,
    acceptance: body.acceptance ?? task.acceptance,
    priority: body.priority ?? task.priority,
    assigneeId,
    dependsOn,
  };
  const acceptanceChanged = body.acceptance !== undefined && body.acceptance !== task.acceptance;
  db.prepare(
    'UPDATE tasks SET title = ?, brief = ?, acceptance = ?, acceptance_checks = ?, priority = ?, assignee_agent_id = ?, depends_on = ?, updated_at = ? WHERE id = ?',
  ).run(
    next.title,
    next.brief,
    next.acceptance,
    acceptanceChanged ? '[]' : JSON.stringify(task.acceptanceChecks),
    next.priority,
    next.assigneeId,
    JSON.stringify(next.dependsOn),
    nowIso(),
    task.id,
  );
  broadcast('task.updated', { taskId: task.id, projectId: task.projectId });
  res.json(getTask(db, task.id));
});

app.post('/api/tasks/:id/start', (req, res) => {
  const task = requireTask(req.params.id);
  const kind = task.status === 'blocked' ? 'retry' : 'dispatch';
  const run = manager.startTask(task.id, kind);
  res.status(202).json(run);
});

app.post('/api/tasks/:id/feedback', (req, res) => {
  const task = requireTask(req.params.id);
  const body = parse(feedbackSchema, req.body);
  const run = manager.startTask(task.id, 'feedback', body.message);
  res.status(202).json(run);
});

app.post('/api/tasks/:id/approve', (req, res) => {
  requireTask(req.params.id);
  const result = manager.approveTask(req.params.id);
  const dispatched = scheduler.dispatchReadyTasks(result.task.projectId);
  if (result.task.workOrderId) coordinatorChat.enqueueDelivery(result.task.workOrderId);
  res.json({ task: result.task, started: dispatched.started, autoStartErrors: dispatched.errors });
});

app.post('/api/tasks/:id/archive', (req, res) => {
  const task = requireTask(req.params.id);
  if (task.archivedAt) throw new HttpError(409, '这项任务已经在归档里了。');
  if (task.status === 'in_progress') throw new HttpError(409, '同事还在处理这项任务，等这一轮结束或叫停后才能归档。');
  if (task.workOrderId && task.status !== 'done') throw new HttpError(409, '群委托里的未完成任务不能归档。');
  const pending = db.prepare("SELECT id FROM runs WHERE task_id = ? AND status IN ('queued','running') LIMIT 1").get(task.id);
  if (pending) throw new HttpError(409, '这项任务还有一轮工作没有结束，暂时不能归档。');
  if (task.status !== 'done') {
    const dependents = listTaskSummaries(db, task.projectId).filter(
      (candidate) => !candidate.archivedAt && candidate.id !== task.id && candidate.dependsOn.includes(task.id),
    );
    if (dependents.length > 0) {
      throw new HttpError(409, `还有 ${dependents.map((item) => item.code).join('、')} 把这项任务当作前置任务，先处理它们再归档。`);
    }
  }
  const stamp = nowIso();
  db.prepare('UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id = ?').run(stamp, stamp, task.id);
  addActivity(db, task.projectId, 'task', `护林人把「${task.title}」收进了归档。`, { taskId: task.id, at: stamp });
  broadcast('task.archived', { taskId: task.id, projectId: task.projectId });
  res.json(getTask(db, task.id));
});

app.post('/api/tasks/:id/unarchive', (req, res) => {
  const task = requireTask(req.params.id);
  if (!task.archivedAt) throw new HttpError(409, '这项任务没有被归档。');
  const stamp = nowIso();
  db.prepare('UPDATE tasks SET archived_at = NULL, updated_at = ? WHERE id = ?').run(stamp, task.id);
  addActivity(db, task.projectId, 'task', `护林人把「${task.title}」从归档里带了回来。`, { taskId: task.id, at: stamp });
  broadcast('task.unarchived', { taskId: task.id, projectId: task.projectId });
  res.json(getTask(db, task.id));
});

app.post('/api/tasks/:id/cancel', (req, res) => {
  const task = requireTask(req.params.id);
  const row = db
    .prepare("SELECT id FROM runs WHERE task_id = ? AND status IN ('queued','running') ORDER BY seq DESC LIMIT 1")
    .get(task.id) as any;
  if (!row) throw new HttpError(409, '这项任务现在没有正在进行的工作。');
  const run = manager.cancelRun(row.id, 'user');
  res.json(run);
});

app.post('/api/runs/:id/cancel', (req, res) => {
  res.json(manager.cancelRun(req.params.id, 'user'));
});

/* ----------------------------- coordinator tools --------------------------- */

const coordinatorTaskSchema = z.object({
  key: z.string().trim().regex(/^[A-Za-z0-9_-]{1,32}$/, 'key 只能使用字母、数字、下划线或连字符').optional(),
  title: z.string().trim().min(1, '任务标题不能为空').max(100, '任务标题不能超过 100 个字'),
  brief: z.string().trim().max(20_000).optional().default(''),
  acceptance: z.string().trim().max(12_000).optional().default(''),
  assignee: z.string().trim().max(100).optional(),
  priority: z.enum(['low', 'normal', 'high']).optional().default('normal'),
  dependsOn: z.array(z.string().trim().min(1)).max(20).optional().default([]),
});

const coordinatorBatchSchema = z.object({
  workOrderId: z.string().trim().min(1).optional(),
  tasks: z.array(coordinatorTaskSchema).min(1, '至少创建一项任务').max(8, '一次最多创建 8 项任务'),
});

function requireAgentTool(req: Request) {
  const header = req.headers.authorization || '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const token = bearer || String(req.headers['x-oah-agent-token'] || '');
  const session = manager.resolveAgentToken(token) ?? coordinatorChat.resolveAgentToken(token);
  if (!session) throw new HttpError(401, '协作工具令牌无效或已失效。');
  const agent = getAgent(db, session.agentId);
  const role = agent ? getRole(db, agent.roleId) : null;
  if (!agent || !role) throw new HttpError(403, '找不到这次运行对应的岗位。');
  return { session, agent, role };
}

function requireCoordinatorTool(req: Request) {
  const context = requireAgentTool(req);
  if (context.role.species !== 'goose') throw new HttpError(403, '只有协调者（大雁）可以使用团队协作工具。');
  return context;
}

app.get('/api/agent-tools/context', (req, res) => {
  const { session, agent, role } = requireCoordinatorTool(req);
  const project = requireProject(session.projectId);
  const allTasks = listTaskSummaries(db, project.id).filter((task) => !task.archivedAt);
  const idToCode = new Map(allTasks.map((task) => [task.id, task.code]));
  const agents = listActiveAgents(db, project.id);
  const roleById = new Map(listRoles(db).map((item) => [item.id, item]));
  const team = agents.map((member) => {
    const memberRole = roleById.get(member.roleId);
    const species = memberRole ? SPECIES[memberRole.species] : null;
    const meta = runtimeMeta(member.runtime);
    const modelId = member.model || meta?.defaultModel || null;
    const modelLabel = modelId ? meta?.modelOptions?.find((option) => option.id === modelId)?.label || modelId : null;
    const busy = allTasks.find((task) => task.assigneeAgentId === member.id && task.status === 'in_progress');
    return {
      id: member.id,
      name: member.name,
      roleId: member.roleId,
      callName: species?.callName || '',
      title: memberRole?.title || '',
      runtime: member.runtime,
      runtimeLabel: meta?.label || member.runtime,
      model: modelId,
      modelLabel,
      busyWith: busy?.code || null,
    };
  });
  const tasks = allTasks.map((task) => {
    const assignee = task.assigneeAgentId ? getAgent(db, task.assigneeAgentId) : null;
    return {
      id: task.id,
      code: task.code,
      title: task.title,
      status: task.status,
      priority: task.priority,
      workOrderId: task.workOrderId,
      assignee: assignee ? { id: assignee.id, name: assignee.name } : null,
      dependsOn: task.dependsOn.map((id) => idToCode.get(id) || id),
      brief: task.brief,
      acceptance: task.acceptance,
      latestSummary: (task.latestRun?.summary || '').slice(0, 8000),
      latestError: task.latestRun?.error || '',
      updatedAt: task.updatedAt,
    };
  });
  res.json({
    you: { id: agent.id, name: agent.name, role: { species: role.species, title: role.title } },
    project: { id: project.id, name: project.name, baseBranch: project.baseBranch },
    team,
    tasks,
  });
});

app.post('/api/agent-tools/tasks', (req, res) => {
  const { session, agent } = requireCoordinatorTool(req);
  const project = requireProject(session.projectId);
  if (session.turnKind === 'review') throw new HttpError(409, '内审时请直接给出修改意见，系统会自动安排返工。');
  const body = parse(coordinatorBatchSchema, req.body);
  const agents = listActiveAgents(db, project.id);
  const existing = listTaskSummaries(db, project.id).filter((task) => !task.archivedAt);
  const existingByCode = new Map(existing.map((task) => [task.code.toUpperCase(), task]));
  const idToCode = new Map(existing.map((task) => [task.id, task.code]));
  const ids: string[] = body.tasks.map(() => randomUUID());
  const keyToId = new Map<string, string>();
  const lowerKeyToId = new Map<string, string>();

  body.tasks.forEach((spec, index) => {
    if (!spec.key) return;
    const normalizedKey = spec.key.toLowerCase();
    if (keyToId.has(spec.key) || lowerKeyToId.has(normalizedKey) || existingByCode.has(spec.key.toUpperCase())) {
      throw new HttpError(400, `key「${spec.key}」重复，或者和已有任务编号冲突。`);
    }
    keyToId.set(spec.key, ids[index]);
    lowerKeyToId.set(normalizedKey, ids[index]);
  });
  const newIdSet = new Set(ids);

  const prepared = body.tasks.map((spec, index) => {
    let assignee: ReturnType<typeof getAgent> = null;
    const wantedAssignee = spec.assignee;
    if (wantedAssignee) {
      const matches = agents.filter(
        (candidate) => candidate.id === wantedAssignee || candidate.name === wantedAssignee || candidate.name.toLowerCase() === wantedAssignee.toLowerCase(),
      );
      if (matches.length === 0) {
        throw new HttpError(400, `找不到同事「${wantedAssignee}」。可以先运行 team 查看可用的名字和 id。`);
      }
      if (matches.length > 1) throw new HttpError(400, `同事名字「${wantedAssignee}」不唯一，请改用 team 里显示的 id。`);
      assignee = matches[0];
    }
    if (!assignee) throw new HttpError(400, '群委托的每一项任务都要指定在岗负责人。');
    const dependencyIds: string[] = [];
    for (const rawReference of spec.dependsOn) {
      const reference = rawReference.trim();
      if (!reference) continue;
      const byCode = existingByCode.get(reference.toUpperCase());
      if (byCode) {
        dependencyIds.push(byCode.id);
        continue;
      }
      const byKey = keyToId.get(reference) || lowerKeyToId.get(reference.toLowerCase());
      if (byKey) {
        if (byKey === ids[index]) throw new HttpError(400, `任务「${spec.title}」不能把自己的 key 当作前置依赖。`);
        dependencyIds.push(byKey);
        continue;
      }
      throw new HttpError(400, `前置依赖「${reference}」不存在。请使用现有任务编号（例如 T-004）或同一批任务的 key。`);
    }
    return { id: ids[index], spec, assignee, dependencyIds: [...new Set(dependencyIds)] };
  });

  // Check cycles among tasks of this batch before touching the database.
  const batchGraph = new Map<string, string[]>();
  for (const item of prepared) batchGraph.set(item.id, item.dependencyIds.filter((id) => newIdSet.has(id)));
  const marks = new Map<string, 1 | 2>();
  const visit = (id: string) => {
    const mark = marks.get(id);
    if (mark === 1) throw new HttpError(400, '这批任务的 dependsOn 形成了一个循环，请调整前置关系。');
    if (mark === 2) return;
    marks.set(id, 1);
    for (const dependencyId of batchGraph.get(id) || []) visit(dependencyId);
    marks.set(id, 2);
  };
  for (const item of prepared) visit(item.id);

  const source = session.triggerMessageId && getGroupMessage(db, session.triggerMessageId);
  if (source && source.planOnly) throw new HttpError(409, '用户选择了先看计划，本轮只能提交草案。');
  const parent = session.turnKind ? null : getTask(db,session.taskId);
  const sourceId = source ? source.id : null;
  if (sourceId && db.prepare('SELECT 1 FROM plan_drafts WHERE source_message_id=?').get(sourceId)) {
    throw new HttpError(409, '这次需求已提交计划，请等待用户确认。');
  }
  const prior = sourceId && db.prepare('SELECT id FROM work_orders WHERE source_message_id=?').get(sourceId);
  const scopeId = session.workOrderId || parent?.workOrderId || (prior ? String(prior.id) : undefined);
  if (scopeId && body.workOrderId && scopeId !== body.workOrderId) throw new HttpError(409,'不能跨委托派工。');
  const linkedOrder = resolveWorkOrderForNewTasks(
    db,
    project.id,
    prepared.flatMap((item) => item.dependencyIds),
    newIdSet,
    scopeId || body.workOrderId,
  );
  // A follow-up message should not recreate the same pending plan through the direct tool.
  if (sourceId && !linkedOrder) {
    const repeated = listPlanDrafts(db, project.id).some(draft =>
      draft.status === 'pending' && draft.tasks.length === prepared.length &&
      draft.tasks.every(spec => prepared.some(item =>
        item.spec.title === spec.title && item.assignee.id === spec.assigneeAgentId)));
    if (repeated) throw new HttpError(409, '相同分工已有待确认的计划，请在原计划卡上确认。');
  }
  const orderId = linkedOrder?.id ?? randomUUID();
  const seen = new Set<string>();
  for (const item of prepared) {
    const identity = JSON.stringify([item.spec.title, item.assignee.id]);
    if (seen.has(identity)) throw new HttpError(409, '请去除重复任务后重新提交。');
    seen.add(identity);
    if (existing.some(t => t.workOrderId === orderId && t.status !== 'done' && t.title === item.spec.title && t.assigneeAgentId === item.assignee.id)) {
      throw new HttpError(409, '该委托中已存在同名任务，请勿重复派工。');
    }
    if (item.dependencyIds.some(id => {
      const dependency = existing.find(t => t.id === id);
      return dependency?.workOrderId && dependency.workOrderId !== orderId;
    })) throw new HttpError(409, '前置任务属于其他群委托。');
  }

  const stamp = nowIso();
  const createdIds: string[] = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!linkedOrder) {
      const goal = source ? source.body : parent?.title || prepared[0].spec.title;
      db.prepare(`INSERT INTO work_orders(id,project_id,title,summary,lead_agent_id,source_message_id,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,'active',?,?)`).run(orderId,project.id,goal.slice(0,100),goal.length > 100 ? goal : '',agent.id,sourceId,stamp,stamp);
    }
    if (linkedOrder && linkedOrder.status !== 'active') {
      db.prepare(
        "UPDATE work_orders SET status = 'active', delivered_at = NULL, delivery_message_id = NULL, updated_at = ? WHERE id = ?",
      ).run(stamp, linkedOrder.id);
    }
    for (const item of prepared) {
      const code = nextTaskCode(db, project.id);
      const { spec, assignee } = item;
      db.prepare(
        `INSERT INTO tasks (id, project_id, code, title, brief, acceptance, assignee_agent_id, priority, status, depends_on, work_order_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, ?, ?)`,
      ).run(
        item.id,
        project.id,
        code,
        spec.title,
        spec.brief,
        spec.acceptance,
        assignee?.id ?? null,
        spec.priority,
        JSON.stringify(item.dependencyIds),
        orderId,
        stamp,
        stamp,
      );
      idToCode.set(item.id, code);
      createdIds.push(item.id);
    }
    db.prepare(`INSERT INTO group_messages(id,project_id,author_type,author_agent_id,kind,body,work_order_id,reply_to_message_id,created_at)
      VALUES(?,?,'agent',?,'text',?,?,?,?)`).run(randomUUID(),project.id,agent.id,
      '已安排以下任务。\n' + prepared.map(t => `${idToCode.get(t.id)} · ${t.assignee.name} · ${t.spec.title}`).join('\n'),orderId,sourceId,stamp);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  // Publish only after the batch and its group message are durable.
  for (const item of prepared) {
    const task = getTask(db, item.id)!;
    const dependencyCodes = item.dependencyIds.map((id) => idToCode.get(id) || id);
    addActivity(
      db,
      project.id,
      'task',
      `大雁 ${agent.name} 为团队安排了「${task.title}」${item.assignee ? `，交给 ${item.assignee.name}` : '（待指派）'}${
        dependencyCodes.length ? `；先等 ${dependencyCodes.join('、')} 完成并验收` : ''
      }。`,
      { agentId: agent.id, taskId: task.id, at: stamp },
    );
    broadcast('task.created', { taskId: task.id, projectId: project.id, byAgentId: agent.id });
  }
  scheduler.dispatchReadyTasks(project.id);
  const created = createdIds.map((id) => getTask(db, id)!);
  broadcast('group.updated', { projectId: project.id, workOrderId: orderId });

  res.status(201).json({
    tasks: created.map((task, index) => {
      const item = prepared[index];
      return {
        id: task.id,
        code: task.code,
        title: task.title,
        status: task.status,
        workOrderId: task.workOrderId,
        priority: task.priority,
        assignee: item.assignee ? { id: item.assignee.id, name: item.assignee.name } : null,
        dependsOn: item.dependencyIds.map((id) => idToCode.get(id) || id),
        brief: task.brief,
        acceptance: task.acceptance,
      };
    }),
  });
});

app.post('/api/agent-tools/plan-drafts', (req, res) => {
  const { session, agent } = requireCoordinatorTool(req);
  const project = requireProject(session.projectId);
  if (session.turnKind === 'review' || session.workOrderId) throw new HttpError(409, '请在原群委托中处理。');
  const draft = createPlanDraft(db, project.id, agent.id, req.body, session.triggerMessageId);
  broadcast('scheduling.updated', { projectId: project.id });
  res.status(201).json(draft);
});

app.post('/api/agent-tools/messages', (req,res) => {
  const { session } = requireAgentTool(req);
  const result = sendTeamMessage(db,coordinatorChat,manager,session,parse(teamMessageSchema,req.body));
  broadcast('group.updated', { projectId: session.projectId, messageId: result.id });
  res.status(201).json(result);
});

app.get('/api/agent-tools/messages/:id', (req,res) => {
  const { session } = requireAgentTool(req);
  res.json(teamAnswer(db,manager,session,req.params.id));
});

app.post('/api/agent-tools/confirmations', (req, res) => {
  const { session, agent, role } = requireAgentTool(req);
  const project = requireProject(session.projectId);
  const body = parse(
    z.object({
      taskId: z.string().trim().min(1).optional(),
      question: z.string().trim().min(1, '要确认的问题不能为空').max(300),
      detail: z.string().max(3000).optional().default(''),
      options: z.array(z.string().trim().min(1).max(80)).max(5).optional().default([]),
      allowFreeText: z.boolean().optional().default(true),
    }),
    req.body ?? {},
  );
  if (session.turnKind) throw new HttpError(409,'请直接在群聊回复中说明需要确认的问题。');
  const task = body.taskId ? requireTask(body.taskId) : requireTask(session.taskId);
  if (task.projectId !== project.id) throw new HttpError(403, '这项任务不属于当前群。');
  if (task.assigneeAgentId !== agent.id && role.species !== 'goose') throw new HttpError(403, '只有负责这项任务的同事或协调者可以发起确认。');
  const created = createConfirmationRequest(db, project.id, agent.id, { ...body, taskId: task.id });
  db.prepare('UPDATE confirmation_requests SET run_id=? WHERE id=?').run(session.runId, created.confirmation.id);
  broadcast('group.updated', { projectId: project.id, confirmationId: created.confirmation.id });
  res.status(201).json(created.confirmation);
});

app.get('/api/agent-tools/confirmations/:id', (req, res) => {
  const { agent, session } = requireAgentTool(req);
  const confirmation = getConfirmationRequest(db, req.params.id);
  if (!confirmation) throw new HttpError(404, '没有找到这条确认请求。');
  if (confirmation.agentId !== agent.id || db.prepare('SELECT run_id FROM confirmation_requests WHERE id=?').get(confirmation.id)?.run_id !== session.runId)
    throw new HttpError(403, '只能查看本轮发起的确认。');
  if (confirmation.status === 'pending') manager.waitForAnswer(session.runId,confirmation.id);
  else if (!manager.resumeAfterAnswer(session.runId,confirmation.id)) return res.json({ status:'pending' });
  res.json(confirmation);
});

app.post('/api/agent-tools/confirmations/:id/expire', (req,res) => {
  const { session } = requireAgentTool(req);
  db.prepare("UPDATE confirmation_requests SET status='dismissed' WHERE run_id=? AND id=? AND status='pending'").run(session.runId,req.params.id);
  broadcast('group.updated',{ projectId: session.projectId });
  res.json({waiting: !manager.resumeAfterAnswer(session.runId,req.params.id)});
});

app.post('/api/agent-tools/tasks/:ref/accept', (req, res) => {
  const { session, agent } = requireCoordinatorTool(req);
  const project = requireProject(session.projectId);
  const ref = decodeURIComponent(req.params.ref).trim();
  const task = listTaskSummaries(db, project.id).find((item) => !item.archivedAt && (item.id === ref || item.code.toLowerCase() === ref.toLowerCase()));
  if (!task) throw new HttpError(404, '没有找到这项群任务。');
  if (!task.workOrderId) throw new HttpError(409, '这项任务不属于群委托，不能由大雁内审。');
  const workOrder = getWorkOrder(db, task.workOrderId);
  if (!workOrder || workOrder.projectId !== project.id) throw new HttpError(409, '这项任务所属的群委托已经不存在了。');
  if (task.status !== 'awaiting_review') throw new HttpError(409, '只有群委托里待验收的子任务才能由大雁内审通过。');
  if (session.turnKind !== 'review' || session.taskId !== task.id || session.workOrderId !== workOrder.id || !session.subjectRunId || !session.subjectSha) {
    throw new HttpError(409, '仅能在当前子任务专属内审轮次中通过。');
  }
  const result = manager.approveTask(task.id, { reviewedBy: 'coordinator', expectedRunId: session.subjectRunId, expectedSha: session.subjectSha });
  scheduler.dispatchReadyTasks(project.id);
  const refreshedOrder = getWorkOrder(db, workOrder.id)!;
  db.prepare(
    `INSERT INTO group_messages (id, project_id, author_type, author_agent_id, kind, body, mentions, work_order_id, created_at)
     VALUES (?, ?, 'agent', ?, 'text', ?, '[]', ?, ?)`,
  ).run(
    randomUUID(),
    project.id,
    agent.id,
    `内审通过 ${task.code}「${task.title}」。改动已合入群委托「${workOrder.title}」的集成分支${refreshedOrder.integrationBranch ? ` ${refreshedOrder.integrationBranch}` : ''}，最终交付仍等你确认。`,
    workOrder.id,
    nowIso(),
  );
  broadcast('group.updated', { projectId: project.id, taskId: task.id });
  coordinatorChat.enqueueDelivery(workOrder.id);
  res.json({ ...result, workOrder: refreshedOrder });
});

const activeTestRuns = new Set<string>();

app.post('/api/agent-tools/tests/run', async (req, res) => {
  const { session, role } = requireAgentTool(req);
  if (!role.allowedTools.includes('test') || !role.allowedTools.includes('shell')) {
    throw new HttpError(403, '这个岗位没有「受控测试」权限。');
  }
  const task = requireTask(session.taskId);
  const run = getRun(db, session.runId);
  if (task.projectId !== session.projectId || task.assigneeAgentId !== session.agentId) {
    throw new HttpError(403, '这个任务不属于当前运行。');
  }
  if (task.status !== 'in_progress' || !run || run.status !== 'running') {
    throw new HttpError(409, '只有正在进行的任务才能运行受控测试。');
  }
  if (!task.worktreePath || !fs.existsSync(task.worktreePath)) {
    throw new HttpError(409, '任务还没有可用的工作树。');
  }
  if (activeTestRuns.has(task.id)) throw new HttpError(429, '这个任务已经有一轮受控测试在运行了，请等它结束。');
  activeTestRuns.add(task.id);
  try {
    const project = requireProject(task.projectId);
    const result = await runProjectTests(task.worktreePath, {
      command: project.testCommand,
      install: project.testInstall,
    });
    res.json({ result });
  } finally {
    activeTestRuns.delete(task.id);
  }
});

/* ----------------------------------- 404 ----------------------------------- */

app.use('/api', (_req, res) => {
  res.status(404).json({ error: '没有这个接口。' });
});

/* --------------------------------- static UI -------------------------------- */

const clientDir = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(clientDir)) {
  app.use(express.static(clientDir, { index: false }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && req.accepts('html')) {
      res.sendFile(path.join(clientDir, 'index.html'));
    } else {
      next();
    }
  });
} else {
  app.get('/', (_req, res) => {
    res
      .type('text/plain; charset=utf-8')
    .send('林地 API 已启动。前端还没有构建，请运行 pnpm build 后再试，或者使用 pnpm dev 进入开发模式。');
  });
}

/* -------------------------------- error handler ----------------------------- */

app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message, details: error.details });
    return;
  }
  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({ error: '请求里的 JSON 格式不正确。' });
    return;
  }
  console.error('[woodland] unexpected error', error);
  res.status(500).json({ error: error instanceof Error ? error.message : '工作台遇到一个意外错误。' });
});

/* ---------------------------------- startup --------------------------------- */

const server = app.listen(listenPort, '127.0.0.1', () => {
  console.log(`[woodland] 林地已醒来 → http://127.0.0.1:${listenPort}`);
  console.log(`[woodland] 数据目录：${dir}`);
});

if (process.env.OAH_BACKUP_AUTO !== '0') startDailyBackupSchedule(db, dir);
scheduler.start();
try {
  const recoveredReviews = coordinatorChat.recoverPendingWorkOrderReviews();
  if (recoveredReviews > 0) console.log(`[woodland] 已恢复 ${recoveredReviews} 项待内审的群委托任务。`);
} catch (error) {
  console.error('[woodland] 恢复待内审任务失败', error);
}

server.on('error', (error: any) => {
  if (error?.code === 'EADDRINUSE') {
  console.error(`[woodland] 端口 ${listenPort} 已被占用。可以设置 OAH_PORT 换一个端口。`);
  } else {
  console.error('[woodland] 服务启动失败', error);
  }
  process.exitCode = 1;
});

let closing = false;
async function close(): Promise<void> {
  if (closing) return;
  closing = true;
  scheduler.stop();
  await manager.shutdown();
  for (const res of clients) {
    try {
      res.end();
    } catch {
      /* ignore */
    }
  }
  server.close(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 800).unref();
}

process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());

// Electron's utilityProcess gives the engine a private parent port. It lets
// the desktop shell ask for a clean shutdown so active agents are cancelled
// and state is flushed before the process exits.
const parentPort = (process as unknown as { parentPort?: { on(event: 'message', listener: (event: { data?: { type?: string } }) => void): void } }).parentPort;
if (parentPort) {
  parentPort.on('message', (event) => {
    if (event.data?.type === 'woodland:shutdown') void close();
  });
}
