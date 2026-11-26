import { useEffect, useMemo, useState } from 'react'
import {
  Bell, BellOff, AlertTriangle, Activity, ShieldCheck, Settings2,
  Plus, Trash2, Check, Eye, Inbox, RefreshCw, X, ChevronRight,
} from 'lucide-react'
import {
  loadAlertRules, saveAlertRule, deleteAlertRule,
  loadAlertEvents, markAlertEvent, markAllAlertEventsRead, insertAlertEvents,
  loadProductos, loadMarginSnapshots,
} from '../lib/db.js'
import { evaluateRules, groupSnapshotsByProducto, RULE_TYPES, SEVERITY_LABEL } from '../lib/alerts.js'
import { useToast } from '../contexts/ToastContext.jsx'
import { SkeletonBlock } from './Skeleton.jsx'

const SEVERITY_TOKEN = {
  info:     { color: 'var(--ink-mute)',       bg: 'var(--bg-alt)',           Icon: Activity      },
  warning:  { color: 'var(--margin-warning)', bg: 'var(--margin-warning-bg)', Icon: AlertTriangle },
  critical: { color: 'var(--margin-critical)',bg: 'var(--margin-critical-bg)',Icon: AlertTriangle },
}

function relativeTime(iso) {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  const diff = Date.now() - t
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'hace segundos'
  if (mins < 60) return `hace ${mins} min`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `hace ${hrs} h`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `hace ${days} d`
  return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: 'short' })
}

function todayISO() {
  return new Date().toISOString().slice(0, 10)
}

export default function AlertasPanel({ onNavigate }) {
  const showToast = useToast()
  const [tab, setTab] = useState('inbox')
  const [loading, setLoading] = useState(true)
  const [events, setEvents] = useState([])
  const [rules, setRules]   = useState([])
  const [productos, setProductos] = useState([])
  const [snapshots, setSnapshots] = useState([])
  const [evaluating, setEvaluating] = useState(false)

  const reload = async () => {
    setLoading(true)
    try {
      const [ev, rl, pr, sn] = await Promise.all([
        loadAlertEvents({ limit: 100 }),
        loadAlertRules(),
        loadProductos(),
        loadMarginSnapshots({ days: 90 }),
      ])
      setEvents(ev)
      setRules(rl)
      setProductos(pr)
      setSnapshots(sn)
    } catch (err) {
      showToast(`Error cargando alertas: ${err.message}`, 'error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { reload() }, []) // eslint-disable-line

  const unreadCount = events.filter(e => e.status === 'unread').length

  const snapsByProd = useMemo(() => groupSnapshotsByProducto(snapshots), [snapshots])

  const handleEvaluate = async () => {
    setEvaluating(true)
    try {
      const existingToday = events.filter(e => (e.created_at || '').slice(0, 10) === todayISO())
      const newEvents = evaluateRules({
        rules, productos,
        snapshotsByProducto: snapsByProd,
        existingEventsToday: existingToday,
      })
      if (newEvents.length === 0) {
        showToast('Sin nuevas alertas — todo en orden ✓', 'success')
      } else {
        const n = await insertAlertEvents(newEvents)
        showToast(`${n} alerta${n !== 1 ? 's' : ''} generada${n !== 1 ? 's' : ''}`, 'success')
        window.dispatchEvent(new Event('suki-alerts-changed'))
      }
      await reload()
    } catch (err) {
      showToast(`Error evaluando reglas: ${err.message}`, 'error')
    } finally {
      setEvaluating(false)
    }
  }

  const handleMarkRead = async (id) => {
    try {
      await markAlertEvent(id, 'read')
      setEvents(es => es.map(e => e.id === id ? { ...e, status: 'read' } : e))
      window.dispatchEvent(new Event('suki-alerts-changed'))
    } catch (err) { showToast(`Error: ${err.message}`, 'error') }
  }

  const handleDismiss = async (id) => {
    try {
      await markAlertEvent(id, 'dismissed')
      setEvents(es => es.filter(e => e.id !== id))
      window.dispatchEvent(new Event('suki-alerts-changed'))
    } catch (err) { showToast(`Error: ${err.message}`, 'error') }
  }

  const handleMarkAllRead = async () => {
    try {
      const n = await markAllAlertEventsRead()
      if (n > 0) {
        setEvents(es => es.map(e => e.status === 'unread' ? { ...e, status: 'read' } : e))
        showToast(`${n} alertas marcadas como leídas`, 'success')
        window.dispatchEvent(new Event('suki-alerts-changed'))
      }
    } catch (err) { showToast(`Error: ${err.message}`, 'error') }
  }

  return (
    <div style={{ maxWidth: 960 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Alertas de margen</h1>
          <p className="page-subtitle">
            Reglas configurables · Notificaciones in-app cuando algo se sale de su carril
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            className="btn-sm"
            onClick={handleEvaluate}
            disabled={evaluating || loading}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <RefreshCw size={13} className={evaluating ? 'suki-spin' : ''} />
            {evaluating ? 'Evaluando…' : 'Evaluar reglas'}
          </button>
        </div>
      </div>

      <div style={{
        display: 'inline-flex', padding: 4, gap: 4,
        background: 'var(--bg-alt)', borderRadius: 10, marginBottom: 20,
      }}>
        <TabBtn active={tab === 'inbox'} onClick={() => setTab('inbox')}>
          <Inbox size={14} /> Notificaciones
          {unreadCount > 0 && <span className="alertas-tab-badge">{unreadCount}</span>}
        </TabBtn>
        <TabBtn active={tab === 'rules'} onClick={() => setTab('rules')}>
          <Settings2 size={14} /> Reglas
          <span style={{ fontSize: 11, color: 'var(--ink-mute)', fontWeight: 600 }}>
            ({rules.length})
          </span>
        </TabBtn>
      </div>

      {loading && <SkeletonBlock lines={6} />}

      {!loading && tab === 'inbox' && (
        <InboxTab
          events={events}
          productos={productos}
          unreadCount={unreadCount}
          onMarkRead={handleMarkRead}
          onDismiss={handleDismiss}
          onMarkAllRead={handleMarkAllRead}
          onNavigate={onNavigate}
        />
      )}

      {!loading && tab === 'rules' && (
        <RulesTab
          rules={rules}
          onReload={reload}
        />
      )}
    </div>
  )
}

function TabBtn({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '7px 14px',
        background: active ? 'var(--bg-card)' : 'transparent',
        color: active ? 'var(--ink)' : 'var(--ink-mute)',
        border: active ? '1px solid var(--line)' : '1px solid transparent',
        borderRadius: 7,
        fontSize: 13, fontWeight: 700,
        cursor: 'pointer',
        boxShadow: active ? '0 1px 2px rgba(0,0,0,0.05)' : 'none',
        transition: 'all 140ms ease',
      }}
    >
      {children}
    </button>
  )
}

function InboxTab({ events, productos, unreadCount, onMarkRead, onDismiss, onMarkAllRead, onNavigate }) {
  if (events.length === 0) {
    return (
      <div className="card">
        <div className="card-body">
          <div className="empty-state">
            <div className="empty-state-icon" style={{ color: 'var(--margin-healthy)' }}>
              <ShieldCheck size={40} strokeWidth={1.6} />
            </div>
            <div className="empty-state-title">Todo en orden</div>
            <div className="empty-state-text">
              No hay alertas activas. Configurá reglas en la pestaña "Reglas" y ejecutá la evaluación para empezar a monitorear.
            </div>
          </div>
        </div>
      </div>
    )
  }

  const grouped = { critical: [], warning: [], info: [] }
  for (const e of events) {
    (grouped[e.severity] || grouped.info).push(e)
  }
  const sections = [
    { key: 'critical', label: 'Críticas' },
    { key: 'warning',  label: 'Atención' },
    { key: 'info',     label: 'Info' },
  ].filter(s => grouped[s.key].length > 0)

  return (
    <>
      {unreadCount > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontSize: 13, color: 'var(--ink-mute)' }}>
            <strong style={{ color: 'var(--ink)' }}>{unreadCount}</strong> sin leer
          </span>
          <button className="btn-sm" onClick={onMarkAllRead} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Check size={13} /> Marcar todas como leídas
          </button>
        </div>
      )}

      {sections.map(sec => (
        <div key={sec.key} style={{ marginBottom: 16 }}>
          <div style={{
            fontSize: 11, fontWeight: 800, textTransform: 'uppercase',
            letterSpacing: '0.08em', color: SEVERITY_TOKEN[sec.key].color,
            marginBottom: 8, display: 'inline-flex', alignItems: 'center', gap: 6,
          }}>
            {sec.label} · {grouped[sec.key].length}
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {grouped[sec.key].map(e => (
              <AlertRow
                key={e.id}
                event={e}
                producto={productos.find(p => String(p.id) === String(e.producto_id))}
                onMarkRead={onMarkRead}
                onDismiss={onDismiss}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

function AlertRow({ event, producto, onMarkRead, onDismiss, onNavigate }) {
  const tok = SEVERITY_TOKEN[event.severity] || SEVERITY_TOKEN.info
  const SeverityIcon = tok.Icon
  const unread = event.status === 'unread'
  return (
    <div
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 12,
        padding: '12px 14px',
        background: 'var(--bg-card)',
        border: `1px solid var(--line)`,
        borderLeft: `3px solid ${tok.color}`,
        borderRadius: 8,
        opacity: unread ? 1 : 0.78,
      }}
    >
      <div style={{
        width: 28, height: 28, borderRadius: 8,
        background: tok.bg, color: tok.color,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        <SeverityIcon size={15} strokeWidth={2.2} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
            {event.title}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-mute)', whiteSpace: 'nowrap' }}>
            {relativeTime(event.created_at)}
          </div>
        </div>
        {event.body && (
          <div style={{ fontSize: 12.5, color: 'var(--ink-mute)', marginTop: 4, lineHeight: 1.45 }}>
            {event.body}
          </div>
        )}
        <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{
            fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
            letterSpacing: '0.06em',
            padding: '2px 7px', borderRadius: 99,
            background: tok.bg, color: tok.color,
          }}>
            {SEVERITY_LABEL[event.severity] || event.severity}
          </span>
          {producto && (
            <button
              onClick={() => onNavigate?.('catalogo')}
              style={{
                fontSize: 11, fontWeight: 600,
                color: 'var(--accent)', background: 'transparent',
                border: 'none', cursor: 'pointer', padding: '2px 0',
                display: 'inline-flex', alignItems: 'center', gap: 3,
              }}
            >
              Ver producto <ChevronRight size={11} />
            </button>
          )}
          <span style={{ flex: 1 }} />
          {unread && (
            <button
              onClick={() => onMarkRead(event.id)}
              title="Marcar como leída"
              style={{
                background: 'transparent', border: '1px solid var(--line)',
                color: 'var(--ink-mute)', cursor: 'pointer',
                padding: '3px 7px', borderRadius: 6, fontSize: 11,
                display: 'inline-flex', alignItems: 'center', gap: 3,
              }}
            >
              <Eye size={11} />
            </button>
          )}
          <button
            onClick={() => onDismiss(event.id)}
            title="Descartar"
            style={{
              background: 'transparent', border: '1px solid var(--line)',
              color: 'var(--ink-mute)', cursor: 'pointer',
              padding: '3px 7px', borderRadius: 6, fontSize: 11,
              display: 'inline-flex', alignItems: 'center', gap: 3,
            }}
          >
            <X size={11} />
          </button>
        </div>
      </div>
    </div>
  )
}

function RulesTab({ rules, onReload }) {
  const showToast = useToast()
  const [draft, setDraft] = useState(null)

  const handleAdd = () => {
    const def = RULE_TYPES[0]
    setDraft({
      type: def.id,
      scope: 'org',
      threshold: def.defaultThreshold,
      windowDays: def.defaultWindow || 1,
      enabled: true,
      channels: ['inapp'],
    })
  }

  const handleSave = async () => {
    if (!draft) return
    try {
      await saveAlertRule(draft)
      showToast(draft.id ? 'Regla actualizada' : 'Regla creada', 'success')
      setDraft(null)
      onReload()
    } catch (err) {
      showToast(`Error: ${err.message}`, 'error')
    }
  }

  const handleDelete = async (id) => {
    if (!confirm('¿Eliminar esta regla? No se podrá recuperar.')) return
    try {
      await deleteAlertRule(id)
      showToast('Regla eliminada', 'success')
      onReload()
    } catch (err) {
      showToast(`Error: ${err.message}`, 'error')
    }
  }

  const handleToggle = async (rule) => {
    try {
      await saveAlertRule({
        id: rule.id, type: rule.type, scope: rule.scope,
        threshold: rule.threshold, windowDays: rule.window_days,
        enabled: !rule.enabled, channels: rule.channels,
      })
      onReload()
    } catch (err) {
      showToast(`Error: ${err.message}`, 'error')
    }
  }

  return (
    <>
      <div style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: 'var(--ink-mute)' }}>
          Las reglas se evalúan cuando hacés clic en "Evaluar reglas". Próximamente: ejecución diaria automática.
        </span>
        {!draft && (
          <button className="btn-sm primary" onClick={handleAdd} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Plus size={14} /> Nueva regla
          </button>
        )}
      </div>

      {draft && (
        <RuleEditor
          rule={draft}
          onChange={setDraft}
          onSave={handleSave}
          onCancel={() => setDraft(null)}
        />
      )}

      {rules.length === 0 && !draft && (
        <div className="card">
          <div className="card-body">
            <div className="empty-state">
              <div className="empty-state-icon" style={{ color: 'var(--ink-mute)' }}>
                <BellOff size={40} strokeWidth={1.6} />
              </div>
              <div className="empty-state-title">Sin reglas configuradas</div>
              <div className="empty-state-text">
                Creá tu primera regla para que Suki vigile cambios de margen, costo o publicidad.
              </div>
              <button className="btn-sm primary" style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={handleAdd}>
                <Plus size={13} /> Crear regla
              </button>
            </div>
          </div>
        </div>
      )}

      {rules.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          {rules.map(r => {
            const meta = RULE_TYPES.find(x => x.id === r.type)
            return (
              <div key={r.id} style={{
                display: 'flex', alignItems: 'center', gap: 12,
                padding: '12px 14px',
                background: 'var(--bg-card)',
                border: '1px solid var(--line)',
                borderRadius: 8,
                opacity: r.enabled ? 1 : 0.6,
              }}>
                <button
                  onClick={() => handleToggle(r)}
                  title={r.enabled ? 'Desactivar' : 'Activar'}
                  style={{
                    width: 36, height: 20, borderRadius: 10,
                    background: r.enabled ? 'var(--accent)' : 'var(--ink-mute)',
                    border: 'none', cursor: 'pointer',
                    position: 'relative',
                    transition: 'background 160ms ease',
                  }}
                >
                  <span style={{
                    position: 'absolute', top: 2, left: r.enabled ? 18 : 2,
                    width: 16, height: 16, borderRadius: 99,
                    background: '#fff',
                    transition: 'left 160ms ease',
                  }} />
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
                    {meta?.label || r.type}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-mute)', marginTop: 2 }}>
                    Umbral: <strong className="kpi-num" style={{ color: 'var(--ink)' }}>{r.threshold}{meta?.unit}</strong>
                    {r.window_days > 1 && <> · Ventana: <strong className="kpi-num" style={{ color: 'var(--ink)' }}>{r.window_days}d</strong></>}
                    {r.scope !== 'org' && <> · Producto: <code style={{ fontSize: 11 }}>{r.scope}</code></>}
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(r.id)}
                  title="Eliminar"
                  style={{
                    background: 'transparent', border: '1px solid var(--line)',
                    color: 'var(--margin-critical)', cursor: 'pointer',
                    padding: '5px 9px', borderRadius: 6, fontSize: 12,
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

function RuleEditor({ rule, onChange, onSave, onCancel }) {
  const meta = RULE_TYPES.find(t => t.id === rule.type) || RULE_TYPES[0]
  const setField = (k, v) => onChange({ ...rule, [k]: v })

  return (
    <div className="card" style={{ marginBottom: 16, padding: 16, border: '2px solid var(--accent)' }}>
      <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--accent)', marginBottom: 12 }}>
        {rule.id ? 'Editar regla' : 'Nueva regla'}
      </div>

      <div style={{ display: 'grid', gap: 12 }}>
        <div>
          <label className="form-label">Tipo de alerta</label>
          <select
            className="form-input"
            value={rule.type}
            onChange={e => {
              const t = RULE_TYPES.find(x => x.id === e.target.value)
              onChange({
                ...rule,
                type: e.target.value,
                threshold: t?.defaultThreshold ?? rule.threshold,
                windowDays: t?.defaultWindow ?? rule.windowDays,
              })
            }}
          >
            {RULE_TYPES.map(t => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
          <p className="form-hint">{meta.hint}</p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <label className="form-label">Umbral ({meta.unit})</label>
            <input
              className="form-input mono"
              type="number"
              step="0.1"
              value={rule.threshold}
              onChange={e => setField('threshold', parseFloat(e.target.value) || 0)}
            />
          </div>
          {meta.defaultWindow !== undefined && (
            <div>
              <label className="form-label">Ventana (días)</label>
              <input
                className="form-input mono"
                type="number"
                min="1"
                value={rule.windowDays}
                onChange={e => setField('windowDays', parseInt(e.target.value) || 1)}
              />
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <button className="btn-sm" onClick={onCancel}>Cancelar</button>
          <button className="btn-sm primary" onClick={onSave} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Check size={13} /> Guardar regla
          </button>
        </div>
      </div>
    </div>
  )
}
