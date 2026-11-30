import { useEffect, useState } from 'react'
import { useToast } from '../../contexts/ToastContext.jsx'
import { apiCazador, listarBarridos, guardarBarrido, borrarBarrido, listarRuns, listarAlertas, marcarAlerta, cargarPerfil } from '../../lib/cazador/db.js'
import { SITIOS, DIAS, NOMBRES_CATEGORIAS } from '../../lib/cazador/barridos.js'
import { supuestosEfectivos } from '../../lib/cazador/perfil.js'
import FuentesWebPanel from './FuentesWebPanel.jsx'
import { refreshMeliConnectionStatus } from '../../lib/meli.js'
import { fechaHora } from './comunes.jsx'

// Cuándo toca el próximo barrido programado; si la fecha ya pasó, se dice que está atrasado y por qué puede ser
export function textoProximo(b, mlConectado, ahora = Date.now()) {
  if (!b.proximo_run_at) return null
  const f = new Date(b.proximo_run_at)
  if (f.getTime() >= ahora - 15 * 60_000) return `Próximo: ${fechaHora(f)}`
  const usaMl = b.sites?.length > 0
  return `Atrasado: debía correr el ${fechaHora(f)}${usaMl && mlConectado === false ? ' (necesita Mercado Libre conectado)' : ''}`
}

// Qué leyó cada corrida: los países de ML o, si fue solo de fuentes web, eso
export function mercadosDeRun(r) {
  const sites = r.parametros?.sites || []
  if (sites.length) return sites.join(', ')
  return r.parametros?.fuentes?.length ? 'Fuentes web' : '—'
}

function SelectorMercados({ sites, setSites, categorias, setCategorias, sugeridas }) {
  const [otra, setOtra] = useState('')
  const alternar = (lista, set, v) => set(lista.includes(v) ? lista.filter(x => x !== v) : [...lista, v])
  const todas = [...new Set([...sugeridas, ...categorias])]
  return (
    <>
      <div className="form-group"><label className="form-label">Mercados</label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
          {SITIOS.map(s => <label key={s.id}><input type="checkbox" checked={sites.includes(s.id)} onChange={() => alternar(sites, setSites, s.id)} /> {s.nombre}</label>)}
        </div></div>
      <div className="form-group"><label className="form-label">Categorías (IDs de ML Argentina; se traducen a cada país)</label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
          {todas.map(c => <label key={c}><input type="checkbox" checked={categorias.includes(c)} onChange={() => alternar(categorias, setCategorias, c)} /> {NOMBRES_CATEGORIAS[c] || c}</label>)}
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <input className="form-input mono" style={{ width: 160 }} value={otra} onChange={e => setOtra(e.target.value.toUpperCase())} placeholder="MLA1234" />
          <button className="btn-sm" disabled={!/^MLA\d+$/.test(otra)} onClick={() => { setCategorias([...categorias, otra]); setOtra('') }}>+ Categoría</button>
        </div></div>
    </>
  )
}

export default function BarridosPanel({ onAbrirTablero }) {
  const showToast = useToast()
  const [perfil, setPerfil] = useState(null)
  const [alertas, setAlertas] = useState([])
  const [barridos, setBarridos] = useState([])
  const [runs, setRuns] = useState([])
  const [sites, setSites] = useState(['MLB', 'MLM'])
  const [categorias, setCategorias] = useState(['MLA1648'])
  const [corriendo, setCorriendo] = useState(false)
  const [nuevo, setNuevo] = useState(null)
  const [mlConectado, setMlConectado] = useState(null)
  const [busqueda, setBusqueda] = useState('')
  const [sitesBusqueda, setSitesBusqueda] = useState(['MLB', 'MLM'])

  const recargar = () => Promise.all([listarAlertas(), listarBarridos(), listarRuns()])
    .then(([a, b, r]) => { setAlertas(a); setBarridos(b); setRuns(r) })
    .catch(err => showToast(err.message, 'error'))

  useEffect(() => {
    recargar()
    refreshMeliConnectionStatus().then(c => setMlConectado(!!c)).catch(() => {})
    cargarPerfil().then(p => { setPerfil(p); const s = supuestosEfectivos(p); setSites(s.sitesBarrido); setCategorias(s.categorias.slice(0, 2)) }).catch(() => {})
  }, [])

  const sugeridas = supuestosEfectivos(perfil).categorias
  const correr = async (cuerpo) => {
    setCorriendo(true)
    try {
      const r = await apiCazador('barrido-correr', cuerpo)
      showToast(r.aviso, 'success')
      recargar()
      return true
    } catch (err) { showToast(err.message, 'error') } finally { setCorriendo(false) }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {alertas.length > 0 && (
        <div className="card"><div className="card-header">Novedades</div><div className="card-body">
          {alertas.map(a => (
            <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', borderBottom: '1px dashed var(--line)' }}>
              <div style={{ flex: 1 }}><strong>{a.titulo}</strong><div className="cz-fuente">{a.cuerpo} · {fechaHora(a.created_at)}</div></div>
              <button className="btn-sm primary" onClick={() => { marcarAlerta(a.id).then(recargar); onAbrirTablero?.() }}>Ver candidatos</button>
              <button className="btn-sm" onClick={() => marcarAlerta(a.id).then(recargar)}>Marcar leída</button>
            </div>
          ))}
        </div></div>
      )}

      {mlConectado === false && (
        <div className="cz-aviso" role="status">
          <strong>Mercado Libre no está conectado.</strong> Los barridos de más vendidos y tendencias, y los programados, no van a correr hasta conectarlo en Integraciones.
          Mientras tanto podés leer solo tus fuentes web: las ideas entran con el link de cada ficha, sin comparar con ML.
        </div>
      )}

      <div className="card">
        <div className="card-header">Buscar un producto en otros mercados</div>
        <div className="card-body">
          <form onSubmit={e => { e.preventDefault(); correr({ sites: sitesBusqueda, busqueda }).then(ok => ok && setBusqueda('')) }}>
            <div className="form-group">
              <label className="form-label" htmlFor="cz-busqueda">Producto o rubro</label>
              <input id="cz-busqueda" className="form-input" maxLength={80} value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="freidora de aire, soporte de celular para auto, lámpara LED…" />
            </div>
            <div className="form-group"><label className="form-label">Dónde buscar</label>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
                {SITIOS.map(s => <label key={s.id}><input type="checkbox" checked={sitesBusqueda.includes(s.id)} onChange={() => setSitesBusqueda(sitesBusqueda.includes(s.id) ? sitesBusqueda.filter(x => x !== s.id) : [...sitesBusqueda, s.id])} /> {s.nombre}</label>)}
              </div></div>
            <button type="submit" className="btn-sm primary" disabled={corriendo || mlConectado === false || busqueda.trim().length < 3 || !sitesBusqueda.length}>
              {corriendo ? 'Encolando…' : `Buscar en ${sitesBusqueda.length} mercado(s)`}
            </button>
          </form>
          <div className="form-hint" style={{ marginTop: 6 }}>
            {mlConectado === false
              ? 'Necesita Mercado Libre conectado: la búsqueda usa el catálogo oficial de cada país.'
              : 'Busca en el catálogo de Mercado Libre de cada país (en portugués para Brasil) y trae hasta 10 productos por país, con el link de cada publicación y su competencia en ML Argentina.'}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">Correr un barrido ahora</div>
        <div className="card-body">
          <SelectorMercados sites={sites} setSites={setSites} categorias={categorias} setCategorias={setCategorias} sugeridas={sugeridas} />
          <button className="btn-sm primary" disabled={corriendo || !sites.length || !categorias.length} onClick={() => correr({ sites, categorias })}>
            {corriendo ? 'Encolando…' : `Barrer ${sites.length} mercado(s) × ${categorias.length} categoría(s)`}
          </button>{' '}
          <button className="btn-sm" disabled={corriendo || !categorias.length} onClick={() => correr({ solo_fuentes: true, categorias })}
            title="Lee solo tus fuentes web y refina con el modelo chico. No usa Mercado Libre ni el radar.">
            Leer solo las fuentes web
          </button>
          <div className="form-hint" style={{ marginTop: 6 }}>Lee los más vendidos y las búsquedas en tendencia de cada país y de sus subcategorías y, si el radar web está prendido en el perfil, busca en la web productos en alza. También lee tus fuentes web (abajo). Todo se compara con la competencia en ML Argentina y en Detectado queda solo lo que pasa tus reglas. Necesita Mercado Libre conectado.</div>
        </div>
      </div>

      <FuentesWebPanel />

      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Barridos programados</span>
          <button className="btn-sm" onClick={() => setNuevo({ nombre: 'Barrido semanal', sites, categorias, frecuencia: 'semanal', dia_semana: 1, activo: true })}>+ Programar</button>
        </div>
        <div className="card-body">
          {nuevo && (
            <div style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', padding: 12, marginBottom: 12 }}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Nombre</label><input className="form-input" value={nuevo.nombre} onChange={e => setNuevo({ ...nuevo, nombre: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Frecuencia</label>
                  <select className="form-input" value={nuevo.frecuencia} onChange={e => setNuevo({ ...nuevo, frecuencia: e.target.value })}><option value="semanal">Semanal</option><option value="diaria">Diaria</option><option value="manual">Solo manual</option></select></div>
                {nuevo.frecuencia === 'semanal' && <div className="form-group"><label className="form-label">Día</label>
                  <select className="form-input" value={nuevo.dia_semana} onChange={e => setNuevo({ ...nuevo, dia_semana: Number(e.target.value) })}>{DIAS.map((d, i) => <option key={i} value={i}>{d}</option>)}</select></div>}
              </div>
              <SelectorMercados sites={nuevo.sites} setSites={v => setNuevo({ ...nuevo, sites: v })} categorias={nuevo.categorias} setCategorias={v => setNuevo({ ...nuevo, categorias: v })} sugeridas={sugeridas} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-sm primary" onClick={async () => { try { await guardarBarrido(nuevo); setNuevo(null); recargar(); showToast('Barrido guardado', 'success') } catch (err) { showToast(err.message, 'error') } }}>Guardar</button>
                <button className="btn-sm" onClick={() => setNuevo(null)}>Cancelar</button>
              </div>
            </div>
          )}
          {!barridos.length && !nuevo && <div className="cz-fuente">Todavía no programaste barridos.</div>}
          <table className="cz-table">
            <tbody>
              {barridos.map(b => (
                <tr key={b.id}>
                  <td><strong>{b.nombre}</strong><div className="cz-fuente">{b.sites.join(', ')} · {b.categorias.map(c => NOMBRES_CATEGORIAS[c] || c).join(', ')}</div></td>
                  <td>{b.frecuencia === 'semanal' ? `Los ${DIAS[b.dia_semana ?? 1].toLowerCase()}` : b.frecuencia}{b.proximo_run_at && <div className="cz-fuente">{textoProximo(b, mlConectado)}</div>}</td>
                  <td><label style={{ fontSize: 13 }}><input type="checkbox" checked={b.activo} onChange={e => guardarBarrido({ ...b, activo: e.target.checked }).then(recargar)} /> Activo</label></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn-sm" disabled={corriendo} onClick={() => correr({ barrido_id: b.id })}>Correr</button>{' '}
                    <button className="btn-sm" onClick={() => setNuevo(b)}>Editar</button>{' '}
                    <button className="btn-sm danger" onClick={() => window.confirm('¿Borrar este barrido y su historial de corridas?') && borrarBarrido(b.id).then(recargar)}>Borrar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between' }}><span>Últimas corridas</span><button className="btn-sm" onClick={recargar}>Actualizar</button></div>
        <div className="card-body" style={{ overflowX: 'auto' }}>
          <table className="cz-table">
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Mercados</th><th>Estado</th><th className="cz-num">Nuevos</th><th className="cz-num">Descartados</th><th className="cz-num">Errores</th></tr></thead>
            <tbody>
              {runs.map(r => (
                <tr key={r.id}>
                  <td>{fechaHora(r.created_at)}</td><td>{r.modo}</td>
                  <td>{mercadosDeRun(r)}</td><td>{r.estado}</td>
                  <td className="cz-num">{r.nuevos}</td><td className="cz-num">{r.descartados}</td>
                  <td className="cz-num" title={(r.errores || []).map(e => e.error).join('\n')}>{(r.errores || []).length}</td>
                </tr>
              ))}
              {!runs.length && <tr><td colSpan={7} className="cz-fuente">Sin corridas todavía</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
