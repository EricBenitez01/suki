import { useEffect, useMemo, useState } from 'react'
import { useToast } from '../../contexts/ToastContext.jsx'
import { fmt } from '../../lib/calculations.js'
import { apiCazador, listarSeguimiento, listarDecisiones, listarCandidatosResumen, cargarPerfil, guardarPerfil, cargarReglas, guardarRegla } from '../../lib/cazador/db.js'
import { recalibrarCuota, recalibrarPesos, informePorGrupo } from '../../lib/cazador/aprendizaje.js'
import { CUOTA_BASE } from '../../lib/cazador/demanda.js'
import { supuestosEfectivos } from '../../lib/cazador/perfil.js'
import { pesosDeFilas } from '../../lib/cazador/entrada.js'
import { NOMBRES_CRITERIOS } from '../../lib/cazador/puntaje.js'

const pct = v => (v == null ? '—' : `${fmt(v, 1)}%`)
const mesAnterior = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7) }

export default function AprendizajePanel() {
  const showToast = useToast()
  const [seguimiento, setSeguimiento] = useState([])
  const [decisiones, setDecisiones] = useState([])
  const [candidatos, setCandidatos] = useState([])
  const [perfil, setPerfil] = useState(null)
  const [reglas, setReglas] = useState([])
  const [mes, setMes] = useState(mesAnterior)
  const [actualizando, setActualizando] = useState(false)
  const [agrupar, setAgrupar] = useState('domain_id')

  const recargar = () => Promise.all([listarSeguimiento(), listarDecisiones(), listarCandidatosResumen(), cargarPerfil(), cargarReglas()])
    .then(([s, d, c, p, r]) => { setSeguimiento(s); setDecisiones(d); setCandidatos(c); setPerfil(p); setReglas(r) })
    .catch(err => showToast(err.message, 'error'))
  useEffect(() => { recargar() }, [])

  const supuestos = supuestosEfectivos(perfil)
  const cuotaActual = supuestos.cuotaBase || CUOTA_BASE
  const pesosActuales = pesosDeFilas(reglas)
  const cuota = useMemo(() => recalibrarCuota(seguimiento, cuotaActual), [seguimiento, perfil])
  const pesos = useMemo(() => recalibrarPesos(decisiones.filter(d => d.criterios), pesosActuales), [decisiones, reglas])
  const informe = useMemo(() => informePorGrupo({ candidatos, decisiones, seguimiento }, agrupar), [candidatos, decisiones, seguimiento, agrupar])

  const actualizar = async () => {
    setActualizando(true)
    try {
      const r = await apiCazador('seguimiento', { mes })
      showToast(`${r.filas.length} productos actualizados con ${r.ordenes ?? 0} órdenes de ${mes}`, 'success')
      if (r.aviso) showToast(r.aviso, 'info')
      recargar()
    } catch (err) { showToast(err.message, 'error') } finally { setActualizando(false) }
  }
  const fecha = new Date().toLocaleDateString('es-AR')
  const aplicarCuota = async () => {
    try {
      await guardarPerfil({ contenido_md: perfil?.contenido_md || '', supuestos: { ...(perfil?.supuestos || {}), cuotaBase: cuota.propuesta } })
      showToast('Cuota recalibrada en el perfil', 'success'); recargar()
    } catch (err) { showToast(err.message, 'error') }
  }
  const aplicarPesos = async () => {
    try {
      for (const [clave, valor] of Object.entries(pesos.propuesta)) {
        if (valor !== pesosActuales[clave]) await guardarRegla({ tipo: 'peso', clave, valor, motivoCambio: `Recalibración con ${pesos.n} decisiones del ${fecha} (${pesos.antes}% → ${pesos.despues}% de coincidencia)` })
      }
      showToast('Pesos recalibrados', 'success'); recargar()
    } catch (err) { showToast(err.message, 'error') }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card">
        <div className="card-header">Ventas reales contra simuladas</div>
        <div className="card-body">
          <div className="form-row" style={{ alignItems: 'end' }}>
            <div className="form-group"><label className="form-label">Mes</label><input className="form-input mono" type="month" value={mes} onChange={e => setMes(e.target.value)} /></div>
            <div className="form-group"><button className="btn-sm primary" disabled={actualizando} onClick={actualizar}>{actualizando ? 'Leyendo órdenes…' : 'Traer ventas de ML'}</button></div>
          </div>
          <table className="cz-table">
            <thead><tr><th>Producto</th><th>Mes</th><th className="cz-num">Real</th><th className="cz-num">Simulado (base)</th><th className="cz-num">Desvío</th><th className="cz-num">Precio promedio</th></tr></thead>
            <tbody>
              {seguimiento.map(s => (
                <tr key={s.id}>
                  <td>{s.candidato?.titulo}</td><td>{String(s.mes).slice(0, 7)}</td>
                  <td className="cz-num">{s.unidades_reales}</td><td className="cz-num">{s.unidades_simuladas_base ?? '—'}</td>
                  <td className="cz-num" style={{ color: s.desvio_pct < -30 ? 'var(--neg)' : s.desvio_pct > 30 ? 'var(--pos)' : undefined }}>{pct(s.desvio_pct)}</td>
                  <td className="cz-num">{s.precio_prom_real ? `$ ${fmt(Number(s.precio_prom_real))}` : '—'}</td>
                </tr>
              ))}
              {!seguimiento.length && <tr><td colSpan={6} className="cz-fuente">Cuando pases candidatos a importación y vincules la publicación en el catálogo, acá vas a ver lo vendido contra lo simulado.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="cz-grid2">
        <div className="card">
          <div className="card-header">Cuota de mercado que capturás</div>
          <div className="card-body">
            <div style={{ fontSize: 13 }}>Actual: {Math.round(cuotaActual.min * 100)}% / {Math.round(cuotaActual.base * 100)}% / {Math.round(cuotaActual.max * 100)}% (pesimista / base / optimista)</div>
            <p className="cz-fuente">{cuota.explicacion}</p>
            {cuota.propuesta && <button className="btn-sm primary" onClick={aplicarCuota}>Aplicar {Math.round(cuota.propuesta.min * 100)}% / {Math.round(cuota.propuesta.base * 100)}% / {Math.round(cuota.propuesta.max * 100)}%</button>}
          </div>
        </div>
        <div className="card">
          <div className="card-header">Pesos del puntaje según tus decisiones</div>
          <div className="card-body">
            <p className="cz-fuente">{pesos.explicacion}</p>
            {pesos.propuesta && (
              <>
                <table className="cz-table">
                  <thead><tr><th>Criterio</th><th className="cz-num">Actual</th><th className="cz-num">Propuesto</th></tr></thead>
                  <tbody>{Object.keys(pesos.propuesta).map(k => <tr key={k}><td>{NOMBRES_CRITERIOS[k] || k}</td><td className="cz-num">{pesosActuales[k]}</td><td className="cz-num">{pesos.propuesta[k]}</td></tr>)}</tbody>
                </table>
                <button className="btn-sm primary" style={{ marginTop: 8 }} onClick={aplicarPesos}>Aplicar pesos</button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Qué te funciona</span>
          <select className="form-input" style={{ width: 'auto' }} value={agrupar} onChange={e => setAgrupar(e.target.value)}>
            <option value="domain_id">Por tipo de producto (dominio)</option><option value="rol_cuenta">Por rol en la cuenta</option>
            <option value="site_origen">Por país de origen</option><option value="origen_ingreso">Por cómo entró</option>
          </select>
        </div>
        <div className="card-body" style={{ overflowX: 'auto' }}>
          <table className="cz-table">
            <thead><tr><th>Grupo</th><th className="cz-num">Candidatos</th><th className="cz-num">Decididos</th><th className="cz-num">Aprobados</th><th className="cz-num">Margen simulado</th><th className="cz-num">Ventas reales/mes</th></tr></thead>
            <tbody>{informe.map(g => (
              <tr key={g.grupo}><td>{g.grupo}</td><td className="cz-num">{g.candidatos}</td><td className="cz-num">{g.decididos}</td><td className="cz-num">{pct(g.pctAprobados)}</td><td className="cz-num">{pct(g.margenSimuladoMedio)}</td><td className="cz-num">{g.ventasRealesMes != null ? fmt(g.ventasRealesMes, 1) : '—'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
