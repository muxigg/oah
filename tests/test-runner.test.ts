import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProjectTests } from '../server/testRunner';

test('受控测试执行器返回真实输出并标注隔离方式', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oah-runner-fixture-'));
  try {
    fs.writeFileSync(path.join(dir, 'test.js'), "console.log('runner-fixture-ok');\n");
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'oah-runner-fixture', private: true, scripts: { test: 'node test.js' } }, null, 2),
    );
    const result = await runProjectTests(dir);
    assert.equal(result.ok, true, `test runner failed: ${result.stderr}`);
    assert.equal(result.exitCode, 0);
    assert.equal(result.timedOut, false);
    assert.match(result.stdout, /runner-fixture-ok/);
    assert.ok(result.isolation === 'wsl-temp-copy' || result.isolation === 'host-worktree');
    assert.ok(result.isolationNote.length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
