import test from 'node:test';
import assert from 'node:assert/strict';
import { CREW_BADGES, TEAM_BADGES, evaluateBadges, type BadgeProgress } from '../shared/badges';

function badge(list: BadgeProgress[], id: string): BadgeProgress {
  const found = list.find((item) => item.id === id);
  assert.ok(found, `badge ${id} should exist`);
  return found;
}

test('林地徽章按真实达成进度点亮，未达成的显示当前进度', () => {
  const team = evaluateBadges(TEAM_BADGES, { doneTasks: 3, activeAgents: 4, totalRuns: 10, succeededRuns: 8, totalTokens: 1500 });
  assert.equal(badge(team, 'first-sprout').earned, true);
  assert.equal(badge(team, 'small-grove').earned, true);
  assert.equal(badge(team, 'full-canopy').earned, false);
  assert.equal(badge(team, 'small-grove').percent, 100);
  assert.equal(badge(team, 'full-canopy').percent, 38);
  assert.equal(badge(team, 'many-hands').earned, false);
  assert.equal(badge(team, 'busy-season').earned, true);
  assert.equal(badge(team, 'ten-thousand').percent, 15);
  const crew = evaluateBadges(CREW_BADGES, { doneTasks: 1, activeAgents: 0, totalRuns: 2, succeededRuns: 2, totalTokens: 3200 });
  assert.equal(badge(crew, 'crew-first-delivery').earned, true);
  assert.equal(badge(crew, 'crew-steady-hands').earned, false);
  assert.equal(badge(crew, 'crew-word-gardener').earned, true);
});
