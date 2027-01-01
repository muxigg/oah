import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Agent, Run, Task, TaskSummary, WorkOrder } from '../shared/types';
import { getAgent, getProject, getRole, getTask, listActiveAgents, listTaskSummaries, nowIso, type DB } from './db';
import { getGroupMessage, listGroupChat } from './groupChat';
import { listPlanDrafts } from './planDrafts';
import { ensureCurrentVerification, getWorkOrder, integrationHead, isVerifier, needsChanges, readyToDeliver, requestRevision, reviewVerdict, syncWorkOrderForTask } from './workOrders';
import { buildGroupChatPrompt, buildWorkOrderReviewPrompt } from './prompt';
import { port, runTimeoutMs } from './config';
import { startAgentRun, type AgentRunOutcome } from './runtimes';
import type { AgentToolContext } from './runner';
import { getBranchSha, getTaskDiff, integrationFiles } from './git';
import { getMonthlyBudgetState } from './scheduler';
import { captureExecutionSnapshot } from './executionSnapshots';
import { resolveAgentForRunSnapshot } from './runtimeProfiles';

type Publish = (event: string, payload: Record<string, unknown>) => void;

interface ChatTurnRow {
  id: string;
  project_id: string;
  trigger_message_id: string | null;
  agent_id: string | null;
  status: string;
  kind: 'review' | 'chat' | 'delivery' | 'peer' | 'blocker';
  subject_run_id: string | null;
  subject_sha: string | null;
  task_id: string | null;
  work_order_id: string | null;
  created_at: string;
}

/**
 * One serialized queue per project for messages, review, peer questions and
 * delivery. Only the addressed turn may use its scoped coordinator actions.
 */
export class CoordinatorChat {
  private activeProjects = new Map<string, string>();
  private tokens = new Map<string, AgentToolContext>();

  constructor(
    private db: DB,
    private dataDir: string,
    private publish: Publish,
    private dispatch?: (projectId: string) => void,
  ) {
    this.recoverInterrupted();
  }

  private recoverInterrupted(): void {
    // Keep queued work. Never replay a chat command that may already have created tasks.
    this.db.exec(`UPDATE chat_turns SET status='queued' WHERE status='running' AND kind IN ('review','delivery')`);
    const interrupted = this.db.prepare("SELECT * FROM chat_turns WHERE status='running'").all() as unknown as ChatTurnRow[];
    for (const turn of interrupted) {
      const note = '工作台重启，上次回复中断，请核对已有计划和任务后再试。';
      this.db.prepare("UPDATE chat_turns SET status='failed', error=?, ended_at=? WHERE id=?").run(note, nowIso(), turn.id);
      this.post(turn, note, false);
    }
  }

  private post(turn: ChatTurnRow, body: string, agent: boolean): string {
    const id = randomUUID();
    this.db.prepare(`INSERT INTO group_messages(id,project_id,author_type,author_agent_id,kind,body,task_id,work_order_id,reply_to_message_id,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,turn.project_id,agent ? 'agent' : 'system',agent ? turn.agent_id : null,
      agent ? 'text' : 'system',body,turn.task_id,turn.work_order_id,turn.trigger_message_id,nowIso());
    return id;
  }

  resolveAgentToken(token: string): AgentToolContext | null {
    if (!token) return null;
    return this.tokens.get(token) ?? null;
  }

  isReplying(projectId: string): boolean {
    if (this.activeProjects.has(projectId)) return true;
    const pending = this.db.prepare("SELECT 1 AS present FROM chat_turns WHERE project_id = ? AND status = 'queued' LIMIT 1").get(projectId);
    return Boolean(pending);
  }

  /** Queue one coordinator reply for a keeper message that routed to the coordinator. */
  enqueueReply(projectId: string, messageId: string, now = new Date()): string | null {
    const message = getGroupMessage(this.db, messageId);
    if (!message || message.projectId !== projectId) return null;
    const previous = this.db.prepare("SELECT id FROM chat_turns WHERE trigger_message_id=? AND kind='chat'").get(messageId);
    if (previous) return String(previous.id);
    const coordinator = this.findCoordinator(projectId);
    if (!coordinator) return null;
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO chat_turns (id, project_id, trigger_message_id, agent_id, status, created_at, work_order_id)
       VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
    ).run(id, projectId, messageId, coordinator.id, now.toISOString(), message.workOrderId);
    this.pump(projectId);
    return id;
  }

  enqueueQuestion(taskId: string, messageId: string, agentId: string, runId: string): string {
    const task = getTask(this.db,taskId)!;
    const id = randomUUID();
    this.db.prepare(`INSERT INTO chat_turns(id,project_id,trigger_message_id,agent_id,kind,status,task_id,work_order_id,subject_run_id,created_at)
      VALUES(?,?,?,?,'peer','queued',?,?,?,?)`).run(id,task.projectId,messageId,agentId,taskId,task.workOrderId,runId,nowIso());
    this.pump(task.projectId);
    return id;
  }

  enqueueBlocker(taskId: string) {
    const task = getTask(this.db, taskId);
    if (!task?.workOrderId || task.status !== 'blocked') return;
    const agent = this.findCoordinator(task.projectId);
    if (!agent) return;
    const run = this.db.prepare('SELECT id FROM runs WHERE task_id=? ORDER BY seq DESC LIMIT 1').get(task.id);
    if (!run || this.db.prepare("SELECT 1 FROM chat_turns WHERE kind='blocker' AND subject_run_id=?").get(run.id)) return;
    this.db.prepare(`INSERT INTO chat_turns(id,project_id,agent_id,kind,status,task_id,work_order_id,subject_run_id,created_at)
      VALUES(?,?,?,'blocker','queued',?,?,?,?)`).run(randomUUID(),task.projectId,agent.id,task.id,task.workOrderId,run.id,nowIso());
    this.pump(task.projectId);
  }

  enqueueDelivery(orderId: string): string | null {
    const order = getWorkOrder(this.db, orderId);
    if (order?.status !== 'active') return null;
    const tasks = listTaskSummaries(this.db, order.projectId).filter(t => t.workOrderId === order.id);
    if (!readyToDeliver(tasks)) return null;
    const existing = this.db.prepare("SELECT 1 FROM chat_turns WHERE work_order_id=? AND kind='delivery' AND status IN ('queued','running')").get(orderId);
    if (existing) return null;
    const agent = this.lead(order);
    if (!agent) return null;
    const id = randomUUID();
    this.db.prepare(`INSERT INTO chat_turns(id,project_id,agent_id,kind,status,work_order_id,trigger_message_id,created_at)
      VALUES(?,?,?,'delivery','queued',?,?,?)`).run(id,order.projectId,agent.id,orderId,order.sourceMessageId ?? null,nowIso());
    this.pump(order.projectId);
    return id;
  }

  private lead(order: WorkOrder) {
    const lead = order.leadAgentId && getAgent(this.db, order.leadAgentId);
    if (lead && !lead.retiredAt && getRole(this.db, lead.roleId)?.species === 'goose') return lead;
    const replacement = this.findCoordinator(order.projectId);
    if (replacement) this.db.prepare('UPDATE work_orders SET lead_agent_id=? WHERE id=?').run(replacement.id,order.id);
    return replacement;
  }

  /** Queue an internal review turn when a work-order subtask reaches awaiting_review. */
  enqueueWorkOrderReview(taskId: string, now = new Date()): string | null {
    const task = getTask(this.db, taskId);
    if (!task?.workOrderId || task.archivedAt || task.status !== 'awaiting_review') return null;
    const order = getWorkOrder(this.db, task.workOrderId);
    if (!order || order.status !== 'active') return null;
    const subject = this.db.prepare('SELECT id FROM runs WHERE task_id=? ORDER BY seq DESC LIMIT 1').get(taskId)?.id ?? null;
    const existing = this.db.prepare(`SELECT 1 FROM chat_turns WHERE task_id=? AND kind='review'
      AND status IN ('queued','running') AND subject_run_id IS ?`).get(task.id, subject);
    if (existing) return null;
    const coordinator = this.lead(order);
    if (!coordinator) return null;
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO chat_turns (id, project_id, agent_id, status, kind, task_id, work_order_id, created_at, subject_run_id)
       VALUES (?, ?, ?, 'queued', 'review', ?, ?, ?, ?)`,
    ).run(id, order.projectId, coordinator.id, task.id, order.id, now.toISOString(), subject);
    this.pump(order.projectId);
    return id;
  }

  /**
   * After a restart (or after a task was linked back to an existing work order),
   * there can be awaiting-review subtasks without a queued review turn. Resume
   * those reviews instead of leaving a rework chain stuck at awaiting_review.
   */
  recoverPendingWorkOrderReviews(now = new Date()): number {
    const rows = this.db
      .prepare(
        `SELECT t.id FROM tasks t
         JOIN work_orders w ON w.id = t.work_order_id
         WHERE t.status = 'awaiting_review' AND t.archived_at IS NULL AND w.status = 'active'
           AND NOT EXISTS (
             SELECT 1 FROM chat_turns c
             WHERE c.task_id = t.id AND c.kind = 'review'
              AND c.subject_run_id IS (SELECT id FROM runs WHERE task_id=t.id ORDER BY seq DESC LIMIT 1)
              AND c.status IN ('queued', 'running', 'succeeded', 'failed')
           )
         ORDER BY t.created_at ASC, t.rowid ASC`,
      )
      .all() as Array<{ id: string }>;
    let queued = 0;
    for (const row of rows) {
      if (this.enqueueWorkOrderReview(row.id, now)) queued += 1;
    }
    for (const row of this.db.prepare("SELECT id FROM work_orders WHERE status='active'").all()) this.enqueueDelivery(String(row.id));
    for (const row of this.db.prepare("SELECT DISTINCT project_id FROM chat_turns WHERE status='queued'").all()) this.pump(String(row.project_id));
    return queued;
  }

  private findCoordinator(projectId: string): Agent | null {
    for (const agent of listActiveAgents(this.db, projectId)) {
      const role = getRole(this.db, agent.roleId);
      if (role?.species === 'goose') return agent;
    }
    return null;
  }

  private pump(projectId: string): void {
    if (this.activeProjects.has(projectId)) return;
    const next = this.db.prepare(
      "SELECT * FROM chat_turns WHERE project_id = ? AND status = 'queued' ORDER BY created_at ASC, rowid ASC LIMIT 1",
    ).get(projectId) as ChatTurnRow | undefined;
    if (!next) return;
    this.activeProjects.set(projectId, next.id);
    void this.runTurn(next);
  }

  private async runTurn(turn: ChatTurnRow): Promise<void> {
    const startedMs = Date.now();
    const kind = turn.kind;
    let reviewTask: TaskSummary | null = null;
    let reviewOrder: WorkOrder | null = null;
    let token: string | null = null;
    let timer: NodeJS.Timeout | null = null;
    let outcome: AgentRunOutcome | null = null;
    try {
      const skip = () => {
        this.db.prepare("UPDATE chat_turns SET status='skipped', ended_at=? WHERE id=?").run(nowIso(), turn.id);
      };
      let agent = turn.agent_id ? getAgent(this.db, turn.agent_id) : null;
      const project = getProject(this.db, turn.project_id);
      const role = agent ? getRole(this.db, agent.roleId) : null;
      if (!agent || !project || !role || agent.retiredAt) throw new Error(kind === 'review' ? '协调者已经不在岗，无法内审。' : '协调者已经不在岗，无法回复群聊。');
      const resolvedAgent = resolveAgentForRunSnapshot(this.db, agent);
      agent = resolvedAgent.agent;
      const runProfile = resolvedAgent.profile;

      const trigger = turn.trigger_message_id ? getGroupMessage(this.db, turn.trigger_message_id) : null;
      const allAgents = listActiveAgents(this.db, project.id);
      const allTasks = listTaskSummaries(this.db, project.id);
      let prompt: string;
      if (kind === 'review') {
        reviewTask = turn.task_id ? allTasks.find((task) => task.id === turn.task_id) ?? null : null;
        reviewOrder = turn.work_order_id ? getWorkOrder(this.db, turn.work_order_id) : null;
        if (!reviewTask || reviewTask.archivedAt || reviewTask.status !== 'awaiting_review' || !reviewOrder || reviewOrder.status !== 'active' ||
            (reviewTask.latestRun?.id ?? null) !== turn.subject_run_id) {
          this.db.prepare("UPDATE chat_turns SET status = 'skipped', error = ?, ended_at = ? WHERE id = ?").run('任务已经不在待内审状态。', nowIso(), turn.id);
          return;
        }
        if (reviewTask.branch) turn.subject_sha = getBranchSha(project.repoPath, reviewTask.branch);
        prompt = buildWorkOrderReviewPrompt({
          project,
          agent,
          role,
          workOrder: reviewOrder,
          reviewTask,
          tasks: allTasks,
          agents: allAgents,
          diff: getTaskDiff(reviewTask, 12000),
        });
      } else if (kind === 'delivery') {
        const order = turn.work_order_id && getWorkOrder(this.db, turn.work_order_id);
        const tasks = allTasks.filter(t => t.workOrderId === turn.work_order_id);
        if (!order || order.status !== 'active' || !readyToDeliver(tasks)) return skip();
        turn.subject_sha = integrationHead(this.db, order);
        if (!ensureCurrentVerification(this.db, order, tasks, turn.subject_sha)) {
          this.dispatch?.(order.projectId);
          return skip();
        }
        const files = order.integrationBaseSha && turn.subject_sha ? integrationFiles(project,order.integrationBaseSha,turn.subject_sha) : [];
        prompt = [
          '# 林地 · 最终交付', `你是协调者 ${agent.name}。请直接将最终成果交给用户。`,
          '逐项核对原始需求。给出结论、可用产物及路径、打开或运行步骤、已执行的验证和已知限制。调研类直接给出答案。禁止编造验证、链接或宣称已合入主分支。不要调用工具。',
          `原始请求：${trigger?.body || order.title}\n委托：${order.title}\n${order.summary}\n集成版本：${turn.subject_sha}`,
          `实际新增或变更文件（共 ${files.length} 项，最多展示 100 项）\n${files.slice(0,100).join('\n')}`,
          ...tasks.map(t => `${t.code} ${t.title}\n验收标准：${t.acceptance.slice(0,1000)}\n${t.latestRun?.summary.slice(0,4000) || '未提供说明'}\n提交：${t.mergeCommit || '未产生提交'}`),
          ...listGroupChat(this.db,project.id).messages.filter(m => m.workOrderId === order.id && m.authorType === 'keeper').slice(-4).map(m => m.body),
        ].join('\n\n');
      } else if (kind === 'peer' || kind === 'blocker') {
        const current = allTasks.find(t => t.id === turn.task_id);
        if (!current || current.latestRun?.id !== turn.subject_run_id || current.status !== (kind === 'peer' ? 'in_progress' : 'blocked')) return skip();
        prompt = [
          '# 林地 · 群内协作', `你是${role.title} ${agent.name}。职责为${role.mission}`,
          `相关任务：${current.code} ${current.title}\n${current.brief.slice(0,3000)}`,
          ...allTasks.filter(t => t.workOrderId && t.workOrderId === current.workOrderId && t.assigneeAgentId === agent.id)
            .slice(0,6).map(t => `${t.code} ${t.title} ${t.latestRun?.summary.slice(0,1500) || ''}`),
          trigger ? `${trigger.authorName} 问：${trigger.body}` : `任务卡住了，请给出恢复建议。原因：${current.latestRun?.error.slice(0,1000)}`,
          '只回复一条可执行的简短建议，资料不足时说明缺项。不要执行命令、修改文件或再次提问其他角色。',
        ].join('\n');
      } else {
        if (!trigger) return skip();
        const report = listGroupChat(this.db, project.id);
        prompt = buildGroupChatPrompt({
          project,
          agent,
          role,
          messages: report.messages,
          trigger,
          agents: allAgents,
          tasks: allTasks,
          pendingDrafts: listPlanDrafts(this.db, project.id).filter((draft) => draft.status === 'pending'),
          workOrders: report.workOrders,
        });
      }
      const budget = getMonthlyBudgetState(this.db,project,new Date());
      if (budget.blocked) throw new Error(budget.message);
      const stamp = nowIso();
      const runtimeRole = kind === 'peer' || kind === 'delivery' || kind === 'blocker'
        ? { ...role, allowedTools: [], sandboxMode: 'read-only' as const }
        : role;
      const snapshot = captureExecutionSnapshot(agent, runtimeRole, runProfile, stamp);
      this.db.prepare("UPDATE chat_turns SET status='running',started_at=?,subject_sha=?,runtime=?,model=?,profile_id=?,profile_revision=?,snapshot_json=? WHERE id=?")
        .run(stamp, turn.subject_sha, agent.runtime, snapshot.profile.effectiveModel, snapshot.profile.id, snapshot.profile.revision, JSON.stringify(snapshot), turn.id);
      const chatDir = path.join(this.dataDir, 'group-chat', project.id);
      fs.mkdirSync(chatDir, { recursive: true });
      const task: Task = {
        id: `chat:${turn.id}`,
        projectId: project.id,
        code: kind === 'review' ? 'REVIEW' : 'CHAT',
        title: kind === 'review' && reviewTask ? `内审 ${reviewTask.code} · ${reviewTask.title}` : '群聊回复',
        brief: kind === 'review' && reviewTask ? `内审 ${reviewTask.code}「${reviewTask.title}」。` : '根据群聊上下文回复护林人。',
        acceptance: '',
        acceptanceChecks: [],
        assigneeAgentId: agent.id,
        priority: 'normal',
        status: 'in_progress',
        dependsOn: [],
        workOrderId: null,
        branch: null,
        worktreePath: chatDir,
        baseBranch: project.baseBranch,
        baseSha: null,
        mergeCommit: null,
        createdAt: stamp,
        updatedAt: stamp,
        completedAt: null,
        archivedAt: null,
      };
      const run: Run = {
        id: turn.id,
        taskId: task.id,
        agentId: agent.id,
        runtime: agent.runtime,
        model: snapshot.profile.effectiveModel,
        executionSnapshot: snapshot,
        seq: 1,
        status: 'running',
        trigger: 'dispatch',
        prompt,
        feedback: '',
        sessionId: null,
        summary: '',
        error: '',
        exitCode: null,
        costUsd: null,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        reasoningTokens: null,
        totalTokens: null,
        durationMs: null,
        numTurns: null,
        createdAt: stamp,
        startedAt: stamp,
        endedAt: null,
      };
      let env: Record<string, string> = {};
      if ((kind === 'chat' || kind === 'review') && role.allowedTools.includes('shell')) {
        token = randomBytes(24).toString('hex');
        this.tokens.set(token, { runId: turn.id, taskId: turn.task_id || task.id, agentId: agent.id, projectId: project.id,
          turnKind: kind, triggerMessageId: turn.trigger_message_id ?? undefined, workOrderId: turn.work_order_id ?? undefined,
          subjectRunId: turn.subject_run_id ?? undefined, subjectSha: turn.subject_sha ?? undefined });
        env = { OAH_CONTROL_URL: `http://127.0.0.1:${port()}`, OAH_AGENT_BADGE: token };
      }
      const handle = startAgentRun({
        run,
        task,
        role: runtimeRole,
        agent,
        project,
        cwd: chatDir,
        prompt,
        resumeSessionId: null,
        env,
        profileSettings: agent.profileSettings,
        profileCredentials: resolvedAgent.credentials,
        onEvent: () => {},
        onSession: (sessionId) => {
          this.db.prepare('UPDATE chat_turns SET session_id = ? WHERE id = ?').run(sessionId, turn.id);
        },
      });
      const deadline = Math.min(runTimeoutMs(), 3 * 60 * 1000);
      const timed = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => {
          handle.cancel();
          resolve('timeout');
        }, deadline);
      });
      const raced = await Promise.race([handle.promise, timed]);
      if (timer) clearTimeout(timer);
      if (raced === 'timeout') {
        outcome = { status: 'cancelled', exitCode: null, summary: '', error: `${kind === 'review' ? '内审' : '群聊回复'}超过 ${Math.round(deadline / 1000)} 秒，已自动停止。` };
      } else {
        outcome = raced;
      }

      const reply = (outcome.summary || '').trim().slice(0, 16000);
      let replyId: string | null = null;
      const current = turn.task_id ? getTask(this.db, turn.task_id) : null;
      const accepted = kind === 'review' && current?.status === 'done';
      let reviewOutcome = accepted ? 'accepted' : null;
      if (!accepted && (outcome.status !== 'succeeded' || !reply)) throw new Error(outcome.error || '运行没有返回文字回复。');
      if (kind === 'review' && !accepted && reviewTask && reviewOrder) {
        const latest = this.db.prepare('SELECT id FROM runs WHERE task_id=? ORDER BY seq DESC LIMIT 1').get(reviewTask.id);
        if (current?.status !== 'awaiting_review' || current.archivedAt || (latest?.id ?? null) !== turn.subject_run_id) return skip();
        const verdict = reviewVerdict(reviewTask.latestRun?.summary ?? '');
        const failed = verdict === 'changes';
        const verifier = isVerifier(this.db, reviewTask);
        const missing = verifier && verdict === 'missing' && reviewTask.latestRun && reviewTask.latestRun.runtime !== 'demo';
        const outdated = verifier && reviewTask.baseSha !== integrationHead(this.db, reviewOrder);
        if (failed || missing || outdated || /^\s*[*# ]*需修改[：:]/u.test(reply)) {
          const reason = missing ? '请补充明确的交付结论及验证依据。' : failed ? reviewTask.latestRun!.summary : reply;
          requestRevision(this.db, reviewTask, reason, agent.id, !!missing || (outdated && !failed));
          reviewOutcome = 'changes_requested';
          this.dispatch?.(project.id);
        } else {
          reviewOutcome = 'awaiting_decision';
          replyId = this.post(turn, `大雁还没有内审通过 ${reviewTask.code}「${reviewTask.title}」：\n${reply}`, true);
        }
      } else if (kind === 'delivery') {
        const first = getWorkOrder(this.db, turn.work_order_id!)?.taskIds[0];
        if (needsChanges(reply)) throw new Error('汇总发现未关闭问题，请核对任务后重新汇总。');
        const card = first && syncWorkOrderForTask(this.db, first, new Date(), agent.runtime === 'demo' ? undefined : reply, turn.subject_sha);
        if (!card) return skip();
        replyId = card.messageId;
      } else if (!accepted) {
        const linked = this.db.prepare('SELECT id FROM work_orders WHERE source_message_id=?').get(turn.trigger_message_id);
        if (linked) turn.work_order_id = String(linked.id);
        replyId = this.post(turn, reply, true);
      }
      this.db.prepare("UPDATE chat_turns SET status='succeeded',review_outcome=?,reply_message_id=?,error='',ended_at=? WHERE id=?")
        .run(reviewOutcome, replyId, nowIso(), turn.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const label = { chat: '群聊回复', review: '内审', peer: '同事答复', delivery: '最终汇总', blocker: '阻塞分析' }[kind];
      try {
        this.db.prepare("UPDATE chat_turns SET status='failed',error=?,ended_at=? WHERE id=?").run(message.slice(0,4000), nowIso(), turn.id);
        this.post(turn, `${label}未完成。\n${message.slice(0,400)}`, false);
      } catch (auditError) {
        console.error('记录群聊错误失败',auditError);
      }
    } finally {
      if (timer) clearTimeout(timer);
      try {
        this.db.prepare(`UPDATE chat_turns SET duration_ms=?,input_tokens=?,output_tokens=?,total_tokens=?,cost_usd=? WHERE id=?`)
          .run(outcome?.durationMs ?? Date.now()-startedMs, outcome?.inputTokens ?? null, outcome?.outputTokens ?? null,
            outcome?.totalTokens ?? null, outcome?.costUsd ?? null, turn.id);
      } catch (error) { console.error('记录群聊用量失败',error); }
      if (token) this.tokens.delete(token);
      this.activeProjects.delete(turn.project_id);
      this.publish('group.updated', { projectId: turn.project_id, chatTurnId: turn.id });
      this.pump(turn.project_id);
    }
  }
}
