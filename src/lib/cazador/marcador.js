// Botón "Enviar al Cazador": un marcador del navegador que manda la página del proveedor
// que estás viendo a la app, para cargar la cotización sin copiar y pegar.
// El contenido viaja en el fragmento de la URL (#…), que el navegador no envía a ningún
// servidor. La app lo lee, lo borra de la barra de direcciones y abre la carga: la IA solo
// lo lee si confirmás "Crear candidato".

export const MAX_TEXTO = 20000

// Código del marcador (sin el "javascript:"), para la app que corre en origenApp
export function codigoMarcador(origenApp) {
  const app = JSON.stringify(String(origenApp))
  return `(()=>{const d={u:location.href,t:document.title,x:(document.body.innerText||'').slice(0,${MAX_TEXTO})};`
    + `window.open(${app}+'/?cazador=recibir#'+encodeURIComponent(JSON.stringify(d)),'_blank')})()`
}

export function hrefMarcador(origenApp) {
  return `javascript:${encodeURIComponent(codigoMarcador(origenApp))}`
}

// Lo que llegó en el fragmento → { url, texto } o null si no sirve
export function leerFichaRecibida(hash) {
  if (!hash || hash.length < 2) return null
  try {
    const d = JSON.parse(decodeURIComponent(hash.slice(1)))
    const cuerpo = typeof d.x === 'string' ? d.x.slice(0, MAX_TEXTO).trim() : ''
    if (!cuerpo) return null
    const titulo = typeof d.t === 'string' ? d.t.slice(0, 300).trim() : ''
    const url = typeof d.u === 'string' && /^https?:\/\//i.test(d.u) ? d.u.slice(0, 2000) : null
    return { url, texto: titulo ? `${titulo}\n\n${cuerpo}` : cuerpo }
  } catch {
    return null
  }
}
