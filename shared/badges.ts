export type BadgeMetric = 'doneTasks' | 'activeAgents' | 'totalRuns' | 'succeededRuns' | 'totalTokens';

export interface BadgeStats {
  doneTasks: number;
  activeAgents: number;
  totalRuns: number;
  succeededRuns: number;
  totalTokens: number;
}

export interface BadgeDefinition {
  id: string;
  title: string;
  description: string;
  symbol: string;
  metric: BadgeMetric;
  target: number;
}

export interface BadgeProgress extends BadgeDefinition {
  current: number;
  earned: boolean;
  percent: number;
}

export const TEAM_BADGES: BadgeDefinition[] = [
  { id: 'first-sprout', title: '初芽', description: '验收通过第一份交付', symbol: '芽', metric: 'doneTasks', target: 1 },
  { id: 'small-grove', title: '小成林', description: '验收通过 3 份交付', symbol: '林', metric: 'doneTasks', target: 3 },
  { id: 'full-canopy', title: '枝繁叶茂', description: '验收通过 8 份交付', symbol: '茂', metric: 'doneTasks', target: 8 },
  { id: 'many-hands', title: '众鸟归林', description: '5 位同事在岗', symbol: '鸟', metric: 'activeAgents', target: 5 },
  { id: 'busy-season', title: '忙碌一季', description: '累计运行 10 轮', symbol: '轮', metric: 'totalRuns', target: 10 },
  { id: 'ten-thousand', title: '万卷', description: '累计使用 10,000 Token', symbol: '卷', metric: 'totalTokens', target: 10_000 },
];

export const CREW_BADGES: BadgeDefinition[] = [
  { id: 'crew-first-delivery', title: '第一枚果实', description: '完成并验收 1 项任务', symbol: '果', metric: 'doneTasks', target: 1 },
  { id: 'crew-three-fruits', title: '三果满枝', description: '完成并验收 3 项任务', symbol: '枝', metric: 'doneTasks', target: 3 },
  { id: 'crew-steady-hands', title: '稳稳接住', description: '累计成功运行 3 轮', symbol: '稳', metric: 'succeededRuns', target: 3 },
  { id: 'crew-five-rounds', title: '五轮熟手', description: '累计运行 5 轮', symbol: '轮', metric: 'totalRuns', target: 5 },
  { id: 'crew-word-gardener', title: '字里行间', description: '累计使用 3,000 Token', symbol: '卷', metric: 'totalTokens', target: 3_000 },
];

export function evaluateBadges(definitions: BadgeDefinition[], stats: BadgeStats): BadgeProgress[] {
  return definitions.map((badge) => {
    const current = Math.max(0, Number(stats[badge.metric]) || 0);
    return {
      ...badge,
      current,
      earned: current >= badge.target,
      percent: Math.min(100, Math.round((current / badge.target) * 100)),
    };
  });
}
