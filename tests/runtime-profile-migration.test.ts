import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, nowIso, getAgent } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { listRuntimeProfiles } from '../server/runtimeProfiles';
import { migrateLegacyAgentsToRuntimeProfiles } from '../server/runtimeProfileMigration';

test('旧同事按运行方式和模型迁移到默认 Agent 配置，且重复迁移不新增', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-profile-migration-'));
  const db = openDatabase(dir);
  try {
    seedBuiltinRoles(db);
    const stamp = nowIso();
    db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run('p', '旧项目', 'C:/tmp/repo', 'main', stamp);
    const insert = db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    insert.run('a1', 'p', 'beaver', '甲', 'dsh', 'deepseek-flash', stamp);
    insert.run('a2', 'p', 'beaver', '乙', 'dsh', 'deepseek-flash', stamp);
    insert.run('a3', 'p', 'woodpecker', '丙', 'dsh', 'deepseek-v4-pro', stamp);
    insert.run('a4', 'p', 'beaver', '丁', 'demo', null, stamp);

    assert.equal(migrateLegacyAgentsToRuntimeProfiles(db), 4);
    const profiles = listRuntimeProfiles(db);
    assert.equal(profiles.length, 3);
    assert.equal(getAgent(db, 'a1')?.defaultProfileId, getAgent(db, 'a2')?.defaultProfileId);
    assert.equal(profiles.find((p) => p.id === getAgent(db, 'a1')?.defaultProfileId)?.agentCount, 2);
    assert.equal(profiles.find((p) => p.id === getAgent(db, 'a4')?.defaultProfileId)?.model, null);
    assert.equal(migrateLegacyAgentsToRuntimeProfiles(db), 0);
    assert.equal(listRuntimeProfiles(db).length, 3);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
