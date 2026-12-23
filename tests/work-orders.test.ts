import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, nowIso, listTaskSummaries } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { approvePlanDraft, createPlanDraft } from '../server/planDrafts';
import { acceptWorkOrder, listWorkOrders, resolveWorkOrderForNewTasks, returnWorkOrder, syncWorkOrderForTask } from '../server/workOrders';
import { listGroupChat } from '../server/groupChat';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-work-order-'));
  const db = openDatabase(dir);
  seedBuiltinRoles(db);
  const stamp = nowIso();
  db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run('project-order', '群委托测试林地', 'C:/tmp/repo', 'main', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-goose', 'project-order', 'goose', '大雁', 'demo', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-beaver', 'project-order', 'beaver', '阿堤', 'demo', stamp);
  return { dir, db };
}

test('计划确认生成群委托，全部子任务验收后大雁发最终交付并可确认', () => {
  const { dir, db } = fixture();
  try {
    const draft = createPlanDraft(db, 'project-order', 'agent-goose', {
      title: '完成发布前检查',
      summary: '先写清单，再逐项验证。',
      tasks: [
        { key: 'list', title: '补完发布检查清单', assignee: '阿堤' },
        { key: 'verify', title: '按清单验证', assignee: '阿堤', dependsOn: ['list'] },
      ],
    });
    assert.equal(listWorkOrders(db, 'project-order').length, 0, 'a pending draft has no work order yet');
    const approved = approvePlanDraft(db, draft.id);
    assert.ok(approved.workOrderId);
    const orderId = approved.workOrderId!;
    const tasks = listTaskSummaries(db, 'project-order').sort((a, b) => a.code.localeCompare(b.code));
    assert.equal(tasks.length, 2);
    assert.ok(tasks.every((task) => task.workOrderId === orderId));
    let orders = listWorkOrders(db, 'project-order');
    assert.equal(orders.length, 1);
    assert.equal(orders[0].status, 'active');
    assert.equal(orders[0].title, '完成发布前检查');
    assert.equal(orders[0].leadAgentName, '大雁');
    assert.deepEqual(new Set(orders[0].taskIds), new Set(tasks.map((task) => task.id)));
    assert.equal(listGroupChat(db, 'project-order').messages.filter((message) => message.kind === 'delivery').length, 0);

    db.prepare("UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?").run(nowIso(), tasks[0].id);
    assert.equal(syncWorkOrderForTask(db, tasks[0].id), null);
    assert.equal(listWorkOrders(db, 'project-order')[0].status, 'active');

    db.prepare("UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?").run(nowIso(), tasks[1].id);
    const delivered = syncWorkOrderForTask(db, tasks[1].id);
    assert.ok(delivered);
    assert.equal(delivered?.workOrder.status, 'delivered');
    orders = listWorkOrders(db, 'project-order');
    assert.equal(orders[0].status, 'delivered');
    assert.ok(orders[0].deliveredAt);
    const report = listGroupChat(db, 'project-order');
    const card = report.messages.find((message) => message.id === delivered?.messageId);
    assert.ok(card);
    assert.equal(card?.kind, 'delivery');
    assert.equal(card?.authorName, '大雁');
    assert.equal(card?.workOrderId, orderId);
    assert.match(card?.body ?? '', /补完发布检查清单/);
    assert.match(card?.body ?? '', /按清单验证/);
    assert.equal(report.workOrders[0].deliveryMessageId, card?.id);
    assert.equal(syncWorkOrderForTask(db, tasks[1].id), null, 'final delivery must only be posted once');

    const accepted = acceptWorkOrder(db, orderId);
    assert.equal(accepted.status, 'accepted');
    assert.ok(accepted.acceptedAt);
    assert.equal(listGroupChat(db, 'project-order').messages.at(-1)?.body, '我确认验收了群委托「完成发布前检查」的最终交付。');
    assert.throws(() => acceptWorkOrder(db, orderId), /已经验收过/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('只有定时计划的草案不会凭空创建群委托', () => {
  const { dir, db } = fixture();
  try {
    const draft = createPlanDraft(db, 'project-order', 'agent-goose', {
      title: '每天巡检一次',
      schedules: [{ name: '每日巡检', title: '检查发布后的指标', assignee: '阿堤', cadence: { type: 'daily', time: '09:30' } }],
    });
    const approved = approvePlanDraft(db, draft.id);
    assert.equal(approved.workOrderId, null);
    assert.equal(listWorkOrders(db, 'project-order').length, 0);
    assert.equal(approved.applied.schedules.length, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('最终交付可以退回返工，返工任务能按依赖解析回原群委托', () => {
  const { dir, db } = fixture();
  try {
    const draft = createPlanDraft(db, 'project-order', 'agent-goose', {
      title: '返工测试群委托',
      tasks: [
        { key: 'build', title: '先做一版', assignee: '阿堤' },
        { key: 'verify', title: '做验收', assignee: '阿堤', dependsOn: ['build'] },
      ],
    });
    const approved = approvePlanDraft(db, draft.id);
    const orderId = approved.workOrderId!;
    const tasks = listTaskSummaries(db, 'project-order').sort((a, b) => a.code.localeCompare(b.code));
    for (const task of tasks) {
      db.prepare("UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?").run(nowIso(), task.id);
    }
    const delivered = syncWorkOrderForTask(db, tasks[1].id);
    assert.ok(delivered);

    const returned = returnWorkOrder(db, orderId, '验收走查发现还有 4 个缺陷。');
    assert.equal(returned.status, 'rework');
    assert.equal(returned.deliveredAt, null);
    assert.equal(returned.deliveryMessageId, null);
    assert.throws(() => acceptWorkOrder(db, orderId), /已退回返工/);
    assert.ok(
      listGroupChat(db, 'project-order').messages.some((message) => message.id === delivered?.messageId),
      'the old delivery card stays in history but is no longer current',
    );

    const inferred = resolveWorkOrderForNewTasks(db, 'project-order', [tasks[0].id], new Set(['new-rework-task']));
    assert.equal(inferred?.id, orderId, 'a task depending on a work-order task is rework for the same order');
    assert.throws(
      () => resolveWorkOrderForNewTasks(db, 'project-order', [tasks[0].id], new Set(['new-rework-task']), 'missing-order'),
      /不在这个项目里/,
    );

    db.prepare("UPDATE work_orders SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), orderId);
    const reworkTaskId = 'rework-task';
    const stamp = nowIso();
    db.prepare(
      `INSERT INTO tasks (id, project_id, code, title, brief, acceptance, priority, status, depends_on, work_order_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', '', 'high', 'done', ?, ?, ?, ?)`,
    ).run(reworkTaskId, 'project-order', 'T-003', '修复验收缺陷', JSON.stringify([tasks[1].id]), orderId, stamp, stamp);
    const redelivered = syncWorkOrderForTask(db, reworkTaskId);
    assert.ok(redelivered);
    assert.notEqual(redelivered?.messageId, delivered?.messageId, 'a new delivery gets a new card');
    assert.equal(redelivered?.workOrder.status, 'delivered');
    assert.equal(redelivered?.workOrder.deliveryMessageId, redelivered?.messageId);

    const accepted = acceptWorkOrder(db, orderId);
    assert.equal(accepted.status, 'accepted');
    assert.throws(() => returnWorkOrder(db, orderId, '已经验收后不能再退回'), /已经验收通过/);
    assert.throws(
      () => resolveWorkOrderForNewTasks(db, 'project-order', [tasks[0].id], new Set(['new-task'])),
      /已经最终验收/,
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
