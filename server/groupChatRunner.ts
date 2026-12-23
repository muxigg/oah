import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Agent, Run, Task, TaskSummary, WorkOrder } from '../shared/types';
import { getAgent, getProject, getRole, getTask, listActiveAgents, listTaskSummaries, nowIso, type DB } from './db';
import { listGroupChat } from './groupChat';
import { listPlanDrafts } from './planDrafts';
import { getWorkOrder, listWorkOrders } from './workOrders';
import { buildGroupChatPrompt, buildWorkOrderReviewPrompt } from './prompt';
import { port, runTimeoutMs } from './config';
import { startAgentRun, type AgentRunOutcome } from './runtimes';
import type { AgentToolContext } from './runner';
import { getTaskDiff } from './git';

type Publish = (event: string, payload: Record<string, unknown>) => void;

interface ChatTurnRow {
  id: string;
  project_id: string;
  trigger_message_id: string | null;
  agent_id: string | null;
  status: string;
  kind: string;
  task_id: string | null;
  work_order_id: string | null;
  created_at: string;
}

/**
 * Runs short, read-only coordinator conversations in the group room.
 * A chat turn is not a task: it has no worktree, never enters the task board,
 * and posts exactly one assistant reply message back to the group.
 */
export class CoordinatorChat {
  private activeProjects = new Map<string, string>();
  private tokens = new Map<string, AgentToolContext>();

  constructor(
    private db: DB,
    private dataDir: string,
    private publish: Publish,
  ) {
    this.recoverInterrupted();
  }

  private recoverInterrupted(): void {
    this.db
      .prepare("UPDATE chat_turns SET status = 'failed', error = ?, ended_at = ? WHERE status IN ('queued','running')")
      .run('工作台重启，这次群聊回复或内审被中断了。', nowIso());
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
    const coordinator = this.findCoordinator(projectId);
    if (!coordinator) return null;
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO chat_turns (id, project_id, trigger_message_id, agent_id, status, created_at)
       VALUES (?, ?, ?, ?, 'queued', ?)`,
    ).run(id, projectId, messageId, coordinator.id, now.toISOString());
    this.pump(projectId);
    return id;
  }

  /** Queue an internal review turn when a work-order subtask reaches awaiting_review. */
  enqueueWorkOrderReview(taskId: string, now = new Date()): string | null {
    const task = getTask(this.db, taskId);
    if (!task?.workOrderId || task.archivedAt || task.status !== 'awaiting_review') return null;
    const order = getWorkOrder(this.db, task.workOrderId);
    if (!order || order.status !== 'active') return null;
    const existing = this.db
      .prepare("SELECT 1 AS present FROM chat_turns WHERE task_id = ? AND kind = 'review' AND status IN ('queued','running') LIMIT 1")
      .get(task.id);
    if (existing) return null;
    let coordinator = order.leadAgentId ? getAgent(this.db, order.leadAgentId) : null;
    if (!coordinator || coordinator.retiredAt || getRole(this.db, coordinator.roleId)?.species !== 'goose') {
      coordinator = this.findCoordinator(order.projectId);
    }
    if (!coordinator) return null;
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO chat_turns (id, project_id, agent_id, status, kind, task_id, work_order_id, created_at)
       VALUES (?, ?, ?, 'queued', 'review', ?, ?, ?)`,
    ).run(id, order.projectId, coordinator.id, task.id, order.id, now.toISOString());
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
             WHERE c.task_id = t.id AND c.kind = 'review' AND c.status IN ('queued', 'running')
           )
         ORDER BY t.created_at ASC, t.rowid ASC`,
      )
      .all() as Array<{ id: string }>;
    let queued = 0;
    for (const row of rows) {
      if (this.enqueueWorkOrderReview(row.id, now)) queued += 1;
    }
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
    const kind = turn.kind === 'review' ? 'review' : 'chat';
    let reviewTask: TaskSummary | null = null;
    let reviewOrder: WorkOrder | null = null;
    let token: string | null = null;
    let timedOut = false;
    let outcome: AgentRunOutcome | null = null;
    try {
      this.db.prepare("UPDATE chat_turns SET status = 'running', started_at = ? WHERE id = ?").run(nowIso(), turn.id);
      const agent = turn.agent_id ? getAgent(this.db, turn.agent_id) : null;
      const project = getProject(this.db, turn.project_id);
      const role = agent ? getRole(this.db, agent.roleId) : null;
      if (!agent || !project || !role || agent.retiredAt) throw new Error(kind === 'review' ? '协调者已经不在岗，无法内审。' : '协调者已经不在岗，无法回复群聊。');

      const allAgents = listActiveAgents(this.db, project.id);
      const allTasks = listTaskSummaries(this.db, project.id);
      let prompt: string;
      if (kind === 'review') {
        reviewTask = turn.task_id ? allTasks.find((task) => task.id === turn.task_id) ?? null : null;
        reviewOrder = turn.work_order_id ? getWorkOrder(this.db, turn.work_order_id) : null;
        if (!reviewTask || reviewTask.status !== 'awaiting_review' || !reviewOrder || reviewOrder.status !== 'active') {
          this.db.prepare("UPDATE chat_turns SET status = 'skipped', error = ?, ended_at = ? WHERE id = ?").run('任务已经不在待内审状态。', nowIso(), turn.id);
          return;
        }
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
      } else {
        const report = listGroupChat(this.db, project.id);
        prompt = buildGroupChatPrompt({
          project,
          agent,
          role,
          messages: report.messages,
          agents: allAgents,
          tasks: allTasks,
          pendingDrafts: listPlanDrafts(this.db, project.id).filter((draft) => draft.status === 'pending'),
          workOrders: listWorkOrders(this.db, project.id),
        });
      }
      const stamp = nowIso();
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
      if (role.allowedTools.includes('shell')) {
        token = randomBytes(24).toString('hex');
        this.tokens.set(token, { runId: turn.id, taskId: task.id, agentId: agent.id, projectId: project.id });
        env = { OAH_CONTROL_URL: `http://127.0.0.1:${port()}`, OAH_AGENT_BADGE: token };
      }
      const handle = startAgentRun({
        run,
        task,
        role,
        agent,
        project,
        cwd: chatDir,
        prompt,
        resumeSessionId: null,
        env,
        onEvent: () => {},
        onSession: (sessionId) => {
          this.db.prepare('UPDATE chat_turns SET session_id = ? WHERE id = ?').run(sessionId, turn.id);
        },
      });
      const deadline = Math.min(runTimeoutMs(), 3 * 60 * 1000);
      let timer: NodeJS.Timeout | null = null;
      const timed = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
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
      const endedAt = nowIso();
      const durationMs = outcome.durationMs ?? Math.max(0, Date.now() - startedMs);
      if (kind === 'review') {
        const currentTask = turn.task_id ? getTask(this.db, turn.task_id) : null;
        const accepted = Boolean(currentTask && currentTask.status === 'done');
        if (accepted) {
          // accept-task already posted the internal-review result message.
          this.db.prepare(
            `UPDATE chat_turns SET status = 'succeeded', error = '', ended_at = ?, duration_ms = ?,
               input_tokens = ?, output_tokens = ?, cost_usd = ? WHERE id = ?`,
          ).run(endedAt, durationMs, outcome.inputTokens ?? null, outcome.outputTokens ?? null, outcome.costUsd ?? null, turn.id);
        } else if (outcome.status === 'succeeded' && reply) {
          const replyMessageId = randomUUID();
          this.db.prepare(
            `INSERT INTO group_messages (id, project_id, author_type, author_agent_id, kind, body, mentions, work_order_id, created_at)
             VALUES (?, ?, 'agent', ?, 'text', ?, '[]', ?, ?)`,
          ).run(replyMessageId, project.id, agent.id, `大雁还没有内审通过 ${reviewTask?.code ?? ''}「${reviewTask?.title ?? ''}」：\n${reply}`, turn.work_order_id, endedAt);
          this.db.prepare(
            `UPDATE chat_turns SET status = 'succeeded', reply_message_id = ?, error = '', ended_at = ?, duration_ms = ?,
               input_tokens = ?, output_tokens = ?, cost_usd = ? WHERE id = ?`,
          ).run(replyMessageId, endedAt, durationMs, outcome.inputTokens ?? null, outcome.outputTokens ?? null, outcome.costUsd ?? null, turn.id);
        } else {
          const message = timedOut
            ? `大雁内审 ${reviewTask?.code ?? ''} 超时了，任务仍在待验收。`
            : `大雁内审 ${reviewTask?.code ?? ''} 没有完成：${(outcome.error || '运行没有返回文字回复').replace(/\s+/g, ' ').slice(0, 240)}`;
          this.db.prepare(
            `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, created_at)
             VALUES (?, ?, 'system', 'system', ?, '[]', ?)`,
          ).run(randomUUID(), project.id, message, endedAt);
          this.db.prepare(
            `UPDATE chat_turns SET status = 'failed', error = ?, ended_at = ?, duration_ms = ?,
               input_tokens = ?, output_tokens = ?, cost_usd = ? WHERE id = ?`,
          ).run((outcome.error || (timedOut ? 'timeout' : 'empty review reply')).slice(0, 4000), endedAt, durationMs, outcome.inputTokens ?? null, outcome.outputTokens ?? null, outcome.costUsd ?? null, turn.id);
        }
      } else if (outcome.status === 'succeeded' && reply) {
        const replyMessageId = randomUUID();
        this.db.prepare(
          `INSERT INTO group_messages (id, project_id, author_type, author_agent_id, kind, body, mentions, created_at)
           VALUES (?, ?, 'agent', ?, 'text', ?, '[]', ?)`,
        ).run(replyMessageId, project.id, agent.id, reply, endedAt);
        this.db.prepare(
          `UPDATE chat_turns SET status = 'succeeded', reply_message_id = ?, error = '', ended_at = ?, duration_ms = ?,
             input_tokens = ?, output_tokens = ?, cost_usd = ? WHERE id = ?`,
        ).run(replyMessageId, endedAt, durationMs, outcome.inputTokens ?? null, outcome.outputTokens ?? null, outcome.costUsd ?? null, turn.id);
      } else {
        const message = timedOut
          ? '大雁这次回复超时了，可以稍后再发一次。'
          : `大雁这次没能回复群聊：${(outcome.error || '运行没有返回文字回复').replace(/\s+/g, ' ').slice(0, 240)}`;
        this.db.prepare(
          `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, created_at)
           VALUES (?, ?, 'system', 'system', ?, '[]', ?)`,
        ).run(randomUUID(), project.id, message, endedAt);
        this.db.prepare(
          `UPDATE chat_turns SET status = 'failed', error = ?, ended_at = ?, duration_ms = ?,
             input_tokens = ?, output_tokens = ?, cost_usd = ? WHERE id = ?`,
        ).run((outcome.error || (timedOut ? 'timeout' : 'empty reply')).slice(0, 4000), endedAt, durationMs, outcome.inputTokens ?? null, outcome.outputTokens ?? null, outcome.costUsd ?? null, turn.id);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        this.db.prepare("UPDATE chat_turns SET status = 'failed', error = ?, ended_at = ?, duration_ms = ? WHERE id = ?").run(message.slice(0, 4000), nowIso(), Math.max(0, Date.now() - startedMs), turn.id);
        this.db.prepare(
          `INSERT INTO group_messages (id, project_id, author_type, kind, body, mentions, created_at)
           VALUES (?, ?, 'system', 'system', ?, '[]', ?)`,
        ).run(randomUUID(), turn.project_id, `${kind === 'review' ? '大雁这次没能完成内审' : '大雁这次没能回复群聊'}：${message.slice(0, 240)}`, nowIso());
      } catch {
        /* never let a failed audit write strand the active map */
      }
    } finally {
      if (token) this.tokens.delete(token);
      this.activeProjects.delete(turn.project_id);
      this.publish('group.updated', { projectId: turn.project_id, chatTurnId: turn.id });
      this.pump(turn.project_id);
    }
  }
}
