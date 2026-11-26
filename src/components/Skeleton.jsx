export function Skeleton({ width = '100%', height = 16, radius = 6, style }) {
  return (
    <span
      className="skeleton"
      style={{
        width, height, borderRadius: radius,
        verticalAlign: 'middle',
        ...style,
      }}
    >
      &nbsp;
    </span>
  )
}

export function SkeletonBlock({ lines = 3, gap = 10 }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap }}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} height={14} width={i === lines - 1 ? '60%' : '100%'} />
      ))}
    </div>
  )
}

export function SkeletonCard({ height = 120 }) {
  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--line)',
      borderRadius: 'var(--radius)',
      padding: 16,
      height,
      display: 'flex', flexDirection: 'column', gap: 12,
    }}>
      <Skeleton width="40%" height={12} />
      <Skeleton width="70%" height={28} />
      <Skeleton width="55%" height={10} />
    </div>
  )
}
