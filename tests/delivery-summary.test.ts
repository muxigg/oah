import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeliverySummary } from '../shared/delivery-summary';

test('交付摘要包含任务、勾选验收项、最新说明、改动和用量', () => {
  const markdown = buildDeliverySummary({
    task: {
      code: 'T-007',
      title: '发布前检查清单',
      brief: '把发布前的检查项写清楚。',
      acceptance: '- 检查测试\n- 检查文档',
      acceptanceChecks: [0],
      status: 'done',
      branch: 'oah/t-007-abcd',
      mergeCommit: '1234abcd',
      updatedAt: '2026-12-21T10:00:00.000Z',
    },
    agent: { name: '栗子' },
    role: { title: '文档 · 知识' },
    project: { name: '林间便签' },
    runs: [{ seq: 1, status: 'succeeded', durationMs: 61_000, numTurns: 3, summary: '清单已写好。', totalTokens: 1500, inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.05, error: '' }],
    diff: { exists: true, hasChanges: true, files: [{ path: 'docs/release.md', status: 'added', additions: 12, deletions: 0 }], ahead: 1, truncated: false },
  } as any);
  assert.match(markdown, /# T-007 · 发布前检查清单/);
  assert.match(markdown, /负责人：栗子（文档 · 知识）/);
  assert.match(markdown, /- \[x\] 检查测试/);
  assert.match(markdown, /- \[ \] 检查文档/);
  assert.match(markdown, /清单已写好。/);
  assert.match(markdown, /`docs\/release\.md`（\+12 \/ -0）/);
  assert.match(markdown, /Token：1,500/);
  assert.match(markdown, /\$0\.0500/);
});
