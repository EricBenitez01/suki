import { useAuth } from '../contexts/AuthContext.jsx'

const WA_URL = 'https://wa.me/message/KYRAX_PLACEHOLDER'

export default function PendingActivation() {
  const { signOut, profile } = useAuth()
  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg)', padding: 24,
    }}>
      <div style={{
        maxWidth: 440, width: '100%', background: 'var(--bg-card)',
        border: '1px solid var(--line)', borderRadius: 16,
        padding: '40px 32px', textAlign: 'center',
        boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
      }}>
        <div style={{ fontSize: 48, marginBottom: 16 }}>🎁</div>
        <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8, color: 'var(--ink)' }}>
          Tu cuenta está en revisión
        </h2>
        <p style={{ fontSize: 14, color: 'var(--ink-mute)', lineHeight: 1.6, marginBottom: 24 }}>
          Suki está en beta cerrada. Te activamos la cuenta a la brevedad — sin tarjeta, sin burocracia.
        </p>
        {profile?.nombre && (
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginBottom: 24 }}>
            Hola, {profile.nombre} 👋
          </p>
        )}
        <a
          href={WA_URL}
          target="_blank"
          rel="noreferrer"
          style={{
            display: 'inline-block', background: '#25D366', color: '#fff',
            fontWeight: 700, fontSize: 14, padding: '12px 28px',
            borderRadius: 10, textDecoration: 'none', marginBottom: 12,
          }}
        >
          Avisar por WhatsApp →
        </a>
        <div>
          <button
            onClick={signOut}
            style={{ background: 'none', border: 'none', color: 'var(--ink-mute)', fontSize: 13, cursor: 'pointer', textDecoration: 'underline' }}
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  )
}
