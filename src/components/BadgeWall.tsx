import type { BadgeProgress } from '../../shared/badges';

export function BadgeWall({ badges }: { badges: BadgeProgress[] }) {
  return (
    <div className="badge-wall">
      {badges.map((badge) => (
        <div
          key={badge.id}
          className={`badge-card ${badge.earned ? 'is-earned' : ''}`}
          title={badge.earned ? `已获得：${badge.description}` : `进度 ${badge.current.toLocaleString('en-US')} / ${badge.target.toLocaleString('en-US')}`}
        >
          <span className="badge-stamp" aria-hidden="true">{badge.symbol}</span>
          <div className="badge-copy">
            <strong>{badge.title}</strong>
            <small>{badge.description}</small>
            {badge.earned ? (
              <span className="badge-earned-mark">已获得</span>
            ) : (
              <span className="badge-progress" aria-label={`进度 ${badge.percent}%`}>
                <i style={{ width: `${badge.percent}%` }} />
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
