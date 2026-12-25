import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAgent, getProject, getRole, getTask, openDatabase, nowIso } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { postKeeperMessage, listGroupChat, createConfirmationRequest } from '../server/groupChat';
import { CoordinatorChat } from '../server/groupChatRunner';
import { buildGroupChatPrompt, buildWorkOrderReviewPrompt } from '../server/prompt';
import { approvePlanDraft, createPlanDraft, listPlanDrafts } from '../server/planDrafts';
import { listActiveAgents, listTaskSummaries } from '../server/db';
import { listWorkOrders } from '../server/workOrders';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-coordinator-chat-'));
  const db = openDatabase(dir);
  seedBuiltinRoles(db);
  const stamp = nowIso();
  db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run('project-chat-run', '群聊回复测试林地', 'C:/tmp/repo', 'main', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-goose', 'project-chat-run', 'goose', '大雁', 'demo', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-beaver', 'project-chat-run', 'beaver', '阿堤', 'demo', stamp);
  return { dir, db };
}

async function until(check: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test('群聊普通消息会由大雁运行一轮并把回复写回群时间线', async () => {
  const { dir, db } = fixture();
  try {
    const events: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const chat = new CoordinatorChat(db, dir, (event, payload) => events.push({ event, payload }));
    const sent = postKeeperMessage(db, 'project-chat-run', { body: '大雁，现在群里有什么安排？', mentions: [] });
    assert.equal(sent.routedTo, 'coordinator');
    const turnId = chat.enqueueReply('project-chat-run', sent.message.id);
    assert.ok(turnId);
    assert.equal(chat.isReplying('project-chat-run'), true);
    await until(() => !chat.isReplying('project-chat-run'));
    const messages = listGroupChat(db, 'project-chat-run').messages;
    const reply = messages.find((message) => message.authorType === 'agent' && message.kind === 'text' && message.authorAgentId === 'agent-goose');
    assert.ok(reply, 'coordinator reply should be in the group timeline');
    assert.equal(reply?.authorName, '大雁');
    assert.match(reply?.body ?? '', /彩排交付完成/);
    const turn = db.prepare('SELECT * FROM chat_turns WHERE id = ?').get(turnId) as any;
    assert.equal(turn.status, 'succeeded');
    assert.equal(turn.reply_message_id, reply?.id);
    assert.ok(turn.duration_ms >= 0);
    assert.ok(events.some((event) => event.event === 'group.updated' && event.payload.projectId === 'project-chat-run'));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('大雁群聊 prompt 会带入最近消息、当前任务、计划草案与工具说明', () => {
  const { dir, db } = fixture();
  try {
    postKeeperMessage(db, 'project-chat-run', { body: '阿堤 先补一个人群回复说明', mentions: ['agent-beaver'] });
    createConfirmationRequest(db, 'project-chat-run', 'agent-beaver', { question: '要保留旧接口吗？', options: ['保留', '删除'] });
    createPlanDraft(db, 'project-chat-run', 'agent-goose', {
      title: '发布前检查计划',
      tasks: [{ title: '补检查清单', assignee: '阿堤' }],
    });
    const project = getProject(db, 'project-chat-run')!;
    const agent = getAgent(db, 'agent-goose')!;
    const role = getRole(db, 'goose')!;
    const messages = listGroupChat(db, 'project-chat-run').messages;
    const prompt = buildGroupChatPrompt({
      project,
      agent,
      role,
      messages,
      agents: listActiveAgents(db, 'project-chat-run'),
      tasks: listTaskSummaries(db, 'project-chat-run'),
      pendingDrafts: listPlanDrafts(db, 'project-chat-run'),
      workOrders: [],
    });
    assert.match(prompt, /大雁/);
    assert.match(prompt, /现在群里有什么安排|先补一个人群回复说明/);
    assert.match(prompt, /要保留旧接口吗/);
    assert.match(prompt, /补检查清单/);
    assert.match(prompt, /发布前检查计划/);
    assert.match(prompt, /propose-plan/);
    assert.match(prompt, /只输出一条要发到群里的回复正文/);
    const trigger = { ...messages[0], body: '文字'.repeat(1500) + '保留末尾约束' };
    const queued = buildGroupChatPrompt({
      project, agent, role, trigger, messages: [trigger,...Array.from({length:30},(_,i) => ({...trigger, id: String(i), body: '未来消息'}))],
      agents: [], tasks: [], pendingDrafts: [], workOrders: [],
    });
    assert.ok(queued.includes(trigger.body));
    assert.doesNotMatch(queued, /未来消息/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('群委托子任务待验收时自动排队内审；尚未通过时保留待验收并在群里说明', async () => {
  const { dir, db } = fixture();
  try {
    const draft = createPlanDraft(db, 'project-chat-run', 'agent-goose', {
      title: '自动内审测试',
      tasks: [{ title: '待内审的改动', assignee: '阿堤', acceptance: '必须写明验证结果' }],
    });
    const approved = approvePlanDraft(db, draft.id);
    const orderId = approved.workOrderId!;
    const task = listTaskSummaries(db, 'project-chat-run').find((item) => item.workOrderId === orderId)!;
    db.prepare("UPDATE tasks SET status = 'awaiting_review', updated_at = ? WHERE id = ?").run(nowIso(), task.id);
    const chat = new CoordinatorChat(db, dir, () => {});
    const reviewTurn = chat.enqueueWorkOrderReview(task.id);
    assert.ok(reviewTurn);
    assert.equal(chat.enqueueWorkOrderReview(task.id), null, 'the same task should not be queued twice');
    await until(() => !chat.isReplying('project-chat-run'));
    const turn = db.prepare('SELECT * FROM chat_turns WHERE id = ?').get(reviewTurn) as any;
    assert.equal(turn.kind, 'review');
    assert.equal(turn.task_id, task.id);
    assert.equal(turn.work_order_id, orderId);
    assert.equal(turn.status, 'succeeded');
    assert.equal(getTask(db, task.id)?.status, 'awaiting_review', 'demo review does not call accept-task, so task stays awaiting review');
    const message = listGroupChat(db, 'project-chat-run').messages.find((item) => item.authorAgentId === 'agent-goose' && item.kind === 'text');
    assert.ok(message);
    assert.match(message?.body ?? '', /大雁还没有内审通过/);
    assert.equal(chat.recoverPendingWorkOrderReviews(),0,'completed reviews should not replay after restart');
    assert.match(message?.body ?? '', /彩排交付完成/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('重启恢复会为挂起的待验收群委托任务补排队内审', async () => {
  const { dir, db } = fixture();
  try {
    const draft = createPlanDraft(db, 'project-chat-run', 'agent-goose', {
      title: '恢复内审测试',
      tasks: [{ title: '已交付但还没有内审轮次', assignee: '阿堤' }],
    });
    const approved = approvePlanDraft(db, draft.id);
    const task = listTaskSummaries(db, 'project-chat-run').find((item) => item.workOrderId === approved.workOrderId)!;
    db.prepare("UPDATE tasks SET status = 'awaiting_review', updated_at = ? WHERE id = ?").run(nowIso(), task.id);
    const chat = new CoordinatorChat(db, dir, () => {});
    assert.equal(chat.recoverPendingWorkOrderReviews(), 1);
    await until(() => !chat.isReplying('project-chat-run'));
    const review = db.prepare("SELECT * FROM chat_turns WHERE task_id = ? AND kind = 'review'").get(task.id) as any;
    assert.ok(review);
    assert.equal(review.work_order_id, approved.workOrderId);
    assert.equal(review.status, 'succeeded');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('内审 prompt 会列出验收标准、交付摘要、差异和谨慎通过规则', () => {
  const { dir, db } = fixture();
  try {
    const draft = createPlanDraft(db, 'project-chat-run', 'agent-goose', {
      title: '提示词测试',
      tasks: [{ title: '检查接口', assignee: '阿堤', acceptance: '必须说明测试结果' }],
    });
    const approved = approvePlanDraft(db, draft.id);
    const order = listWorkOrders(db, 'project-chat-run').find((item) => item.id === approved.workOrderId)!;
    const task = listTaskSummaries(db, 'project-chat-run').find((item) => item.workOrderId === order.id)!;
    const prompt = buildWorkOrderReviewPrompt({
      project: getProject(db, 'project-chat-run')!,
      agent: getAgent(db, 'agent-goose')!,
      role: getRole(db, 'goose')!,
      workOrder: order,
      reviewTask: { ...task, acceptance: '必须说明测试结果', latestRun: { ...({} as any), summary: '已经验证全部接口。' } as any },
      tasks: [task],
      agents: listActiveAgents(db, 'project-chat-run'),
      diff: { exists: false, hasChanges: false, files: [], diff: '', additions: 0, deletions: 0, truncated: false, error: null, ahead: 0 },
    });
    assert.match(prompt, /群委托内审/);
    assert.match(prompt, /必须说明测试结果/);
    assert.match(prompt, /已经验证全部接口/);
    assert.match(prompt, new RegExp(`accept-task ${task.code}`));
    assert.match(prompt, /如果未达标或证据不足：不要调用 accept-task/);
    assert.match(prompt, /最终门禁/);
    assert.match(prompt, /一旦你 accept-task，系统会自动发出最终交付卡/);
    assert.match(prompt, /主分支仍由护林人在最终交付时验收/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
