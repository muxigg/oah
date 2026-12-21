import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureWorktreeSandboxAcl } from '../server/windowsAcl';

test('Windows 工作树的沙箱 ACL 修复可重复执行且不破坏目录', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oah-acl-test-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oah-acl-data-'));
  try {
    fs.writeFileSync(path.join(dir, 'sentinel.txt'), 'keep me\n');
    const first = ensureWorktreeSandboxAcl(dir, dataDir);
    assert.equal(first.ok, true, first.message);
    const second = ensureWorktreeSandboxAcl(dir, dataDir);
    assert.equal(second.ok, true, second.message);
    if (process.platform === 'win32') {
      assert.equal(second.changed, false, 'second repair should be a no-op');
      assert.equal(fs.readFileSync(path.join(dir, 'sentinel.txt'), 'utf8'), 'keep me\n');
    }
    if (first.changed) {
      assert.ok(fs.existsSync(path.join(dataDir, 'acl-repair', 'worktree-acl-autofix.jsonl')));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('ACL 修复遇到无法启动 PowerShell 时返回可读错误', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oah-acl-fail-test-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oah-acl-fail-data-'));
  const previous = process.env.OAH_POWERSHELL;
  try {
    process.env.OAH_POWERSHELL = 'oah-powershell-does-not-exist.exe';
    const result = ensureWorktreeSandboxAcl(dir, dataDir);
    assert.equal(result.ok, false);
    assert.match(result.message, /无法运行 Windows 权限脚本/);
    assert.equal(fs.existsSync(path.join(dataDir, 'acl-repair', 'worktree-acl-autofix.jsonl')), false);
  } finally {
    if (previous === undefined) delete process.env.OAH_POWERSHELL;
    else process.env.OAH_POWERSHELL = previous;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
