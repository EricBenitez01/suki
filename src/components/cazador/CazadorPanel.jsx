import { useEffect, useMemo, useState } from 'react'
import '../../styles/cazador.css'
import { useToast } from '../../contexts/ToastContext.jsx'
import { listarCandidatos, cargarPerfil, gastoIa, listarBarridos } from '../../lib/cazador/db.js'
import { ETAPAS, CARRILES, carrilDe } from '../../lib/cazador/perfil.js'
import NuevoCandidatoModal from './NuevoCandidatoModal.jsx'
import CandidatoDetalle from './CandidatoDetalle.jsx'
import PerfilReglas from './PerfilReglas.jsx'
import BarridosPanel from './BarridosPanel.jsx'
import AprendizajePanel from './AprendizajePanel.jsx'
import BienvenidaCazador from './BienvenidaCazador.jsx'

import { Veredicto, EstadoDecision, Senal, senalDe, haceCuanto } from './comunes.jsx'
import { hostDe } from '../../lib/cazador/origen.js'

const DECIDIDOS = ['aprobado', 'en_espera', 'descartado', 'importado']
const pct = v => (v == null ? '—' : `${Number(v).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %`)

// Tarjeta del tablero: por qué apareció, margen, puntaje, veredicto (o la decisión) y lo que falta
export function TarjetaCandidato({ c, onAbrir }) {
  const decidido = DECIDIDOS.includes(c.estado)
  const falta = !decidido && c.faltan?.[0]
  return (
    <button className="cz-card" onClick={() => onAbrir(c.id)}>
      <Senal>{senalDe(c)}</Senal>
      <div className="cz-card-title">{c.titulo}</div>
      <div className="cz-card-meta">{[c.url_origen && hostDe(c.url_origen), ETAPAS.find(e => e.id === c.etapa)?.nombre, haceCuanto(c.created_at || c.updated_at)].filter(Boolean).join(' · ')}</div>
      {c.radar && !c.margen && <div className="cz-card-motivo">{c.radar}</div>}
      {(c.margen != null || c.score_total != null) && (
        <div className="cz-card-metricas">
          <div><span>Margen</span><b>{pct(c.margen)}</b></div>
          <div><span>Puntaje</span><b>{c.score_total != null ? `${c.score_total} / 100` : '—'}</b></div>
        </div>
      )}
      <div className="cz-card-pie">
        {decidido ? <EstadoDecision estado={c.estado} /> : <Veredicto valor={c.recomendacion} />}
        {falta && <span className="cz-falta">Falta: {falta}</span>}
      </div>
    </button>
  )
}

function Tablero({ candidatos, onAbrir }) {
  const porCarril = useMemo(() => Object.fromEntries(CARRILES.map(k => [k.id, candidatos.filter(c => carrilDe(c.etapa).id === k.id)])), [candidatos])
  // En el celular se ve un carril por vez: arranca en el primero que tenga algo
  const [carril, setCarril] = useState(() => CARRILES.find(k => porCarril[k.id].length)?.id || CARRILES[0].id)
  return (
    <>
      <div className="cz-carriles-chips" role="tablist" aria-label="Carriles">
        {CARRILES.map(k => (
          <button key={k.id} role="tab" aria-selected={carril === k.id} className={`cz-chip ${carril === k.id ? 'active' : ''}`} onClick={() => setCarril(k.id)}>
            {k.nombre} <span>{porCarril[k.id].length}</span>
          </button>
        ))}
      </div>
      <div className="cz-board">
        {CARRILES.map(k => (
          <section key={k.id} className={`cz-col ${carril === k.id ? 'visible' : ''}`} aria-label={k.nombre}>
            <header className="cz-col-title"><span>{k.nombre}</span><span className="cz-cuenta">{porCarril[k.id].length}</span></header>
            <p className="cz-col-ayuda">{k.ayuda}</p>
            {porCarril[k.id].map(c => <TarjetaCandidato key={c.id} c={c} onAbrir={onAbrir} />)}
            {!porCarril[k.id].length && <div className="cz-col-vacia">Nada por acá todavía</div>}
          </section>
        ))}
      </div>
    </>
  )
}

const COLUMNAS = [
  { id: 'titulo', nombre: 'Producto' },
  { id: 'etapa', nombre: 'Etapa' },
  { id: 'margen', nombre: 'Margen', num: true },
  { id: 'score_total', nombre: 'Puntaje', num: true },
  { id: 'recomendacion', nombre: 'Veredicto' },
  { id: 'estado', nombre: 'Decisión' },
  { id: 'updated_at', nombre: 'Actualizado' },
]

function TablaCandidatos({ candidatos, onAbrir }) {
  const [orden, setOrden] = useState({ col: 'updated_at', desc: true })
  const filas = useMemo(() => [...candidatos].sort((a, b) => {
    const va = a[orden.col] ?? ''
    const vb = b[orden.col] ?? ''
    const r = va < vb ? -1 : va > vb ? 1 : 0
    return orden.desc ? -r : r
  }), [candidatos, orden])
  return (
    <div className="card"><div className="card-body" style={{ overflowX: 'auto', padding: 0 }}>
      <table className="cz-table">
        <thead>
          <tr>
            {COLUMNAS.map(c => (
              <th key={c.id} className={c.num ? 'cz-num' : ''} onClick={() => setOrden(o => ({ col: c.id, desc: o.col === c.id ? !o.desc : true }))}>
                {c.nombre}{orden.col === c.id ? (orden.desc ? ' ↓' : ' ↑') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.map(c => (
            <tr key={c.id} className="clic" onClick={() => onAbrir(c.id)}>
              <td><strong>{c.titulo}</strong><div className="cz-fuente">{senalDe(c)}{c.url_origen && <> · <a href={c.url_origen} target="_blank" rel="noreferrer noopener" onClick={e => e.stopPropagation()}>{hostDe(c.url_origen)} ↗</a></>}</div></td>
              <td>{ETAPAS.find(e => e.id === c.etapa)?.nombre}</td>
              <td className="cz-num">{pct(c.margen)}</td>
              <td className="cz-num">{c.score_total ?? '—'}</td>
              <td><Veredicto valor={c.recomendacion} /></td>
              <td><EstadoDecision estado={c.estado} /></td>
              <td>{new Date(c.updated_at).toLocaleDateString('es-AR')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div></div>
  )
}

function proximoBarrido(barridos, ahora = Date.now()) {
  const fechas = barridos.filter(b => b.activo && b.proximo_run_at).map(b => new Date(b.proximo_run_at)).sort((a, b) => a - b)
  if (!fechas.length) return null
  if (fechas[0].getTime() < ahora - 15 * 60_000) return 'el barrido programado está atrasado (mirá Barridos)'
  const f = fechas[0]
  return `el próximo barrido corre el ${f.toLocaleDateString('es-AR', { weekday: 'long' })} a las ${f.toLocaleTimeString('es-AR', { hour: 'numeric', minute: '2-digit' })}`
}

const PESTAÑAS = [['tablero', 'Tablero'], ['tabla', 'Tabla'], ['barridos', 'Barridos'], ['aprendizaje', 'Aprendizaje'], ['perfil', 'Criterios']]

export default function CazadorPanel({ tcRates, fichaRecibida = null, onFichaUsada }) {
  const showToast = useToast()
  const [tab, setTab] = useState('tablero')
  const [candidatos, setCandidatos] = useState([])
  const [cargando, setCargando] = useState(true)
  const [abierto, setAbierto] = useState(null)
  const [nuevo, setNuevo] = useState(false)
  const [filtro, setFiltro] = useState('activos')
  const [barridos, setBarridos] = useState([])

  const recargar = () => listarCandidatos()
    .then(setCandidatos)
    .catch(err => showToast(`No se pudieron cargar los candidatos: ${err.message}`, 'error'))
    .finally(() => setCargando(false))

  // Primera vez (sin perfil) → bienvenida. Plan sin Cazador → aviso (el servidor lo bloquea igual).
  const [perfilCargado, setPerfilCargado] = useState(null)
  const [sinPlan, setSinPlan] = useState(false)
  useEffect(() => {
    recargar()
    cargarPerfil().then(p => setPerfilCargado(p ? 'si' : 'no')).catch(() => setPerfilCargado('si'))
    gastoIa().catch(err => { if (err.code === 'plan_sin_cazador') setSinPlan(true) })
    listarBarridos().then(setBarridos).catch(() => {})
  }, [])

  // Página mandada con el botón "Enviar al Cazador": abre la carga de cotización ya completa
  useEffect(() => { if (fichaRecibida) setNuevo(true) }, [fichaRecibida])
  const cerrarNuevo = () => { setNuevo(false); onFichaUsada?.() }

  const visibles = candidatos.filter(c => filtro === 'todos' || (filtro === 'activos' ? c.estado !== 'descartado' : c.estado === filtro))
  const activos = candidatos.filter(c => c.estado === 'activo').length
  const resumen = [
    cargando ? null : `${activos} ${activos === 1 ? 'candidato activo' : 'candidatos activos'}`,
    proximoBarrido(barridos),
  ].filter(Boolean).join(' · ')

  return (
    <div>
      <div className="page-header cz-encabezado">
        <div>
          <h1 className="page-title">Cazador de productos</h1>
          <p className="page-subtitle">{resumen || 'Candidatos para importar, del primer dato a la decisión'}</p>
        </div>
        <div className="cz-acciones">
          <button className="btn-sm" onClick={() => setTab('barridos')}>Correr barrido</button>
          <button className="btn-sm primary" onClick={() => setNuevo(true)}>Nuevo candidato</button>
        </div>
      </div>

      {sinPlan && (
        <div className="cz-aviso" style={{ marginBottom: 16 }}>
          Tu plan no incluye el Cazador de productos. <a href="/landing/cazador.html" target="_blank" rel="noreferrer">Conocé el plan Cazador</a>
        </div>
      )}

      {perfilCargado === 'no' && !sinPlan && !cargando && !candidatos.length
        ? <BienvenidaCazador onListo={() => setPerfilCargado('si')} />
        : <>
      <div className="cz-toolbar">
        <div className="cz-tabs" role="tablist">
          {PESTAÑAS.map(([id, nombre]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`cz-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{nombre}</button>
          ))}
        </div>
        {['tablero', 'tabla'].includes(tab) && (
          <select className="form-input cz-filtro" value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Filtrar">
            <option value="activos">Sin descartados</option>
            <option value="todos">Todos</option>
            <option value="aprobado">Aprobados</option>
            <option value="en_espera">En espera</option>
            <option value="descartado">Descartados</option>
          </select>
        )}
      </div>

      {tab === 'perfil' && <PerfilReglas />}
      {tab === 'aprendizaje' && <AprendizajePanel />}
      {tab === 'barridos' && <BarridosPanel onAbrirTablero={() => { recargar(); setTab('tablero') }} />}

      {['tablero', 'tabla'].includes(tab) && !cargando && !candidatos.length && (
        <div className="cz-vacio">
          <div className="cz-vacio-titulo">Todavía no hay candidatos</div>
          <p>Corré un barrido para que el Cazador busque solo, o cargá un link de Mercado Libre de otro país, una ficha de Alibaba o una cotización.</p>
          <div className="cz-acciones">
            <button className="btn-sm" onClick={() => setTab('barridos')}>Correr barrido</button>
            <button className="btn-sm primary" onClick={() => setNuevo(true)}>Nuevo candidato</button>
          </div>
        </div>
      )}
      {tab === 'tablero' && candidatos.length > 0 && <Tablero candidatos={visibles} onAbrir={setAbierto} />}
      {tab === 'tabla' && candidatos.length > 0 && <TablaCandidatos candidatos={visibles} onAbrir={setAbierto} />}

      </>}

      {nuevo && (
        <NuevoCandidatoModal
          inicial={fichaRecibida && { modo: 'cotizacion', ...fichaRecibida }}
          onClose={cerrarNuevo}
          onCreado={c => { cerrarNuevo(); recargar(); setAbierto(c.id) }}
        />
      )}
      {abierto && (
        <CandidatoDetalle
          id={abierto}
          tcRates={tcRates}
          onClose={() => setAbierto(null)}
          onCambio={recargar}
        />
      )}
    </div>
  )
}
