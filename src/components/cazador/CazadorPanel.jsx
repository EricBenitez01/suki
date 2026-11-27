import { useEffect, useMemo, useState } from 'react'
import '../../styles/cazador.css'
import { useToast } from '../../contexts/ToastContext.jsx'
import { listarCandidatos, cargarPerfil, gastoIa } from '../../lib/cazador/db.js'
import { ETAPAS } from '../../lib/cazador/perfil.js'
import NuevoCandidatoModal from './NuevoCandidatoModal.jsx'
import CandidatoDetalle from './CandidatoDetalle.jsx'
import PerfilReglas from './PerfilReglas.jsx'
import BarridosPanel from './BarridosPanel.jsx'
import AprendizajePanel from './AprendizajePanel.jsx'
import BienvenidaCazador from './BienvenidaCazador.jsx'

import { BadgeRecomendacion } from './comunes.jsx'

function Tablero({ candidatos, onAbrir }) {
  return (
    <div className="cz-board">
      {ETAPAS.map(etapa => {
        const lista = candidatos.filter(c => c.etapa === etapa.id)
        return (
          <div key={etapa.id} className="cz-col">
            <div className="cz-col-title"><span>{etapa.nombre}</span><span>{lista.length}</span></div>
            {lista.map(c => (
              <button key={c.id} className="cz-card" onClick={() => onAbrir(c.id)}>
                <div className="cz-card-title">{c.titulo}</div>
                <div className="cz-card-meta">
                  {c.site_origen && <span>{c.site_origen}</span>}
                  {c.score_total != null && <span>Puntaje {c.score_total}</span>}
                  <BadgeRecomendacion valor={c.recomendacion} />
                  {c.estado !== 'activo' && <span className="cz-badge">{c.estado.replace('_', ' ')}</span>}
                </div>
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}

const COLUMNAS = [
  { id: 'titulo', nombre: 'Producto' },
  { id: 'etapa', nombre: 'Etapa' },
  { id: 'estado', nombre: 'Estado' },
  { id: 'score_total', nombre: 'Puntaje', num: true },
  { id: 'recomendacion', nombre: 'Recomendación', num: true },
  { id: 'site_origen', nombre: 'Origen' },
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
    <div className="card"><div className="card-body" style={{ overflowX: 'auto' }}>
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
              <td>{c.titulo}</td>
              <td>{ETAPAS.find(e => e.id === c.etapa)?.nombre}</td>
              <td>{c.estado.replace('_', ' ')}</td>
              <td className="cz-num">{c.score_total ?? '—'}</td>
              <td className="cz-num"><BadgeRecomendacion valor={c.recomendacion} /></td>
              <td>{c.site_origen || '—'}</td>
              <td>{new Date(c.updated_at).toLocaleDateString('es-AR')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div></div>
  )
}

export default function CazadorPanel({ tcRates, fichaRecibida = null, onFichaUsada }) {
  const showToast = useToast()
  const [tab, setTab] = useState('tablero')
  const [candidatos, setCandidatos] = useState([])
  const [cargando, setCargando] = useState(true)
  const [abierto, setAbierto] = useState(null)
  const [nuevo, setNuevo] = useState(false)
  const [filtro, setFiltro] = useState('activos')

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
  }, [])

  // Página mandada con el botón "Enviar al Cazador": abre la carga de cotización ya completa
  useEffect(() => { if (fichaRecibida) setNuevo(true) }, [fichaRecibida])
  const cerrarNuevo = () => { setNuevo(false); onFichaUsada?.() }

  const visibles = candidatos.filter(c => filtro === 'todos' || (filtro === 'activos' ? c.estado !== 'descartado' : c.estado === filtro))

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Cazador de productos</h1>
          <p className="page-subtitle">Candidatos para importar, del primer dato a la decisión</p>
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
        <div className="cz-tabs">
          {[['tablero', 'Tablero'], ['tabla', 'Tabla'], ['barridos', 'Barridos'], ['aprendizaje', 'Aprendizaje'], ['perfil', 'Perfil y reglas']].map(([id, nombre]) => (
            <button key={id} className={`cz-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{nombre}</button>
          ))}
        </div>
        {['tablero', 'tabla'].includes(tab) && (
          <select className="form-input" style={{ width: 'auto' }} value={filtro} onChange={e => setFiltro(e.target.value)}>
            <option value="activos">Sin descartados</option>
            <option value="todos">Todos</option>
            <option value="aprobado">Aprobados</option>
            <option value="en_espera">En espera</option>
            <option value="descartado">Descartados</option>
          </select>
        )}
        <div className="grow" />
        <button className="btn-sm primary" onClick={() => setNuevo(true)}>+ Nuevo candidato</button>
      </div>

      {tab === 'perfil' && <PerfilReglas />}
      {tab === 'aprendizaje' && <AprendizajePanel />}
      {tab === 'barridos' && <BarridosPanel onAbrirTablero={() => { recargar(); setTab('tablero') }} />}

      {['tablero', 'tabla'].includes(tab) && !cargando && !candidatos.length && (
        <div className="empty-state">
          <div className="empty-state-icon">🔎</div>
          <div className="empty-state-title">Todavía no hay candidatos</div>
          <div className="empty-state-text">Pegá un link de Mercado Libre de otro país, una ficha de Alibaba o una cotización para arrancar.</div>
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
