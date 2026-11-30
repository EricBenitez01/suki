import { useEffect, useState } from 'react'
import { useToast } from '../../contexts/ToastContext.jsx'
import { listarFuentes, guardarFuente, borrarFuente, listarHallazgos } from '../../lib/cazador/db.js'

const ML = /(^|\.)(mercadoli[bv]re\.[a-z.]+|mercadopago\.[a-z.]+|mlstatic\.com)$/i
// Mismo criterio que el servidor (SITIOS_TERMINOS_EN_CONTRA en server/cazador/scraper/descarga.js)
const TERMINOS_EN_CONTRA = [
  [/(^|\.)amazon\.[a-z.]+$/i, 'Amazon'],
  [/(^|\.)(aliexpress|alibaba|1688)\.[a-z.]+$/i, 'Alibaba / AliExpress / 1688'],
  [/(^|\.)temu\.com$/i, 'Temu'],
  [/(^|\.)shein\.[a-z.]+$/i, 'Shein'],
]
const METODOS = { jsonld: 'datos de la tienda', microdata: 'datos de la tienda', og: 'datos de la tienda', receta: 'receta' }

// URLs de inicio: una por línea, http(s), sin Mercado Libre (que va por su API oficial)
function validarUrls(texto) {
  const urls = texto.split(/\s+/).map(u => u.trim()).filter(Boolean)
  if (!urls.length) return { error: 'Cargá al menos una URL de inicio' }
  if (urls.length > 10) return { error: 'Hasta 10 URLs de inicio por fuente' }
  for (const u of urls) {
    let x
    try { x = new URL(u) } catch { return { error: `URL inválida: ${u}` } }
    if (!/^https?:$/.test(x.protocol)) return { error: `Solo http o https: ${u}` }
    if (ML.test(x.hostname)) return { error: 'Mercado Libre se consulta solo por su API oficial (ya está en los barridos)' }
    const prohibido = TERMINOS_EN_CONTRA.find(([re]) => re.test(x.hostname))?.[1]
    if (prohibido) return { error: `Los términos de ${prohibido} prohíben el scraping. Para ese sitio usá el botón "Enviar al Cazador".` }
  }
  return { urls }
}

const vacia = () => ({ nombre: '', urlsTexto: '', usar_sitemap: true, patron_producto: '', max_paginas: 40, activo: true, acepto_terminos: false, notas: '' })

export default function FuentesWebPanel() {
  const showToast = useToast()
  const [fuentes, setFuentes] = useState([])
  const [hallazgos, setHallazgos] = useState([])
  const [edit, setEdit] = useState(null)

  const recargar = () => Promise.all([listarFuentes(), listarHallazgos()])
    .then(([f, h]) => { setFuentes(f); setHallazgos(h) })
    .catch(err => showToast(err.message, 'error'))
  useEffect(() => { recargar() }, [])

  const guardar = async () => {
    const v = validarUrls(edit.urlsTexto)
    if (v.error) return showToast(v.error, 'error')
    if (!edit.nombre.trim()) return showToast('Ponele un nombre a la fuente', 'error')
    const { urlsTexto, ...fila } = edit
    try {
      await guardarFuente({ ...fila, nombre: fila.nombre.trim(), urls_inicio: v.urls, patron_producto: fila.patron_producto?.trim() || null, max_paginas: Math.min(Math.max(Number(fila.max_paginas) || 40, 1), 200) })
      setEdit(null)
      recargar()
      showToast('Fuente guardada', 'success')
    } catch (err) { showToast(err.message, 'error') }
  }

  const nombreFuente = id => fuentes.find(f => f.id === id)?.nombre || '—'

  return (
    <div className="card">
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Fuentes web</span>
        <button className="btn-sm" onClick={() => setEdit(vacia())}>+ Fuente</button>
      </div>
      <div className="card-body">
        <div className="form-hint" style={{ marginBottom: 10 }}>
          Tiendas, mayoristas o proveedores cuyos productos querés seguir. En cada barrido se leen sus listados y su sitemap, se sacan nombre y precio de cada ficha y la IA agrupa lo nuevo en ideas de tu rubro, que se comparan con la competencia en ML Argentina. Se respeta el robots.txt de cada sitio, se pide como mucho una página cada 2 segundos y, si el sitio bloquea el acceso automático, se saltea.
        </div>

        {edit && (
          <div style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', padding: 12, marginBottom: 12 }}>
            <div className="form-row">
              <div className="form-group"><label className="form-label" htmlFor="fw-nombre">Nombre</label>
                <input id="fw-nombre" className="form-input" value={edit.nombre} onChange={e => setEdit({ ...edit, nombre: e.target.value })} placeholder="Mayorista de accesorios" /></div>
              <div className="form-group"><label className="form-label" htmlFor="fw-max">Fichas por barrido</label>
                <input id="fw-max" className="form-input mono" type="number" min={1} max={200} value={edit.max_paginas} onChange={e => setEdit({ ...edit, max_paginas: e.target.value })} /></div>
            </div>
            <div className="form-group"><label className="form-label" htmlFor="fw-urls">URLs de inicio (una por línea: categorías, "novedades", "más vendidos")</label>
              <textarea id="fw-urls" className="form-input mono" rows={3} value={edit.urlsTexto} onChange={e => setEdit({ ...edit, urlsTexto: e.target.value })} placeholder="https://tienda.com/collections/novedades" /></div>
            <div className="form-row">
              <div className="form-group"><label className="form-label" htmlFor="fw-patron">Patrón de las fichas (opcional)</label>
                <input id="fw-patron" className="form-input mono" value={edit.patron_producto || ''} onChange={e => setEdit({ ...edit, patron_producto: e.target.value })} placeholder="/products/" />
                <div className="form-hint">Texto o expresión regular que aparece en la URL de cada producto. Si lo dejás vacío se detecta solo.</div></div>
              <div className="form-group"><label className="form-label">&nbsp;</label>
                <label style={{ fontSize: 13 }}><input type="checkbox" checked={edit.usar_sitemap} onChange={e => setEdit({ ...edit, usar_sitemap: e.target.checked })} /> Usar el sitemap del sitio (productos más nuevos primero)</label></div>
            </div>
            <div className="form-group"><label className="form-label" htmlFor="fw-notas">Notas</label>
              <input id="fw-notas" className="form-input" value={edit.notas || ''} onChange={e => setEdit({ ...edit, notas: e.target.value })} /></div>
            <label style={{ fontSize: 13, display: 'block', margin: '6px 0 10px' }}>
              <input type="checkbox" checked={edit.acepto_terminos} onChange={e => setEdit({ ...edit, acepto_terminos: e.target.checked })} />{' '}
              Revisé los términos de uso de este sitio y permiten leer sus páginas públicas de forma automatizada. Sin esto, la fuente no corre.
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn-sm primary" onClick={guardar}>Guardar</button>
              <button className="btn-sm" onClick={() => setEdit(null)}>Cancelar</button>
            </div>
          </div>
        )}

        {!fuentes.length && !edit && <div className="cz-fuente">Todavía no cargaste fuentes web.</div>}
        <table className="cz-table">
          <tbody>
            {fuentes.map(f => (
              <tr key={f.id}>
                <td><strong>{f.nombre}</strong><div className="cz-fuente">{f.urls_inicio.join(' · ')}</div>
                  {!f.acepto_terminos && <div className="cz-fuente" style={{ color: 'var(--danger, #b42318)' }}>No corre: falta confirmar los términos de uso</div>}</td>
                <td className="cz-num" title="Fichas nuevas que lee como mucho en cada corrida">hasta {f.max_paginas} por corrida</td>
                <td><label style={{ fontSize: 13 }}><input type="checkbox" checked={f.activo} onChange={e => guardarFuente({ ...f, activo: e.target.checked }).then(recargar)} /> Activa</label></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn-sm" onClick={() => setEdit({ ...f, urlsTexto: f.urls_inicio.join('\n') })}>Editar</button>{' '}
                  <button className="btn-sm danger" onClick={() => window.confirm('¿Borrar esta fuente? Lo que ya encontró queda guardado.') && borrarFuente(f.id).then(recargar)}>Borrar</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {hallazgos.length > 0 && (
          <>
            <div className="form-label" style={{ marginTop: 14 }}>Últimas fichas leídas</div>
            <div style={{ overflowX: 'auto' }}>
              <table className="cz-table">
                <thead><tr><th>Producto</th><th>Fuente</th><th className="cz-num">Precio</th><th>Cómo</th><th>Fecha</th></tr></thead>
                <tbody>
                  {hallazgos.map(h => (
                    <tr key={h.id}>
                      <td>{/^https:\/\//.test(h.url) ? <a href={h.url} target="_blank" rel="noopener noreferrer">{h.titulo}</a> : h.titulo}</td>
                      <td>{nombreFuente(h.fuente_id)}</td>
                      <td className="cz-num">{h.precio != null ? `${h.moneda || ''} ${Number(h.precio).toLocaleString('es-AR')}` : '—'}</td>
                      <td className="cz-fuente">{METODOS[h.metodo] || h.metodo}</td>
                      <td className="cz-fuente">{new Date(h.created_at).toLocaleDateString('es-AR')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
