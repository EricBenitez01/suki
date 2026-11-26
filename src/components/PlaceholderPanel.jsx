import { Construction } from 'lucide-react'

export default function PlaceholderPanel({ Icon, title, subtitle, sprint }) {
  return (
    <div style={{
      maxWidth: 560, margin: '60px auto', width: '100%',
      background: 'var(--bg-card)',
      border: '1px dashed var(--line)',
      borderRadius: 'var(--radius-lg, 16px)',
      padding: '48px 32px', textAlign: 'center',
    }}>
      <div style={{
        width: 64, height: 64, borderRadius: 16,
        background: 'var(--bg-alt)', margin: '0 auto 16px',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: 'var(--ink-mute)',
      }}>
        {Icon ? <Icon size={32} strokeWidth={1.8} /> : <Construction size={32} strokeWidth={1.8} />}
      </div>
      <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--ink)', margin: '0 0 8px' }}>
        {title}
      </h2>
      <p style={{ fontSize: 14, color: 'var(--ink-mute)', margin: '0 0 16px', lineHeight: 1.5 }}>
        {subtitle}
      </p>
      {sprint && (
        <span style={{
          fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
          letterSpacing: '0.08em',
          background: 'var(--warn-bg, #fff8e1)',
          color: 'var(--warn, #b45309)',
          padding: '4px 10px', borderRadius: 99,
          display: 'inline-flex', alignItems: 'center', gap: 6,
        }}>
          <Construction size={11} strokeWidth={2.5} /> {sprint}
        </span>
      )}
    </div>
  )
}
