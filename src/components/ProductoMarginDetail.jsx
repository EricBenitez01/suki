import { useEffect, useState, useMemo } from 'react'
import { Layers, Clock, AlertCircle, ArrowDownCircle, RefreshCw } from 'lucide-react'
import { loadMarginSnapshots } from '../lib/db.js'
import {
  computeProductoMargin, marginBucket, MARGIN_COLORS, fmtARS, fmtPct,
} from '../lib/margin.js'
import { SkeletonCard } from './Skeleton.jsx'

// ── Waterfall (custom SVG) ──────────────────────────────────────────────────
function MarginWaterfall({ producto, m }) {
  const items = useMemo(() => {
    if (!m) return []
    const precio = m.precio
    const factor = (pct) => precio * (pct / 100)
    const arr = [
      { label: 'Precio de venta', amount: precio,                     type: 'start'   },
      { label: 'Comisión ML',     amount: -factor(producto.mlPct || 0),    type: 'cost' },
      { label: 'Ads',             amount: -factor(producto.adsPct || 0),   type: 'cost' },
      { label: 'IVA',             amount: -factor(producto.ivaPct || 0),   type: 'cost' },
      { label: 'IIBB',            amount: -factor(producto.iibbPct || 0),  type: 'cost' },
      { label: 'Otros',           amount: -factor(producto.otrosPct || 0), type: 'cost' },
      { label: 'Costo producto',  amount: -m.costo,                          type: 'cost' },
      { label: 'Margen neto',     amount: m.margenArs,                       type: 'end'  },
    ].filter(x => x.type !== 'cost' || x.amount !== 0)
    return arr
  }, [producto, m])

  if (!m) return null

  // Compute layout
  const W = 720
  const H = 320
  const padX = 16
  const padY = 20
  const innerW = W - padX * 2
  const innerH = H - padY * 2 - 60 // reserve bottom for labels

  const maxVal = items[0]?.amount ?? 0
  const minVal = Math.min(0, ...items.map((it, i) => {
    // compute running for end type
    if (it.type === 'end') return it.amount
    let run = 0
    for (let j = 0; j <= i; j++) run += items[j].amount
    return run
  }))
  const range = Math.max(maxVal - minVal, 1)
  const yScale = (v) => padY + (1 - (v - minVal) / range) * innerH
  const colW = innerW / items.length

  let running = 0
  const bars = items.map((it, i) => {
    const isEnd = it.type === 'end'
    const y0 = isEnd ? yScale(0)       : yScale(running)
    running = isEnd ? it.amount        : running + it.amount
    const y1 = isEnd ? yScale(it.amount) : yScale(running)
    const top = Math.min(y0, y1)
    const h = Math.max(2, Math.abs(y1 - y0))
    const x = padX + i * colW + colW * 0.18
    const w = colW * 0.64
    const isStart = it.type === 'start'
    const isPositive = it.amount >= 0
    const bucket = isEnd ? marginBucket(m.margenPct) : (isPositive ? 'healthy' : 'critical')
    const color = isStart
      ? 'var(--accent)'
      : (isEnd ? MARGIN_COLORS[bucket].stroke : 'var(--margin-critical)')
    return { it, i, x, y: top, w, h, color, midY: (y0 + y1) / 2, isEnd, isStart }
  })

  // Connector lines (dotted) between bars
  const connectors = []
  let runningC = 0
  for (let i = 0; i < items.length - 1; i++) {
    const isEnd = items[i].type === 'end'
    const yTop = isEnd ? yScale(items[i].amount) : (
      runningC = (items[i].type === 'start' ? items[i].amount : runningC + items[i].amount),
      yScale(runningC)
    )
    const x1 = padX + i * colW + colW * 0.82
    const x2 = padX + (i + 1) * colW + colW * 0.18
    connectors.push({ x1, x2, y: yTop })
  }

  return (
    <div style={{ overflowX: 'auto', marginTop: 8 }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ minWidth: W }}>
        {/* baseline */}
        <line x1={padX} y1={yScale(0)} x2={W - padX} y2={yScale(0)}
          stroke="var(--line)" strokeWidth={1} />
        {/* connectors */}
        {connectors.map((c, i) => (
          <line key={`c${i}`} x1={c.x1} y1={c.y} x2={c.x2} y2={c.y}
            stroke="var(--ink-mute)" strokeWidth={1} strokeDasharray="2 3" opacity={0.5} />
        ))}
        {/* bars */}
        {bars.map(b => (
          <g key={b.i}>
            <rect
              x={b.x} y={b.y} width={b.w} height={b.h}
              fill={b.color} rx={4} ry={4}
              opacity={b.isStart || b.isEnd ? 0.95 : 0.78}
            />
            {/* amount label inside / above bar */}
            <text
              x={b.x + b.w / 2}
              y={b.y - 6}
              textAnchor="middle"
              fontSize={11} fontWeight={700}
              fill={b.color}
              fontFamily="var(--font-num)"
            >
              {b.it.amount >= 0 ? '+' : ''}{Math.round(b.it.amount).toLocaleString('es-AR')}
            </text>
            {/* x label */}
            <text
              x={padX + b.i * colW + colW / 2}
              y={H - 28}
              textAnchor="middle"
              fontSize={10} fontWeight={600}
              fill="var(--ink-mute)"
            >
              {b.it.label}
            </text>
            {b.isEnd && (
              <text
                x={padX + b.i * colW + colW / 2}
                y={H - 12}
                textAnchor="middle"
                fontSize={11} fontWeight={800}
                fill={b.color}
                fontFamily="var(--font-num)"
              >
                {fmtPct(m.margenPct)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  )
}

// ── Timeline (snapshot history with annotations) ────────────────────────────
function MarginTimeline({ snapshots }) {
  if (!snapshots?.length) return null

  // Detect significant changes (price or cost changed > 0.5% from prev)
  const events = []
  for (let i = 1; i < snapshots.length; i++) {
    const prev = snapshots[i - 1]
    const cur  = snapshots[i]
    const priceDelta = (cur.precio_ars - prev.precio_ars) / prev.precio_ars
    const costDelta  = (cur.costo_unit_ars - prev.costo_unit_ars) / prev.costo_unit_ars
    const margenDelta = cur.margen_pct - prev.margen_pct
    if (Math.abs(priceDelta) > 0.005) {
      events.push({ date: cur.captured_date, type: 'price', delta: priceDelta, margenDelta })
    } else if (Math.abs(costDelta) > 0.005) {
      events.push({ date: cur.captured_date, type: 'cost', delta: costDelta, margenDelta })
    } else if (Math.abs(margenDelta) > 1) {
      events.push({ date: cur.captured_date, type: 'margin', delta: margenDelta / 100, margenDelta })
    }
  }

  const W = 720
  const H = 180
  const padX = 36
  const padY = 24
  const innerW = W - padX * 2
  const innerH = H - padY * 2

  const xs = snapshots.map(s => new Date(s.captured_date).getTime())
  const t0 = Math.min(...xs)
  const t1 = Math.max(...xs)
  const tRange = Math.max(t1 - t0, 1)
  const margPts = snapshots.map(s => s.margen_pct).filter(v => v != null)
  const yMin = Math.min(...margPts, 0)
  const yMax = Math.max(...margPts, yMin + 5)
  const yRange = Math.max(yMax - yMin, 1)
  const sx = (t) => padX + ((t - t0) / tRange) * innerW
  const sy = (v) => padY + (1 - (v - yMin) / yRange) * innerH

  const pathD = snapshots
    .filter(s => s.margen_pct != null)
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${sx(new Date(s.captured_date).getTime())} ${sy(s.margen_pct)}`)
    .join(' ')

  return (
    <div style={{ marginTop: 8, overflowX: 'auto' }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ minWidth: W }}>
        {/* axis */}
        <line x1={padX} y1={H - padY} x2={W - padX} y2={H - padY}
          stroke="var(--line)" strokeWidth={1} />
        <line x1={padX} y1={padY} x2={padX} y2={H - padY}
          stroke="var(--line)" strokeWidth={1} />
        {/* y labels */}
        <text x={padX - 6} y={sy(yMax) + 4} textAnchor="end" fontSize={10} fill="var(--ink-mute)"
          fontFamily="var(--font-num)">{yMax.toFixed(0)}%</text>
        <text x={padX - 6} y={sy(yMin) + 4} textAnchor="end" fontSize={10} fill="var(--ink-mute)"
          fontFamily="var(--font-num)">{yMin.toFixed(0)}%</text>
        {/* line */}
        <path d={pathD} fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        {/* points */}
        {snapshots.filter(s => s.margen_pct != null).map(s => {
          const t = new Date(s.captured_date).getTime()
          return <circle key={s.id} cx={sx(t)} cy={sy(s.margen_pct)} r={2.5} fill="var(--accent)" />
        })}
        {/* annotations */}
        {events.map((e, i) => {
          const t = new Date(e.date).getTime()
          const cx = sx(t)
          const snap = snapshots.find(s => s.captured_date === e.date)
          const cy = snap?.margen_pct != null ? sy(snap.margen_pct) : padY + 10
          const isBad = e.margenDelta < 0
          const color = isBad ? 'var(--margin-critical)' : 'var(--margin-healthy)'
          return (
            <g key={i}>
              <line x1={cx} y1={cy + 6} x2={cx} y2={cy + 22}
                stroke={color} strokeWidth={1} strokeDasharray="2 2" />
              <circle cx={cx} cy={cy + 28} r={6} fill={color} />
              <text x={cx} y={cy + 31} textAnchor="middle" fontSize={9} fontWeight={800} fill="#fff">
                {e.type === 'price' ? 'P' : e.type === 'cost' ? 'C' : 'M'}
              </text>
            </g>
          )
        })}
      </svg>
      {events.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          {events.slice(-5).map((e, i) => (
            <div key={i} style={{
              fontSize: 11, padding: '4px 8px',
              background: 'var(--bg-soft)', border: '1px solid var(--line)',
              borderRadius: 99, color: 'var(--ink-soft)',
              display: 'inline-flex', alignItems: 'center', gap: 4,
            }}>
              <span style={{ fontWeight: 700 }}>{e.date}</span>
              <span>·</span>
              <span>{e.type === 'price' ? 'Precio' : e.type === 'cost' ? 'Costo' : 'Margen'}</span>
              <span style={{ color: e.delta >= 0 ? 'var(--margin-healthy)' : 'var(--margin-critical)', fontWeight: 700 }}
                className="kpi-num">
                {e.delta >= 0 ? '+' : ''}{(e.delta * 100).toFixed(1)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Main panel ──────────────────────────────────────────────────────────────
export default function ProductoMarginDetail({ producto }) {
  const [snapshots, setSnapshots] = useState([])
  const [loading, setLoading]     = useState(true)

  useEffect(() => {
    if (!producto?.id) return
    setLoading(true)
    loadMarginSnapshots({ days: 90, productoId: producto.id })
      .then(setSnapshots)
      .finally(() => setLoading(false))
  }, [producto?.id])

  const m = useMemo(() => computeProductoMargin(producto), [producto])

  if (!m) {
    return (
      <div className="card producto-section" style={{ marginTop: 16 }}>
        <div className="card-header">Desglose de margen</div>
        <div className="card-body" style={{ display: 'flex', gap: 10, alignItems: 'center', color: 'var(--ink-mute)', fontSize: 13 }}>
          <AlertCircle size={16} strokeWidth={2} />
          Cargá precio actual y costo unitario para ver el waterfall y el timeline de margen.
        </div>
      </div>
    )
  }

  const bucket = marginBucket(m.margenPct)
  const c = MARGIN_COLORS[bucket]

  return (
    <div className="card producto-section" style={{ marginTop: 16 }}>
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Layers size={15} strokeWidth={2.2} style={{ color: 'var(--accent)' }} />
          Desglose de margen
        </span>
        <span style={{
          fontSize: 11, fontWeight: 700, color: c.stroke, background: c.bg,
          padding: '3px 10px', borderRadius: 99,
          textTransform: 'uppercase', letterSpacing: '0.06em',
        }}>
          Margen neto · <span className="kpi-num">{fmtPct(m.margenPct)}</span> · <span className="kpi-num">${fmtARS(m.margenArs)}</span>
        </span>
      </div>
      <div className="card-body">
        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-mute)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
          <ArrowDownCircle size={12} strokeWidth={2.2} /> ¿A dónde va cada peso del precio?
        </div>
        <MarginWaterfall producto={producto} m={m} />

        <div style={{ marginTop: 24, fontSize: 11, fontWeight: 700, color: 'var(--ink-mute)', textTransform: 'uppercase', letterSpacing: '0.08em', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Clock size={12} strokeWidth={2.2} /> Historial de margen
          </span>
          {snapshots.length > 0 && (
            <span style={{ textTransform: 'none', letterSpacing: 0, color: 'var(--ink-mute)' }} className="kpi-num">
              {snapshots.length} snapshot{snapshots.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
        {loading ? (
          <div style={{ marginTop: 8 }}><SkeletonCard height={120} /></div>
        ) : snapshots.length >= 2 ? (
          <MarginTimeline snapshots={snapshots} />
        ) : (
          <div style={{
            marginTop: 8, padding: 16,
            border: '1px dashed var(--line)', borderRadius: 8,
            fontSize: 12, color: 'var(--ink-mute)',
            display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <RefreshCw size={14} strokeWidth={2} />
            Necesitás 2+ snapshots diarios para ver el timeline. Acercate al Centro de Margen y capturá uno.
          </div>
        )}
      </div>
    </div>
  )
}
