import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAgent, getProject, getRole, openDatabase, nowIso } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { postKeeperMessage, listGroupChat, createConfirmationRequest } from '../server/groupChat';
import { CoordinatorChat } from '../server/groupChatRunner';
import { buildGroupChatPrompt } from '../server/prompt';
import { createPlanDraft, listPlanDrafts } from '../server/planDrafts';
import { listActiveAgents, listTaskSummaries } from '../server/db';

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
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
