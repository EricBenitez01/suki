// De dónde salió cada candidato. El análisis del motor se recalcula seguido; los datos de origen
// (radar o fuentes web, prefiltro del barrido, producto de ML) no, y no se pueden perder al guardarlo.

export const CLAVES_ORIGEN = ['radar', 'prefiltro', 'productoMla', 'busqueda']

export function conOrigen(analisisNuevo, analisisGuardado) {
  const origen = Object.fromEntries(CLAVES_ORIGEN.filter(k => analisisGuardado?.[k] != null).map(k => [k, analisisGuardado[k]]))
  return { ...analisisNuevo, ...origen }
}

// Para un análisis que ya perdió el origen: se recupera de la observación que dejó la idea (radar o fuente web)
export function radarDeObservaciones(observaciones = []) {
  const o = observaciones.find(x => x.fuente === 'web' && x.tipo === 'tendencia' && x.metricas?.fuentes)
  if (!o) return null
  const { palabra, ...radar } = o.metricas
  return radar
}

export const hostDe = url => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return null } }

// Todos los links de origen, sin repetir: el del candidato primero y después las fichas o fuentes de la idea
export function linksDeOrigen(candidato = {}, observaciones = []) {
  const radar = candidato.analisis?.radar ?? radarDeObservaciones(observaciones)
  const links = [
    candidato.url_origen && { url: candidato.url_origen, titulo: null },
    ...(radar?.fuentes || []).map(f => ({ url: f.url, titulo: f.titulo || null })),
  ].filter(l => l?.url && hostDe(l.url))
  const vistos = new Set()
  return links.filter(l => !vistos.has(l.url) && vistos.add(l.url)).map(l => ({ ...l, host: hostDe(l.url) }))
}

// Nombre legible a partir del link cuando no se pudo leer la ficha (en vez de "Sin título")
export function tituloDesdeUrl(url) {
  let u
  try { u = new URL(url) } catch { return null }
  const host = u.hostname.replace(/^www\./, '')
  const partes = u.pathname.split('/').filter(Boolean).map(p => decodeURIComponent(p))
  // ML: MLB-1234567890-fone-de-ouvido-bluetooth-_JM
  const ml = partes.map(p => p.match(/^[A-Z]{3}-?\d{6,}-(.+?)(?:-_JM)?$/i)).find(Boolean)
  const slug = ml ? ml[1]
    // Amazon: /Nombre-Del-Producto/dp/ASIN; proveedores: /product-detail/Nombre_123.html
    : partes.filter(p => /[a-z]/i.test(p) && /[-_]/.test(p) && !/^(dp|gp|product|product-detail|p|item|offer)$/i.test(p))
      .sort((a, b) => b.length - a.length)[0]
  if (slug) {
    const limpio = slug.replace(/\.html?$/i, '').replace(/[_-]\d{6,}$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (limpio.length >= 4) return limpio.charAt(0).toUpperCase() + limpio.slice(1, 120)
  }
  const id = partes.find(p => /^[A-Z0-9]{10}$/.test(p)) || partes.at(-1)
  return id ? `Producto de ${host} (${id.slice(0, 40)})` : `Producto de ${host}`
}
