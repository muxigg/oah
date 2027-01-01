import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Agent, Role, RuntimeProfile } from '../shared/types';
import { executionScopesMatch, parseExecutionSnapshot } from '../shared/execution-snapshot';
import { openDatabase, mapRun, nowIso } from '../server/db';
import { captureExecutionSnapshot } from '../server/executionSnapshots';
import { getRole } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';

test('运行快照解析、模型默认值与权限作用域比较', () => {
  const profile = { id: 'profile-1', name: '默认 · DSH', revision: 3, settings: {} } as RuntimeProfile;
  const agent = { id: 'agent-1', runtime: 'dsh', model: null } as Agent;
  const role = {
    id: 'beaver',
    title: '河狸工程师',
    updatedAt: '2026-01-01T00:00:00.000Z',
    allowedTools: ['read', 'write', 'shell', 'test'],
    sandboxMode: 'workspace-write',
  } as Role;
  const snapshot = captureExecutionSnapshot(agent, role, profile, '2026-01-01T00:00:01.000Z');
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.profile.id, profile.id);
  assert.equal(snapshot.profile.revision, 3);
  assert.equal(snapshot.profile.model, null);
  assert.equal(snapshot.profile.effectiveModel, 'deepseek-flash', 'DSH default model is recorded as the effective model');
  assert.deepEqual(snapshot.permissions.allowedTools, role.allowedTools);
  assert.match(snapshot.permissions.adapterPolicy, /permission=workspace-write/);
  assert.deepEqual(parseExecutionSnapshot(JSON.stringify(snapshot)), snapshot);
  assert.equal(parseExecutionSnapshot('not-json'), null);
  assert.equal(parseExecutionSnapshot({ version: 2 }), null);

  assert.equal(executionScopesMatch(snapshot, structuredClone(snapshot)), true);
  const newRevision = structuredClone(snapshot);
  newRevision.profile.revision = 4;
  assert.equal(executionScopesMatch(snapshot, newRevision), false, 'a config revision change starts a new session');
  const newModel = structuredClone(snapshot);
  newModel.profile.effectiveModel = 'deepseek-v4-pro';
  assert.equal(executionScopesMatch(snapshot, newModel), false, 'a model change starts a new session');
  const newRole = structuredClone(snapshot);
  newRole.permissions.roleUpdatedAt = '2026-01-02T00:00:00.000Z';
  assert.equal(executionScopesMatch(snapshot, newRole), false, 'a role policy revision starts a new session');
  assert.equal(executionScopesMatch(null, snapshot), false, 'legacy runs without a snapshot are not resumed');
});

test('运行快照写入后由数据库触发器禁止改写', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-run-snapshot-'));
  const db = openDatabase(dir);
  try {
    seedBuiltinRoles(db);
    const stamp = nowIso();
    db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run('p', '快照测试', 'C:/tmp/repo', 'main', stamp);
    db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('a', 'p', 'beaver', '阿堤', 'dsh', stamp);
    db.prepare("INSERT INTO tasks (id, project_id, code, title, brief, assignee_agent_id, created_at, updated_at) VALUES ('t', 'p', 'T-001', '测试', '', 'a', ?, ?)").run(stamp, stamp);
    const role = getRole(db, 'beaver')!;
    const agent = { id: 'a', runtime: 'dsh', model: null } as Agent;
    const snapshot = captureExecutionSnapshot(agent, role, null, stamp);
    db.prepare(`INSERT INTO runs (id, task_id, agent_id, runtime, model, profile_id, profile_revision, snapshot_json, seq, status, trigger, prompt, created_at)
      VALUES ('run-1', 't', 'a', 'dsh', 'deepseek-flash', NULL, NULL, ?, 1, 'running', 'dispatch', 'test', ?)`)
      .run(JSON.stringify(snapshot), stamp);
    const run = mapRun(db.prepare("SELECT * FROM runs WHERE id = 'run-1'").get());
    assert.equal(run.model, 'deepseek-flash');
    assert.deepEqual(run.executionSnapshot, snapshot);
    assert.throws(() => db.prepare("UPDATE runs SET model = 'deepseek-v4-pro' WHERE id = 'run-1'").run(), /运行快照不可修改/);
    assert.equal((db.prepare("UPDATE runs SET status = 'succeeded' WHERE id = 'run-1'").run() as any).changes, 1, 'ordinary status updates stay allowed');

    db.prepare(`INSERT INTO chat_turns (id, project_id, agent_id, status, kind, runtime, model, snapshot_json, created_at, started_at)
      VALUES ('turn-1', 'p', 'a', 'running', 'chat', 'dsh', 'deepseek-flash', ?, ?, ?)`)
      .run(JSON.stringify(snapshot), stamp, stamp);
    assert.throws(() => db.prepare("UPDATE chat_turns SET runtime = 'claude' WHERE id = 'turn-1'").run(), /群聊运行快照不可修改/);
    assert.equal((db.prepare("UPDATE chat_turns SET status = 'succeeded' WHERE id = 'turn-1'").run() as any).changes, 1);

    db.prepare(`INSERT INTO runs (id, task_id, agent_id, runtime, seq, status, trigger, prompt, created_at)
      VALUES ('run-old', 't', 'a', 'dsh', 2, 'succeeded', 'dispatch', 'old', ?)`).run(stamp);
    assert.equal((db.prepare("UPDATE runs SET model = 'deepseek-v4-pro' WHERE id = 'run-old'").run() as any).changes, 1, 'pre-snapshot rows remain migratable');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
