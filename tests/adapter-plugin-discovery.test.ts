import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverAgentAdapters } from '../server/adapterPlugins';
import { RUNTIME_DESCRIPTORS, probeRuntimes, startAgentRun } from '../server/runtimes';
import { openDatabase } from '../server/db';
import { createRuntimeProfile } from '../server/runtimeProfiles';

test('外部适配器插件可自动发现、校验设置并注册运行', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-adapter-plugins-'));
  const dir = path.join(root, 'adapters');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'echo.mjs'), [
    'export default {',
    "  descriptor: { id: 'external-echo-test', label: 'External Echo', description: 'test plugin', supportsModel: false, supportsResume: false, capabilities: ['测试'], permissionNote: '仅测试。' },",
    '  probe: (descriptor) => ({ ...descriptor, installed: true, available: true, statusLabel: "插件可用", detail: "测试探针" }),',
    "  normalizeSettings: (input) => { const prefix = String(input?.prefix ?? '').trim(); if (!prefix) throw new Error('prefix 必填'); return { prefix }; },",
    '  start: (ctx) => ({ cancel() {}, promise: Promise.resolve({ status: "succeeded", exitCode: 0, summary: `${ctx.profileSettings?.prefix}:${ctx.profileCredentials?.env?.TEST_TOKEN || "no-env"}:${ctx.prompt}` }) }),',
    '};',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'duplicate.mjs'), "export default { descriptor: { id: 'dsh' }, start() {} };\n");
  fs.writeFileSync(path.join(dir, 'invalid-id.mjs'), "export default { descriptor: { id: 'Bad_ID' }, start() {} };\n");
  fs.writeFileSync(path.join(dir, 'broken.mjs'), 'export default {;\n');
  try {
    const report = await discoverAgentAdapters(dir);
    assert.deepEqual(report.loaded.map((item) => item.id), ['external-echo-test']);
    assert.equal(report.errors.length, 3);
    const descriptor = RUNTIME_DESCRIPTORS.find((item) => item.id === 'external-echo-test');
    assert.equal(descriptor?.plugin, true);
    assert.equal(descriptor?.profileOnly, true);
    const probed = await probeRuntimes(true);
    assert.equal(probed.find((item) => item.id === 'external-echo-test')?.available, true);

    const dataDir = path.join(root, 'data');
    const db = openDatabase(dataDir);
    try {
      assert.throws(() => createRuntimeProfile(db, { name: '缺少设置', adapterId: 'external-echo-test' }), /扩展设置无效/);
      const profile = createRuntimeProfile(db, {
        name: '外部回显配置',
        adapterId: 'external-echo-test',
        settings: { prefix: 'echo-prefix' },
      });
      assert.deepEqual(profile.settings, { prefix: 'echo-prefix' });
      const handle = startAgentRun({
        prompt: 'hello',
        agent: { runtime: 'external-echo-test', profileSettings: profile.settings },
        profileSettings: profile.settings,
        profileCredentials: { env: { TEST_TOKEN: 'token-123' } },
        env: {},
        onEvent: () => {},
        onSession: () => {},
      } as any);
      const outcome = await handle.promise;
      assert.equal(outcome.status, 'succeeded');
      assert.equal(outcome.summary, 'echo-prefix:token-123:hello');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
