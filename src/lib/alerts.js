// Client-side alert rule evaluator
// Walks productos + recent snapshots vs configured rules, returns events ready
// to insert via insertAlertEvents. Server-side cron can do the same later.
import { computeProductoMargin, fmtPct, fmtARS } from './margin.js'

export const RULE_TYPES = [
  { id: 'margin_below_pct', label: 'Margen absoluto bajo',     hint: 'Avisa cuando el margen % de un producto cae por debajo del umbral.', unit: '%',   defaultThreshold: 10 },
  { id: 'margin_drop_abs',  label: 'Caída brusca de margen',   hint: 'Avisa cuando el margen cae N puntos porcentuales vs días anteriores.', unit: 'pts', defaultThreshold: 5, defaultWindow: 7 },
  { id: 'cost_up_pct',      label: 'Costo unitario subió',     hint: 'Avisa cuando el costo unit. crece X% en la ventana configurada.',     unit: '%',   defaultThreshold: 8, defaultWindow: 30 },
]

export const SEVERITY_LABEL = {
  info: 'Info',
  warning: 'Atención',
  critical: 'Crítico',
}

function scopeMatchesProduct(scope, productoId) {
  if (!scope || scope === 'org') return true
  if (scope.startsWith('product:')) return String(scope.slice(8)) === String(productoId)
  return false
}

function severityFor(type, threshold, observed) {
  if (type === 'margin_below_pct') {
    if (observed < 0) return 'critical'
    if (observed < threshold - 5) return 'critical'
    return 'warning'
  }
  if (type === 'margin_drop_abs') {
    return Math.abs(observed) >= threshold * 2 ? 'critical' : 'warning'
  }
  if (type === 'cost_up_pct') {
    return observed >= threshold * 2 ? 'critical' : 'warning'
  }
  return 'info'
}

// Look up the snapshot N days back (closest available, falls back to oldest).
function snapshotNDaysAgo(snaps, days) {
  if (!snaps?.length) return null
  const target = Date.now() - days * 86_400_000
  let best = null
  let bestDiff = Infinity
  for (const s of snaps) {
    const t = new Date(s.captured_at || s.captured_date).getTime()
    const diff = Math.abs(t - target)
    if (diff < bestDiff) { best = s; bestDiff = diff }
  }
  return best
}

// Returns events to insert. Does NOT dedupe vs existing events — the panel
// should pass `existingEventsToday` so we don't spam.
export function evaluateRules({ rules, productos, snapshotsByProducto, existingEventsToday = [] }) {
  const events = []
  const todayKeys = new Set(
    existingEventsToday.map(e => `${e.rule_id}|${e.producto_id}|${e.type}`)
  )

  for (const rule of rules) {
    if (!rule.enabled) continue
    const t  = rule.type
    const th = Number(rule.threshold)
    if (!th && th !== 0) continue

    for (const p of productos) {
      if (!scopeMatchesProduct(rule.scope, p.id)) continue
      const m = computeProductoMargin(p)
      if (!m) continue

      const key = `${rule.id}|${p.id}|${t}`
      if (todayKeys.has(key)) continue

      if (t === 'margin_below_pct') {
        if (m.margenPct < th) {
          events.push({
            ruleId: rule.id,
            productoId: p.id,
            type: t,
            severity: severityFor(t, th, m.margenPct),
            title: `${p.nombre || `Producto #${p.id}`}: margen ${fmtPct(m.margenPct, 1)}`,
            body: `El margen está por debajo del umbral de ${fmtPct(th, 1)}. Considerá ajustar el precio o renegociar costo.`,
            payload: { margenPct: m.margenPct, threshold: th, precio: m.precio, costo: m.costo },
          })
        }
      }

      else if (t === 'margin_drop_abs') {
        const snaps = snapshotsByProducto[p.id] || []
        const past  = snapshotNDaysAgo(snaps, rule.window_days || 7)
        if (!past || past.margen_pct == null) continue
        const drop = Number(past.margen_pct) - m.margenPct
        if (drop >= th) {
          events.push({
            ruleId: rule.id,
            productoId: p.id,
            type: t,
            severity: severityFor(t, th, drop),
            title: `${p.nombre || `Producto #${p.id}`}: margen cayó ${drop.toFixed(1)} pts`,
            body: `Hace ${rule.window_days}d el margen era ${fmtPct(past.margen_pct, 1)} y ahora es ${fmtPct(m.margenPct, 1)}.`,
            payload: { dropPts: drop, threshold: th, prevPct: past.margen_pct, currentPct: m.margenPct, windowDays: rule.window_days },
          })
        }
      }

      else if (t === 'cost_up_pct') {
        const snaps = snapshotsByProducto[p.id] || []
        const past  = snapshotNDaysAgo(snaps, rule.window_days || 30)
        if (!past || !past.costo_unit_ars) continue
        const prev = Number(past.costo_unit_ars)
        const inc  = prev > 0 ? ((m.costo - prev) / prev) * 100 : 0
        if (inc >= th) {
          events.push({
            ruleId: rule.id,
            productoId: p.id,
            type: t,
            severity: severityFor(t, th, inc),
            title: `${p.nombre || `Producto #${p.id}`}: costo subió ${inc.toFixed(1)}%`,
            body: `Costo previo: ${fmtARS(prev)} → hoy ${fmtARS(m.costo)} en ${rule.window_days}d.`,
            payload: { incPct: inc, threshold: th, prevCosto: prev, currentCosto: m.costo, windowDays: rule.window_days },
          })
        }
      }
    }
  }

  return events
}

export function groupSnapshotsByProducto(snaps) {
  const map = {}
  for (const s of snaps || []) {
    if (!map[s.producto_id]) map[s.producto_id] = []
    map[s.producto_id].push(s)
  }
  return map
}
