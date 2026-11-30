// Reconoce links pegados por el usuario. No baja ninguna página: para ML se usa la
// API oficial; para Amazon y proveedores chinos el usuario pega el texto (ver PLAN §3).

const SITIOS_ML = {
  'mercadolibre.com.ar': 'MLA', 'mercadolivre.com.br': 'MLB', 'mercadolibre.com.mx': 'MLM',
  'mercadolibre.com.uy': 'MLU', 'mercadolibre.cl': 'MLC', 'mercadolibre.com.co': 'MCO', 'mercadolibre.com.pe': 'MPE',
}

// Página pública de un producto de catálogo, para cuando la API no trae el permalink
export function urlDeProductoML(id) {
  const site = String(id || '').slice(0, 3)
  const dominio = Object.keys(SITIOS_ML).find(d => SITIOS_ML[d] === site)
  return dominio ? `https://www.${dominio}/p/${id}` : null
}

function sitioML(host) {
  const h = host.replace(/^www\./, '')
  for (const [dominio, site] of Object.entries(SITIOS_ML)) if (h === dominio || h.endsWith(`.${dominio}`)) return site
  return null
}

export function parsearLink(texto) {
  let url
  try { url = new URL(String(texto || '').trim()) } catch { return { tipo: 'invalido' } }
  if (!/^https?:$/.test(url.protocol)) return { tipo: 'invalido' }
  const host = url.hostname.toLowerCase()
  const limpio = `${url.origin}${url.pathname}`

  const site = sitioML(host)
  if (site) {
    // Producto de catálogo: /p/MLB12345678
    const prod = url.pathname.match(/\/p\/([A-Z]{3}\d+)/)
    if (prod) return { tipo: 'ml_producto', site, id: prod[1], url: limpio }
    // Publicación: MLB-1234567890 o MLB1234567890 en el path
    const item = url.pathname.match(/\b([A-Z]{3})-?(\d{6,})/)
    if (item) return { tipo: 'ml_item', site: item[1], id: `${item[1]}${item[2]}`, url: limpio }
    const itemQuery = url.searchParams.get('item_id')
    if (itemQuery && /^[A-Z]{3}\d+$/.test(itemQuery)) return { tipo: 'ml_item', site: itemQuery.slice(0, 3), id: itemQuery, url: limpio }
    return { tipo: 'ml_otro', site, url: limpio }
  }
  if (/(^|\.)amazon\.[a-z.]+$/.test(host)) {
    const asin = url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)
    return { tipo: 'amazon', id: asin ? asin[1].toUpperCase() : null, url: limpio }
  }
  if (/(^|\.)alibaba\.com$/.test(host)) {
    const id = url.pathname.match(/_(\d{8,})\.html/)
    return { tipo: 'alibaba', plataforma: 'alibaba', id: id ? id[1] : null, url: limpio }
  }
  if (/(^|\.)1688\.com$/.test(host)) {
    const id = url.pathname.match(/offer\/(\d+)\.html/)
    return { tipo: '1688', plataforma: '1688', id: id ? id[1] : null, url: limpio }
  }
  if (/(^|\.)made-in-china\.com$/.test(host)) return { tipo: 'made_in_china', plataforma: 'made_in_china', id: null, url: limpio }
  return { tipo: 'otro', url: limpio }
}
