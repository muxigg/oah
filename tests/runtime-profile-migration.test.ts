import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, nowIso, getAgent } from '../server/db';
import { seedBuiltinRoles } from '../server/seed';
import { listRuntimeProfiles } from '../server/runtimeProfiles';
import { LEGACY_AGENT_MIGRATION_KEY, migrateLegacyAgentsToRuntimeProfiles } from '../server/runtimeProfileMigration';

test('旧同事按运行方式和模型迁移到默认 Agent 配置，且只迁移一次', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-profile-migration-'));
  const db = openDatabase(dir);
  try {
    seedBuiltinRoles(db);
    const stamp = nowIso();
    db.prepare('INSERT INTO projects (id, name, repo_path, base_branch, created_at) VALUES (?, ?, ?, ?, ?)').run('p', '旧项目', 'C:/tmp/repo', 'main', stamp);
    const insert = db.prepare('INSERT INTO agents (id, project_id, role_id, name, runtime, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    // Simulate a database from before profile migration existed: openDatabase
    // has just marked this fresh database as checked, so clear that marker.
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(LEGACY_AGENT_MIGRATION_KEY);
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
    // Agents created or unbound after the upgrade keep that choice.
    insert.run('a5', 'p', 'beaver', '戊', 'dsh', 'deepseek-flash', stamp);
    assert.equal(migrateLegacyAgentsToRuntimeProfiles(db), 0);
    assert.equal(getAgent(db, 'a5')?.defaultProfileId, null);
    // An older build already created profiles without leaving this marker.
    // Its next launch must not bind agents that were later left unbound.
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(LEGACY_AGENT_MIGRATION_KEY);
    insert.run('a6', 'p', 'beaver', '己', 'dsh', 'deepseek-flash', stamp);
    assert.equal(migrateLegacyAgentsToRuntimeProfiles(db), 0);
    assert.equal(getAgent(db, 'a5')?.defaultProfileId, null);
    assert.equal(getAgent(db, 'a6')?.defaultProfileId, null);
    assert.equal(listRuntimeProfiles(db).length, 3);
    db.close();

    const reopened = openDatabase(dir);
    try {
      assert.equal(reopened.prepare('SELECT COUNT(*) AS count FROM runtime_profiles').get()?.count, 3);
      assert.equal(getAgent(reopened, 'a5')?.defaultProfileId, null, 'a later database open must not rebind intentionally unbound agents');
    } finally {
      reopened.close();
    }
  } finally {
    try { db.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
