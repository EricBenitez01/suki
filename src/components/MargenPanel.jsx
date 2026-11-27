import { useEffect, useState, useMemo } from 'react'
import {
  TrendingUp, TrendingDown, AlertCircle, RefreshCw, ChevronRight,
  Shield, Flame, Sparkles, Layers,
} from 'lucide-react'
import CountUp from 'react-countup'
import {
  ResponsiveContainer, AreaChart, Area, Tooltip as RTooltip,
  Treemap, XAxis, YAxis, CartesianGrid, ReferenceLine,
} from 'recharts'
import { loadProductos, loadMarginSnapshots, snapshotOrgNow } from '../lib/db.js'
import {
  computeProductoMargin, computeOrgMarginKPI, snapshotsToOrgDaily,
  marginBucket, MARGIN_COLORS, fmtARS, fmtPct,
} from '../lib/margin.js'
import { Skeleton, SkeletonCard } from './Skeleton.jsx'
import InicioPanel from './InicioPanel.jsx'

const ACCENT = '#4601FA'

function MarginGauge({ pct, size = 72 }) {
  const bucket = marginBucket(pct)
  const c = MARGIN_COLORS[bucket]
  const r = size / 2 - 6
  const circ = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(50, pct ?? 0))
  const dash = (clamped / 50) * circ
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size/2} cy={size/2} r={r} stroke="var(--line)" strokeWidth={6} fill="none" />
      <circle
        cx={size/2} cy={size/2} r={r}
        stroke={c.stroke} strokeWidth={6} fill="none"
        strokeDasharray={`${dash} ${circ - dash}`}
        strokeDashoffset={circ / 4}
        strokeLinecap="round"
        transform={`rotate(-90 ${size/2} ${size/2})`}
        style={{ transition: 'stroke-dasharray 600ms ease' }}
      />
    </svg>
  )
}

function MarginPill({ pct }) {
  const bucket = marginBucket(pct)
  const c = MARGIN_COLORS[bucket]
  const label = {
    critical: 'Crítico', warning: 'En riesgo', healthy: 'Sano', stellar: 'Estelar', unknown: '—',
  }[bucket]
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 6,
      fontSize: 11, fontWeight: 700,
      color: c.stroke, background: c.bg,
      padding: '3px 10px', borderRadius: 99,
      textTransform: 'uppercase', letterSpacing: '0.06em',
    }}>
      {bucket === 'stellar' ? <Sparkles size={11} strokeWidth={2.5} /> :
       bucket === 'healthy' ? <Shield   size={11} strokeWidth={2.5} /> :
       bucket === 'warning' ? <AlertCircle size={11} strokeWidth={2.5} /> :
       bucket === 'critical' ? <Flame size={11} strokeWidth={2.5} /> : null}
      {label}
    </span>
  )
}

function HeroKPI({ kpi, daily, loading, onSnapshot, snapshotting }) {
  const sparkline = useMemo(() => {
    if (!daily.length) return []
    return daily.slice(-30).map((d, i) => ({ i, v: d.margenPctPromedio, date: d.date }))
  }, [daily])

  const delta = useMemo(() => {
    if (sparkline.length < 2) return null
    const first = sparkline.find(p => p.v != null)?.v
    const last  = [...sparkline].reverse().find(p => p.v != null)?.v
    if (first == null || last == null) return null
    return last - first
  }, [sparkline])

  const bucket = marginBucket(kpi?.margenPctPromedio)
  const c = MARGIN_COLORS[bucket]

  if (loading) {
    return (
      <div style={cardWrap}>
        <SkeletonCard height={220} />
      </div>
    )
  }

  return (
    <div style={{
      ...cardWrap,
      background: `linear-gradient(135deg, ${c.bg} 0%, var(--bg-card) 60%)`,
      border: `1px solid ${c.stroke}33`,
      boxShadow: 'var(--shadow-glow)',
      position: 'relative', overflow: 'hidden',
    }}>
      <div style={{
        display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
        gap: 20, flexWrap: 'wrap',
      }}>
        <div style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10,
            fontSize: 11, fontWeight: 700, color: 'var(--ink-mute)',
            textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 8,
          }}>
            <span>Margen ponderado del catálogo</span>
            <MarginPill pct={kpi?.margenPctPromedio} />
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
            <span className="kpi-num" style={{ fontSize: 48, fontWeight: 800, color: 'var(--ink)', lineHeight: 1 }}>
              {kpi?.margenPctPromedio != null
                ? <CountUp end={kpi.margenPctPromedio} duration={0.9} decimals={1} suffix="%" preserveValue />
                : '—'}
            </span>
            {delta != null && (
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 4,
                fontSize: 13, fontWeight: 700,
                color: delta >= 0 ? 'var(--margin-healthy)' : 'var(--margin-critical)',
              }}>
                {delta >= 0 ? <TrendingUp size={14} strokeWidth={2.5} /> : <TrendingDown size={14} strokeWidth={2.5} />}
                {delta >= 0 ? '+' : ''}{delta.toFixed(1)} pts <span style={{ color: 'var(--ink-mute)', fontWeight: 500 }}>30d</span>
              </span>
            )}
          </div>
          <div style={{ marginTop: 14, display: 'flex', gap: 24, flexWrap: 'wrap' }}>
            <Stat label="Margen total" value={
              kpi?.totalMargen != null
                ? <><span style={{ fontSize: 11, color: 'var(--ink-mute)' }}>$</span> <CountUp end={kpi.totalMargen} duration={0.9} separator="." preserveValue /></>
                : '—'} />
            <Stat label="Productos con datos" value={kpi?.productosConDatos ?? 0} />
            <Stat label="En zona crítica" value={kpi?.productosCriticos ?? 0}
              valueColor={kpi?.productosCriticos > 0 ? 'var(--margin-critical)' : undefined} />
          </div>
        </div>

        <MarginGauge pct={kpi?.margenPctPromedio} size={88} />
      </div>

      {/* Sparkline */}
      <div style={{ marginTop: 18, height: 80 }}>
        {sparkline.length >= 2 ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={sparkline} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="spark-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%"  stopColor={c.stroke} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={c.stroke} stopOpacity={0} />
                </linearGradient>
              </defs>
              <RTooltip
                cursor={{ stroke: 'var(--line)' }}
                contentStyle={{
                  background: 'var(--bg-card)', border: '1px solid var(--line)',
                  borderRadius: 8, fontSize: 12, padding: '6px 10px',
                }}
                formatter={(v) => [`${Number(v).toFixed(1)}%`, 'Margen']}
                labelFormatter={(_, [p]) => p?.payload?.date ?? ''}
              />
              <Area
                type="monotone" dataKey="v"
                stroke={c.stroke} strokeWidth={2}
                fill="url(#spark-grad)"
                isAnimationActive
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div style={{
            height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: '1px dashed var(--line)', borderRadius: 10,
            fontSize: 12, color: 'var(--ink-mute)', gap: 10,
          }}>
            <RefreshCw size={14} strokeWidth={2} />
            Tu sparkline necesita 2+ días de historial.
            <button
              className="btn-sm"
              onClick={onSnapshot}
              disabled={snapshotting}
              style={{ fontSize: 11 }}
            >
              {snapshotting ? 'Capturando…' : 'Capturar snapshot hoy'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value, valueColor }) {
  return (
    <div>
      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-mute)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 2 }}>
        {label}
      </div>
      <div className="kpi-num" style={{ fontSize: 18, fontWeight: 700, color: valueColor || 'var(--ink)' }}>
        {value}
      </div>
    </div>
  )
}

function TopEroders({ productos, loading }) {
  const rows = useMemo(() => {
    return productos
      .map(p => ({ p, m: computeProductoMargin(p) }))
      .filter(x => x.m != null)
      .sort((a, b) => a.m.margenPct - b.m.margenPct)
      .slice(0, 6)
  }, [productos])

  if (loading) {
    return (
      <div style={cardWrap}>
        <SectionTitle Icon={Flame} title="Productos que erosionan margen" />
        <SkeletonCard height={140} />
      </div>
    )
  }

  if (rows.length === 0) {
    return (
      <div style={cardWrap}>
        <SectionTitle Icon={Flame} title="Productos que erosionan margen" />
        <EmptyState text="Cargá precio y costo de tus productos para ver acá los que erosionan tu margen." />
      </div>
    )
  }

  return (
    <div style={cardWrap}>
      <SectionTitle Icon={Flame} title="Productos que erosionan margen"
        right={<span style={{ fontSize: 11, color: 'var(--ink-mute)' }}>Ordenado por margen %</span>} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
        {rows.map(({ p, m }) => {
          const bucket = marginBucket(m.margenPct)
          const c = MARGIN_COLORS[bucket]
          return (
            <div key={p.id} style={{
              display: 'grid',
              gridTemplateColumns: '1fr auto auto',
              alignItems: 'center', gap: 12,
              padding: '10px 12px',
              background: 'var(--bg-soft)',
              border: '1px solid var(--line)',
              borderLeft: `3px solid ${c.stroke}`,
              borderRadius: 8,
            }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {p.nombre}
                </div>
                <div style={{ fontSize: 11, color: 'var(--ink-mute)' }} className="kpi-num">
                  ${fmtARS(m.precio)} <span style={{ color: 'var(--line)' }}>·</span> costo ${fmtARS(m.costo)}
                </div>
              </div>
              <span className="kpi-num" style={{
                fontSize: 16, fontWeight: 800, color: c.stroke,
              }}>
                {fmtPct(m.margenPct)}
              </span>
              <span style={{
                fontSize: 12, color: m.margenArs >= 0 ? 'var(--ink)' : 'var(--margin-critical)',
              }} className="kpi-num">
                ${fmtARS(m.margenArs)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ProfitTreemap({ productos, loading }) {
  const data = useMemo(() => {
    const rows = productos
      .map(p => ({ p, m: computeProductoMargin(p) }))
      .filter(x => x.m != null && x.m.margenArs > 0)
      .sort((a, b) => b.m.margenArs - a.m.margenArs)
      .slice(0, 14)
      .map(({ p, m }) => ({
        name: p.nombre,
        size: m.margenArs,
        margenPct: m.margenPct,
        bucket: marginBucket(m.margenPct),
      }))
    return rows
  }, [productos])

  if (loading) {
    return (
      <div style={cardWrap}>
        <SectionTitle Icon={Layers} title="¿De dónde sale tu utilidad?" />
        <SkeletonCard height={240} />
      </div>
    )
  }

  if (data.length === 0) {
    return (
      <div style={cardWrap}>
        <SectionTitle Icon={Layers} title="¿De dónde sale tu utilidad?" />
        <EmptyState text="Cuando tengas productos con margen positivo, vas a ver acá un mapa de contribución a la utilidad total." />
      </div>
    )
  }

  return (
    <div style={cardWrap}>
      <SectionTitle Icon={Layers} title="¿De dónde sale tu utilidad?"
        right={<span style={{ fontSize: 11, color: 'var(--ink-mute)' }}>Tamaño = margen $ aportado</span>} />
      <div style={{ height: 260, marginTop: 8 }}>
        <ResponsiveContainer width="100%" height="100%">
          <Treemap
            data={data}
            dataKey="size"
            stroke="var(--bg)"
            content={<TreemapCell />}
            isAnimationActive
            animationDuration={650}
          />
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function TreemapCell(props) {
  const { x, y, width, height, name, margenPct, bucket } = props
  if (width < 4 || height < 4) return null
  const c = MARGIN_COLORS[bucket] || MARGIN_COLORS.healthy
  const showLabel = width > 80 && height > 36
  return (
    <g>
      <rect x={x} y={y} width={width} height={height}
        fill={c.stroke} fillOpacity={0.85}
        stroke="var(--bg)" strokeWidth={2} rx={6} ry={6} />
      {/* stroke="none": si no, el texto hereda el trazo de las celdas y se ve borroso */}
      {showLabel && (
        <>
          <text x={x + 10} y={y + 20} fill="#fff" stroke="none" fontSize={13} fontWeight={600}
            style={{ pointerEvents: 'none' }}>
            {(name || '').slice(0, Math.floor(width / 7))}
          </text>
          <text x={x + 10} y={y + 38} fill="#fff" stroke="none" fontSize={12} fontWeight={500} opacity={0.9}
            style={{ pointerEvents: 'none', fontFamily: 'var(--font-num)' }}>
            {margenPct != null ? `${margenPct.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %` : ''}
          </text>
        </>
      )}
    </g>
  )
}

function SectionTitle({ Icon, title, right }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {Icon && (
          <span style={{
            display: 'inline-flex', padding: 6, borderRadius: 8,
            background: 'var(--accent-bg)', color: 'var(--accent)',
          }}>
            <Icon size={16} strokeWidth={2.2} />
          </span>
        )}
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>{title}</h3>
      </div>
      {right}
    </div>
  )
}

function EmptyState({ text }) {
  return (
    <div style={{
      padding: '24px 12px',
      textAlign: 'center',
      fontSize: 13, color: 'var(--ink-mute)',
      border: '1px dashed var(--line)', borderRadius: 10,
      background: 'var(--bg-soft)',
    }}>{text}</div>
  )
}

const cardWrap = {
  background: 'var(--bg-card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: 20,
  boxShadow: 'var(--shadow-sm)',
}

export default function MargenPanel({ onNavigate, tcRates, isDark }) {
  const [productos, setProductos] = useState([])
  const [daily, setDaily]         = useState([])
  const [loading, setLoading]     = useState(true)
  const [snapping, setSnapping]   = useState(false)

  const refresh = async () => {
    setLoading(true)
    const [prods, snaps] = await Promise.all([
      loadProductos(),
      loadMarginSnapshots({ days: 90 }),
    ])
    setProductos(prods)
    setDaily(snapshotsToOrgDaily(snaps))
    setLoading(false)
  }

  useEffect(() => { refresh() }, [])

  const kpi = useMemo(() => computeOrgMarginKPI(productos), [productos])

  const onSnapshot = async () => {
    setSnapping(true)
    try {
      await snapshotOrgNow()
      const snaps = await loadMarginSnapshots({ days: 90 })
      setDaily(snapshotsToOrgDaily(snaps))
    } finally {
      setSnapping(false)
    }
  }

  // First-run state — no products at all → show setup-style InicioPanel
  const showOnboarding = !loading && productos.length === 0

  return (
    <div className="margen-panel">
      <div style={{ maxWidth: 1080, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 4 }}>
              Centro de Margen
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--ink)', margin: 0 }}>
              Cómo está hoy tu margen
            </h1>
          </div>
          <button
            className="btn-sm"
            onClick={refresh}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            title="Recalcular"
          >
            <RefreshCw size={14} strokeWidth={2} /> Actualizar
          </button>
        </div>

        {showOnboarding ? (
          <InicioPanel onNavigate={onNavigate} tcRates={tcRates} isDark={isDark} />
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            <HeroKPI
              kpi={kpi}
              daily={daily}
              loading={loading}
              onSnapshot={onSnapshot}
              snapshotting={snapping}
            />

            <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))' }}>
              <TopEroders productos={productos} loading={loading} />
              <ProfitTreemap productos={productos} loading={loading} />
            </div>

            <div style={{
              ...cardWrap,
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              gap: 12, flexWrap: 'wrap',
              background: 'var(--bg-soft)',
            }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
                  ¿Querés ver el detalle de un producto?
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-mute)', marginTop: 2 }}>
                  Waterfall de costos, timeline de cambios y proyección. Próximamente desde Productos.
                </div>
              </div>
              <button className="btn-sm primary" onClick={() => onNavigate('catalogo')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                Ir al catálogo <ChevronRight size={14} strokeWidth={2.2} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
