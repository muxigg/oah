import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseRunFailure } from '../shared/run-diagnosis';

test('运行失败诊断会把常见错误变成原因和下一步建议', () => {
  const lineBreak = diagnoseRunFailure('Arguments cannot contain line breaks when executed through cmd.exe');
  assert.match(lineBreak.title, /Windows 命令行/);
  assert.ok(lineBreak.suggestions.length >= 2);
  assert.match(diagnoseRunFailure('SetNamedSecurityInfoW Win32 5: WRITE_OWNER missing').title, /权限/);
  assert.match(diagnoseRunFailure('spawn EPERM').title, /权限/);
  assert.match(diagnoseRunFailure('request timed out after 30000ms').title, /超时/);
  assert.match(diagnoseRunFailure('401 Unauthorized: not logged in').title, /登录/);
  assert.match(diagnoseRunFailure('429 rate limit exceeded').title, /额度|频率/);
  assert.match(diagnoseRunFailure('CONFLICT (content): Merge conflict in docs/a.md').title, /冲突/);
  assert.match(diagnoseRunFailure('spawn foo ENOENT').title, /不存在/);
  const fallback = diagnoseRunFailure('something odd happened');
  assert.match(fallback.detail, /something odd happened/);
  assert.ok(fallback.suggestions.length > 0);
});
