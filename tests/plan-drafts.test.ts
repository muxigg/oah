import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, nowIso, listTaskSummaries } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { approvePlanDraft, createPlanDraft, dismissPlanDraft, getPlanDraft, listPlanDrafts } from '../server/planDrafts';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-plan-draft-'));
  const db = openDatabase(dir);
  seedBuiltinRoles(db);
  const stamp = nowIso();
  db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run('project-draft', '草案测试林地', 'C:/tmp/repo', 'main', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-a', 'project-draft', 'beaver', '阿堤', 'demo', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-b', 'project-draft', 'squirrel', '栗子', 'demo', stamp);
  db.prepare(
    `INSERT INTO tasks (id, project_id, code, title, brief, acceptance, priority, status, depends_on, created_at, updated_at)
     VALUES (?, ?, ?, ?, '', '', 'normal', 'done', '[]', ?, ?)`,
  ).run('existing-task', 'project-draft', 'T-001', '已有的前置任务', stamp, stamp);
  return { dir, db };
}

test('大雁的计划草案需要护林人确认后才会创建任务与定时计划', () => {
  const { dir, db } = fixture();
  try {
    const draft = createPlanDraft(db, 'project-draft', 'agent-a', {
      title: '发布后续计划',
      summary: '先把文档和实现依次排好，再开始每日巡检。',
      tasks: [
        { key: 'docs', title: '补发布说明', assignee: '阿堤', priority: 'high', dependsOn: ['T-001'], brief: '写清发布步骤。', acceptance: '说明清楚可复查。' },
        { key: 'build', title: '实现发布检查', assigneeAgentId: 'agent-b', dependsOn: ['docs'] },
      ],
      schedules: [
        { name: '每日巡检', title: '检查发布后的指标', assignee: '阿堤', cadence: { type: 'daily', time: '09:30' } },
      ],
    });
    assert.equal(draft.status, 'pending');
    assert.equal(draft.agentName, '阿堤');
    assert.equal(draft.tasks.length, 2);
    assert.equal(draft.tasks[0].assigneeAgentId, 'agent-a');
    assert.equal(draft.tasks[1].assigneeAgentId, 'agent-b');
    assert.deepEqual(draft.tasks[1].dependsOn, ['docs']);
    assert.equal(draft.schedules[0].assigneeAgentId, 'agent-a');
    assert.equal(draft.schedules[0].cadence.time, '09:30');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as any).n, 1, 'a draft must not create tasks');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM schedules').get() as any).n, 0, 'a draft must not enable schedules');
    assert.equal(listPlanDrafts(db, 'project-draft')[0].id, draft.id);

    const result = approvePlanDraft(db, draft.id);
    assert.equal(result.applied.tasks.length, 2);
    assert.equal(result.applied.schedules.length, 1);
    assert.equal(result.draft.status, 'approved');
    assert.ok(result.draft.decidedAt);
    const tasks = listTaskSummaries(db, 'project-draft').filter((task) => task.status === 'todo').sort((a, b) => a.code.localeCompare(b.code));
    assert.deepEqual(tasks.map((task) => task.code), ['T-002', 'T-003']);
    assert.deepEqual(tasks[0].dependsOn, ['existing-task']);
    assert.deepEqual(tasks[1].dependsOn, [tasks[0].id]);
    const scheduleRow = db.prepare('SELECT * FROM schedules WHERE project_id = ?').get('project-draft') as any;
    assert.equal(scheduleRow.name, '每日巡检');
    assert.equal(scheduleRow.enabled, 1);
    assert.ok(Date.parse(scheduleRow.next_run_at) > Date.now());
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM schedules').get() as any).n, 1);
    assert.throws(() => approvePlanDraft(db, draft.id), /已经处理过/);

    const ignored = createPlanDraft(db, 'project-draft', 'agent-b', { title: '忽略的提案', tasks: [{ title: '不会创建的任务' }] });
    const dismissed = dismissPlanDraft(db, ignored.id);
    assert.equal(dismissed.status, 'dismissed');
    assert.equal((getPlanDraft(db, ignored.id) as any).status, 'dismissed');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as any).n, 3);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('旧草案必须核对接管，保留原任务 ID、说明和依赖并拒绝过期预览', () => {
  const { db, dir } = fixture();
  try {
    const projectId = 'project-draft';
    db.prepare('INSERT INTO agents (id,project_id,role_id,name,runtime,created_at) VALUES(?,?,?,?,?,?)')
      .run('lead', projectId, 'goose', '协调者', 'demo', nowIso());
    const draft = createPlanDraft(db, projectId, 'lead', {title:'兼容已有分工',tasks:[
      {key:'first',title:'开发',assignee:'阿堤'},
      {key:'doc',title:'文档',assignee:'栗子',dependsOn:['first']},
    ]});
    const insert = db.prepare(`INSERT INTO tasks(id,project_id,code,title,brief,status,assignee_agent_id,depends_on,created_at,updated_at)
      VALUES(?,?,?,?,'实际说明','todo',?,?,?,?)`);
    insert.run('dev',projectId,'T-002','开发','agent-a','[]',nowIso(),nowIso());
    insert.run('doc',projectId,'T-003','实际文档','agent-b','["dev"]',nowIso(),nowIso());
    const preview = listPlanDrafts(db,projectId)[0].adoption!;
    assert.deepEqual(preview.map(t=>t.id),['dev','doc']);
    assert.throws(()=>approvePlanDraft(db,draft.id),/重叠/);
    assert.throws(()=>approvePlanDraft(db,draft.id,new Date(),preview.slice().reverse()),/已变动/);
    const result = approvePlanDraft(db,draft.id,new Date(),preview);
    const tasks = listTaskSummaries(db,projectId).filter(t=>t.workOrderId===result.workOrderId);
    assert.equal(tasks.length,2);
    assert.equal(tasks.find(t=>t.id==='dev')?.brief,'实际说明');
    assert.deepEqual(tasks.find(t=>t.id==='doc')?.dependsOn,['dev']);
    assert.equal(result.applied.tasks[1].title,'实际文档');
    assert.equal(listTaskSummaries(db,projectId).length,3);
  } finally {
    db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('计划草案会拒绝空草案、未知依赖、循环依赖与不在岗的同事', () => {
  const { dir, db } = fixture();
  try {
    assert.throws(() => createPlanDraft(db, 'project-draft', 'agent-a', { title: '空草案' }), /至少需要包含/);
    assert.throws(
      () => createPlanDraft(db, 'project-draft', 'agent-a', { title: '坏依赖', tasks: [{ title: 'A', dependsOn: ['T-999'] }] }),
      /前置依赖/,
    );
    assert.throws(
      () =>
        createPlanDraft(db, 'project-draft', 'agent-a', {
          title: '循环',
          tasks: [
            { key: 'a', title: 'A', dependsOn: ['b'] },
            { key: 'b', title: 'B', dependsOn: ['a'] },
          ],
        }),
      /循环/,
    );
    const draft = createPlanDraft(db, 'project-draft', 'agent-a', { title: '之后离职', tasks: [{ title: '交给栗子', assignee: '栗子' }] });
    db.prepare('UPDATE agents SET retired_at = ? WHERE id = ?').run(nowIso(), 'agent-b');
    assert.throws(
      () => createPlanDraft(db, 'project-draft', 'agent-a', { title: '离职同事', schedules: [{ name: '巡检', title: '巡检', assignee: '栗子', cadence: { type: 'daily', time: '09:00' } }] }),
      /找不到同事/,
    );
    assert.throws(() => approvePlanDraft(db, draft.id), /不在岗/);
    assert.equal(getPlanDraft(db, draft.id)?.status, 'pending');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as any).n, 1, 'failed approval must roll back nothing');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
