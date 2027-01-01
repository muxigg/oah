import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/db';
import {
  CREDENTIAL_SCHEME,
  deleteRuntimeCredential,
  getRuntimeCredential,
  protectCredential,
  setRuntimeCredential,
  unprotectCredential,
} from '../server/credentialVault';
import { createRuntimeProfile, getRuntimeProfile, updateRuntimeProfile } from '../server/runtimeProfiles';

test('Windows DPAPI 加密保存并解密 API Key，数据库只存密文', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-credentials-'));
  const db = openDatabase(dir);
  try {
    const profile = createRuntimeProfile(db, {
      name: 'DPAPI 测试接口',
      adapterId: 'http-chat',
      model: 'test-model',
      settings: { endpoint: 'https://example.com/v1/chat/completions' },
    });
    const secret = 'woodland-dpapi-test-secret-7f3a';
    const encrypted = protectCredential(secret);
    assert.notEqual(encrypted, secret);
    assert.equal(unprotectCredential(encrypted), secret);

    setRuntimeCredential(db, profile.id, 'apiKey', secret);
    assert.equal(getRuntimeCredential(db, profile.id, 'apiKey'), secret);
    const stored = db.prepare('SELECT scheme, ciphertext FROM runtime_profile_credentials WHERE profile_id = ?').get(profile.id) as any;
    assert.equal(stored.scheme, CREDENTIAL_SCHEME);
    assert.notEqual(stored.ciphertext, secret);
    assert.equal(stored.ciphertext.includes(secret), false, 'the database must not contain the plaintext key');
    const metadata = getRuntimeProfile(db, profile.id)!;
    assert.equal(metadata.credentials.length, 1);
    assert.equal(metadata.credentials[0].kind, 'apiKey');
    assert.equal(JSON.stringify(metadata).includes(secret), false, 'profile APIs only expose credential metadata');
    assert.equal(JSON.stringify(metadata).includes(stored.ciphertext), false);

    setRuntimeCredential(db, profile.id, 'apiKey', `${secret}-rotated`);
    assert.equal(getRuntimeCredential(db, profile.id, 'apiKey'), `${secret}-rotated`);
    assert.equal(deleteRuntimeCredential(db, profile.id, 'apiKey'), true);
    assert.equal(getRuntimeCredential(db, profile.id, 'apiKey'), null);
    assert.deepEqual(getRuntimeProfile(db, profile.id)!.credentials, []);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('修改 HTTP 接口地址或切换适配器会清除已保存凭据', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-credential-binding-'));
  const db = openDatabase(dir);
  try {
    const profile = createRuntimeProfile(db, {
      name: '凭据绑定测试',
      adapterId: 'http-chat',
      settings: { endpoint: 'https://example.com/v1/chat/completions' },
    });
    const insertCredential = () => db.prepare(
      `INSERT INTO runtime_profile_credentials (profile_id, kind, scheme, ciphertext, created_at, updated_at)
       VALUES (?, 'apiKey', ?, 'dummy-ciphertext', ?, ?)`,
    ).run(profile.id, CREDENTIAL_SCHEME, new Date().toISOString(), new Date().toISOString());
    insertCredential();
    assert.equal(getRuntimeProfile(db, profile.id)!.credentials.length, 1);
    const moved = updateRuntimeProfile(db, profile.id, {
      settings: { endpoint: 'https://changed.example.com/v1/chat/completions' },
    });
    assert.deepEqual(moved.credentials, [], 'a new endpoint must not receive the old endpoint key');

    insertCredential();
    assert.equal(getRuntimeProfile(db, profile.id)!.credentials.length, 1);
    const changedAdapter = updateRuntimeProfile(db, profile.id, { adapterId: 'demo' });
    assert.equal(changedAdapter.adapterId, 'demo');
    assert.deepEqual(changedAdapter.credentials, [], 'switching away from HTTP clears the stored key');
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS count FROM runtime_profile_credentials').get() as any).count), 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
