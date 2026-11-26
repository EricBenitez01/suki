// ─── Margin calc utilities ────────────────────────────────────────────────────
// Mirrors the SQL helper snapshot_producto_margin: same formula, JS side.

export function computeProductoMargin(p) {
  const precio = Number(p.precioActual)
  const costo  = Number(p.costoUnitARS)
  if (!precio || !costo) return null
  const ml    = Number(p.mlPct) || 0
  const ads   = Number(p.adsPct) || 0
  const iva   = Number(p.ivaPct) || 0
  const iibb  = Number(p.iibbPct) || 0
  const otros = Number(p.otrosPct) || 0
  const tasas = (ml + ads + iva + iibb + otros) / 100
  const margenArs = precio - costo - precio * tasas
  const margenPct = precio > 0 ? (margenArs / precio) * 100 : null
  return { margenArs, margenPct, precio, costo, tasasPct: tasas * 100 }
}

// Categorize margin pct into semantic buckets — feed color tokens
export function marginBucket(pct) {
  if (pct == null || Number.isNaN(pct)) return 'unknown'
  if (pct < 5)  return 'critical'
  if (pct < 15) return 'warning'
  if (pct < 35) return 'healthy'
  return 'stellar'
}

export const MARGIN_COLORS = {
  critical: { stroke: 'var(--margin-critical)', bg: 'var(--margin-critical-bg)' },
  warning:  { stroke: 'var(--margin-warning)',  bg: 'var(--margin-warning-bg)' },
  healthy:  { stroke: 'var(--margin-healthy)',  bg: 'var(--margin-healthy-bg)' },
  stellar:  { stroke: 'var(--margin-stellar)',  bg: 'var(--margin-stellar-bg)' },
  unknown:  { stroke: 'var(--ink-mute)',        bg: 'var(--bg-alt)' },
}

// Org-level KPI from a productos array. Weighs by current price (proxy for revenue).
export function computeOrgMarginKPI(productos) {
  let totalPrecio = 0
  let totalMargen = 0
  let withMargin = 0
  let criticos = 0
  for (const p of productos) {
    const m = computeProductoMargin(p)
    if (!m) continue
    withMargin++
    totalPrecio += m.precio
    totalMargen += m.margenArs
    if (m.margenPct < 5) criticos++
  }
  return {
    totalPrecio,
    totalMargen,
    margenPctPromedio: totalPrecio > 0 ? (totalMargen / totalPrecio) * 100 : null,
    productosConDatos: withMargin,
    productosCriticos: criticos,
  }
}

// Group raw snapshots (rows from margin_snapshots) into org-level daily series.
// Returns [{ date: 'YYYY-MM-DD', margenArs, margenPctPromedio, precioTotal }, ...]
export function snapshotsToOrgDaily(snapshots) {
  if (!snapshots?.length) return []
  const byDate = new Map()
  for (const s of snapshots) {
    const d = s.captured_date
    if (!byDate.has(d)) byDate.set(d, { date: d, precio: 0, margen: 0, n: 0 })
    const b = byDate.get(d)
    b.precio += Number(s.precio_ars) || 0
    b.margen += Number(s.margen_ars) || 0
    b.n++
  }
  return [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(b => ({
      date: b.date,
      margenArs: b.margen,
      precioTotal: b.precio,
      margenPctPromedio: b.precio > 0 ? (b.margen / b.precio) * 100 : null,
    }))
}

// Sparkline — last N daily margenPctPromedio points (handles empty)
export function sparklineFromDaily(daily, days = 30) {
  const tail = daily.slice(-days)
  return tail.map((d, i) => ({ i, v: d.margenPctPromedio ?? 0, date: d.date }))
}

export function fmtARS(n, dec = 0) {
  if (n == null || Number.isNaN(n)) return '—'
  return new Intl.NumberFormat('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(n)
}

export function fmtPct(n, dec = 1) {
  if (n == null || Number.isNaN(n)) return '—'
  return `${n.toFixed(dec)}%`
}
