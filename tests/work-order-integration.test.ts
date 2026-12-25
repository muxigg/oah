import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getTask, listTaskSummaries, openDatabase, nowIso } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { approvePlanDraft, createPlanDraft } from '../server/planDrafts';
import { listWorkOrders, syncWorkOrderForTask, acceptWorkOrder, reviewVerdict } from '../server/workOrders';
import { RunManager } from '../server/runner';

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }, windowsHide: true });
  if (result.status !== 0) throw new Error(`${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return (result.stdout || '').trim();
}

function gitExit(cwd: string, args: string[]): number | null {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }, windowsHide: true }).status;
}

async function until(check: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for task status');
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

test('验证只认可明确的通过结论，同时有未通过的检查时以失败为准', () => {
  assert.equal(reviewVerdict('检查完了'), 'missing');
  assert.equal(reviewVerdict('**交付结论**：通过'), 'passed');
  assert.equal(reviewVerdict('测试结论：通过\n- 评审结论: 需修改'), 'changes');
});

test('群委托子任务合入集成分支，最终验收才合入 main', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-order-integration-'));
  const repo = path.join(root, 'repo');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  git(repo, ['init', '-b', 'main']);
  git(repo, ['config', 'user.email', 'test@woodland.local']);
  git(repo, ['config', 'user.name', 'Woodland Test']);
  fs.writeFileSync(path.join(repo, 'README.md'), 'seed\n', 'utf8');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'initial']);
  const db = openDatabase(dataDir);
  seedBuiltinRoles(db);
  const stamp = nowIso();
  db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run(
    'project-order-git',
    '集成分支测试林地',
    repo.replace(/\\/g, '/'),
    'main',
    stamp,
  );
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-goose', 'project-order-git', 'goose', '大雁', 'demo', stamp);
  db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('agent-beaver', 'project-order-git', 'beaver', '阿堤', 'demo', stamp);
  const reviewRequests: string[] = [];
  const manager = new RunManager(db, dataDir, () => {}, (taskId) => reviewRequests.push(taskId));
  const previousDelay = process.env.OAH_DEMO_DELAY_MS;
  process.env.OAH_DEMO_DELAY_MS = '5';
  try {
    const draft = createPlanDraft(db, 'project-order-git', 'agent-goose', {
      title: '集成分支交付',
      tasks: [
        { key: 'docs', title: '写集成说明', assignee: '阿堤' },
        { key: 'verify', title: '复核集成说明', assignee: '阿堤', dependsOn: ['docs'] },
      ],
    });
    const approved = approvePlanDraft(db, draft.id);
    const orderId = approved.workOrderId!;
    const tasks = listTaskSummaries(db, 'project-order-git').sort((a, b) => a.code.localeCompare(b.code));
    assert.equal(tasks.length, 2);
    manager.startTask(tasks[0].id, 'dispatch');
    await until(() => getTask(db, tasks[0].id)?.status === 'awaiting_review');
    assert.deepEqual(reviewRequests, [tasks[0].id], 'awaiting review should queue a coordinator review');
    const firstStarted = getTask(db, tasks[0].id)!;
    assert.ok(firstStarted.baseBranch?.startsWith('oah/integration-'), 'subtask should branch from the order integration branch');
    const firstRun = listTaskSummaries(db, 'project-order-git').find(t => t.id === firstStarted.id)!.latestRun!;
    assert.throws(() => manager.approveTask(firstStarted.id, { expectedRunId: 'stale' }), /轮次已变化/);
    assert.throws(() => manager.approveTask(firstStarted.id, { expectedSha: 'stale' }), /提交已改变/);
    const setSummary = db.prepare('UPDATE runs SET summary = ? WHERE id = ?');
    setSummary.run('交付结论：通过\n**测试结论：** 未通过', firstRun.id);
    for (const reviewedBy of ['keeper', 'coordinator'] as const) {
      assert.throws(() => manager.approveTask(firstStarted.id, { reviewedBy }), /需修改/);
    }
    setSummary.run(firstRun.summary, firstRun.id);
    manager.approveTask(tasks[0].id, { reviewedBy: 'coordinator' });
    const reviewActivity = db.prepare("SELECT text FROM activity WHERE project_id = ? AND text LIKE '%大雁内审通过%' ORDER BY created_at DESC LIMIT 1").get('project-order-git') as any;
    assert.match(reviewActivity?.text || '', /大雁内审通过/);
    const firstDone = getTask(db, tasks[0].id)!;
    assert.equal(firstDone.status, 'done');
    assert.ok(firstDone.mergeCommit);
    const orderAfterFirst = listWorkOrders(db, 'project-order-git').find((order) => order.id === orderId)!;
    assert.ok(orderAfterFirst.integrationBranch);
    const integrationBranch = orderAfterFirst.integrationBranch!;
    assert.ok(git(repo, ['show', `${integrationBranch}:docs/crew-notes/${tasks[0].code}.md`]).includes('彩排'));
    assert.notEqual(gitExit(repo, ['cat-file', '-e', `main:docs/crew-notes/${tasks[0].code}.md`]), 0, 'main must not receive subtask changes before final acceptance');

    manager.startTask(tasks[1].id, 'dispatch');
    await until(() => getTask(db, tasks[1].id)?.status === 'awaiting_review');
    assert.deepEqual(reviewRequests, [tasks[0].id, tasks[1].id]);
    const secondStarted = getTask(db, tasks[1].id)!;
    assert.equal(secondStarted.baseSha, firstDone.mergeCommit, 'next subtask should start from the latest integration head');
    manager.approveTask(tasks[1].id);
    const delivered = syncWorkOrderForTask(db, tasks[1].id);
    assert.ok(delivered);
    assert.equal(delivered?.workOrder.status, 'delivered');
    assert.notEqual(gitExit(repo, ['cat-file', '-e', `main:docs/crew-notes/${tasks[1].code}.md`]), 0, 'main must still be untouched while final delivery awaits the keeper');

    const unreviewed = path.join(orderAfterFirst.integrationWorktreePath!, 'unreviewed.txt');
    fs.writeFileSync(unreviewed, 'outside of delivery');
    assert.throws(() => acceptWorkOrder(db, orderId), /未提交修改/);
    fs.unlinkSync(unreviewed);
    const accepted = acceptWorkOrder(db, orderId);
    assert.equal(accepted.status, 'accepted');
    assert.ok(git(repo, ['show', `main:docs/crew-notes/${tasks[0].code}.md`]).includes('彩排'));
    assert.ok(git(repo, ['show', `main:docs/crew-notes/${tasks[1].code}.md`]).includes('彩排'));
    assert.equal(fs.existsSync(orderAfterFirst.integrationWorktreePath!), false, 'integration worktree is cleaned up after final merge');
    assert.equal(git(repo, ['status', '--porcelain']), '');
  } finally {
    if (previousDelay === undefined) delete process.env.OAH_DEMO_DELAY_MS;
    else process.env.OAH_DEMO_DELAY_MS = previousDelay;
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
