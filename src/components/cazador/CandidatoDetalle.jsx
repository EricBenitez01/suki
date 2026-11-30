import { useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '../../contexts/ToastContext.jsx'
import { fmtARS, fmtUSD, fmt } from '../../lib/calculations.js'
import {
  cargarCandidato, actualizarCandidato, guardarCotizacion, agregarObservacion, decidir, apiCazador,
  cargarPerfil, cargarReglas, cargarNcm, guardarSimulacion, borrarCandidato, pasarAImportacion, avanzarEtapa,
} from '../../lib/cazador/db.js'
import { analizarDesdeFilas, reglasDeFilas } from '../../lib/cazador/entrada.js'
import { supuestosEfectivos, ETAPAS, CARRILES, carrilDe, avanzarA, DECISIONES, MOTIVOS } from '../../lib/cazador/perfil.js'
import { veredictoDe } from '../../lib/cazador/veredicto.js'
import { SITIOS } from '../../lib/cazador/barridos.js'
import { Veredicto, EstadoDecision, Senal, senalDe, haceCuanto, fechaHora, Kpi } from './comunes.jsx'
import { conOrigen, radarDeObservaciones, linksDeOrigen } from '../../lib/cazador/origen.js'
import { useAutoguardado, EstadoGuardado } from './autoguardado.jsx'
import { leerArchivoBase64 } from './NuevoCandidatoModal.jsx'

const pct = v => (v == null || Number.isNaN(v) ? '—' : `${fmt(v, 1)} %`)
const compacto = n => (Math.abs(n) >= 1e6 ? `$ ${fmt(n / 1e6, 1)} M` : fmtARS(n))
const INTERVENCIONES = ['ENACOM', 'SEGURIDAD_ELECTRICA', 'INAL', 'ANMAT', 'JUGUETES']
const NOMBRE_INTERVENCION = { ENACOM: 'ENACOM', SEGURIDAD_ELECTRICA: 'Seguridad eléctrica', INAL: 'INAL', ANMAT: 'ANMAT', JUGUETES: 'Juguetes' }
const RIESGOS = { fragil: 'Frágil', garantia: 'Garantía', devoluciones_familia: 'Devoluciones en la familia', estacional: 'Estacional', ficha_dudosa: 'Ficha dudosa' }
const triestado = v => (v === true ? 'si' : v === false ? 'no' : '')
const deTriestado = v => (v === 'si' ? true : v === 'no' ? false : null)

function Seccion({ titulo, children, extra }) {
  return (
    <div className="card">
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>{titulo}</span>{extra}
      </div>
      <div className="card-body">{children}</div>
    </div>
  )
}

// ── Ficha ───────────────────────────────────────────────────────────────────
const filaFicha = f => ({
  peso_kg: f.peso_kg === '' ? null : f.peso_kg, marca: f.marca || null, marca_registrada: f.marca_registrada,
  // revisado: los riesgos sin marcar pasan a ser "ninguno" en vez de "sin dato"
  bateria_litio: f.bateria_litio, intervenciones: f.intervenciones, ncm: f.ncm || null, rol_cuenta: f.rol_cuenta || null, riesgos: { ...(f.riesgos || {}), revisado: true },
})

export function Ficha({ candidato, ncmFila, onGuardar }) {
  const showToast = useToast()
  const [f, setF] = useState(candidato)
  const auto = useAutoguardado(x => onGuardar(filaFicha(x)), { onError: err => showToast(err.message, 'error') })
  // Lo que llega de la base pisa lo local solo si no hay cambios a medio guardar
  useEffect(() => { if (!auto.ocupado) setF(candidato) }, [candidato])
  const set = (k, v) => { const n = { ...f, [k]: v }; setF(n); auto.programar(n) }
  const interv = f.intervenciones || []
  return (
    <Seccion titulo="Ficha" extra={<EstadoGuardado estado={auto.estado} />}>
      <div className="form-row">
        <div className="form-group"><label className="form-label">Peso por unidad (kg)</label>
          <input className="form-input mono" type="number" step="0.01" value={f.peso_kg ?? ''} onChange={e => set('peso_kg', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Marca</label>
          <input className="form-input" value={f.marca ?? ''} onChange={e => set('marca', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">¿Marca registrada?</label>
          <select className="form-input" value={triestado(f.marca_registrada)} onChange={e => set('marca_registrada', deTriestado(e.target.value))}>
            <option value="">Sin dato</option><option value="no">No (genérico)</option><option value="si">Sí</option></select></div>
      </div>
      <div className="form-row">
        <div className="form-group"><label className="form-label">Batería de litio</label>
          <select className="form-input" value={triestado(f.bateria_litio)} onChange={e => set('bateria_litio', deTriestado(e.target.value))}>
            <option value="">Sin dato</option><option value="no">No</option><option value="si">Sí</option></select></div>
        <div className="form-group"><label className="form-label">NCM</label>
          <input className="form-input mono" value={f.ncm ?? ''} onChange={e => set('ncm', e.target.value)} placeholder="8528.52.00" />
          <div className="form-hint">{ncmFila ? `DI ${ncmFila.di_pct ?? '—'}% · ${ncmFila.fuente || 'sin fuente'}${ncmFila.actualizado_at ? ` · ${ncmFila.actualizado_at}` : ''}` : 'No está en tu tabla de NCM: cargalo en Criterios'}</div></div>
        <div className="form-group"><label className="form-label">Rol en la cuenta</label>
          <select className="form-input" value={f.rol_cuenta ?? ''} onChange={e => set('rol_cuenta', e.target.value)}>
            <option value="">Sin definir</option><option value="volumen">Volumen</option><option value="ticket">Ticket</option></select></div>
      </div>
      <div className="form-group"><label className="form-label">Intervenciones</label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
          {INTERVENCIONES.map(i => (
            <label key={i}><input type="checkbox" checked={interv.includes(i)} onChange={e => set('intervenciones', e.target.checked ? [...interv, i] : interv.filter(x => x !== i))} /> {NOMBRE_INTERVENCION[i]}</label>
          ))}
        </div></div>
      <div className="form-group"><label className="form-label">Riesgos</label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
          {Object.entries(RIESGOS).map(([k, n]) => (
            <label key={k}><input type="checkbox" checked={!!f.riesgos?.[k]} onChange={e => set('riesgos', { ...(f.riesgos || {}), [k]: e.target.checked })} /> {n}</label>
          ))}
        </div></div>
    </Seccion>
  )
}

// ── Cotización ──────────────────────────────────────────────────────────────
export function Cotizacion({ candidato, cotizacion, onGuardada }) {
  const showToast = useToast()
  const vacia = { candidato_id: candidato.id, plataforma: 'alibaba', escalones: [{ desde: 1, hasta: null, fobUsd: '' }], verificado: false }
  const [c, setC] = useState(cotizacion || vacia)
  const [texto, setTexto] = useState('')
  const [archivo, setArchivo] = useState(null)
  const [leyendo, setLeyendo] = useState(false)
  // La primera vez crea la cotización; después la actualiza. El id va en una ref para que un segundo
  // guardado que llega antes de que la pantalla se actualice no cree otra cotización.
  const idGuardado = useRef(cotizacion?.id ?? null)
  const auto = useAutoguardado(async x => {
    const escalones = x.escalones.filter(e => e.fobUsd > 0 && e.desde > 0)
    const fila = { ...x, id: x.id ?? idGuardado.current ?? undefined, escalones, moq: escalones.length ? Math.min(...escalones.map(e => e.desde)) : null }
    const guardada = await guardarCotizacion(fila)
    idGuardado.current = guardada.id
    await avanzarEtapa(candidato, 'origen')
    await onGuardada(guardada)
  }, { onError: err => showToast(err.message, 'error') })
  useEffect(() => { if (!auto.ocupado) { setC(cotizacion || vacia); if (cotizacion?.id) idGuardado.current = cotizacion.id } }, [cotizacion?.id])
  const set = (k, v) => { const n = { ...c, [k]: v }; setC(n); auto.programar(n) }
  const setEsc = (i, k, v) => set('escalones', c.escalones.map((e, j) => (j === i ? { ...e, [k]: v === '' ? null : Number(v) } : e)))
  const medidas = k => (c[k] || ['', '', '']).join(' x ')
  const parseMedidas = v => { const m = v.split(/[x×*, ]+/).map(Number).filter(n => n > 0); return m.length === 3 ? m : null }
  const extraer = async () => {
    setLeyendo(true)
    try {
      const adjunto = archivo ? await leerArchivoBase64(archivo) : null
      const r = await apiCazador('extraer', { candidato_id: candidato.id, texto, archivo: adjunto })
      showToast('Cotización leída: revisala y marcala como verificada', 'success')
      setTexto(''); setArchivo(null)
      onGuardada(r.cotizacion)
    } catch (err) { showToast(err.message, 'error') } finally { setLeyendo(false) }
  }

  return (
    <Seccion titulo="Cotización del proveedor" extra={<EstadoGuardado estado={auto.estado} />}>
      {cotizacion?.fuente_dato === 'extraido_ia' && !c.verificado && <div className="cz-aviso" style={{ marginBottom: 10 }}>Datos extraídos con IA: revisalos y marcá la cotización como verificada.</div>}
      {(c.advertencias || []).length > 0 && <ul className="cz-list" style={{ marginBottom: 10 }}>{c.advertencias.map((a, i) => <li key={i}>{a}</li>)}</ul>}
      <div className="form-row">
        <div className="form-group"><label className="form-label">Proveedor</label><input className="form-input" value={c.proveedor ?? ''} onChange={e => set('proveedor', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Plataforma</label>
          <select className="form-input" value={c.plataforma} onChange={e => set('plataforma', e.target.value)}>
            <option value="alibaba">Alibaba</option><option value="1688">1688</option><option value="made_in_china">Made-in-China</option><option value="otro">Otro</option></select></div>
      </div>
      <table className="cz-table cz-escalones" style={{ marginBottom: 10 }}>
        <thead><tr><th>Desde (u)</th><th>Hasta (u)</th><th>FOB US$/u</th><th /></tr></thead>
        <tbody>
          {c.escalones.map((e, i) => (
            <tr key={i}>
              <td><input className="form-input mono" type="number" value={e.desde ?? ''} onChange={ev => setEsc(i, 'desde', ev.target.value)} /></td>
              <td><input className="form-input mono" type="number" value={e.hasta ?? ''} onChange={ev => setEsc(i, 'hasta', ev.target.value)} placeholder="∞" /></td>
              <td><input className="form-input mono" type="number" step="0.01" value={e.fobUsd ?? ''} onChange={ev => setEsc(i, 'fobUsd', ev.target.value)} /></td>
              <td><button className="btn-sm" onClick={() => set('escalones', c.escalones.filter((_, j) => j !== i))} aria-label="Quitar escalón">×</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn-sm" onClick={() => setC({ ...c, escalones: [...c.escalones, { desde: null, hasta: null, fobUsd: null }] })}>+ Escalón</button>
      <div className="form-row" style={{ marginTop: 12 }}>
        <div className="form-group"><label className="form-label">Peso unidad (kg)</label><input className="form-input mono" type="number" step="0.01" value={c.peso_unit_kg ?? ''} onChange={e => set('peso_unit_kg', e.target.value || null)} /></div>
        <div className="form-group"><label className="form-label">Medidas unidad (cm)</label><input className="form-input mono" defaultValue={medidas('medidas_unit_cm')} onBlur={e => set('medidas_unit_cm', parseMedidas(e.target.value))} placeholder="40 x 28 x 4" /></div>
      </div>
      <div className="form-row">
        <div className="form-group"><label className="form-label">Unidades por caja</label><input className="form-input mono" type="number" value={c.unid_por_caja ?? ''} onChange={e => set('unid_por_caja', e.target.value || null)} /></div>
        <div className="form-group"><label className="form-label">Peso caja (kg)</label><input className="form-input mono" type="number" step="0.1" value={c.peso_caja_kg ?? ''} onChange={e => set('peso_caja_kg', e.target.value || null)} /></div>
        <div className="form-group"><label className="form-label">Medidas caja (cm)</label><input className="form-input mono" defaultValue={medidas('medidas_caja_cm')} onBlur={e => set('medidas_caja_cm', parseMedidas(e.target.value))} /></div>
      </div>
      <label style={{ fontSize: 13 }}><input type="checkbox" checked={!!c.verificado} onChange={e => set('verificado', e.target.checked)} /> Verifiqué estos datos</label>

      <details style={{ marginTop: 14 }}>
        <summary style={{ cursor: 'pointer', fontSize: 13 }}>Leer otra cotización con IA</summary>
        <textarea className="form-input cz-textarea" style={{ marginTop: 8 }} value={texto} onChange={e => setTexto(e.target.value)} placeholder="Pegá el texto de la ficha o del chat con el proveedor" />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp,image/gif" onChange={e => setArchivo(e.target.files?.[0] || null)} />
          <button className="btn-sm" disabled={leyendo || (!texto.trim() && !archivo)} onClick={extraer}>{leyendo ? 'Leyendo…' : 'Extraer'}</button>
        </div>
      </details>
    </Seccion>
  )
}

// ── Mercado ─────────────────────────────────────────────────────────────────
const nombreSitio = id => SITIOS.find(s => s.id === id)?.nombre || id

// Señal que trajo al candidato: puesto en los más vendidos, búsqueda en tendencia o radar web
export function textoSenal(o) {
  if (o.tipo === 'posicion') return `Puesto ${o.posicion} entre los más vendidos de ${nombreSitio(o.site_id)}`
  if (o.fuente === 'web' && o.metricas?.origen === 'scraper') return `Fuente web: ${o.metricas?.por_que || 'producto encontrado en una tienda'}`
  if (o.fuente === 'web') return `Radar web: ${o.metricas?.por_que || 'producto en alza'}`
  if (o.metricas?.busqueda) return `Lo buscaste en ${nombreSitio(o.site_id)}: "${o.metricas.busqueda}"${o.metricas.palabra && o.metricas.palabra !== o.metricas.busqueda ? ` (se buscó "${o.metricas.palabra}")` : ''}`
  return `Búsqueda en tendencia en ${nombreSitio(o.site_id)}: "${o.metricas?.palabra}"`
}

function PorQueAparecio({ senales, radar }) {
  if (!senales.length && !radar?.sinCatalogoMla) return null
  return (
    <div className="form-group">
      <div className="form-label">Por qué apareció</div>
      <ul className="cz-list">
        {senales.slice(0, 6).map(o => (
          <li key={o.id}>
            {textoSenal(o)} <span className="cz-fuente">({new Date(o.observado_at).toLocaleDateString('es-AR')})</span>
            {(o.metricas?.fuentes || []).slice(0, 5).map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer noopener" style={{ marginLeft: 8 }}>{f.titulo} ↗</a>)}
          </li>
        ))}
        {radar?.sinCatalogoMla && <li>No está en el catálogo de ML Argentina: puede ser un hueco o venderse como publicación suelta. Buscalo antes de cotizar.</li>}
      </ul>
    </div>
  )
}

export function Mercado({ candidato, observaciones, onCambio }) {
  const showToast = useToast()
  const [links, setLinks] = useState('')
  const [enriqueciendo, setEnriqueciendo] = useState(false)
  const [comp, setComp] = useState({ precio: '', vendidos: '', internacional: false })
  const [nubi, setNubi] = useState('')
  const comparables = observaciones.filter(o => o.tipo === 'comparable')
  const demanda = observaciones.filter(o => ['mensual', 'delta', 'acumulado'].includes(o.tipo))
  const origen = observaciones.filter(o => o.tipo === 'precio_origen')
  const senales = observaciones.filter(o => o.tipo === 'posicion' || o.tipo === 'tendencia')

  const enriquecer = async () => {
    setEnriqueciendo(true)
    try {
      const r = await apiCazador('enriquecer', { candidato_id: candidato.id, links_mla: links.split(/\s+/).filter(Boolean) })
      showToast(`${r.comparables} comparables de MLA agregadas`, 'success')
      for (const a of r.avisos || []) showToast(a, 'info')
      setLinks('')
      onCambio()
    } catch (err) { showToast(err.message, 'error') } finally { setEnriqueciendo(false) }
  }
  const agregar = async fila => {
    try {
      await agregarObservacion({ candidato_id: candidato.id, ...fila })
      await avanzarEtapa(candidato, 'enriquecido')
      onCambio()
    } catch (err) { showToast(err.message, 'error') }
  }

  return (
    <Seccion titulo="Mercado en Argentina">
      <PorQueAparecio senales={senales} radar={candidato.analisis?.radar ?? radarDeObservaciones(observaciones)} />
      {origen.length > 0 && (
        <div className="cz-fuente" style={{ marginBottom: 8 }}>
          Precio en origen: {origen.slice(0, 3).map(o => `${o.site_id} ${o.moneda} ${fmt(Number(o.precio), 0)}`).join(' · ')}
        </div>
      )}
      <div className="form-group">
        <label className="form-label">Links de publicaciones comparables en ML Argentina (opcional)</label>
        <textarea className="form-input" rows={2} value={links} onChange={e => setLinks(e.target.value)} placeholder="Un link por línea" />
        <div style={{ marginTop: 6 }}>
          <button className="btn-sm primary" disabled={enriqueciendo} onClick={enriquecer}>{enriqueciendo ? 'Buscando…' : 'Buscar en ML (catálogo y competencia)'}</button>
        </div>
      </div>

      <table className="cz-table">
        <thead><tr><th>Comparable</th><th className="cz-num">Precio</th><th className="cz-num">Vendidos</th><th>Fuente</th></tr></thead>
        <tbody>
          {comparables.slice(0, 20).map(o => (
            <tr key={o.id}>
              <td>{o.metricas?.titulo || o.ref_externa || 'Manual'}{o.metricas?.internacional ? ' · internacional' : ''}{o.metricas?.full ? ' · Full' : ''}</td>
              <td className="cz-num">{fmtARS(Number(o.precio))}</td>
              <td className="cz-num">{o.valor != null ? `+${fmt(Number(o.valor))}` : '—'}</td>
              <td className="cz-fuente">{o.fuente} · {new Date(o.observado_at).toLocaleDateString('es-AR')}</td>
            </tr>
          ))}
          {!comparables.length && <tr><td colSpan={4} className="cz-fuente">Sin comparables todavía</td></tr>}
        </tbody>
      </table>

      <div className="form-row" style={{ marginTop: 12, alignItems: 'end' }}>
        <div className="form-group"><label className="form-label">Precio comparable ($)</label><input className="form-input mono" type="number" value={comp.precio} onChange={e => setComp({ ...comp, precio: e.target.value })} /></div>
        <div className="form-group"><label className="form-label">Vendidos (+N)</label><input className="form-input mono" type="number" value={comp.vendidos} onChange={e => setComp({ ...comp, vendidos: e.target.value })} /></div>
        <div className="form-group"><label style={{ fontSize: 13 }}><input type="checkbox" checked={comp.internacional} onChange={e => setComp({ ...comp, internacional: e.target.checked })} /> Internacional</label></div>
        <div className="form-group"><button className="btn-sm" disabled={!comp.precio} onClick={() => { agregar({ fuente: 'manual', tipo: 'comparable', site_id: 'MLA', precio: Number(comp.precio), valor: comp.vendidos ? Number(comp.vendidos) : null, metricas: { internacional: comp.internacional } }); setComp({ precio: '', vendidos: '', internacional: false }) }}>+ Comparable</button></div>
      </div>
      <div className="form-row" style={{ alignItems: 'end' }}>
        <div className="form-group"><label className="form-label">Ventas del mercado en 30 días (Nubimetrics u otra fuente)</label><input className="form-input mono" type="number" value={nubi} onChange={e => setNubi(e.target.value)} /></div>
        <div className="form-group"><button className="btn-sm" disabled={!nubi} onClick={() => { agregar({ fuente: 'nubimetrics', tipo: 'mensual', site_id: 'MLA', valor: Number(nubi), confianza: 'alta' }); setNubi('') }}>+ Dato de demanda</button></div>
      </div>
      {demanda.length > 0 && (
        <ul className="cz-list">
          {demanda.slice(0, 8).map(o => <li key={o.id}>{o.tipo === 'mensual' ? `${fmt(Number(o.valor))} ventas en 30 días` : o.tipo === 'delta' ? `+${fmt(Number(o.valor))} en ${o.dias} días` : `+${fmt(Number(o.valor))} acumulado${o.metricas?.publicaciones ? ` en ${o.metricas.publicaciones} publicaciones` : ''}`} <span className="cz-fuente">({o.fuente}, {new Date(o.observado_at).toLocaleDateString('es-AR')})</span></li>)}
        </ul>
      )}
    </Seccion>
  )
}

// ── Análisis ────────────────────────────────────────────────────────────────
export function Analisis({ analisis, tcInfo, unidades, setUnidades, onGuardar }) {
  const { costeo, simulacion: s, ventasMes: v, precioVenta, reglas, puntaje, faltan } = analisis
  return (
    // La foto queda versionada en el historial. Sin tipo de cambio el análisis está incompleto: no se guarda.
    <Seccion titulo="Cálculo completo" extra={<button className="btn-sm" onClick={onGuardar} disabled={!tcInfo?.valor} title={tcInfo?.valor ? 'Guarda esta versión del análisis en el historial' : 'Esperando el tipo de cambio'}>{tcInfo?.valor ? 'Guardar foto del análisis' : 'Esperando el dólar…'}</button>}>
      <div className="form-row" style={{ alignItems: 'end' }}>
        <div className="form-group"><label className="form-label">Unidades del lote</label>
          <input className="form-input mono" type="number" value={unidades ?? ''} onChange={e => setUnidades(e.target.value ? Number(e.target.value) : null)} placeholder="MOQ" /></div>
        <div className="form-group"><div className="cz-fuente">TC {tcInfo.tipo}: {tcInfo.valor ? fmtARS(tcInfo.valor) : 'sin dato'} ({tcInfo.fuente})</div></div>
      </div>
      {faltan.length > 0 && <div className="cz-aviso" style={{ marginBottom: 12 }}>Falta: {faltan.join(', ')}</div>}

      {costeo.ok && (
        <table className="cz-table" style={{ marginBottom: 12 }}>
          <thead><tr><th>Envío</th><th className="cz-num">Costo neto/u</th><th className="cz-num">Desembolso total</th><th className="cz-num">Créditos fiscales</th><th>Tiempo</th></tr></thead>
          <tbody>
            {['courier', 'maritimo'].map(m => (
              <tr key={m} style={costeo.recomendado === m ? { fontWeight: 600 } : undefined}>
                <td>{m === 'courier' ? 'Courier' : 'Marítimo LCL'}{costeo.recomendado === m ? ' ✓' : ''}</td>
                <td className="cz-num">{fmtARS(costeo[m].costoUnitNetoARS)}</td>
                <td className="cz-num">{fmtARS(costeo[m].desembolsoARS)}</td>
                <td className="cz-num">{fmtUSD(costeo[m].creditosFiscalesUSD)}</td>
                <td>{costeo[m].tiempo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="cz-kpis">
        <Kpi label="Precio de venta" value={precioVenta.valor ? fmtARS(precioVenta.valor) : '—'} fuente={precioVenta.fuente ? `${precioVenta.fuente} (confianza ${precioVenta.confianza})` : null} />
        <Kpi label="Ventas por mes (lote)" value={<span className="cz-rango">{v.base == null ? '—' : `${v.pesimista} · ${v.base} · ${v.optimista}`}</span>} fuente={v.base == null ? v.metodo : `pesimista · base · optimista — confianza ${v.confianza}`} />
        {s.ok && <>
          <Kpi label="Margen sobre precio" value={pct(s.margen.margenSPrecio)} fuente={`${fmtARS(s.margen.margen)} por unidad, sin IVA`} />
          <Kpi label="Margen sobre costo" value={<>{pct(s.margen.margenSCosto)} <span className={`cz-badge ${s.margen.estado.toLowerCase()}`}>{s.margen.estado}</span></>} />
          <Kpi label="Capital inmovilizado" value={fmtARS(s.capitalInmovilizadoARS)} fuente={`${s.unidades} u por ${s.modo === 'courier' ? 'courier' : 'marítimo'}`} />
          <Kpi label="Meses para vender" value={s.mesesParaVender?.base ? fmt(s.mesesParaVender.base, 1) : '—'} fuente={s.mesesParaVender?.pesimista ? `entre ${fmt(s.mesesParaVender.optimista, 1)} y ${fmt(s.mesesParaVender.pesimista, 1)}` : null} />
          <Kpi label="Retorno del lote" value={pct(s.roiLotePct)} fuente={s.roiMensualPct != null ? `${pct(s.roiMensualPct)} por mes en el escenario base` : null} />
          <Kpi label="Equilibrio" value={s.puntoEquilibrioNetoU != null ? `${s.puntoEquilibrioNetoU} u` : '—'}
            fuente={[
              s.puntoEquilibrioU != null && `${s.puntoEquilibrioU} u para recuperar todo el desembolso (antes de computar los créditos fiscales)`,
              s.tcEquilibrio && `TC de equilibrio ${fmtARS(s.tcEquilibrio)}`,
            ].filter(Boolean).join(' · ') || null} />
        </>}
      </div>
      {v.base != null && <div className="cz-fuente" style={{ marginTop: 6 }}>{v.metodo}. Fuentes: {v.fuentes.join('; ')}</div>}

      {s.ok && (
        <table className="cz-table" style={{ marginTop: 12 }}>
          <thead><tr><th>Tipo de cambio</th><th className="cz-num">Margen/u</th><th className="cz-num">Sobre precio</th><th>Estado</th></tr></thead>
          <tbody>{s.sensibilidadTC.map(x => (
            <tr key={x.deltaPct}><td>{x.deltaPct > 0 ? '+' : ''}{x.deltaPct}% ({fmtARS(x.tc)})</td><td className="cz-num">{fmtARS(x.margen)}</td><td className="cz-num">{pct(x.margenSPrecio)}</td><td><span className={`cz-badge ${x.estado.toLowerCase()}`}>{x.estado}</span></td></tr>
          ))}</tbody>
        </table>
      )}

      <div className="cz-grid2" style={{ marginTop: 14 }}>
        <div>
          <div className="form-label">Reglas duras {reglas.pasa ? '· pasa' : '· no pasa'}</div>
          <ul className="cz-list">
            {reglas.excluidoPor.map(r => <li key={r.clave} style={{ color: 'var(--neg)' }}>✕ {r.mensaje}</li>)}
            {reglas.marcas.map(r => <li key={r.clave} style={{ color: 'var(--warn)' }}>⚠ {r.mensaje}</li>)}
            {reglas.cumple.map(r => <li key={r.clave}>✓ {r.mensaje}</li>)}
            {reglas.sinDato.length > 0 && <li className="cz-fuente">Sin dato para {reglas.sinDato.length} reglas</li>}
          </ul>
        </div>
        <div>
          <div className="form-label">Puntaje {puntaje.total ?? '—'} <span className="cz-fuente">(cobertura {puntaje.cobertura}%)</span></div>
          {puntaje.criterios.map(c => (
            <div key={c.clave} className="cz-criterio">
              <span>{c.nombre} <span className="cz-fuente">· peso {c.peso} · {c.porque}</span></span>
              <span className="cz-num">{c.valor ?? '—'}</span>
              <div className="cz-barra"><span style={{ width: `${c.valor ?? 0}%` }} /></div>
            </div>
          ))}
        </div>
      </div>
    </Seccion>
  )
}

// ── Evaluación IA ───────────────────────────────────────────────────────────
// Lo que la IA encontró en la web antes de evaluar, con sus fuentes
export function InvestigacionWeb({ inv }) {
  if (!inv.resumen) return inv.error ? <div className="cz-fuente" style={{ marginTop: 8 }}>Investigación web: {inv.error}</div> : null
  return (
    <details style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer', fontSize: 13 }}>Investigación web ({inv.fuentes.length} fuentes)</summary>
      <p style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{inv.resumen}</p>
      <ul className="cz-list">
        {inv.fuentes.map(f => <li key={f.url}><a href={f.url} target="_blank" rel="noreferrer noopener">{f.titulo}</a>{f.cita && <span className="cz-fuente"> — “{f.cita}”</span>}</li>)}
      </ul>
    </details>
  )
}

export function EvaluacionIA({ evaluacion, onEvaluar, evaluando }) {
  const r = evaluacion?.resultado
  return (
    <Seccion titulo="Evaluación con IA" extra={<button className="btn-sm" disabled={evaluando} onClick={onEvaluar}>{evaluando ? 'Evaluando…' : r ? 'Volver a evaluar' : 'Evaluar con IA'}</button>}>
      {!r && <div className="cz-fuente">La IA lee el análisis, tu perfil, tus reglas y tus decisiones parecidas. Recomienda; la decisión es tuya.</div>}
      {r && (
        <>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 20 }}>{r.puntaje}</strong><Veredicto valor={r.recomendacion} />
            <span className="cz-fuente">{evaluacion.modelo} · {fechaHora(evaluacion.created_at || Date.now())}{evaluacion.costo_usd != null ? ` · US$${Number(evaluacion.costo_usd).toFixed(3)}` : ''}</span>
          </div>
          <p style={{ margin: '0 0 10px', fontSize: 14 }}>{r.resumen}</p>
          <div className="cz-grid2">
            <div><div className="form-label">Fortalezas</div><ul className="cz-list">{r.fortalezas.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
            <div><div className="form-label">Riesgos</div><ul className="cz-list">{r.riesgos.map((x, i) => <li key={i}>{x.riesgo} <span className="cz-fuente">({x.severidad})</span></li>)}</ul></div>
            <div><div className="form-label">Preguntas para el proveedor</div><ul className="cz-list">{r.preguntas_proveedor.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
            <div>
              <div className="form-label">NCM sugerido</div>
              <div style={{ fontSize: 13 }}>{r.ncm_sugerido ? `${r.ncm_sugerido.codigo} — ${r.ncm_sugerido.descripcion} (confianza ${r.ncm_sugerido.confianza}, a confirmar con el despachante)` : '—'}</div>
              {r.datos_faltantes.length > 0 && <><div className="form-label" style={{ marginTop: 8 }}>Datos que faltan</div><ul className="cz-list">{r.datos_faltantes.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
            </div>
          </div>
          <details style={{ marginTop: 8 }}><summary style={{ cursor: 'pointer', fontSize: 13 }}>Explicación completa</summary><p style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{r.explicacion}</p></details>
          {r.investigacion_web && <InvestigacionWeb inv={r.investigacion_web} />}
        </>
      )}
    </Seccion>
  )
}

// ── Decisión ────────────────────────────────────────────────────────────────
// Se abre desde el veredicto con "Decidir". La foto del análisis queda guardada con la decisión.
export function Decision({ candidato, recomendacionIa, onDecidir, onImportar, onCancelar }) {
  const [d, setD] = useState(null)
  const [motivo, setMotivo] = useState('otro')
  const [texto, setTexto] = useState('')
  const [cantidad, setCantidad] = useState('')
  return (
    <div className="cz-decidir">
      <div className="cz-decision" role="group" aria-label="Decisión">
        {DECISIONES.map(x => <button key={x.id} className={`btn-sm ${d === x.id ? 'sel' : ''}`} aria-pressed={d === x.id} onClick={() => setD(x.id)}>{x.nombre}</button>)}
        {onCancelar && <button className="btn-sm fantasma" onClick={onCancelar}>Cancelar</button>}
      </div>
      {d && (
        <div className="form-row" style={{ marginTop: 12, alignItems: 'end' }}>
          <div className="form-group"><label className="form-label">Motivo</label>
            <select className="form-input" value={motivo} onChange={e => setMotivo(e.target.value)}>{Object.entries(MOTIVOS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></div>
          <div className="form-group" style={{ flex: 2 }}><label className="form-label">Detalle</label><input className="form-input" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Por qué (alimenta el criterio de la IA)" /></div>
          {['traer', 'testear'].includes(d) && <div className="form-group"><label className="form-label">Cantidad de prueba</label><input className="form-input mono" type="number" value={cantidad} onChange={e => setCantidad(e.target.value)} /></div>}
          <div className="form-group"><button className="btn-sm primary" onClick={() => { onDecidir({ decision: d, motivoCodigo: motivo, motivoTexto: texto, cantidadPrueba: cantidad ? Number(cantidad) : null, recomendacionIa }); setD(null); setTexto('') }}>Confirmar</button></div>
        </div>
      )}
      {candidato.estado === 'aprobado' && !candidato.importacion_id && onImportar && (
        <div style={{ marginTop: 12 }}>
          <button className="btn-sm primary" onClick={onImportar}>Pasar a importación →</button>
          <span className="cz-fuente" style={{ marginLeft: 8 }}>Crea la importación y el producto en el catálogo con este costeo</span>
        </div>
      )}
    </div>
  )
}

export function Historial({ candidato, decisiones, onBorrar }) {
  return (
    <Seccion titulo="Historial">
      {candidato.importacion_id && <p className="cz-texto">Importación #{candidato.importacion_id} · producto #{candidato.producto_id} en el catálogo</p>}
      {decisiones.length > 0
        ? <ul className="cz-list">
            {decisiones.map(x => <li key={x.id}>{new Date(x.created_at).toLocaleDateString('es-AR')}: <strong>{DECISIONES.find(y => y.id === x.decision)?.nombre}</strong> · {MOTIVOS[x.motivo_codigo]}{x.motivo_texto ? ` — ${x.motivo_texto}` : ''}{x.origen === 'planilla' ? ' (planilla)' : ''}</li>)}
          </ul>
        : <p className="cz-fuente">Todavía no hay decisiones sobre este producto.</p>}
      {onBorrar && <div style={{ marginTop: 18 }}><button className="btn-sm danger" onClick={onBorrar}>Borrar candidato</button></div>}
    </Seccion>
  )
}

// ── Resumen ─────────────────────────────────────────────────────────────────
// Lo que falta para decidir con confianza, a partir de lo cargado: [cumplido, texto]
export function queFalta({ candidato, cotizacion, observaciones, ncmFila, supuestos }) {
  const comparables = observaciones.filter(o => o.tipo === 'comparable').length
  const demanda = observaciones.some(o => ['mensual', 'delta', 'acumulado'].includes(o.tipo))
  return [
    !cotizacion ? [false, 'Falta la cotización del proveedor']
      : cotizacion.verificado ? [true, `Cotización verificada${cotizacion.proveedor ? ` · ${cotizacion.proveedor}` : ''}`]
        : [false, 'La cotización todavía no está verificada'],
    comparables ? [true, `${comparables} ${comparables === 1 ? 'comparable' : 'comparables'} en ML Argentina`] : [false, 'Sin comparables de ML Argentina'],
    demanda ? [true, 'Dato de demanda del mercado'] : [false, 'Sin dato de demanda del mercado'],
    ncmFila ? [true, `NCM ${ncmFila.ncm} con derecho de importación`] : [false, candidato.ncm ? `El NCM ${candidato.ncm} no está en tu tabla` : 'Falta el NCM'],
    ...(candidato.intervenciones || []).map(i => [false, `Requiere ${NOMBRE_INTERVENCION[i] || i}: sumá el costo de la homologación`]),
    ...(supuestos?.capitalDisponibleARS ? [] : [[false, 'Cargá tu capital disponible en Criterios']]),
  ]
}

function Resumen({ analisis, faltan, evaluacion, onVerIA }) {
  const s = analisis.simulacion
  const r = analisis.reglas
  const incumplidas = [...r.excluidoPor, ...r.marcas]
  return (
    <div className="cz-resumen">
      <Seccion titulo="Qué falta para decidir con confianza">
        <ul className="cz-checklist">{faltan.map(([ok, t]) => <li key={t} className={ok ? 'ok' : 'pendiente'}><span aria-hidden="true">{ok ? '✓' : '!'}</span>{t}</li>)}</ul>
      </Seccion>
      {s.ok && (
        <Seccion titulo="Si cambia el dólar">
          <table className="cz-table compacta"><tbody>{s.sensibilidadTC.map(x => (
            <tr key={x.deltaPct}>
              <td>{x.deltaPct === 0 ? 'Hoy' : `${x.deltaPct > 0 ? '+' : '−'}${Math.abs(x.deltaPct)} %`}</td>
              <td className="cz-num">{fmtARS(x.tc)}</td>
              <td className={`cz-num cz-estado-margen ${x.estado.toLowerCase()}`}>{pct(x.margenSPrecio)}</td>
            </tr>
          ))}</tbody></table>
          {s.tcEquilibrio && <div className="cz-fuente" style={{ marginTop: 8 }}>El margen llega a cero con el dólar a {fmtARS(s.tcEquilibrio)}</div>}
        </Seccion>
      )}
      <Seccion titulo={incumplidas.length ? `${incumplidas.length} ${incumplidas.length === 1 ? 'regla no se cumple' : 'reglas no se cumplen'}` : 'Cumple tus reglas'}>
        <ul className="cz-checklist">
          {incumplidas.map(x => <li key={x.clave} className={x.modo === 'excluir' ? 'no' : 'pendiente'}><span aria-hidden="true">{x.modo === 'excluir' ? '✕' : '!'}</span>{x.mensaje}</li>)}
          {!incumplidas.length && <li className="ok"><span aria-hidden="true">✓</span>{r.cumple.length} reglas cumplidas</li>}
          {r.sinDato.length > 0 && <li className="sindato"><span aria-hidden="true">·</span>{r.sinDato.length} sin dato todavía</li>}
        </ul>
      </Seccion>
      {evaluacion?.resultado && (
        <Seccion titulo="Lo que dice la IA" extra={<button className="btn-sm fantasma" onClick={onVerIA}>Ver completa</button>}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}><Veredicto valor={evaluacion.resultado.recomendacion} /><span className="cz-fuente">puntaje {evaluacion.resultado.puntaje}</span></div>
          <p className="cz-texto">{evaluacion.resultado.resumen}</p>
        </Seccion>
      )}
    </div>
  )
}

// ── Etapas, veredicto e indicadores ─────────────────────────────────────────
function Etapas({ etapa }) {
  const actual = CARRILES.findIndex(k => k.id === carrilDe(etapa).id)
  return (
    <ol className="cz-etapas" aria-label="Etapa del candidato">
      {CARRILES.map((k, i) => <li key={k.id} className={i < actual ? 'hecha' : i === actual ? 'actual' : ''} aria-current={i === actual ? 'step' : undefined}>{i < actual ? '✓ ' : ''}{k.nombre}</li>)}
    </ol>
  )
}

function PanelVeredicto({ v, estado, ultimaDecision, decidiendo, children, onDecidir, onEvaluar, evaluando, onVerCalculo }) {
  return (
    <section className={`cz-veredicto-panel r${v.rec || 0}`} aria-label="Veredicto">
      <div className="cz-veredicto-cab">
        {v.rec ? <Veredicto valor={v.rec} /> : <span className="cz-veredicto r0"><i aria-hidden="true" />Faltan datos</span>}
        <span className="cz-fuente">Recomendación del motor{v.puntaje != null ? ` · puntaje ${v.puntaje}/100 con el ${v.cobertura} % de los datos` : ''}</span>
        {estado !== 'activo' && <span className="cz-decidido">Decidiste <EstadoDecision estado={estado} />{ultimaDecision ? ` el ${new Date(ultimaDecision.created_at).toLocaleDateString('es-AR')}` : ''}</span>}
      </div>
      <h2 className="cz-veredicto-titulo">{v.titulo}</h2>
      {v.texto && <p className="cz-texto">{v.texto}</p>}
      {v.cambiaria.length > 0 && (
        <div className="cz-cambiaria">
          <div className="cz-kpi-label">Qué lo cambiaría</div>
          <ul>{v.cambiaria.map(x => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      {decidiendo ? children : (
        <div className="cz-acciones">
          <button className="btn-sm primary" onClick={onDecidir}>Decidir</button>
          <button className="btn-sm" disabled={evaluando} onClick={onEvaluar}>{evaluando ? 'Evaluando…' : 'Evaluar con IA'}</button>
          <button className="btn-sm fantasma" onClick={onVerCalculo}>Ver el cálculo completo</button>
        </div>
      )}
    </section>
  )
}

function Indicadores({ analisis }) {
  const s = analisis.simulacion
  const v = analisis.ventasMes
  const pv = analisis.precioVenta
  const envio = s.ok ? (s.modo === 'courier' ? 'courier' : 'marítimo') : null
  return (
    <div className="cz-indicadores">
      <Kpi label="Precio de venta" value={pv.valor ? fmtARS(pv.valor) : '—'} fuente={pv.fuente || 'Sin comparables'} />
      <Kpi label="Margen sobre precio" value={s.ok ? pct(s.margen.margenSPrecio) : '—'} fuente={s.ok ? `sin IVA, por ${envio}` : 'Falta costear'} destacado />
      <Kpi label="Ventas por mes" value={v.base == null ? '—' : `${v.pesimista}–${v.optimista}`} fuente={v.base == null ? 'Sin dato de demanda' : `unidades · base ${v.base}`} />
      <Kpi label="Capital de la prueba" value={s.ok ? compacto(s.capitalInmovilizadoARS) : '—'} fuente={s.ok ? `${s.unidades} u por ${envio}` : null} />
      <Kpi label="Equilibrio" value={s.ok && s.puntoEquilibrioNetoU != null ? `${s.puntoEquilibrioNetoU} u` : '—'} fuente={s.ok ? 'con créditos fiscales' : null} />
    </div>
  )
}

const PESTAÑAS = [['resumen', 'Resumen'], ['mercado', 'Mercado'], ['cotizacion', 'Cotización'], ['ficha', 'Ficha'], ['calculo', 'Cálculo'], ['ia', 'Evaluación IA'], ['historial', 'Historial']]

// Lo que el tablero muestra del candidato; si cambia, se guarda solo
const resumenDe = (puntaje, recomendacion, a) => JSON.stringify([
  puntaje ?? null, recomendacion ?? null, Math.round((a?.simulacion?.margen?.margenSPrecio ?? NaN) * 10), (a?.faltan || []).join('|'),
])

// ── Contenedor ──────────────────────────────────────────────────────────────
export default function CandidatoDetalle({ id, tcRates, onClose, onCambio }) {
  const showToast = useToast()
  const [data, setData] = useState(null)
  const [ctx, setCtx] = useState({ perfil: null, reglas: [], ncm: [] })
  const [unidades, setUnidades] = useState(null)
  const [evaluando, setEvaluando] = useState(false)
  const [tab, setTab] = useState('resumen')
  const [decidiendo, setDecidiendo] = useState(false)

  const recargar = () => cargarCandidato(id).then(setData).catch(err => showToast(err.message, 'error'))
  useEffect(() => { recargar() }, [id])
  useEffect(() => {
    Promise.all([cargarPerfil(), cargarReglas(), cargarNcm()])
      .then(([perfil, reglas, ncm]) => setCtx({ perfil, reglas, ncm }))
      .catch(() => {})
  }, [])

  const s = supuestosEfectivos(ctx.perfil)
  const tcInfo = s.tc
    ? { tipo: s.tipoTc, valor: Number(s.tc), fuente: 'fijado en el perfil' }
    : { tipo: s.tipoTc, valor: tcRates?.[s.tipoTc] ?? null, fuente: `dolarapi, ${new Date().toLocaleDateString('es-AR')}` }

  const ncmFila = useMemo(() => {
    const codigo = data?.candidato?.ncm
    if (!codigo) return null
    return ctx.ncm.find(n => n.ncm === codigo && n.org_id) || ctx.ncm.find(n => n.ncm === codigo) || null
  }, [data?.candidato?.ncm, ctx.ncm])

  const analisis = useMemo(() => data && analizarDesdeFilas({
    candidato: data.candidato, cotizacion: data.cotizaciones[0], observaciones: data.observaciones,
    perfil: ctx.perfil, ncm: ncmFila, reglas: ctx.reglas, unidades: unidades ?? undefined, tc: tcInfo.valor,
  }), [data, ctx, ncmFila, unidades, tcInfo.valor])

  // El resumen del candidato (puntaje, veredicto, margen, lo que falta y la etapa) se actualiza solo.
  // Sin tipo de cambio el análisis está incompleto: no se guarda.
  const resumenActual = analisis && tcInfo.valor ? resumenDe(analisis.puntaje.total, analisis.recomendacion, analisis) : null
  useEffect(() => {
    if (!resumenActual || !data) return
    const c = data.candidato
    const etapa = avanzarA(c.etapa, analisis.simulacion.ok ? 'simulado' : analisis.costeo.ok ? 'cotizado' : 'detectado')
    // El análisis se recalcula, pero el origen (links, motivo, si falta validar en ML) se conserva.
    // Si un guardado anterior lo borró, se recupera de la observación que dejó la idea.
    const radar = c.analisis?.radar ?? radarDeObservaciones(data.observaciones)
    const reparar = !c.analisis?.radar && radar
    if (!etapa && !reparar && resumenDe(c.score_total, c.recomendacion, c.analisis) === resumenActual) return
    const t = setTimeout(async () => {
      try {
        await actualizarCandidato(c.id, {
          analisis: conOrigen(analisis, { ...c.analisis, radar }), score_total: analisis.puntaje.total, recomendacion: analisis.recomendacion,
          ...(etapa && { etapa }), ...(reparar && !c.url_origen && radar.fuentes?.[0]?.url && { url_origen: radar.fuentes[0].url }),
        })
        await recargar(); onCambio()
      } catch (err) { showToast(err.message, 'error') }
    }, 1200)
    return () => clearTimeout(t)
  }, [resumenActual, data?.candidato?.id])

  if (!data) return <div className="cz-detalle"><div className="cz-detalle-body">Cargando…</div></div>
  const { candidato, cotizaciones, observaciones, evaluaciones, decisiones } = data
  const radar = candidato.analisis?.radar ?? radarDeObservaciones(observaciones)
  const links = linksDeOrigen(candidato, observaciones)
  const reglasPerfil = reglasDeFilas(ctx.reglas)
  const minimo = clave => reglasPerfil.find(r => r.clave === clave)?.valor
  const v = {
    ...veredictoDe(analisis, { minSPrecio: minimo('margen_min_s_precio') ?? 20, minSCosto: minimo('margen_min_s_costo') ?? 50 }),
    puntaje: analisis.puntaje.total, cobertura: analisis.puntaje.cobertura,
  }

  const guardarCandidato = async cambios => {
    try { await actualizarCandidato(candidato.id, cambios); await recargar(); onCambio() } catch (err) { showToast(err.message, 'error') }
  }
  const evaluar = async () => {
    setEvaluando(true)
    try {
      const r = await apiCazador('evaluar', { candidato_id: candidato.id, tc: tcInfo.valor, unidades: unidades ?? undefined })
      showToast(r.evaluacion._cache ? 'Evaluación sin cambios (de la caché)' : `Evaluado (US$${r.evaluacion._costoUsd?.toFixed(3)})`, 'success')
      await recargar(); onCambio(); setTab('ia')
    } catch (err) { showToast(err.message, 'error') } finally { setEvaluando(false) }
  }
  const guardarFoto = async () => {
    try { await guardarSimulacion({ candidato, cotizacionId: cotizaciones[0]?.id, analisis, unidades: analisis.supuestos.unidades }); showToast('Foto del análisis guardada', 'success'); await recargar(); onCambio() } catch (err) { showToast(err.message, 'error') }
  }
  const confirmarDecision = async args => {
    try {
      // La foto del análisis queda junto a la decisión, para aprender después
      if (tcInfo.valor && analisis.costeo.ok) await guardarSimulacion({ candidato, cotizacionId: cotizaciones[0]?.id, analisis, unidades: analisis.supuestos.unidades })
      await decidir({ candidato: { ...candidato, analisis, score_total: analisis.puntaje.total }, ...args })
      showToast(`Decidiste: ${DECISIONES.find(x => x.id === args.decision).nombre}`, 'success')
      setDecidiendo(false); await recargar(); onCambio()
    } catch (err) { showToast(err.message, 'error') }
  }
  const importar = async () => {
    try { const r = await pasarAImportacion({ candidato, cotizacion: cotizaciones[0], analisis }); showToast(`Importación #${r.importacionId} creada`, 'success'); await recargar(); onCambio() } catch (err) { showToast(err.message, 'error') }
  }
  const borrar = async () => {
    if (!window.confirm('¿Borrar este candidato y todo su historial? No se puede deshacer.')) return
    try { await borrarCandidato(candidato.id); onCambio(); onClose() } catch (err) { showToast(err.message, 'error') }
  }

  return (
    <div className="cz-detalle" role="dialog" aria-label={candidato.titulo}>
      <div className="cz-detalle-head">
        <div className="cz-detalle-titulo">
          <div className="cz-meta">
            <Senal>{senalDe({ ...candidato, radar: radar?.por_que, radar_origen: radar?.origen, radar_ml_no_validado: radar?.mlNoValidado })}</Senal>
            <span>ingresó {haceCuanto(candidato.created_at)}</span>
            {links.length > 0 && (
              <span className="cz-origen">Origen: {links.slice(0, 3).map((l, i) => (
                <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener" title={l.url}>{i === 0 ? l.host : (l.titulo || l.host)} ↗</a>
              ))}{links.length > 3 && ` +${links.length - 3}`}</span>
            )}
          </div>
          <input className="cz-titulo-input" aria-label="Nombre del producto" defaultValue={candidato.titulo} onBlur={e => e.target.value !== candidato.titulo && guardarCandidato({ titulo: e.target.value })} />
        </div>
        <select className="form-input cz-etapa-select" aria-label="Etapa" value={candidato.etapa} onChange={e => guardarCandidato({ etapa: e.target.value })}>
          {ETAPAS.map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
        </select>
        <button className="btn-sm" onClick={onClose} aria-label="Cerrar">Cerrar</button>
      </div>
      <div className="cz-detalle-body">
        <Etapas etapa={candidato.etapa} />
        <PanelVeredicto v={v} estado={candidato.estado} ultimaDecision={decisiones[0]} decidiendo={decidiendo}
          onDecidir={() => setDecidiendo(true)} onEvaluar={evaluar} evaluando={evaluando} onVerCalculo={() => setTab('calculo')}>
          <Decision candidato={candidato} recomendacionIa={evaluaciones[0]?.recomendacion} onDecidir={confirmarDecision}
            onImportar={importar} onCancelar={() => setDecidiendo(false)} />
        </PanelVeredicto>
        <Indicadores analisis={analisis} />
        <div className="cz-pestanas" role="tablist" aria-label="Datos del candidato">
          {PESTAÑAS.map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className={`cz-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{n}</button>)}
        </div>
        {tab === 'resumen' && <Resumen analisis={analisis} evaluacion={evaluaciones[0]} onVerIA={() => setTab('ia')}
          faltan={queFalta({ candidato, cotizacion: cotizaciones[0], observaciones, ncmFila, supuestos: s })} />}
        {tab === 'mercado' && <Mercado candidato={candidato} observaciones={observaciones} onCambio={async () => { await recargar(); onCambio() }} />}
        {tab === 'cotizacion' && <Cotizacion candidato={candidato} cotizacion={cotizaciones[0]} onGuardada={async () => { await recargar(); onCambio() }} />}
        {tab === 'ficha' && <Ficha candidato={candidato} ncmFila={ncmFila} onGuardar={guardarCandidato} />}
        {tab === 'calculo' && <Analisis analisis={analisis} tcInfo={tcInfo} unidades={unidades} setUnidades={setUnidades} onGuardar={guardarFoto} />}
        {tab === 'ia' && <EvaluacionIA evaluacion={evaluaciones[0]} onEvaluar={evaluar} evaluando={evaluando} />}
        {tab === 'historial' && <Historial candidato={candidato} decisiones={decisiones} onBorrar={borrar} />}
        <p className="cz-fuente">Todo lo que cargás se guarda solo.</p>
      </div>
    </div>
  )
}
