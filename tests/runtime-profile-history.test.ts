import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db';
import { createRuntimeProfile, listRuntimeProfileVersions, updateRuntimeProfile } from '../server/runtimeProfiles';

test('配置版本快照按修改追加；升级旧数据库时只补当前版本，之后继续追加', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-profile-history-'));
  let db: ReturnType<typeof openDatabase> | null = null;
  try {
    db = openDatabase(dir);
    const created = createRuntimeProfile(db, { name: '摘要配置', adapterId: 'dsh', model: 'deepseek-flash' });
    updateRuntimeProfile(db, created.id, { name: '摘要配置 · 快' });
    updateRuntimeProfile(db, created.id, { model: 'deepseek-v4-pro' });
    assert.deepEqual(
      listRuntimeProfileVersions(db, created.id).map((version) => [version.revision, version.name, version.model]),
      [[3, '摘要配置 · 快', 'deepseek-v4-pro'], [2, '摘要配置 · 快', 'deepseek-flash'], [1, '摘要配置', 'deepseek-flash']],
    );

    // Simulate a database created before runtime_profile_versions existed. The
    // revision is already 3, so only that current state can be backfilled.
    db.exec('DROP TABLE runtime_profile_versions');
    db.close();
    db = null;
    db = openDatabase(dir);
    assert.deepEqual(
      listRuntimeProfileVersions(db, created.id).map((version) => version.revision),
      [3],
      'upgrade backfills the current version without inventing older snapshots',
    );
    updateRuntimeProfile(db, created.id, { enabled: false });
    assert.deepEqual(listRuntimeProfileVersions(db, created.id).map((version) => version.revision), [4, 3]);
    db.close();
    db = null;
  } finally {
    try { db?.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
