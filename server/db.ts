import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultRolePolicy } from '../shared/policy';
import type { SandboxMode, ToolGroup } from '../shared/policy';
import { parseExecutionSnapshot } from '../shared/execution-snapshot';
import type {
  Activity,
  Agent,
  Priority,
  Project,
  ProjectSummary,
  ReviewComment,
  Role,
  Run,
  RunEvent,
  RuntimeId,
  Task,
  TaskDiffFile,
  TaskSummary,
} from '../shared/types';
import { migrateLegacyAgentsToRuntimeProfiles } from './runtimeProfileMigration';

export type DB = DatabaseSync;

export function nowIso(): string {
  return new Date().toISOString();
}

export function openDatabase(dir: string): DB {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'oah.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      repo_path TEXT NOT NULL,
      base_branch TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      budget_runs INTEGER,
      budget_tokens INTEGER,
      budget_cost_usd REAL,
      test_command TEXT NOT NULL DEFAULT 'npm test',
      test_install TEXT NOT NULL DEFAULT 'auto',
      auto_dispatch INTEGER NOT NULL DEFAULT 0,
      max_concurrent_runs INTEGER NOT NULL DEFAULT 1,
      scheduler_paused INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      species TEXT NOT NULL,
      title TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      mission TEXT NOT NULL,
      deliverables TEXT NOT NULL,
      boundaries TEXT NOT NULL,
      prompt TEXT NOT NULL,
      allowed_tools TEXT NOT NULL DEFAULT '["read"]',
      sandbox_mode TEXT NOT NULL DEFAULT 'read-only',
      policy_version INTEGER NOT NULL DEFAULT 2,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      role_id TEXT NOT NULL REFERENCES roles(id),
      name TEXT NOT NULL,
      runtime TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      retired_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      brief TEXT NOT NULL,
      acceptance TEXT NOT NULL DEFAULT '',
      acceptance_checks TEXT NOT NULL DEFAULT '[]',
      assignee_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'todo',
      depends_on TEXT NOT NULL DEFAULT '[]',
      work_order_id TEXT,
      branch TEXT,
      worktree_path TEXT,
      base_branch TEXT,
      base_sha TEXT,
      merge_commit TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      archived_at TEXT,
      UNIQUE(project_id, code)
    );

    CREATE TABLE IF NOT EXISTS runtime_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      adapter_id TEXT NOT NULL,
      model TEXT,
      config_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runtime_profile_credentials (
      profile_id TEXT NOT NULL REFERENCES runtime_profiles(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      scheme TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (profile_id, kind)
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL REFERENCES agents(id),
      runtime TEXT NOT NULL DEFAULT '',
      model TEXT,
      profile_id TEXT,
      profile_revision INTEGER,
      snapshot_json TEXT,
      seq INTEGER NOT NULL,
      status TEXT NOT NULL,
      trigger TEXT NOT NULL DEFAULT 'dispatch',
      prompt TEXT NOT NULL,
      feedback TEXT NOT NULL DEFAULT '',
      session_id TEXT,
      summary TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      exit_code INTEGER,
      cost_usd REAL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_tokens INTEGER,
      cache_write_tokens INTEGER,
      reasoning_tokens INTEGER,
      total_tokens INTEGER,
      duration_ms INTEGER,
      num_turns INTEGER,
      created_at TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '',
      metadata TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_comments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      file_path TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('new','old')),
      line INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      agent_id TEXT,
      task_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      title TEXT NOT NULL,
      brief TEXT NOT NULL DEFAULT '',
      acceptance TEXT NOT NULL DEFAULT '',
      assignee_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      auto_start INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      cadence TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT '',
      next_run_at TEXT NOT NULL,
      last_run_at TEXT,
      last_task_id TEXT,
      last_status TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedule_occurrences (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      scheduled_for TEXT NOT NULL,
      status TEXT NOT NULL,
      task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(schedule_id, scheduled_for)
    );

    CREATE TABLE IF NOT EXISTS plan_drafts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      decided_at TEXT,
      applied TEXT
    );

    CREATE TABLE IF NOT EXISTS work_orders (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      lead_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      created_from_draft_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      delivered_at TEXT,
      accepted_at TEXT,
      delivery_message_id TEXT,
      integration_branch TEXT,
      integration_worktree_path TEXT,
      integration_base_sha TEXT
    );

    CREATE TABLE IF NOT EXISTS group_messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      author_type TEXT NOT NULL,
      author_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL DEFAULT '',
      mentions TEXT NOT NULL DEFAULT '[]',
      task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      confirmation_id TEXT,
      work_order_id TEXT,
      reply_to_message_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS confirmation_requests (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      options TEXT NOT NULL DEFAULT '[]',
      allow_free_text INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending',
      answer TEXT NOT NULL DEFAULT '',
      answer_message_id TEXT,
      created_at TEXT NOT NULL,
      answered_at TEXT
    );

    CREATE TABLE IF NOT EXISTS chat_turns (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      trigger_message_id TEXT REFERENCES group_messages(id) ON DELETE SET NULL,
      agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      kind TEXT NOT NULL DEFAULT 'chat',
      task_id TEXT,
      work_order_id TEXT,
      reply_message_id TEXT,
      session_id TEXT,
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      duration_ms INTEGER,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cost_usd REAL,
      runtime TEXT,
      model TEXT,
      profile_id TEXT,
      profile_revision INTEGER,
      snapshot_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_agents_project ON agents(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_agent_id);
    CREATE INDEX IF NOT EXISTS idx_runs_task ON runs(task_id);
    CREATE INDEX IF NOT EXISTS idx_runs_agent ON runs(agent_id);
    CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id);
    CREATE INDEX IF NOT EXISTS idx_events_task ON events(task_id);
    CREATE INDEX IF NOT EXISTS idx_review_comments_task_run ON review_comments(task_id, run_id);
    CREATE INDEX IF NOT EXISTS idx_activity_project ON activity(project_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_project ON schedules(project_id);
    CREATE INDEX IF NOT EXISTS idx_schedule_occurrences_schedule ON schedule_occurrences(schedule_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_plan_drafts_project ON plan_drafts(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_work_orders_project ON work_orders(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_group_messages_project ON group_messages(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_confirmation_requests_project ON confirmation_requests(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_chat_turns_project ON chat_turns(project_id, created_at);
  `);
  const runColumns = db.prepare('PRAGMA table_info(runs)').all() as any[];
  if (!runColumns.some((column) => column.name === 'runtime')) {
    db.exec("ALTER TABLE runs ADD COLUMN runtime TEXT NOT NULL DEFAULT ''");
  }
  if (!runColumns.some((column) => column.name === 'model')) db.exec('ALTER TABLE runs ADD COLUMN model TEXT');
  if (!runColumns.some((column) => column.name === 'profile_id')) db.exec('ALTER TABLE runs ADD COLUMN profile_id TEXT');
  if (!runColumns.some((column) => column.name === 'profile_revision')) db.exec('ALTER TABLE runs ADD COLUMN profile_revision INTEGER');
  if (!runColumns.some((column) => column.name === 'snapshot_json')) db.exec('ALTER TABLE runs ADD COLUMN snapshot_json TEXT');
  if (!runColumns.some((column) => column.name === 'input_tokens')) db.exec('ALTER TABLE runs ADD COLUMN input_tokens INTEGER');
  if (!runColumns.some((column) => column.name === 'output_tokens')) db.exec('ALTER TABLE runs ADD COLUMN output_tokens INTEGER');
  if (!runColumns.some((column) => column.name === 'cache_read_tokens')) db.exec('ALTER TABLE runs ADD COLUMN cache_read_tokens INTEGER');
  if (!runColumns.some((column) => column.name === 'cache_write_tokens')) db.exec('ALTER TABLE runs ADD COLUMN cache_write_tokens INTEGER');
  if (!runColumns.some((column) => column.name === 'reasoning_tokens')) db.exec('ALTER TABLE runs ADD COLUMN reasoning_tokens INTEGER');
  if (!runColumns.some((column) => column.name === 'total_tokens')) db.exec('ALTER TABLE runs ADD COLUMN total_tokens INTEGER');
  const projectColumns = db.prepare('PRAGMA table_info(projects)').all() as any[];
  if (!projectColumns.some((column) => column.name === 'budget_runs')) db.exec('ALTER TABLE projects ADD COLUMN budget_runs INTEGER');
  if (!projectColumns.some((column) => column.name === 'budget_tokens')) db.exec('ALTER TABLE projects ADD COLUMN budget_tokens INTEGER');
  if (!projectColumns.some((column) => column.name === 'budget_cost_usd')) db.exec('ALTER TABLE projects ADD COLUMN budget_cost_usd REAL');
  if (!projectColumns.some((column) => column.name === 'test_command')) {
    db.exec("ALTER TABLE projects ADD COLUMN test_command TEXT NOT NULL DEFAULT 'npm test'");
  }
  if (!projectColumns.some((column) => column.name === 'test_install')) {
    db.exec("ALTER TABLE projects ADD COLUMN test_install TEXT NOT NULL DEFAULT 'auto'");
  }
  if (!projectColumns.some((column) => column.name === 'auto_dispatch')) {
    db.exec('ALTER TABLE projects ADD COLUMN auto_dispatch INTEGER NOT NULL DEFAULT 0');
  }
  if (!projectColumns.some((column) => column.name === 'max_concurrent_runs')) {
    db.exec('ALTER TABLE projects ADD COLUMN max_concurrent_runs INTEGER NOT NULL DEFAULT 1');
  }
  if (!projectColumns.some((column) => column.name === 'scheduler_paused')) {
    db.exec('ALTER TABLE projects ADD COLUMN scheduler_paused INTEGER NOT NULL DEFAULT 0');
  }
  const taskColumns = db.prepare('PRAGMA table_info(tasks)').all() as any[];
  if (!taskColumns.some((column) => column.name === 'depends_on')) {
    db.exec("ALTER TABLE tasks ADD COLUMN depends_on TEXT NOT NULL DEFAULT '[]'");
  }
  if (!taskColumns.some((column) => column.name === 'archived_at')) {
    db.exec('ALTER TABLE tasks ADD COLUMN archived_at TEXT');
  }
  if (!taskColumns.some((column) => column.name === 'acceptance_checks')) {
    db.exec("ALTER TABLE tasks ADD COLUMN acceptance_checks TEXT NOT NULL DEFAULT '[]'");
  }
  if (!taskColumns.some((column) => column.name === 'work_order_id')) {
    db.exec('ALTER TABLE tasks ADD COLUMN work_order_id TEXT');
  }
  const groupMessageColumns = db.prepare('PRAGMA table_info(group_messages)').all() as any[];
  if (!groupMessageColumns.some((column) => column.name === 'work_order_id')) {
    db.exec('ALTER TABLE group_messages ADD COLUMN work_order_id TEXT');
  }
  const workOrderColumns = db.prepare('PRAGMA table_info(work_orders)').all() as any[];
  if (!workOrderColumns.some((column) => column.name === 'integration_branch')) {
    db.exec('ALTER TABLE work_orders ADD COLUMN integration_branch TEXT');
  }
  if (!workOrderColumns.some((column) => column.name === 'integration_worktree_path')) {
    db.exec('ALTER TABLE work_orders ADD COLUMN integration_worktree_path TEXT');
  }
  if (!workOrderColumns.some((column) => column.name === 'integration_base_sha')) {
    db.exec('ALTER TABLE work_orders ADD COLUMN integration_base_sha TEXT');
  }
  const chatTurnColumns = db.prepare('PRAGMA table_info(chat_turns)').all() as any[];
  if (!chatTurnColumns.some((column) => column.name === 'kind')) {
    db.exec("ALTER TABLE chat_turns ADD COLUMN kind TEXT NOT NULL DEFAULT 'chat'");
  }
  if (!chatTurnColumns.some((column) => column.name === 'task_id')) {
    db.exec('ALTER TABLE chat_turns ADD COLUMN task_id TEXT');
  }
  if (!chatTurnColumns.some((column) => column.name === 'work_order_id')) {
    db.exec('ALTER TABLE chat_turns ADD COLUMN work_order_id TEXT');
  }
  // Nullable references keep existing local boards and archived conversations readable.
  for (const [table, columns] of Object.entries({
    tasks: ['pending_feedback TEXT', 'revisions INTEGER NOT NULL DEFAULT 0', 'reviewed_sha TEXT'],
    plan_drafts: ['source_message_id TEXT'],
    work_orders: ['source_message_id TEXT', 'delivery_sha TEXT'],
    group_messages: ['request_id TEXT', 'run_id TEXT', 'draft_id TEXT', 'team_action TEXT', 'plan_only INTEGER NOT NULL DEFAULT 0'],
    confirmation_requests: ['run_id TEXT'],
    chat_turns: [
      'review_outcome TEXT', 'subject_run_id TEXT', 'subject_sha TEXT', 'total_tokens INTEGER',
      'runtime TEXT', 'model TEXT', 'profile_id TEXT', 'profile_revision INTEGER', 'snapshot_json TEXT',
    ],
  })) {
    const names = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(row => row.name));
    for (const column of columns) {
      if (!names.has(column.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tasks_work_order ON tasks(work_order_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_group_request ON group_messages(project_id, request_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_order_source ON work_orders(project_id, source_message_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_source ON plan_drafts(project_id, source_message_id);
    CREATE INDEX IF NOT EXISTS idx_turn_subject ON chat_turns(task_id, kind, subject_run_id);
    CREATE INDEX IF NOT EXISTS idx_turn_queue ON chat_turns(project_id, status, created_at);
  `);
  // A run snapshot is append-only evidence. Once written, the adapter, model,
  // profile revision and full snapshot cannot be changed by any later update.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS runs_execution_snapshot_immutable
    BEFORE UPDATE OF runtime, model, profile_id, profile_revision, snapshot_json ON runs
    WHEN OLD.snapshot_json IS NOT NULL AND (
      NEW.runtime IS NOT OLD.runtime OR NEW.model IS NOT OLD.model
      OR NEW.profile_id IS NOT OLD.profile_id OR NEW.profile_revision IS NOT OLD.profile_revision
      OR NEW.snapshot_json IS NOT OLD.snapshot_json
    )
    BEGIN
      SELECT RAISE(ABORT, '运行快照不可修改。');
    END;
    CREATE TRIGGER IF NOT EXISTS chat_turns_execution_snapshot_immutable
    BEFORE UPDATE OF runtime, model, profile_id, profile_revision, snapshot_json ON chat_turns
    WHEN OLD.snapshot_json IS NOT NULL AND (
      NEW.runtime IS NOT OLD.runtime OR NEW.model IS NOT OLD.model
      OR NEW.profile_id IS NOT OLD.profile_id OR NEW.profile_revision IS NOT OLD.profile_revision
      OR NEW.snapshot_json IS NOT OLD.snapshot_json
    )
    BEGIN
      SELECT RAISE(ABORT, '群聊运行快照不可修改。');
    END;
  `);
  const agentColumns = db.prepare('PRAGMA table_info(agents)').all() as any[];
  if (!agentColumns.some((column) => column.name === 'retired_at')) {
    db.exec('ALTER TABLE agents ADD COLUMN retired_at TEXT');
  }
  if (!agentColumns.some((column) => column.name === 'default_profile_id')) {
    db.exec('ALTER TABLE agents ADD COLUMN default_profile_id TEXT');
  }
  const profileColumns = db.prepare('PRAGMA table_info(runtime_profiles)').all() as any[];
  if (!profileColumns.some((column) => column.name === 'config_json')) {
    db.exec("ALTER TABLE runtime_profiles ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}'");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS runtime_profile_versions (
      profile_id TEXT NOT NULL REFERENCES runtime_profiles(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      name TEXT NOT NULL,
      adapter_id TEXT NOT NULL,
      model TEXT,
      settings_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      PRIMARY KEY (profile_id, revision)
    );
  `);
  // Existing profiles created before history existed get their current state
  // as the first snapshot. Future updates append versions.
  db.exec(`
    INSERT OR IGNORE INTO runtime_profile_versions (profile_id, revision, name, adapter_id, model, settings_json, enabled, created_at)
    SELECT id, revision, name, adapter_id, model, config_json, enabled, updated_at FROM runtime_profiles
  `);
  const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as any[];
  const needsRolePolicy = !roleColumns.some((column) => column.name === 'allowed_tools');
  if (needsRolePolicy) {
    db.exec("ALTER TABLE roles ADD COLUMN allowed_tools TEXT NOT NULL DEFAULT '[\"read\"]'");
  }
  if (!roleColumns.some((column) => column.name === 'sandbox_mode')) {
    db.exec("ALTER TABLE roles ADD COLUMN sandbox_mode TEXT NOT NULL DEFAULT 'read-only'");
  }
  const rolesWithoutVersion = !roleColumns.some((column) => column.name === 'policy_version');
  if (rolesWithoutVersion) {
    db.exec('ALTER TABLE roles ADD COLUMN policy_version INTEGER NOT NULL DEFAULT 1');
  }
  if (needsRolePolicy || rolesWithoutVersion) {
    const updatePolicy = db.prepare('UPDATE roles SET allowed_tools = ?, sandbox_mode = ?, policy_version = 2 WHERE id = ?');
    const markCurrent = db.prepare('UPDATE roles SET policy_version = 2 WHERE id = ?');
    for (const role of db.prepare('SELECT * FROM roles WHERE policy_version < 2').all() as any[]) {
      if (needsRolePolicy || role.is_builtin) {
        const policy = defaultRolePolicy(role.species);
        updatePolicy.run(JSON.stringify(policy.allowedTools), policy.sandboxMode, role.id);
      } else {
        markCurrent.run(role.id);
      }
    }
  }
  migrateLegacyAgentsToRuntimeProfiles(db);
  return db;
}

/* ------------------------------- mappers ------------------------------- */

export function mapProject(r: any): Project {
  return {
    id: r.id,
    name: r.name,
    repoPath: r.repo_path,
    baseBranch: r.base_branch,
    isDemo: Boolean(r.is_demo),
    createdAt: r.created_at,
    budgetRuns: r.budget_runs ?? null,
    budgetTokens: r.budget_tokens ?? null,
    budgetCostUsd: r.budget_cost_usd ?? null,
    testCommand: r.test_command || 'npm test',
    testInstall: r.test_install || 'auto',
    maxConcurrentRuns: Number(r.max_concurrent_runs) || 1,
    schedulerPaused: Boolean(r.scheduler_paused),
  };
}

export function mapRole(r: any): Role {
  const fallbackPolicy = defaultRolePolicy(r.species);
  let allowedTools: ToolGroup[] = fallbackPolicy.allowedTools;
  try {
    const parsed = JSON.parse(r.allowed_tools || '[]');
    if (Array.isArray(parsed)) allowedTools = parsed.filter((id: unknown): id is ToolGroup => typeof id === 'string' && ['read', 'write', 'shell', 'test', 'web', 'delegate'].includes(id));
  } catch {
    /* use the species default */
  }
  const sandboxMode: SandboxMode = ['read-only', 'workspace-write', 'danger-full-access'].includes(r.sandbox_mode)
    ? r.sandbox_mode
    : fallbackPolicy.sandboxMode;
  return {
    id: r.id,
    species: r.species,
    title: r.title,
    tagline: r.tagline,
    mission: r.mission,
    deliverables: r.deliverables,
    boundaries: r.boundaries,
    prompt: r.prompt,
    allowedTools,
    sandboxMode,
    isBuiltin: Boolean(r.is_builtin),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function mapAgent(r: any): Agent {
  return {
    id: r.id,
    projectId: r.project_id,
    roleId: r.role_id,
    name: r.name,
    runtime: r.runtime as RuntimeId,
    model: r.model ?? null,
    defaultProfileId: r.default_profile_id ?? null,
    createdAt: r.created_at,
    retiredAt: r.retired_at ?? null,
  };
}

export function mapTask(r: any): Task {
  return {
    id: r.id,
    projectId: r.project_id,
    code: r.code,
    title: r.title,
    brief: r.brief,
    acceptance: r.acceptance,
    acceptanceChecks: (() => {
      try {
        const parsed = JSON.parse(r.acceptance_checks || '[]');
        return Array.isArray(parsed)
          ? parsed.filter((value: unknown) => Number.isInteger(value) && (value as number) >= 0)
          : [];
      } catch {
        return [];
      }
    })(),
    assigneeAgentId: r.assignee_agent_id ?? null,
    priority: r.priority as Priority,
    status: r.status,
    dependsOn: (() => {
      try {
        const parsed = JSON.parse(r.depends_on || '[]');
        return Array.isArray(parsed) ? parsed.filter((id: unknown): id is string => typeof id === 'string') : [];
      } catch {
        return [];
      }
    })(),
    workOrderId: r.work_order_id ?? null,
    branch: r.branch ?? null,
    worktreePath: r.worktree_path ?? null,
    baseBranch: r.base_branch ?? null,
    baseSha: r.base_sha ?? null,
    mergeCommit: r.merge_commit ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at ?? null,
    archivedAt: r.archived_at ?? null,
  };
}

export function mapRun(r: any): Run {
  return {
    id: r.id,
    taskId: r.task_id,
    agentId: r.agent_id,
    runtime: r.runtime ?? '',
    model: r.model ?? null,
    executionSnapshot: parseExecutionSnapshot(r.snapshot_json),
    seq: r.seq,
    status: r.status,
    trigger: r.trigger,
    prompt: r.prompt,
    feedback: r.feedback,
    sessionId: r.session_id ?? null,
    summary: r.summary ?? '',
    error: r.error ?? '',
    exitCode: r.exit_code ?? null,
    costUsd: r.cost_usd ?? null,
    inputTokens: r.input_tokens ?? null,
    outputTokens: r.output_tokens ?? null,
    cacheReadTokens: r.cache_read_tokens ?? null,
    cacheWriteTokens: r.cache_write_tokens ?? null,
    reasoningTokens: r.reasoning_tokens ?? null,
    totalTokens: r.total_tokens ?? null,
    durationMs: r.duration_ms ?? null,
    numTurns: r.num_turns ?? null,
    createdAt: r.created_at,
    startedAt: r.started_at ?? null,
    endedAt: r.ended_at ?? null,
  };
}

export function mapReviewComment(r: any): ReviewComment {
  return {
    id: r.id,
    taskId: r.task_id,
    runId: r.run_id,
    filePath: r.file_path,
    side: r.side === 'old' ? 'old' : 'new',
    line: Number(r.line),
    body: r.body,
    createdAt: r.created_at,
  };
}

export function mapEvent(r: any): RunEvent {
  return {
    id: r.id,
    runId: r.run_id,
    taskId: r.task_id,
    projectId: r.project_id,
    kind: r.kind,
    title: r.title,
    text: r.text,
    metadata: r.metadata ?? null,
    createdAt: r.created_at,
  };
}

export function mapActivity(r: any): Activity {
  return {
    id: r.id,
    projectId: r.project_id,
    kind: r.kind,
    text: r.text,
    agentId: r.agent_id ?? null,
    taskId: r.task_id ?? null,
    createdAt: r.created_at,
  };
}

/* ------------------------------- queries ------------------------------- */

export function listProjects(db: DB): ProjectSummary[] {
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.archived_at IS NULL) AS task_count,
        (SELECT COUNT(*) FROM agents a WHERE a.project_id = p.id) AS agent_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status NOT IN ('done') AND t.archived_at IS NULL) AS open_count
       FROM projects p ORDER BY p.created_at ASC`,
    )
    .all() as any[];
  return rows.map((r) => ({
    ...mapProject(r),
    taskCount: Number(r.task_count),
    agentCount: Number(r.agent_count),
    openCount: Number(r.open_count),
  }));
}

export function getProject(db: DB, id: string): Project | null {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  return row ? mapProject(row) : null;
}

export function listRoles(db: DB): Role[] {
  return (db.prepare('SELECT * FROM roles ORDER BY is_builtin DESC, created_at ASC').all() as any[]).map(mapRole);
}

export function getRole(db: DB, id: string): Role | null {
  const row = db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
  return row ? mapRole(row) : null;
}

export function getAgent(db: DB, id: string): Agent | null {
  const row = db.prepare('SELECT * FROM agents WHERE id = ?').get(id);
  return row ? mapAgent(row) : null;
}

export function listAgents(db: DB, projectId: string): Agent[] {
  return (db.prepare('SELECT * FROM agents WHERE project_id = ? ORDER BY created_at ASC').all(projectId) as any[]).map(mapAgent);
}

export function listActiveAgents(db: DB, projectId: string): Agent[] {
  return listAgents(db, projectId).filter((agent) => !agent.retiredAt);
}

export function getTask(db: DB, id: string): Task | null {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  return row ? mapTask(row) : null;
}

export function getRun(db: DB, id: string): Run | null {
  const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(id);
  return row ? mapRun(row) : null;
}

export function listTaskSummaries(db: DB, projectId: string): TaskSummary[] {
  const rows = (db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as any[]).map(mapTask);
  const runs = (db.prepare('SELECT * FROM runs WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?) ORDER BY seq DESC').all(projectId) as any[]).map(mapRun);
  const byTask = new Map<string, Run[]>();
  for (const run of runs) {
    const arr = byTask.get(run.taskId) ?? [];
    arr.push(run);
    byTask.set(run.taskId, arr);
  }
  return rows.map((task) => {
    const taskRuns = byTask.get(task.id) ?? [];
    return { ...task, latestRun: taskRuns[0] ?? null, runCount: taskRuns.length };
  });
}

export function listActivity(db: DB, projectId: string, limit = 20): Activity[] {
  return (db.prepare('SELECT * FROM activity WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as any[]).map(mapActivity);
}

export function addActivity(
  db: DB,
  projectId: string,
  kind: string,
  text: string,
  opts: { agentId?: string | null; taskId?: string | null; at?: string } = {},
): void {
  db.prepare('INSERT INTO activity (project_id, kind, text, agent_id, task_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    projectId,
    kind,
    text,
    opts.agentId ?? null,
    opts.taskId ?? null,
    opts.at ?? nowIso(),
  );
}

export function addEvent(
  db: DB,
  run: Run,
  projectId: string,
  kind: string,
  title: string,
  text: string,
  metadata?: unknown,
): number {
  const result = db
    .prepare('INSERT INTO events (run_id, task_id, project_id, kind, title, text, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(run.id, run.taskId, projectId, kind, title, text, metadata ? JSON.stringify(metadata) : null, nowIso());
  return Number(result.lastInsertRowid);
}

export function listRunEvents(db: DB, runId: string): RunEvent[] {
  return (db.prepare('SELECT * FROM events WHERE run_id = ? ORDER BY id ASC').all(runId) as any[]).map(mapEvent);
}

export function nextTaskCode(db: DB, projectId: string): string {
  const row = db
    .prepare("SELECT COALESCE(MAX(CAST(SUBSTR(code, 3) AS INTEGER)), 0) + 1 AS n FROM tasks WHERE project_id = ?")
    .get(projectId) as any;
  return `T-${String(Number(row.n)).padStart(3, '0')}`;
}

export function taskDiffFileFromJson(raw: string | null): TaskDiffFile[] {
  if (!raw) return [];
  try {
    return JSON.parse(raw) as TaskDiffFile[];
  } catch {
    return [];
  }
}
