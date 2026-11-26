import { useState } from 'react'
import { useToast } from '../../contexts/ToastContext.jsx'
import { guardarPerfil, guardarBarrido } from '../../lib/cazador/db.js'
import { SUPUESTOS_POR_DEFECTO, PERFIL_MD_EJEMPLO } from '../../lib/cazador/perfil.js'
import { SITIOS, DIAS } from '../../lib/cazador/barridos.js'

const CATEGORIAS = [
  ['MLA1648', 'Computación'], ['MLA1051', 'Celulares y Teléfonos'], ['MLA1000', 'Electrónica, Audio y Video'],
  ['MLA1039', 'Cámaras y Accesorios'], ['MLA1144', 'Consolas y Videojuegos'], ['MLA5725', 'Accesorios para Vehículos'], ['MLA1384', 'Bebés'],
]

// Primera vez en el Cazador: perfil de importador, supuestos y un barrido semanal
export default function BienvenidaCazador({ onListo }) {
  const showToast = useToast()
  const [paso, setPaso] = useState(1)
  const [md, setMd] = useState(PERFIL_MD_EJEMPLO)
  const [s, setS] = useState({ ...SUPUESTOS_POR_DEFECTO })
  const [barrido, setBarrido] = useState({ activo: true, dia_semana: 1, sites: ['MLB', 'MLM'], categorias: ['MLA1648', 'MLA1051'] })
  const [guardando, setGuardando] = useState(false)
  const set = (k, v) => setS(x => ({ ...x, [k]: v }))
  const num = v => (v === '' ? null : Number(v))
  const alternar = (k, v) => setBarrido(b => ({ ...b, [k]: b[k].includes(v) ? b[k].filter(x => x !== v) : [...b[k], v] }))

  const terminar = async () => {
    setGuardando(true)
    try {
      await guardarPerfil({ contenido_md: md, supuestos: { ...s, sitesBarrido: barrido.sites, categorias: barrido.categorias } })
      if (barrido.activo && barrido.sites.length && barrido.categorias.length) {
        await guardarBarrido({ nombre: 'Barrido semanal', frecuencia: 'semanal', dia_semana: barrido.dia_semana, sites: barrido.sites, categorias: barrido.categorias, activo: true })
      }
      showToast('Listo: tu perfil quedó guardado', 'success')
      onListo()
    } catch (err) { showToast(err.message, 'error') } finally { setGuardando(false) }
  }

  return (
    <div className="card" style={{ maxWidth: 760 }}>
      <div className="card-header">Configurá el Cazador · paso {paso} de 3</div>
      <div className="card-body">
        {paso === 1 && (
          <>
            <p style={{ marginTop: 0, fontSize: 14 }}>Contale al Cazador qué buscás. La IA lee este texto cada vez que evalúa un candidato.</p>
            <textarea className="form-input cz-textarea" style={{ minHeight: 240 }} value={md} onChange={e => setMd(e.target.value)} />
          </>
        )}
        {paso === 2 && (
          <>
            <p style={{ marginTop: 0, fontSize: 14 }}>Los números con los que se filtra y se simula. Los podés cambiar cuando quieras.</p>
            <div className="form-row">
              <div className="form-group"><label className="form-label">Capital disponible para importar ($)</label>
                <input className="form-input mono" type="number" value={s.capitalDisponibleARS ?? ''} onChange={e => set('capitalDisponibleARS', num(e.target.value))} /></div>
              <div className="form-group"><label className="form-label">Tope de una prueba (US$)</label>
                <input className="form-input mono" type="number" value={s.topePruebaUsd ?? ''} onChange={e => set('topePruebaUsd', num(e.target.value))} /></div>
            </div>
            <div className="form-row">
              <div className="form-group"><label className="form-label">Ticket objetivo (US$)</label>
                <input className="form-input mono" type="number" value={s.ticketObjetivoUsd ?? ''} onChange={e => set('ticketObjetivoUsd', num(e.target.value))} /></div>
              <div className="form-group"><label className="form-label">Tipo de cambio</label>
                <select className="form-input" value={s.tipoTc} onChange={e => set('tipoTc', e.target.value)}>
                  <option value="oficial">Oficial</option><option value="mep">MEP</option><option value="blue">Blue</option></select></div>
              <div className="form-group"><label className="form-label">Tope mensual de IA (US$)</label>
                <input className="form-input mono" type="number" value={s.topeIaUsd ?? ''} onChange={e => set('topeIaUsd', num(e.target.value))} /></div>
            </div>
          </>
        )}
        {paso === 3 && (
          <>
            <p style={{ marginTop: 0, fontSize: 14 }}>Un barrido semanal busca productos que venden en otros países y todavía no están (o están caros) en Argentina.</p>
            <label style={{ fontSize: 13 }}><input type="checkbox" checked={barrido.activo} onChange={e => setBarrido({ ...barrido, activo: e.target.checked })} /> Programar un barrido semanal</label>
            {barrido.activo && (
              <>
                <div className="form-group" style={{ marginTop: 10 }}><label className="form-label">Mercados</label>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
                    {SITIOS.filter(x => x.id !== 'MLA').map(x => <label key={x.id}><input type="checkbox" checked={barrido.sites.includes(x.id)} onChange={() => alternar('sites', x.id)} /> {x.nombre}</label>)}
                  </div></div>
                <div className="form-group"><label className="form-label">Categorías</label>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
                    {CATEGORIAS.map(([id, n]) => <label key={id}><input type="checkbox" checked={barrido.categorias.includes(id)} onChange={() => alternar('categorias', id)} /> {n}</label>)}
                  </div></div>
                <div className="form-group"><label className="form-label">Día</label>
                  <select className="form-input" style={{ width: 'auto' }} value={barrido.dia_semana} onChange={e => setBarrido({ ...barrido, dia_semana: Number(e.target.value) })}>
                    {DIAS.map((d, i) => <option key={i} value={i}>{d}</option>)}</select></div>
              </>
            )}
          </>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          {paso > 1 && <button className="btn-sm" onClick={() => setPaso(paso - 1)}>Atrás</button>}
          <div style={{ flex: 1 }} />
          {paso < 3 && <button className="btn-sm primary" onClick={() => setPaso(paso + 1)}>Siguiente</button>}
          {paso === 3 && <button className="btn-sm primary" disabled={guardando} onClick={terminar}>{guardando ? 'Guardando…' : 'Empezar'}</button>}
        </div>
      </div>
    </div>
  )
}
