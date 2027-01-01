import { randomBytes, randomUUID } from 'node:crypto';
import type { Agent, Project, Role, Run, RunStatus, Task } from '../shared/types';
import { executionScopesMatch } from '../shared/execution-snapshot';
import { captureExecutionSnapshot } from './executionSnapshots';
import type { DB } from './db';
import {
  addActivity,
  addEvent,
  getAgent,
  getProject,
  getRole,
  getRun,
  getTask,
  listTaskSummaries,
  listActiveAgents,
  mapRun,
  mapTask,
  nowIso,
} from './db';
import { HttpError } from './errors';
import { commitWorktree, ensureWorktree, getBranchSha, mergeTask, mergeTaskIntoIntegration, updateTaskForVerification, validateTaskBranch, type WorkOrderWorkspace } from './git';
import { buildRunPrompt } from './prompt';
import { listGroupChat, postAgentTaskUpdate } from './groupChat';
import { runtimeMeta, startAgentRun, type AgentRunHandle, type AgentRunOutcome } from './runtimes';
import { maxConcurrent, port, runTimeoutMs } from './config';
import { ensureWorktreeSandboxAcl } from './windowsAcl';
import { ensureWorkOrderWorkspace, getWorkOrder, isVerifier, reviewVerdict } from './workOrders';
import { resolveAgentForRunSnapshot } from './runtimeProfiles';

export type Publish = (reason: string, payload?: Record<string, unknown>) => void;

export interface AgentToolContext {
  runId: string;
  taskId: string;
  agentId: string;
  projectId: string;
  turnKind?: 'chat' | 'review';
  triggerMessageId?: string;
  workOrderId?: string;
  subjectRunId?: string;
  subjectSha?: string;
}

export interface AutoStartedTask {
  id: string;
  code: string;
  title: string;
  agentName: string;
  runId: string;
}

export interface AutoStartError {
  id: string;
  code: string;
  title: string;
  message: string;
}

export interface ApproveResult {
  task: Task;
}

interface ActiveRun {
  runId: string;
  taskId: string;
  agentId: string;
  projectId: string;
  taskTitle: string;
  handle: AgentRunHandle | null;
  cancelReason: 'user' | 'timeout' | null;
  timer: NodeJS.Timeout | null;
  startedAtMs: number;
  agentToken: string | null;
  waitingFor?: string;
}

export type StartKind = 'dispatch' | 'feedback' | 'retry';

export class RunManager {
  private active = new Map<string, ActiveRun>();
  private tokens = new Map<string, AgentToolContext>();

  constructor(
    private db: DB,
    private dataDir: string,
    private publish: Publish,
    private onTaskAwaitingReview?: (taskId: string) => void,
    private onBlocked?: (taskId: string) => void,
  ) {
    this.recoverInterrupted();
  }

  recoverInterrupted(): void {
    this.db.exec("UPDATE confirmation_requests SET status='dismissed' WHERE status='pending' AND run_id IS NOT NULL");
    const stale = this.db
      .prepare("SELECT r.id, r.task_id, r.agent_id, t.project_id, t.title FROM runs r JOIN tasks t ON t.id = r.task_id WHERE r.status IN ('queued', 'running')")
      .all() as any[];
    for (const row of stale) {
      const stamp = nowIso();
      this.db.prepare("UPDATE runs SET status = 'failed', error = ?, ended_at = ? WHERE id = ?").run(
        '工作台重启，这一轮工作被中断了。可以重新派发。',
        stamp,
        row.id,
      );
      this.db.prepare("UPDATE tasks SET status = 'blocked', updated_at = ? WHERE id = ? AND status = 'in_progress'").run(stamp, row.task_id);
      addActivity(this.db, row.project_id, 'fail', `工作台重启时，「${row.title}」正在工作，这一轮被中断了。`, {
        agentId: row.agent_id,
        taskId: row.task_id,
      });
    }
  }

  activeCountForAgent(agentId: string): number {
    let n = 0;
    for (const active of this.active.values()) if (active.agentId === agentId) n++;
    return n;
  }

  activeRunCount(): number {
    return this.active.size;
  }

  activeRunCountForProject(projectId: string): number {
    let n = 0;
    for (const active of this.active.values()) if (active.projectId === projectId && !active.waitingFor) n++;
    return n;
  }

  // Waiting CLIs keep their agent reserved but release the project's execution slot.
  waitForAnswer(runId: string, messageId: string) {
    const active = this.active.get(runId);
    if (!active) throw new HttpError(409, '任务已经结束。');
    if (active.waitingFor && active.waitingFor !== messageId) throw new HttpError(409, '请先处理本轮上一个问题。');
    active.waitingFor = messageId;
  }

  resumeAfterAnswer(runId: string, messageId: string) {
    const active = this.active.get(runId);
    if (!active || active.waitingFor !== messageId) return true;
    const project = getProject(this.db, active.projectId)!;
    if (this.activeExecutions() >= maxConcurrent() || this.activeRunCountForProject(project.id) >= project.maxConcurrentRuns) return false;
    active.waitingFor = undefined;
    return true;
  }

  private activeExecutions() {
    return [...this.active.values()].filter(run => !run.waitingFor).length;
  }

  isRunning(runId: string): boolean {
    return this.active.has(runId);
  }

  resolveAgentToken(token: string): AgentToolContext | null {
    if (!token) return null;
    return this.tokens.get(token) ?? null;
  }

  private announceTask(task: Task, agentId: string, body: string): void {
    try {
      const message = postAgentTaskUpdate(this.db, {
        projectId: task.projectId,
        agentId,
        taskId: task.id,
        workOrderId: task.workOrderId,
        body,
      });
      this.publish('group.updated', { projectId: task.projectId, taskId: task.id, messageId: message.id });
    } catch (error) {
      // A missed progress note must never prevent a task from starting or finishing.
      console.error('[woodland] could not post task progress note', error);
    }
  }

  /** Creates a run row, moves the task to in_progress, then starts it in the background. */
  startTask(taskId: string, kind: StartKind, feedbackText = ''): Run {
    let task = getTask(this.db, taskId);
    if (!task) throw new HttpError(404, '没有找到这项任务。');
    if (task.archivedAt) throw new HttpError(409, '这项任务已经归档，先在归档页恢复它。');
    if (kind === 'feedback') {
      if (task.status !== 'awaiting_review') throw new HttpError(409, '只有待验收的任务才能退回修改。');
      if (!feedbackText.trim()) throw new HttpError(400, '请写下要给同事的修改意见。');
    } else if (kind === 'retry') {
      if (task.status !== 'blocked') throw new HttpError(409, '只有卡住的任务才需要重新开工。');
    } else if (task.status !== 'todo') {
      throw new HttpError(409, '这项任务已经开工或正在等待验收。');
    }
    if (!task.assigneeAgentId) throw new HttpError(409, '请先为任务指定一位同事，再开工。');
    const assigneeId = task.assigneeAgentId;
    if ([...this.active.values()].some((a) => a.taskId === taskId)) {
      throw new HttpError(409, '这项任务已经有一轮工作正在进行了。');
    }
    if ([...this.active.values()].some((a) => a.agentId === assigneeId)) {
      const busy = [...this.active.values()].find((a) => a.agentId === assigneeId);
      throw new HttpError(409, `这位同事还在处理「${busy?.taskTitle || '另一项任务'}」，先等它忙完。`);
    }
    if (this.activeExecutions() >= maxConcurrent()) {
      throw new HttpError(409, `林地现在最多同时进行 ${maxConcurrent()} 项工作，等一轮结束再派发吧。`);
    }
    const project = getProject(this.db, task.projectId);
    if (!project) throw new HttpError(404, '没有找到任务所属的项目。');
    let agent = getAgent(this.db, assigneeId);
    if (!agent) throw new HttpError(409, '任务指定的同事已经不在了。');
    if (agent.retiredAt) throw new HttpError(409, '这位同事已经离开林地，不能再开工。请先把任务改派给在岗同事。');
    const resolvedAgent = resolveAgentForRunSnapshot(this.db, agent);
    agent = resolvedAgent.agent;
    const runProfile = resolvedAgent.profile;
    const role = getRole(this.db, agent.roleId);
    if (!role) throw new HttpError(409, '找不到这位同事的岗位说明。');
    if (kind !== 'feedback' && task.dependsOn.length > 0) {
      const waiting = task.dependsOn
        .map((dependencyId) => getTask(this.db, dependencyId))
        .filter((dependency): dependency is Task => Boolean(dependency && dependency.status !== 'done'));
      if (waiting.length > 0) {
        throw new HttpError(
          409,
          `还要等 ${waiting.map((dependency) => `${dependency.code}「${dependency.title}」`).join('、')} 完成并验收后，才能开工。`,
        );
      }
    }

    // Give this task its own git worktree on first use. Tasks in a work order
    // branch from the work order's integration branch; plain tasks keep the
    // existing base-branch flow.
    const revision = this.db.prepare('SELECT pending_feedback FROM tasks WHERE id=?').get(task.id)?.pending_feedback;
    if (revision && typeof revision === 'string') {
      kind = 'feedback';
      feedbackText = revision;
    }
    const workOrder = task.workOrderId ? getWorkOrder(this.db, task.workOrderId) : null;
    if (task.workOrderId && !workOrder) throw new HttpError(409, '这项任务所属的群委托已经不存在了。');
    if (workOrder) {
      if (workOrder.status !== 'active') throw new HttpError(409, '群委托未处于执行阶段。');
      const integration = ensureWorkOrderWorkspace(this.db, workOrder.id, project, this.dataDir);
      if (task.worktreePath && kind === 'feedback') {
        const sha = updateTaskForVerification(task, project, integration.branch);
        this.db.prepare('UPDATE tasks SET base_branch=?,base_sha=? WHERE id=?').run(integration.branch, sha, task.id);
        task = getTask(this.db, task.id)!;
      }
      if (!task.worktreePath) {
        const integrationHead = getBranchSha(project.repoPath, integration.branch);
        this.db.prepare('UPDATE tasks SET base_branch = ?, base_sha = ?, updated_at = ? WHERE id = ?').run(integration.branch, integrationHead, nowIso(), task.id);
        task = getTask(this.db, task.id)!;
      }
    }
    const previousRun = this.latestRun(task.id);
    try {
      const { workspace, created } = ensureWorktree(task, project, this.dataDir);
      if (created || task.branch !== workspace.branch || task.worktreePath !== workspace.worktreePath) {
        this.db
          .prepare('UPDATE tasks SET branch = ?, worktree_path = ?, base_branch = ?, base_sha = ?, updated_at = ? WHERE id = ?')
          .run(workspace.branch, workspace.worktreePath, workspace.baseBranch, workspace.baseSha, nowIso(), task.id);
        task = getTask(this.db, task.id)!;
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(409, `没能准备工作区：${error instanceof Error ? error.message : String(error)}`);
    }

    const effectiveSandbox = process.env.OAH_DSH_PERMISSION_MODE || role.sandboxMode || 'danger-full-access';
    if (
      process.platform === 'win32' &&
      agent.runtime === 'dsh' &&
      role.allowedTools.includes('shell') &&
      effectiveSandbox !== 'danger-full-access'
    ) {
      const acl = ensureWorktreeSandboxAcl(task.worktreePath!, this.dataDir);
      if (!acl.ok) {
        throw new HttpError(500, `没能为新工作树准备 Windows 沙箱权限：${acl.message}。检查当前用户对该目录的权限后重试。`);
      }
      if (acl.changed) {
        addActivity(this.db, project.id, 'task', `工作台自动为新工作树补齐了 Windows 沙箱权限（${task.code}）。`, {
          agentId: agent.id,
          taskId: task.id,
        });
      }
    }

    const stamp = nowIso();
    const snapshot = captureExecutionSnapshot(agent, role, runProfile, stamp);
    const supportsResume = Boolean(runtimeMeta(agent.runtime)?.supportsResume);
    // Only continue a session when the saved scope matches this exact run.
    // Missing snapshots (older records) are treated as unverifiable.
    const willResume = Boolean(previousRun?.sessionId && supportsResume && executionScopesMatch(previousRun.executionSnapshot, snapshot));
    const prompt = buildRunPrompt({
      task,
      role,
      agent,
      project,
      trigger: kind,
      feedback: kind === 'feedback' ? feedbackText.trim() : undefined,
      previousRun,
      willResume,
      groupMessages: listGroupChat(this.db, project.id).messages.filter(m => !workOrder ||
        m.workOrderId === workOrder.id || m.id === workOrder.sourceMessageId || m.taskId === task!.id),
      dependencies: listTaskSummaries(this.db, project.id).filter(t => task!.dependsOn.includes(t.id)),
      order: workOrder,
      team: listActiveAgents(this.db, project.id).map(a => `${a.name}（${getRole(this.db,a.roleId)?.title}）`),
    });

    const seq = (previousRun?.seq ?? 0) + 1;
    const runId = randomUUID();
    this.db
      .prepare(
        `INSERT INTO runs (id, task_id, agent_id, runtime, model, profile_id, profile_revision, snapshot_json, seq, status, trigger, prompt, feedback, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
      )
      .run(
        runId, task.id, agent.id, agent.runtime, snapshot.profile.effectiveModel,
        snapshot.profile.id, snapshot.profile.revision, JSON.stringify(snapshot),
        seq, kind, prompt, kind === 'feedback' ? feedbackText.trim() : '', stamp,
      );
    const run = getRun(this.db, runId)!;
    this.db
      .prepare("UPDATE tasks SET status = 'in_progress', pending_feedback = NULL, acceptance_checks = '[]', updated_at = ? WHERE id = ?")
      .run(stamp, task.id);

    if (kind === 'feedback') {
      addActivity(this.db, project.id, 'feedback', `护林人给「${task.title}」留了修改意见，${agent.name} 继续处理。`, {
        agentId: agent.id,
        taskId: task.id,
      });
    } else if (kind === 'retry') {
      addActivity(this.db, project.id, 'start', `${agent.name} 重新开工，继续处理「${task.title}」。`, {
        agentId: agent.id,
        taskId: task.id,
      });
    } else {
      addActivity(this.db, project.id, 'start', `${agent.name} 开始处理「${task.title}」。`, {
        agentId: agent.id,
        taskId: task.id,
      });
    }
    const startNote = kind === 'feedback'
      ? `我收到修改意见了，继续处理 ${task.code}「${task.title}」。`
      : kind === 'retry'
        ? `我重新接手 ${task.code}「${task.title}」，继续把它做完。`
        : `我接下了 ${task.code}「${task.title}」，现在开始处理。`;
    this.announceTask(task, agent.id, startNote);

    const active: ActiveRun = {
      runId,
      taskId: task.id,
      agentId: agent.id,
      projectId: project.id,
      taskTitle: task.title,
      handle: null,
      cancelReason: null,
      timer: null,
      startedAtMs: Date.now(),
      agentToken: null,
    };
    this.active.set(runId, active);
    this.publish('run.started', { taskId: task.id, agentId: agent.id, runId });
    void this.execute(active, task, agent, role, project, run, willResume ? previousRun?.sessionId ?? null : null, resolvedAgent.credentials);
    return run;
  }

  private latestRun(taskId: string): Run | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE task_id = ? ORDER BY seq DESC LIMIT 1').get(taskId);
    return row ? mapRun(row) : null;
  }

  private async execute(
    active: ActiveRun,
    task: Task,
    agent: Agent,
    role: Role,
    project: Project,
    run: Run,
    resumeSessionId: string | null,
    profileCredentials: { apiKey?: string; env?: Record<string, string> },
  ): Promise<void> {
    const startStamp = nowIso();
    active.startedAtMs = Date.now();
    this.db.prepare("UPDATE runs SET status = 'running', started_at = ? WHERE id = ?").run(startStamp, run.id);
    this.publish('run.running', { runId: run.id, taskId: task.id });

    const currentRun = (): Run => getRun(this.db, run.id) ?? run;
    let agentEnv: Record<string, string> = {};
    const needsRunBadge = role.allowedTools.includes('shell');
    if (needsRunBadge) {
      const token = randomBytes(24).toString('hex');
      active.agentToken = token;
      this.tokens.set(token, { runId: run.id, taskId: task.id, agentId: agent.id, projectId: project.id });
      agentEnv = {
        OAH_CONTROL_URL: `http://127.0.0.1:${port()}`,
        // DSH's shell sandbox scrubs env names matching KEY|PASSWORD|SECRET|TOKEN.
        // "BADGE" is the coordinator's ephemeral credential and passes through untouched.
        OAH_AGENT_BADGE: token,
      };
    }
    try {
      const announced = new Set<string>();
      const handle = startAgentRun({
        run: currentRun(),
        task,
        role,
        agent,
        project,
        cwd: task.worktreePath!,
        prompt: run.prompt,
        resumeSessionId,
        env: agentEnv,
        profileSettings: agent.profileSettings,
        profileCredentials,
        onEvent: (kind, title, text, metadata) => {
          addEvent(this.db, currentRun(), project.id, kind, title, text, metadata);
          if (kind === 'assistant' && text && this.active.has(run.id)) {
            for (const match of text.matchAll(/^【群消息】[ \t]*(.+)$/gmu)) {
              const note = match[1].trim().slice(0,600);
              if (!note || announced.has(note) || announced.size >= 4) continue;
              announced.add(note);
              this.announceTask(task,agent.id,`${task.code} · ${note}`);
            }
          }
          this.publish('run.event', { runId: run.id, taskId: task.id });
        },
        onSession: (sessionId) => {
          this.db.prepare('UPDATE runs SET session_id = ? WHERE id = ?').run(sessionId, run.id);
        },
      });
      active.handle = handle;
      if (active.cancelReason) handle.cancel();
      active.timer = setTimeout(() => {
        if (!this.active.has(run.id)) return;
        active.cancelReason = 'timeout';
        active.handle?.cancel();
      }, runTimeoutMs());
      const outcome = await handle.promise;
      await this.finalize(active, outcome);
    } catch (error) {
      // A thrown setup error is still a failed run, never a stuck task.
      await this.finalize(active, {
        status: 'failed',
        exitCode: null,
        summary: '',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async finalize(active: ActiveRun, outcome: AgentRunOutcome): Promise<void> {
    if (!this.active.has(active.runId)) return;
    if (active.timer) clearTimeout(active.timer);
    this.active.delete(active.runId);
    if (active.agentToken) this.tokens.delete(active.agentToken);

    this.db.prepare("UPDATE confirmation_requests SET status='dismissed' WHERE run_id=? AND status='pending'").run(active.runId);
    const run = getRun(this.db, active.runId);
    const task = getTask(this.db, active.taskId);
    const project = getProject(this.db, active.projectId);
    if (!run || !task || !project) {
      this.publish('run.finished', { runId: active.runId, taskId: active.taskId });
      return;
    }
    const endedAt = nowIso();
    const elapsed = outcome.durationMs ?? Math.max(0, Date.now() - active.startedAtMs);
    const tokenParams = [
      outcome.inputTokens ?? null,
      outcome.outputTokens ?? null,
      outcome.cacheReadTokens ?? null,
      outcome.cacheWriteTokens ?? null,
      outcome.reasoningTokens ?? null,
      outcome.totalTokens ?? null,
    ] as const;

    const isTimeout = active.cancelReason === 'timeout';
    const isCancelled = outcome.status === 'cancelled' || active.cancelReason === 'user';

    if (isTimeout) {
      const message = `这一轮工作超过了时间上限，已自动停下。可以增加上下文或拆分任务后再试。`;
      addEvent(this.db, run, project.id, 'error', '工作时间到上限', message);
      this.db
        .prepare(
          "UPDATE runs SET status = 'failed', error = ?, summary = ?, exit_code = ?, duration_ms = ?, num_turns = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_write_tokens = ?, reasoning_tokens = ?, total_tokens = ?, ended_at = ? WHERE id = ?",
        )
        .run(message, outcome.summary || '', outcome.exitCode, elapsed, outcome.numTurns ?? null, ...tokenParams, endedAt, run.id);
      this.db.prepare("UPDATE tasks SET status = 'blocked', updated_at = ? WHERE id = ?").run(endedAt, task.id);
      addActivity(this.db, project.id, 'fail', `「${task.title}」工作时间太长，被自动停下了。`, {
        agentId: active.agentId,
        taskId: task.id,
      });
      this.announceTask(task, active.agentId, `我这边这一轮超时了，${task.code}「${task.title}」先停在卡住。`);
    } else if (isCancelled) {
      this.db
        .prepare(
          "UPDATE runs SET status = 'cancelled', error = ?, summary = ?, exit_code = ?, duration_ms = ?, num_turns = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_write_tokens = ?, reasoning_tokens = ?, total_tokens = ?, ended_at = ? WHERE id = ?",
        )
        .run('护林人叫停了这一轮工作。', outcome.summary || '', outcome.exitCode, elapsed, outcome.numTurns ?? null, ...tokenParams, endedAt, run.id);
      this.db.prepare("UPDATE tasks SET status = 'todo', updated_at = ? WHERE id = ?").run(endedAt, task.id);
      addActivity(this.db, project.id, 'stop', `护林人叫停了「${task.title}」，任务回到了待办。`, {
        agentId: active.agentId,
        taskId: task.id,
      });
    } else if (outcome.status === 'succeeded') {
      let commitNote = '';
      try {
        commitWorktree(task);
      } catch (error) {
        commitNote = error instanceof Error ? error.message : String(error);
        addEvent(this.db, run, project.id, 'error', '交付物没能自动收进分支', commitNote);
      }
      this.db
        .prepare(
          `UPDATE runs SET status = 'succeeded', summary = ?, error = ?, exit_code = ?, cost_usd = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_write_tokens = ?, reasoning_tokens = ?, total_tokens = ?, duration_ms = ?, num_turns = ?,
             session_id = COALESCE(?, session_id), ended_at = ? WHERE id = ?`,
        )
        .run(
          outcome.summary || '',
          commitNote,
          outcome.exitCode,
          outcome.costUsd ?? null,
          ...tokenParams,
          elapsed,
          outcome.numTurns ?? null,
          outcome.sessionId ?? null,
          endedAt,
          run.id,
        );
      this.db.prepare("UPDATE tasks SET status = 'awaiting_review', updated_at = ? WHERE id = ?").run(endedAt, task.id);
      addActivity(this.db, project.id, 'finish', `「${task.title}」交回了，等你验收。`, {
        agentId: active.agentId,
        taskId: task.id,
      });
      const summary = (outcome.summary || '').trim();
      const excerpt = summary
        ? `\n\n${summary.slice(0, 1200).trimEnd()}${summary.length > 1200 ? '…\n（完整交付说明见任务）' : ''}`
        : '';
      this.announceTask(task, active.agentId, `我完成了 ${task.code}「${task.title}」，交回待验收。${excerpt}`);
    } else {
      const message = outcome.error || '这一轮工作没有正常结束。';
      this.db
        .prepare(
          "UPDATE runs SET status = 'failed', summary = ?, error = ?, exit_code = ?, cost_usd = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_write_tokens = ?, reasoning_tokens = ?, total_tokens = ?, duration_ms = ?, num_turns = ?, ended_at = ? WHERE id = ?",
        )
        .run(outcome.summary || '', message, outcome.exitCode, outcome.costUsd ?? null, ...tokenParams, elapsed, outcome.numTurns ?? null, endedAt, run.id);
      this.db.prepare("UPDATE tasks SET status = 'blocked', updated_at = ? WHERE id = ?").run(endedAt, task.id);
      addActivity(this.db, project.id, 'fail', `「${task.title}」的工作中断了：${message.split('\n')[0].slice(0, 100)}`, {
        agentId: active.agentId,
        taskId: task.id,
      });
      this.announceTask(task, active.agentId, `我这边这一轮没有完成 ${task.code}「${task.title}」：${message.split('\n')[0].slice(0, 180)}`);
    }
    this.publish('run.finished', { runId: run.id, taskId: task.id, status: outcome.status });
    if (isTimeout || (!isCancelled && outcome.status === 'failed')) {
      this.onBlocked?.(task.id);
    } else if (!isCancelled && outcome.status === 'succeeded') {
      try {
        this.onTaskAwaitingReview?.(task.id);
      } catch (error) {
        console.error('Could not queue work-order review:', error);
      }
    }
  }

  cancelRun(runId: string, reason: 'user' | 'timeout' = 'user'): Run {
    const active = this.active.get(runId);
    if (!active) {
      const existing = getRun(this.db, runId);
      if (!existing) throw new HttpError(404, '没有找到这一轮工作。');
      if (['succeeded', 'failed', 'cancelled'].includes(existing.status)) {
        throw new HttpError(409, '这一轮工作已经结束了。');
      }
      throw new HttpError(409, '这一轮工作已经不在运行了。');
    }
    if (!active.cancelReason) active.cancelReason = reason;
    active.handle?.cancel();
    return getRun(this.db, runId)!;
  }

  approveTask(taskId: string, options: { reviewedBy?: 'keeper' | 'coordinator'; expectedRunId?: string; expectedSha?: string } = {}): ApproveResult {
    const task = getTask(this.db, taskId);
    if (!task) throw new HttpError(404, '没有找到这项任务。');
    if (task.archivedAt) throw new HttpError(409, '这项任务已经归档，先在归档页恢复它。');
    if (task.status !== 'awaiting_review') throw new HttpError(409, '只有待验收的任务才能验收通过。');
    if ([...this.active.values()].some((a) => a.taskId === taskId)) throw new HttpError(409, '这项任务还在工作中。');
    const project = getProject(this.db, task.projectId);
    if (!project) throw new HttpError(404, '没有找到任务所属的项目。');
    const pending = this.db
      .prepare("SELECT id FROM runs WHERE task_id = ? AND status IN ('queued','running') LIMIT 1")
      .get(taskId);
    if (pending) throw new HttpError(409, '还有一轮工作没有结束。');

    let reviewedSha: string | null = null;
    if (task.workOrderId) {
      const latest = this.latestRun(task.id);
      if (!latest || latest.status !== 'succeeded' || (options.expectedRunId && latest.id !== options.expectedRunId)) {
        throw new HttpError(409, '交付轮次已变化，请重新内审。');
      }
      const verdict = reviewVerdict(latest.summary);
      if (verdict === 'changes') throw new HttpError(409, '交付结论为需修改，修复并复验通过后才能验收。');
      if (verdict === 'missing' && latest.runtime !== 'demo' && isVerifier(this.db, task)) {
        throw new HttpError(409, '缺少明确的测试或评审结论，请补充验证依据后重新内审。');
      }
      reviewedSha = validateTaskBranch(task, project);
      if (options.expectedSha && reviewedSha !== options.expectedSha) throw new HttpError(409, '提交已改变，请重新内审。');
    }
    let merged: { merged: boolean; mergeCommit: string | null } = { merged: false, mergeCommit: null };
    let workOrderWorkspace: WorkOrderWorkspace | null = null;
    try {
      const workOrder = task.workOrderId ? getWorkOrder(this.db, task.workOrderId) : null;
      if ((task.workOrderId || options.reviewedBy === 'coordinator') && !workOrder) {
        throw new HttpError(409, '只有群委托里的子任务可以内审通过。');
      }
      if (workOrder) {
        if (workOrder.status !== 'active') throw new HttpError(409, '群委托已不在执行中。');
        workOrderWorkspace = ensureWorkOrderWorkspace(this.db, workOrder.id, project, this.dataDir);
        if (isVerifier(this.db, task) &&
            task.baseSha !== getBranchSha(project.repoPath, workOrderWorkspace.branch)) {
          throw new HttpError(409, '集成版本已有新提交，请先在最新版本复验。');
        }
        merged = mergeTaskIntoIntegration(task, workOrderWorkspace.worktreePath, `merge: ${task.code} ${task.title}`, reviewedSha!);
      } else {
        merged = mergeTask(task, project);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(409, `验收合并时出了问题：${error instanceof Error ? error.message : String(error)}`);
    }
    const stamp = nowIso();
    this.db
      .prepare("UPDATE tasks SET status = 'done', reviewed_sha = ?, merge_commit = ?, completed_at = ?, updated_at = ? WHERE id = ?")
      .run(reviewedSha, merged.mergeCommit, stamp, stamp, task.id);
    const mergeTarget = workOrderWorkspace ? `群委托的集成分支 ${workOrderWorkspace.branch}` : task.baseBranch || project.baseBranch;
    const verdict = options.reviewedBy === 'coordinator' ? '大雁内审通过' : '你验收通过';
    addActivity(
      this.db,
      project.id,
      'approve',
      merged.merged ? `${verdict}了「${task.title}」，改动已合入 ${mergeTarget}。` : `${verdict}了「${task.title}」。`,
      { agentId: task.assigneeAgentId, taskId: task.id },
    );
    this.publish('task.approved', { taskId: task.id });

    return { task: getTask(this.db, taskId)! };
  }

  async shutdown(): Promise<void> {
    for (const active of this.active.values()) {
      if (active.timer) clearTimeout(active.timer);
      active.cancelReason = 'user';
      active.handle?.cancel();
    }
  }
}
