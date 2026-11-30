import { useEffect, useState } from 'react'
import { useToast } from '../../contexts/ToastContext.jsx'
import {
  cargarPerfil, guardarPerfil, cargarReglas, guardarRegla, cargarNcm, guardarNcm, gastoIa,
  crearCandidato, guardarCotizacion, agregarObservacion, decidir,
} from '../../lib/cazador/db.js'
import { SUPUESTOS_POR_DEFECTO, PERFIL_MD_EJEMPLO, MODELOS_EVALUACION, supuestosEfectivos } from '../../lib/cazador/perfil.js'
import { REGLAS_POR_DEFECTO } from '../../lib/cazador/reglas.js'
import { PESOS_POR_DEFECTO, NOMBRES_CRITERIOS } from '../../lib/cazador/puntaje.js'
import { filasDePlanilla } from '../../lib/cazador/importar.js'
import { NOMBRES_PLAN } from '../../lib/cazador/planes.js'

const NOMBRES_REGLAS = {
  margen_min_s_precio: 'Margen mínimo sobre precio (%)',
  margen_min_s_costo: 'Margen mínimo sobre costo (%)',
  ticket_min_usd: 'Ticket mínimo (US$)',
  peso_max_courier_kg: 'Peso máximo por unidad para courier (kg)',
  capital_max_prueba_usd: 'Capital máximo de la prueba (US$)',
  competidores_max: 'Competidores con ventas, máximo',
  internacionales_max_pct: 'Vendedores internacionales, máximo (%)',
  demanda_min_mes: 'Demanda mínima del mercado (u/mes)',
  excluir_marcas_registradas: 'Marcas registradas o imitaciones',
  bateria_litio: 'Baterías de litio',
  intervenciones: 'Intervenciones a vigilar',
  categorias_excluidas: 'Categorías excluidas (IDs de ML)',
}

function Perfil() {
  const showToast = useToast()
  const [perfil, setPerfil] = useState(null)
  const [md, setMd] = useState('')
  const [s, setS] = useState(SUPUESTOS_POR_DEFECTO)
  const [gasto, setGasto] = useState(null)

  useEffect(() => {
    cargarPerfil().then(p => { setPerfil(p); setMd(p?.contenido_md || PERFIL_MD_EJEMPLO); setS(supuestosEfectivos(p)) }).catch(() => {})
    gastoIa().then(setGasto).catch(() => {})
  }, [])

  const set = (k, v) => setS(x => ({ ...x, [k]: v }))
  const setVenta = (k, v) => setS(x => ({ ...x, venta: { ...x.venta, [k]: v === '' ? 0 : Number(v) } }))
  const num = v => (v === '' || v == null ? null : Number(v))
  const guardar = async () => {
    try {
      const p = await guardarPerfil({ contenido_md: md, supuestos: s })
      setPerfil(p)
      showToast(`Perfil guardado (versión ${p.version})`, 'success')
    } catch (err) { showToast(err.message, 'error') }
  }

  return (
    <div className="card">
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Perfil de importador {perfil ? <span className="cz-fuente">· versión {perfil.version}</span> : null}</span>
        <button className="btn-sm primary" onClick={guardar}>Guardar perfil</button>
      </div>
      <div className="card-body">
        <div className="form-group">
          <label className="form-label">Qué buscás y qué riesgos aceptás (lo lee la IA)</label>
          <textarea className="form-input cz-textarea" value={md} onChange={e => setMd(e.target.value)} />
        </div>
        <div className="form-row">
          <div className="form-group"><label className="form-label">Tipo de cambio</label>
            <select className="form-input" value={s.tipoTc} onChange={e => set('tipoTc', e.target.value)}>
              <option value="oficial">Oficial</option><option value="mep">MEP</option><option value="blue">Blue</option></select></div>
          <div className="form-group"><label className="form-label">TC fijo (vacío = el del día)</label>
            <input className="form-input mono" type="number" value={s.tc ?? ''} onChange={e => set('tc', num(e.target.value))} /></div>
          <div className="form-group"><label className="form-label">Factor costo puesto / FOB</label>
            <input className="form-input mono" type="number" step="0.05" value={s.factorCostoFob} onChange={e => set('factorCostoFob', num(e.target.value))} /></div>
        </div>
        <div className="form-row">
          <div className="form-group"><label className="form-label">Capital disponible ($)</label>
            <input className="form-input mono" type="number" value={s.capitalDisponibleARS ?? ''} onChange={e => set('capitalDisponibleARS', num(e.target.value))} /></div>
          <div className="form-group"><label className="form-label">Ticket objetivo (US$)</label>
            <input className="form-input mono" type="number" value={s.ticketObjetivoUsd ?? ''} onChange={e => set('ticketObjetivoUsd', num(e.target.value))} /></div>
          <div className="form-group"><label className="form-label">Precio de venta: percentil</label>
            <select className="form-input" value={s.percentilPrecio} onChange={e => set('percentilPrecio', Number(e.target.value))}>
              <option value={25}>p25 (agresivo)</option><option value={50}>p50 (mediana)</option><option value={75}>p75</option></select></div>
        </div>
        <div className="form-label" style={{ marginTop: 6 }}>Cargos de venta por defecto</div>
        <div className="form-row">
          {[['comisionPct', 'Comisión ML %'], ['cuotasPct', 'Cuotas %'], ['cargoFijo', 'Cargo fijo $'], ['envio', 'Envío $'], ['adsPct', 'Ads %'], ['iibbPct', 'IIBB %'], ['ivaPct', 'IVA venta %']].map(([k, n]) => (
            <div key={k} className="form-group"><label className="form-label">{n}</label>
              <input className="form-input mono" type="number" step="0.1" value={s.venta[k]} onChange={e => setVenta(k, e.target.value)} /></div>
          ))}
        </div>
        <div className="form-row">
          <div className="form-group"><label className="form-label">Marcas a excluir del precio de mercado</label>
            <input className="form-input" value={(s.excluirMarcas || []).join(', ')} onChange={e => set('excluirMarcas', e.target.value.split(',').map(x => x.trim()).filter(Boolean))} placeholder="Marca A, Marca B" /></div>
          <div className="form-group"><label className="form-label">Modelo para evaluar</label>
            <select className="form-input" value={s.modeloEvaluacion} onChange={e => set('modeloEvaluacion', e.target.value)}>
              {MODELOS_EVALUACION.map(m => <option key={m} value={m}>{m}</option>)}</select>
            <label style={{ fontSize: 13, display: 'block', marginTop: 8 }}>
              <input type="checkbox" checked={s.buscarEnWeb !== false} onChange={e => set('buscarEnWeb', e.target.checked)} /> Investigar en la web antes de evaluar
            </label>
            <div className="form-hint">Hasta 3 búsquedas: regulación, reseñas y tendencias, con fuentes. Nunca en Mercado Libre. Suma unos US$0,03 más tokens por evaluación.</div>
            <label style={{ fontSize: 13, display: 'block', marginTop: 8 }}>
              <input type="checkbox" checked={s.radarWeb !== false} onChange={e => set('radarWeb', e.target.checked)} /> Radar web en cada barrido
            </label>
            <div className="form-hint">Busca en la web productos en alza en tus categorías y los valida con la competencia en ML Argentina. Unos US$0,15 por barrido.</div>
            <label style={{ fontSize: 13, display: 'block', marginTop: 8 }}>
              <input type="checkbox" checked={s.scraperWeb !== false} onChange={e => set('scraperWeb', e.target.checked)} /> Leer las fuentes web en cada barrido
            </label>
            <div className="form-hint">Recorre las tiendas y proveedores que cargaste en Barridos → Fuentes web. La lectura no usa IA; la IA solo arma la receta de cada sitio y agrupa lo encontrado (centavos por barrido).</div></div>
          <div className="form-group"><label className="form-label">Tope mensual de IA (US$)</label>
            <input className="form-input mono" type="number" value={s.topeIaUsd ?? ''} onChange={e => set('topeIaUsd', num(e.target.value))} />
            {gasto && <div className="form-hint">Este mes: US${gasto.gastoMesUsd.toFixed(2)} de US${gasto.topeUsd}{gasto.plan ? ` (tope del plan ${NOMBRES_PLAN[gasto.plan] || gasto.plan}: US$${gasto.limites?.topeIaUsd ?? '—'})` : ''}</div>}
            {gasto?.limites && <div className="form-hint">Evaluaciones: {gasto.uso?.evaluacion || 0} de {gasto.limites.evaluacionesMes ?? '∞'} · Lecturas de cotizaciones: {gasto.uso?.extraccion || 0} de {gasto.limites.extraccionesMes ?? '∞'}</div>}</div>
        </div>
      </div>
    </div>
  )
}

function Reglas() {
  const showToast = useToast()
  const [vigentes, setVigentes] = useState([])
  const [edit, setEdit] = useState({})
  useEffect(() => { cargarReglas().then(setVigentes).catch(() => {}) }, [])
  const vig = (tipo, clave) => vigentes.find(r => r.tipo === tipo && r.clave === clave)

  const filas = REGLAS_POR_DEFECTO.map(r => {
    const v = vig('filtro', r.clave)
    return { ...r, ...(v ? { valor: v.valor, modo: v.modo, activo: v.activo, version: v.version, motivo: v.motivo_cambio } : {}) }
  })
  const pesos = Object.entries(PESOS_POR_DEFECTO).map(([clave, peso]) => ({ clave, valor: vig('peso', clave)?.valor ?? peso, version: vig('peso', clave)?.version }))

  const guardar = async (tipo, r) => {
    const e = edit[`${tipo}:${r.clave}`] || {}
    const motivo = window.prompt('¿Por qué cambiás esta regla? (queda en el historial)')
    if (motivo === null) return
    try {
      await guardarRegla({ tipo, clave: r.clave, valor: e.valor ?? r.valor, modo: tipo === 'filtro' ? (e.modo ?? r.modo) : null, activo: e.activo ?? r.activo ?? true, motivoCambio: motivo })
      setVigentes(await cargarReglas())
      setEdit(x => ({ ...x, [`${tipo}:${r.clave}`]: undefined }))
      showToast('Regla guardada', 'success')
    } catch (err) { showToast(err.message, 'error') }
  }
  const valorInput = (tipo, r) => {
    const k = `${tipo}:${r.clave}`
    const actual = edit[k]?.valor ?? r.valor
    const set = valor => setEdit(x => ({ ...x, [k]: { ...x[k], valor } }))
    if (typeof r.valor === 'boolean') return <select className="form-input" value={String(actual)} onChange={e => set(e.target.value === 'true')}><option value="true">Sí</option><option value="false">No</option></select>
    if (Array.isArray(r.valor)) return <input className="form-input" value={actual.join(', ')} onChange={e => set(e.target.value.split(',').map(x => x.trim()).filter(Boolean))} />
    return <input className="form-input mono" type="number" value={actual} onChange={e => set(Number(e.target.value))} />
  }

  return (
    <div className="card">
      <div className="card-header">Reglas duras y pesos del puntaje</div>
      <div className="card-body" style={{ overflowX: 'auto' }}>
        <table className="cz-table">
          <thead><tr><th>Regla</th><th>Valor</th><th>Si no se cumple</th><th>Activa</th><th>Versión</th><th /></tr></thead>
          <tbody>
            {filas.map(r => {
              const k = `filtro:${r.clave}`
              return (
                <tr key={r.clave}>
                  <td>{NOMBRES_REGLAS[r.clave] || r.clave}{r.motivo && <div className="cz-fuente">Último cambio: {r.motivo}</div>}</td>
                  <td style={{ minWidth: 140 }}>{valorInput('filtro', r)}</td>
                  <td><select className="form-input" value={edit[k]?.modo ?? r.modo} onChange={e => setEdit(x => ({ ...x, [k]: { ...x[k], modo: e.target.value } }))}><option value="excluir">Excluir</option><option value="marcar">Marcar</option></select></td>
                  <td><input type="checkbox" checked={edit[k]?.activo ?? r.activo} onChange={e => setEdit(x => ({ ...x, [k]: { ...x[k], activo: e.target.checked } }))} /></td>
                  <td className="cz-fuente">{r.version ? `v${r.version}` : 'por defecto'}</td>
                  <td><button className="btn-sm" disabled={!edit[k]} onClick={() => guardar('filtro', r)}>Guardar</button></td>
                </tr>
              )
            })}
            {pesos.map(r => (
              <tr key={`peso-${r.clave}`}>
                <td>Peso: {NOMBRES_CRITERIOS[r.clave]}</td>
                <td>{valorInput('peso', r)}</td><td /><td /><td className="cz-fuente">{r.version ? `v${r.version}` : 'por defecto'}</td>
                <td><button className="btn-sm" disabled={!edit[`peso:${r.clave}`]} onClick={() => guardar('peso', { ...r, activo: true })}>Guardar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const NCM_VACIO = { ncm: '', descripcion: '', di_pct: '', te_pct: '', iva_pct: '', iva_adic_pct: '', ganancias_pct: '', iibb_pct: '', intervenciones: [], fuente: '', notas: '' }

function TablaNcm() {
  const showToast = useToast()
  const [filas, setFilas] = useState([])
  const [nueva, setNueva] = useState(NCM_VACIO)
  useEffect(() => { cargarNcm().then(setFilas).catch(() => {}) }, [])
  const guardar = async () => {
    try {
      const n = Object.fromEntries(Object.entries(nueva).map(([k, v]) => [k, k.endsWith('_pct') ? (v === '' ? null : Number(v)) : v]))
      await guardarNcm(n)
      setFilas(await cargarNcm())
      setNueva(NCM_VACIO)
      showToast('Posición guardada', 'success')
    } catch (err) { showToast(err.message, 'error') }
  }
  return (
    <div className="card">
      <div className="card-header">Tabla NCM e intervenciones</div>
      <div className="card-body" style={{ overflowX: 'auto' }}>
        <div className="form-hint" style={{ marginBottom: 8 }}>Cargá las posiciones que confirmó tu despachante, con fuente y fecha. La IA sugiere NCM, pero el costeo usa esta tabla.</div>
        <table className="cz-table">
          <thead><tr><th>NCM</th><th>Descripción</th><th className="cz-num">DI</th><th className="cz-num">TE</th><th className="cz-num">IVA</th><th className="cz-num">IVA adic.</th><th className="cz-num">Gan.</th><th className="cz-num">IIBB</th><th>Intervenciones</th><th>Fuente</th></tr></thead>
          <tbody>
            {filas.map(f => (
              <tr key={f.id} onClick={() => f.org_id && setNueva({ ...f, intervenciones: f.intervenciones || [] })} className={f.org_id ? 'clic' : ''}>
                <td className="mono">{f.ncm}{!f.org_id && <div className="cz-fuente">base</div>}</td><td>{f.descripcion}</td>
                {['di_pct', 'te_pct', 'iva_pct', 'iva_adic_pct', 'ganancias_pct', 'iibb_pct'].map(k => <td key={k} className="cz-num">{f[k] ?? '—'}</td>)}
                <td>{(f.intervenciones || []).join(', ')}</td><td className="cz-fuente">{f.fuente}{f.actualizado_at ? ` · ${f.actualizado_at}` : ''}</td>
              </tr>
            ))}
            <tr>
              <td><input className="form-input mono" value={nueva.ncm} onChange={e => setNueva({ ...nueva, ncm: e.target.value })} placeholder="8471.30.12" /></td>
              <td><input className="form-input" value={nueva.descripcion ?? ''} onChange={e => setNueva({ ...nueva, descripcion: e.target.value })} /></td>
              {['di_pct', 'te_pct', 'iva_pct', 'iva_adic_pct', 'ganancias_pct', 'iibb_pct'].map(k => (
                <td key={k}><input className="form-input mono" style={{ width: 64 }} type="number" step="0.1" value={nueva[k] ?? ''} onChange={e => setNueva({ ...nueva, [k]: e.target.value })} /></td>
              ))}
              <td><input className="form-input" value={(nueva.intervenciones || []).join(', ')} onChange={e => setNueva({ ...nueva, intervenciones: e.target.value.split(',').map(x => x.trim().toUpperCase()).filter(Boolean) })} placeholder="ENACOM" /></td>
              <td><input className="form-input" value={nueva.fuente ?? ''} onChange={e => setNueva({ ...nueva, fuente: e.target.value })} placeholder="Despachante" /></td>
            </tr>
          </tbody>
        </table>
        <button className="btn-sm primary" style={{ marginTop: 8 }} disabled={!nueva.ncm} onClick={guardar}>Guardar posición</button>
      </div>
    </div>
  )
}

function ImportarPlanilla() {
  const showToast = useToast()
  const [previa, setPrevia] = useState(null)
  const [importando, setImportando] = useState(false)
  const leer = async file => {
    const texto = await file.text()
    setPrevia(filasDePlanilla(texto))
  }
  const importar = async () => {
    setImportando(true)
    let ok = 0
    const errores = []
    for (const it of previa.items) {
      try {
        const c = await crearCandidato(it.candidato)
        if (it.cotizacion) await guardarCotizacion({ ...it.cotizacion, candidato_id: c.id })
        for (const o of it.observaciones) await agregarObservacion({ ...o, candidato_id: c.id })
        if (it.decision) await decidir({ candidato: c, ...it.decision })
        ok++
      } catch (err) { errores.push(`${it.candidato.titulo}: ${err.message}`) }
    }
    setImportando(false)
    setPrevia(null)
    showToast(`${ok} candidatos importados${errores.length ? `, ${errores.length} con error` : ''}`, errores.length ? 'error' : 'success')
    if (errores.length) console.warn('[Cazador] errores de importación', errores)
  }
  return (
    <div className="card">
      <div className="card-header">Importar la planilla de búsqueda</div>
      <div className="card-body">
        <div className="form-hint" style={{ marginBottom: 8 }}>Exportá la pestaña a CSV (Archivo → Descargar → CSV). Se cargan los candidatos con su FOB, MOQ, ticket de referencia y la decisión de la columna Recomendación o Seleccionado, como historial para la IA.</div>
        <input type="file" accept=".csv,text/csv" onChange={e => e.target.files?.[0] && leer(e.target.files[0])} />
        {previa?.error && <div className="cz-error" style={{ marginTop: 8 }}>{previa.error}</div>}
        {previa?.items?.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 13 }}>{previa.items.length} productos · {previa.items.filter(i => i.decision).length} con decisión · columnas: {previa.columnas.join(', ')}</div>
            <ul className="cz-list">{previa.items.slice(0, 8).map((i, n) => <li key={n}>{i.candidato.titulo}{i.decision ? ` → ${i.decision.decision}` : ''}</li>)}</ul>
            <button className="btn-sm primary" disabled={importando} onClick={importar}>{importando ? 'Importando…' : `Importar ${previa.items.length}`}</button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function PerfilReglas() {
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Perfil />
      <Reglas />
      <TablaNcm />
      <ImportarPlanilla />
    </div>
  )
}
