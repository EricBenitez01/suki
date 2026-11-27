import { useEffect, useRef, useState } from 'react'
import { useToast } from '../../contexts/ToastContext.jsx'
import { apiCazador } from '../../lib/cazador/db.js'
import { hrefMarcador } from '../../lib/cazador/marcador.js'

export function leerArchivoBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve({ base64: String(r.result).split(',')[1], mime: file.type, nombre: file.name })
    r.onerror = () => reject(new Error('No se pudo leer el archivo'))
    r.readAsDataURL(file)
  })
}

// Marcador para la barra de favoritos. El href se pone a mano: React no acepta "javascript:" en JSX.
export function EnviarAlCazador() {
  const ref = useRef(null)
  useEffect(() => { ref.current?.setAttribute('href', hrefMarcador(window.location.origin)) }, [])
  return (
    <details className="cz-marcador">
      <summary>¿Cotizás seguido? Mandá la página del proveedor en un clic</summary>
      <p>Arrastrá este botón a la barra de favoritos. Cuando estés en una ficha de Alibaba, 1688 o cualquier proveedor, tocalo: se abre el Cazador con el texto de la página listo para que la IA lo lea.</p>
      <a ref={ref} className="btn-sm" onClick={e => e.preventDefault()} title="Arrastralo a la barra de favoritos">Enviar al Cazador</a>
      <p className="cz-fuente">El texto no pasa por ningún servidor hasta que confirmás "Crear candidato".</p>
    </details>
  )
}

// inicial: { modo, texto, url } (p. ej. una página que llegó con el botón Enviar al Cazador)
export default function NuevoCandidatoModal({ onClose, onCreado, inicial = null }) {
  const showToast = useToast()
  const [modo, setModo] = useState(inicial?.modo || 'link')
  const [url, setUrl] = useState(inicial?.url || '')
  const [titulo, setTitulo] = useState('')
  const [texto, setTexto] = useState(inicial?.texto || '')
  const [archivo, setArchivo] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)

  const enviar = async () => {
    setError(null)
    setEnviando(true)
    try {
      if (modo === 'cotizacion') {
        const adjunto = archivo ? await leerArchivoBase64(archivo) : null
        const r = await apiCazador('extraer', { texto, archivo: adjunto, url: url || undefined })
        showToast(`Cotización leída (US$${r.costoUsd?.toFixed(3) ?? '0'} de IA). Revisá los datos.`, 'success')
        onCreado(r.candidato)
      } else {
        const r = await apiCazador('ingresar', modo === 'link' ? { url, titulo: titulo || undefined } : { titulo })
        if (r.existente) showToast('Ese link ya estaba cargado', 'info')
        for (const a of r.avisos || []) showToast(a, 'info')
        onCreado(r.candidato)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setEnviando(false)
    }
  }

  const listo = modo === 'link' ? url.trim() : modo === 'nombre' ? titulo.trim() : texto.trim() || archivo

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={e => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div className="modal-header">
          <div className="modal-title">Nuevo candidato</div>
          <button className="modal-close" onClick={onClose} aria-label="Cerrar">×</button>
        </div>
        <div className="modal-body">
          <div className="cz-tabs">
            {[['link', 'Link'], ['cotizacion', 'Cotización o ficha'], ['nombre', 'Solo el nombre']].map(([id, n]) => (
              <button key={id} className={`cz-tab ${modo === id ? 'active' : ''}`} onClick={() => setModo(id)}>{n}</button>
            ))}
          </div>

          {modo === 'link' && (
            <>
              <div className="form-group">
                <label className="form-label">Link</label>
                <input className="form-input" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://produto.mercadolivre.com.br/MLB-..." autoFocus />
                <div className="form-hint">Mercado Libre de cualquier país (se leen los datos por la API oficial), Amazon o un proveedor. De Amazon y de proveedores no se descarga la página: después pegás la ficha.</div>
              </div>
              <div className="form-group">
                <label className="form-label">Nombre (opcional)</label>
                <input className="form-input" value={titulo} onChange={e => setTitulo(e.target.value)} />
              </div>
            </>
          )}

          {modo === 'cotizacion' && (
            <>
              <div className="form-group">
                <label className="form-label">Texto de la ficha o de la cotización</label>
                <textarea className="form-input cz-textarea" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Pegá acá el texto de la página del proveedor o del chat con la cotización" />
              </div>
              <div className="form-group">
                <label className="form-label">O subí un PDF o una captura</label>
                <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp,image/gif" onChange={e => setArchivo(e.target.files?.[0] || null)} />
              </div>
              <div className="form-group">
                <label className="form-label">Link del proveedor (opcional)</label>
                <input className="form-input" value={url} onChange={e => setUrl(e.target.value)} />
              </div>
              <div className="form-hint">La IA extrae FOB por escalón, MOQ, peso, medidas y datos del proveedor. Siempre revisalo antes de usarlo.</div>
              {inicial?.texto ? <div className="cz-aviso" style={{ marginTop: 10 }}>Llegó la página del proveedor. Revisá el texto y tocá "Crear candidato".</div> : <EnviarAlCazador />}
            </>
          )}

          {modo === 'nombre' && (
            <div className="form-group">
              <label className="form-label">Nombre del producto</label>
              <input className="form-input" value={titulo} onChange={e => setTitulo(e.target.value)} autoFocus />
            </div>
          )}

          {error && <div className="cz-error">{error}</div>}
        </div>
        <div className="modal-footer">
          <button className="btn-sm" onClick={onClose}>Cancelar</button>
          <button className="btn-sm primary" onClick={enviar} disabled={!listo || enviando}>
            {enviando ? 'Procesando…' : 'Crear candidato'}
          </button>
        </div>
      </div>
    </div>
  )
}
