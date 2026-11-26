import { useEffect, useState, useCallback } from 'react'
import { Menu, Sun, Moon, Bell } from 'lucide-react'
import { loadAlertEvents } from '../lib/db.js'

export default function Header({ isDark, onToggleDark, profile, onSignOut, onToggleNav, view, onChangeView }) {
  const [unread, setUnread] = useState(0)

  const refreshUnread = useCallback(async () => {
    if (!profile) return
    try {
      const events = await loadAlertEvents({ status: 'unread', limit: 99 })
      setUnread(events.length)
    } catch { /* silent */ }
  }, [profile])

  useEffect(() => {
    refreshUnread()
    const onFocus = () => refreshUnread()
    const onBus  = () => refreshUnread()
    window.addEventListener('focus', onFocus)
    window.addEventListener('suki-alerts-changed', onBus)
    const t = setInterval(refreshUnread, 60_000)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('suki-alerts-changed', onBus)
      clearInterval(t)
    }
  }, [refreshUnread])

  return (
    <header className="app-header">
      <div className="header-brand">
        <button className="nav-hamburger" onClick={onToggleNav} aria-label="Menú">
          <Menu size={18} />
        </button>
        <div className="header-logo">K</div>
        <span className="header-wordmark">Kyrax Technology</span>
        <div className="header-sep" />
        <span className="header-app">Suki</span>
      </div>
      <div className="header-right">
        {profile && (
          <button
            className="header-bell"
            onClick={() => onChangeView?.('alertas')}
            aria-label={`Alertas${unread ? ` (${unread} sin leer)` : ''}`}
            title={unread ? `${unread} alerta${unread !== 1 ? 's' : ''} sin leer` : 'Sin alertas nuevas'}
            data-active={view === 'alertas' ? '1' : '0'}
          >
            <Bell size={16} strokeWidth={2} />
            {unread > 0 && (
              <span className="header-bell-badge">{unread > 9 ? '9+' : unread}</span>
            )}
          </button>
        )}
        <button className="dark-toggle" onClick={onToggleDark} title={isDark ? 'Modo claro' : 'Modo oscuro'}>
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        {profile && (
          <div className="header-user">
            <span className="header-user-name">{profile.nombre}</span>
            <span className="header-user-role">{profile.role}</span>
            <button className="btn-sm" style={{ padding: '3px 10px', fontSize: 11 }} onClick={onSignOut} title="Cerrar sesión">
              Salir
            </button>
          </div>
        )}
        <span className="header-version">v0.4.0</span>
      </div>
    </header>
  )
}
