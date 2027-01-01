import type { SpeciesId } from './species';
import type { SandboxMode, ToolGroup } from './policy';

export type RuntimeId = string;

export interface RuntimeProfileSettings {
  command?: string;
  args?: string[];
  endpoint?: string;
  apiKeyEnv?: string;
  [key: string]: unknown;
}

export type RuntimeCredentialKind = 'apiKey' | `env:${string}`;

export interface RuntimeProfileCredential {
  kind: RuntimeCredentialKind;
  createdAt: string;
  updatedAt: string;
}
export type TaskStatus = 'todo' | 'in_progress' | 'awaiting_review' | 'done' | 'blocked';
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type Priority = 'low' | 'normal' | 'high';
export type EventKind = 'assistant' | 'tool' | 'system' | 'error' | 'info';

export interface Project {
  id: string;
  name: string;
  repoPath: string;
  baseBranch: string;
  isDemo: boolean;
  createdAt: string;
  budgetRuns: number | null;
  budgetTokens: number | null;
  budgetCostUsd: number | null;
  testCommand: string;
  testInstall: TestInstallMode;
  maxConcurrentRuns: number;
  schedulerPaused: boolean;
}

export interface ScheduleCadence {
  type: 'daily' | 'weekdays' | 'weekly' | 'interval';
  time?: string;
  weekday?: number;
  intervalHours?: number;
}

export interface Schedule {
  id: string;
  projectId: string;
  name: string;
  title: string;
  brief: string;
  acceptance: string;
  assigneeAgentId: string | null;
  priority: Priority;
  enabled: boolean;
  cadence: ScheduleCadence;
  timezone: string;
  nextRunAt: string;
  lastRunAt: string | null;
  lastTaskId: string | null;
  lastStatus: string | null;
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleOccurrence {
  id: string;
  scheduleId: string;
  scheduledFor: string;
  status: string;
  taskId: string | null;
  error: string;
  createdAt: string;
}

export interface SchedulingConfig {
  maxConcurrentRuns: number;
  schedulerPaused: boolean;
}

export interface SchedulingReport {
  config: SchedulingConfig;
  schedules: Schedule[];
  recentOccurrences: ScheduleOccurrence[];
  planDrafts: PlanDraft[];
  state: {
    activeRuns: number;
    readyCount: number;
    budgetBlocked: boolean;
    budgetMessage: string;
  };
}

export interface PlanDraftTask {
  key: string;
  title: string;
  brief: string;
  acceptance: string;
  assigneeAgentId: string | null;
  priority: Priority;
  dependsOn: string[];
}

export interface PlanDraftSchedule {
  name: string;
  title: string;
  brief: string;
  acceptance: string;
  assigneeAgentId: string;
  priority: Priority;
  cadence: ScheduleCadence;
  timezone: string;
}

export interface PlanDraftAppliedTask {
  id: string;
  code: string;
  title: string;
  assigneeName: string | null;
  dependsOn: string[];
}

export interface PlanDraftAppliedSchedule {
  id: string;
  name: string;
  nextRunAt: string;
}

export interface PlanDraftApplied {
  tasks: PlanDraftAppliedTask[];
  schedules: PlanDraftAppliedSchedule[];
}

export interface PlanDraft {
  id: string;
  projectId: string;
  agentId: string | null;
  agentName: string;
  title: string;
  summary: string;
  tasks: PlanDraftTask[];
  schedules: PlanDraftSchedule[];
  status: 'pending' | 'approved' | 'dismissed';
  createdAt: string;
  decidedAt: string | null;
  applied: PlanDraftApplied | null;
  sourceMessageId?: string | null;
  adoption?: { id: string; code: string; title: string; updatedAt: string }[];
}

export type GroupMessageKind = 'text' | 'task' | 'task_update' | 'confirmation' | 'delivery' | 'system';

export interface GroupMessage {
  id: string;
  projectId: string;
  authorType: 'keeper' | 'agent' | 'system';
  authorAgentId: string | null;
  authorName: string;
  authorRoleTitle: string;
  kind: GroupMessageKind;
  body: string;
  mentions: string[];
  taskId: string | null;
  confirmationId: string | null;
  workOrderId: string | null;
  replyToMessageId: string | null;
  draftId?: string | null;
  teamAction?: 'send-message' | 'ask-agent' | 'handoff' | 'report-blocker' | 'reply-message' | null;
  planOnly?: boolean;
  executionSnapshot?: ExecutionSnapshot | null;
  createdAt: string;
}

export interface ConfirmationRequest {
  id: string;
  projectId: string;
  taskId: string | null;
  agentId: string;
  agentName: string;
  question: string;
  detail: string;
  options: string[];
  allowFreeText: boolean;
  status: 'pending' | 'answered' | 'dismissed';
  answer: string;
  answerMessageId: string | null;
  createdAt: string;
  answeredAt: string | null;
}

export interface GroupChatReport {
  messages: GroupMessage[];
  confirmations: ConfirmationRequest[];
  workOrders: WorkOrder[];
  coordinatorReplying?: boolean;
  reviewing?: string[];
  summarizing?: string[];
}

export interface WorkOrder {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  status: 'active' | 'rework' | 'delivered' | 'accepted';
  leadAgentId: string | null;
  leadAgentName: string;
  createdFromDraftId: string | null;
  taskIds: string[];
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
  acceptedAt: string | null;
  deliveryMessageId: string | null;
  sourceMessageId?: string | null;
  deliverySha?: string | null;
  integrationBranch: string | null;
  integrationWorktreePath: string | null;
  integrationBaseSha: string | null;
}

export type TestInstallMode = 'auto' | 'none' | 'npm-ci' | 'npm-install' | 'pnpm-frozen' | 'pnpm-install';

export interface ProjectSummary extends Project {
  taskCount: number;
  agentCount: number;
  openCount: number;
}

export interface Role {
  id: string;
  species: SpeciesId;
  title: string;
  tagline: string;
  mission: string;
  deliverables: string;
  boundaries: string;
  prompt: string;
  allowedTools: ToolGroup[];
  sandboxMode: SandboxMode;
  isBuiltin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Agent {
  id: string;
  projectId: string;
  roleId: string;
  name: string;
  runtime: RuntimeId;
  model: string | null;
  defaultProfileId: string | null;
  profileSettings?: RuntimeProfileSettings;
  createdAt: string;
  retiredAt: string | null;
}

export interface RuntimeProfile {
  id: string;
  name: string;
  adapterId: RuntimeId;
  model: string | null;
  settings: RuntimeProfileSettings;
  credentials: RuntimeProfileCredential[];
  enabled: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
  agentCount: number;
}

export interface RuntimeProfileVersion {
  profileId: string;
  revision: number;
  name: string;
  adapterId: RuntimeId;
  model: string | null;
  settings: RuntimeProfileSettings;
  enabled: boolean;
  createdAt: string;
}

export interface RuntimeProfileTemplate {
  format: 'woodland-agent-profile';
  version: 1;
  name: string;
  adapterId: RuntimeId;
  model: string | null;
}

export interface ExecutionProfileSnapshot {
  id: string | null;
  name: string | null;
  revision: number | null;
  adapterId: RuntimeId;
  /** Model saved on the Agent/profile. Empty means the adapter decides. */
  model: string | null;
  /** Model the adapter actually received, including known defaults. */
  effectiveModel: string | null;
}

export interface ExecutionPermissionSnapshot {
  roleId: string;
  roleTitle: string;
  roleUpdatedAt: string;
  allowedTools: ToolGroup[];
  sandboxMode: SandboxMode;
  /** Human-readable adapter invocation policy captured at run start. */
  adapterPolicy: string;
}

export interface ExecutionSnapshot {
  version: 1;
  capturedAt: string;
  profile: ExecutionProfileSnapshot;
  permissions: ExecutionPermissionSnapshot;
}

export interface Task {
  id: string;
  projectId: string;
  code: string;
  title: string;
  brief: string;
  acceptance: string;
  acceptanceChecks: number[];
  assigneeAgentId: string | null;
  priority: Priority;
  status: TaskStatus;
  dependsOn: string[];
  workOrderId: string | null;
  branch: string | null;
  worktreePath: string | null;
  baseBranch: string | null;
  baseSha: string | null;
  mergeCommit: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  archivedAt: string | null;
}

export interface Run {
  id: string;
  taskId: string;
  agentId: string;
  runtime: string;
  model: string | null;
  executionSnapshot: ExecutionSnapshot | null;
  seq: number;
  status: RunStatus;
  trigger: 'dispatch' | 'feedback' | 'retry';
  prompt: string;
  feedback: string;
  sessionId: string | null;
  summary: string;
  error: string;
  exitCode: number | null;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  durationMs: number | null;
  numTurns: number | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface RunEvent {
  id: number;
  runId: string;
  taskId: string;
  projectId: string;
  kind: EventKind;
  title: string;
  text: string;
  metadata: string | null;
  createdAt: string;
}

export interface Activity {
  id: number;
  projectId: string;
  kind: string;
  text: string;
  agentId: string | null;
  taskId: string | null;
  createdAt: string;
}

export interface RuntimeInfo {
  id: RuntimeId;
  label: string;
  description: string;
  installed: boolean;
  available: boolean;
  statusLabel: string;
  detail: string;
  experimental?: boolean;
  supportsModel: boolean;
  supportsResume: boolean;
  defaultModel?: string | null;
  modelOptions?: Array<{ id: string; label: string }>;
  capabilities?: string[];
  permissionNote?: string;
  plugin?: boolean;
  profileOnly?: boolean;
}

export type BackupKind = 'manual' | 'auto' | 'pre-restore';

export interface BackupCounts {
  projects: number;
  roles: number;
  agents: number;
  tasks: number;
  runs: number;
  events: number;
  activity: number;
}

export interface BackupInfo {
  name: string;
  kind: BackupKind;
  createdAt: string;
  sizeBytes: number;
  valid: boolean;
  counts: BackupCounts;
}

export interface BackupsReport {
  backups: BackupInfo[];
  autoEnabled: boolean;
  autoRetention: number;
  preRestoreRetention: number;
}

export type DiagnosticStatus = 'ok' | 'warn' | 'error' | 'info';

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: DiagnosticStatus;
  detail: string;
}

export interface DiagnosticsReport {
  generatedAt: string;
  appVersion: string;
  nodeVersion: string;
  platform: string;
  dataDir: string;
  checks: DiagnosticCheck[];
}

export interface TaskSummary extends Task {
  latestRun: Run | null;
  runCount: number;
}

export interface TaskDiffFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'changed';
  additions: number;
  deletions: number;
  untracked?: boolean;
}

export interface TaskDiff {
  exists: boolean;
  hasChanges: boolean;
  files: TaskDiffFile[];
  diff: string;
  additions: number;
  deletions: number;
  truncated: boolean;
  error: string | null;
  ahead: number;
}

export interface WorkspaceItem {
  taskId: string;
  code: string;
  title: string;
  status: TaskStatus;
  archived: boolean;
  branch: string | null;
  worktreePath: string | null;
  sizeBytes: number;
  cleanable: boolean;
  reason: string;
}

export interface WorkspaceReport {
  totalBytes: number;
  worktreeCount: number;
  cleanableCount: number;
  cleanableBytes: number;
  items: WorkspaceItem[];
}

export interface WorkspaceCleanupResult {
  cleaned: Array<{ taskId: string; code: string; title: string; freedBytes: number }>;
  failed: Array<{ taskId: string; code: string; reason: string }>;
  freedBytes: number;
}

export interface ProjectBundle {
  project: Project;
  agents: Agent[];
  tasks: TaskSummary[];
  archivedTasks: TaskSummary[];
  activity: Activity[];
}

export interface UsageCounts {
  runs: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  running: number;
  successRate: number;
  durationMs: number;
  numTurns: number;
  costUsd: number;
  costAvailableRuns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  tokenAvailableRuns: number;
}

export interface UsageByAgent extends UsageCounts {
  agentId: string;
  name: string;
  roleTitle: string;
  runtime: string;
  modelLabel: string;
  avgDurationMs: number;
}

export interface UsageByModel extends UsageCounts {
  key: string;
  runtime: string;
  runtimeLabel: string;
  model: string;
  modelLabel: string;
}

export interface UsageRun {
  id: string;
  taskId: string;
  taskCode: string;
  taskTitle: string;
  agentId: string;
  agentName: string;
  roleTitle: string;
  runtime: string;
  model: string;
  modelLabel: string;
  status: RunStatus;
  trigger: Run['trigger'] | 'chat' | 'review' | 'delivery' | 'peer' | 'blocker';
  durationMs: number | null;
  numTurns: number | null;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  createdAt: string;
  endedAt: string | null;
}

export interface UsageAlert {
  metric: 'runs' | 'tokens' | 'cost';
  level: 'warn' | 'over';
  used: number;
  limit: number;
  ratio: number;
  message: string;
}

export interface UsageBudget {
  periodStart: string;
  periodEnd: string;
  runsLimit: number | null;
  tokensLimit: number | null;
  costLimitUsd: number | null;
  alerts: UsageAlert[];
}

export interface UsageReport {
  totals: UsageCounts;
  byAgent: UsageByAgent[];
  byModel: UsageByModel[];
  daily: UsageDay[];
  recentRuns: UsageRun[];
  thisMonth: UsageCounts;
  budget: UsageBudget;
}

export interface UsageDay {
  date: string;
  runs: number;
  succeeded: number;
  failed: number;
  totalTokens: number;
  tokenAvailableRuns: number;
  durationMs: number;
}

export interface TaskDetail {
  task: Task;
  agent: Agent | null;
  role: Role | null;
  runs: Array<Run & { events: RunEvent[] }>;
  diff: TaskDiff;
  project: Project;
  reviewComments: ReviewComment[];
}

export interface ReviewComment {
  id: string;
  taskId: string;
  runId: string;
  filePath: string;
  side: 'new' | 'old';
  line: number;
  body: string;
  createdAt: string;
}

export interface AgentDetail {
  agent: Agent;
  role: Role;
  project: Project;
  tasks: TaskSummary[];
  stats: { done: number; open: number; awaitingReview: number };
  recentActivity: Activity[];
}

export interface Bootstrap {
  projects: ProjectSummary[];
  roles: Role[];
  runtimes: RuntimeInfo[];
  runtimeProfiles: RuntimeProfile[];
  app: { version: string; dataDir: string; port: number };
}
