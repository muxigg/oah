import test from 'node:test';
import assert from 'node:assert/strict';
import { permissionRisks } from '../shared/policy';

test('权限体检会标出只读命令、完全权限与 Claude Code 的无沙箱组合', () => {
  assert.ok(permissionRisks({ allowedTools: ['read', 'shell'], sandboxMode: 'read-only' }, 'dsh').some((risk) => risk.tone === 'warning' && /只读/.test(risk.title)));
  assert.deepEqual(permissionRisks({ allowedTools: ['read', 'write', 'shell', 'test'], sandboxMode: 'workspace-write' }, 'dsh'), []);

  const fullAccess = permissionRisks(
    { allowedTools: ['read', 'write', 'shell'], sandboxMode: 'danger-full-access' },
    'dsh',
  );
  assert.ok(fullAccess.some((risk) => risk.tone === 'danger'));

  const claudeShell = permissionRisks({ allowedTools: ['read', 'shell'], sandboxMode: 'read-only' }, 'claude');
  assert.ok(claudeShell.some((risk) => risk.tone === 'danger' && /运行命令/.test(risk.title)));
  assert.ok(permissionRisks({ allowedTools: ['read', 'write'], sandboxMode: 'workspace-write' }, 'claude').some((risk) => risk.tone === 'warning'));
  assert.ok(permissionRisks({ allowedTools: ['read'], sandboxMode: 'read-only' }, 'claude').every((risk) => risk.tone === 'info'));
  assert.ok(permissionRisks({ allowedTools: ['read'], sandboxMode: 'read-only' }, 'codex').some((risk) => risk.tone === 'warning'));
  assert.deepEqual(permissionRisks({ allowedTools: ['read'], sandboxMode: 'read-only' }, 'demo'), []);
});
