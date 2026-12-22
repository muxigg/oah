import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, nowIso, getTask, listTaskSummaries } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { createConfirmationRequest, listGroupChat, postKeeperMessage } from '../server/groupChat';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-group-chat-'));
  const db = openDatabase(dir);
  seedBuiltinRoles(db);
  const stamp = nowIso();
  db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run('project-chat', '群聊测试林地', 'C:/tmp/repo', 'main', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-beaver', 'project-chat', 'beaver', '阿堤', 'demo', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-squirrel', 'project-chat', 'squirrel', '栗子', 'demo', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-goose', 'project-chat', 'goose', '大雁', 'demo', stamp);
  return { dir, db };
}

test('群里 @ 一位同事会直接创建并指派任务，多人和无效提及会被拒绝', () => {
  const { dir, db } = fixture();
  try {
    const sent = postKeeperMessage(db, 'project-chat', { body: '@阿堤 请补完发布清单', mentions: ['agent-beaver'] });
    assert.equal(sent.routedTo, 'agent');
    assert.ok(sent.task);
    assert.equal(sent.task?.code, 'T-001');
    assert.equal(sent.task?.title, '请补完发布清单');
    assert.equal(sent.task?.assigneeAgentId, 'agent-beaver');
    assert.equal(sent.task?.status, 'todo');
    assert.equal(sent.message.kind, 'task');
    assert.equal(sent.message.taskId, sent.task?.id);
    assert.deepEqual(sent.message.mentions, ['agent-beaver']);
    assert.equal(getTask(db, sent.task!.id)?.title, '请补完发布清单');

    assert.throws(
      () => postKeeperMessage(db, 'project-chat', { body: '@阿堤 @栗子 一起看下', mentions: ['agent-beaver', 'agent-squirrel'] }),
      /只能直接派给一位同事/,
    );
    assert.throws(
      () => postKeeperMessage(db, 'project-chat', { body: '@大雁 帮我拆一下', mentions: ['agent-goose', 'agent-squirrel', 'agent-beaver', 'agent-squirrel'] }),
      /只能直接派给一位同事/,
    );
    assert.throws(() => postKeeperMessage(db, 'project-chat', { body: 'hi', mentions: ['missing-agent'] }), /不属于这个群/);
    assert.throws(() => postKeeperMessage(db, 'project-chat', { body: '@阿堤', mentions: ['agent-beaver'] }), /请写清/);
    assert.equal(listTaskSummaries(db, 'project-chat').length, 1);

    const toCoordinator = postKeeperMessage(db, 'project-chat', { body: '大雁，群里还有哪些事没完成？', mentions: ['agent-goose'] });
    assert.equal(toCoordinator.routedTo, 'coordinator');
    assert.equal(toCoordinator.task, undefined);
    assert.equal(toCoordinator.message.kind, 'text');
    assert.deepEqual(toCoordinator.message.mentions, ['agent-goose']);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('角色发确认卡后，不带 @ 的直接回复会回答提问者；显式 @ 优先', () => {
  const { dir, db } = fixture();
  try {
    const taskResult = postKeeperMessage(db, 'project-chat', { body: '@阿堤 处理旧接口', mentions: ['agent-beaver'] });
    const taskId = taskResult.task!.id;
    const asked = createConfirmationRequest(db, 'project-chat', 'agent-beaver', {
      taskId,
      question: '发布前要删除旧版接口吗？',
      detail: '删除后会少一个兼容路径。',
      options: ['允许删除', '保留旧接口'],
    });
    assert.equal(asked.confirmation.status, 'pending');
    assert.deepEqual(asked.confirmation.options, ['允许删除', '保留旧接口']);
    assert.equal(asked.message.kind, 'confirmation');
    assert.equal(asked.message.authorName, '阿堤');

    const answered = postKeeperMessage(db, 'project-chat', { body: '先保留，发布后再清理', replyToConfirmationId: asked.confirmation.id });
    assert.equal(answered.routedTo, 'confirmation');
    assert.equal(answered.confirmation?.status, 'answered');
    assert.equal(answered.confirmation?.answer, '先保留，发布后再清理');
    assert.equal(answered.message.confirmationId, asked.confirmation.id);
    assert.equal(answered.message.replyToMessageId, asked.message.id);
    assert.equal(answered.message.authorType, 'keeper');
    assert.equal(answered.message.mentions.length, 0);
    assert.throws(() => postKeeperMessage(db, 'project-chat', { body: '再回答一次', replyToConfirmationId: asked.confirmation.id }), /已经回答过/);

    const secondAsk = createConfirmationRequest(db, 'project-chat', 'agent-beaver', { taskId, question: '要把这一步也记进变更记录吗？' });
    const override = postKeeperMessage(db, 'project-chat', { body: '@阿堤 先别等我，补个测试', mentions: ['agent-beaver'], replyToConfirmationId: secondAsk.confirmation.id });
    assert.equal(override.routedTo, 'agent');
    assert.equal(override.task?.title, '先别等我，补个测试');
    assert.equal(listGroupChat(db, 'project-chat').confirmations.find((item) => item.id === secondAsk.confirmation.id)?.status, 'pending');
    assert.equal(listGroupChat(db, 'project-chat').messages.filter((message) => message.kind === 'confirmation').length, 2);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
