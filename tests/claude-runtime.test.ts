import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeToolsForAllowedTools } from '../server/runtimes';

test('Claude Code 的岗位工具映射只开放白名单里的工具组', () => {
  assert.deepEqual(claudeToolsForAllowedTools(['read']), ['Read', 'Glob', 'Grep']);
  assert.deepEqual(claudeToolsForAllowedTools(['read', 'write', 'shell', 'test']), [
    'Read',
    'Glob',
    'Grep',
    'Edit',
    'Write',
    'NotebookEdit',
    'Bash',
  ]);
  const webAndDelegate = claudeToolsForAllowedTools(['read', 'web', 'delegate']);
  assert.deepEqual(webAndDelegate, ['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task', 'Skill']);
  assert.equal(webAndDelegate.includes('Bash'), false);
  assert.equal(webAndDelegate.includes('Write'), false);
  assert.deepEqual(claudeToolsForAllowedTools([]), []);
  assert.deepEqual(claudeToolsForAllowedTools(['test']), []);
});
