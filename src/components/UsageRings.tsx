import type { UsageDay } from '../../shared/types';
import { formatDuration } from '../lib/format';

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function ringLevel(runs: number): number {
  if (runs <= 0) return 0;
  if (runs === 1) return 1;
  if (runs <= 3) return 2;
  if (runs <= 6) return 3;
  return 4;
}

export function UsageRings({ daily }: { daily: UsageDay[] }) {
  const byDate = new Map(daily.map((item) => [item.date, item]));
  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const gridStart = addDays(todayStart, -todayStart.getDay() - 11 * 7);
  const cells = Array.from({ length: 84 }, (_, index) => {
    const date = addDays(gridStart, index);
    const key = dateKey(date);
    const day = byDate.get(key);
    return { key, date, day, runs: day?.runs ?? 0 };
  });
  const activeDays = daily.filter((day) => day.runs > 0).length;
  const successDays = new Set(daily.filter((day) => day.succeeded > 0).map((day) => day.date));
  let streakCursor = new Date(todayStart);
  if (!successDays.has(dateKey(streakCursor))) streakCursor = addDays(streakCursor, -1);
  let currentStreak = 0;
  while (successDays.has(dateKey(streakCursor))) {
    currentStreak += 1;
    streakCursor = addDays(streakCursor, -1);
  }
  let longestStreak = 0;
  let run = 0;
  let previous: number | null = null;
  for (const key of [...successDays].sort()) {
    const stamp = new Date(`${key}T00:00:00`).getTime();
    run = previous !== null && stamp - previous === 86_400_000 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    previous = stamp;
  }
  const busiest = daily.reduce<UsageDay | null>((best, day) => (!best || day.runs > best.runs ? day : best), null);
  const last14 = Array.from({ length: 14 }, (_, index) => {
    const date = addDays(todayStart, index - 13);
    const key = dateKey(date);
    return { key, date, day: byDate.get(key) };
  });
  const maxRuns = Math.max(1, ...last14.map((item) => item.day?.runs ?? 0));

  return (
    <div className="usage-rings">
      <div className="usage-rings-main">
        <div className="usage-rings-head">
          <span>每日运行</span>
          <span>每格一天 · 最近 12 周</span>
        </div>
        <div
          className="usage-rings-grid"
          role="img"
          aria-label={`最近 12 周运行热力图，${activeDays} 个活跃日`}
        >
          {cells.map((cell) => (
            <span
              key={cell.key}
              className={`usage-ring-cell level-${ringLevel(cell.runs)}`}
              title={`${cell.key} · ${cell.runs} 轮运行${cell.day?.totalTokens ? ` · ${cell.day.totalTokens.toLocaleString('en-US')} token` : ''}`}
            />
          ))}
        </div>
        <div className="usage-rings-legend" aria-hidden="true">
          <span>少</span>
          {[0, 1, 2, 3, 4].map((level) => <i key={level} className={`usage-ring-cell level-${level}`} />)}
          <span>多</span>
        </div>
        <div className="usage-rings-bars" role="img" aria-label="最近 14 天运行趋势">
          {last14.map((item) => {
            const runs = item.day?.runs ?? 0;
            return (
              <div
                key={item.key}
                className="usage-ring-bar"
                title={`${item.key} · ${runs} 轮运行${item.day ? ` · ${formatDuration(item.day.durationMs)}` : ''}`}
              >
                <span className="usage-ring-bar-track"><i style={{ height: `${runs ? Math.max(7, (runs / maxRuns) * 100) : 0}%` }} /></span>
                <small>{item.date.getDate()}</small>
              </div>
            );
          })}
        </div>
      </div>
      <div className="usage-rings-side">
        <div className="usage-ring-stats">
          <div><strong>{currentStreak}</strong><span>连续交付天数</span></div>
          <div><strong>{longestStreak}</strong><span>最长连续天数</span></div>
          <div><strong>{activeDays}</strong><span>活跃日</span></div>
          <div><strong>{busiest?.runs ?? 0}</strong><span>单日最多运行</span></div>
        </div>
        <p className="usage-rings-caption">
          {busiest
            ? `最忙的一天是 ${busiest.date}：${busiest.runs} 轮运行，${formatDuration(busiest.durationMs)}，${busiest.succeeded} 轮成功交付。`
            : '当前范围内还没有运行记录。第一圈年轮，会从第一项任务开工那天开始。'}
        </p>
        <p className="usage-rings-caption">按日汇总来自当前筛选范围；回到「全部」可以看到整片林地的年轮。</p>
      </div>
    </div>
  );
}
