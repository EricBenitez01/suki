// Recetas de extracción: la IA mira una página de ejemplo y escribe qué selector CSS saca
// cada campo; después la receta se aplica sin IA a todas las páginas con la misma plantilla.
// Idea tomada de Crawl4AI (JsonCssExtractionStrategy.generate_schema, Apache-2.0): el modelo
// genera el esquema una vez y la extracción masiva es determinística.
import * as cheerio from 'cheerio'
import { parsearPrecio } from './precio.js'

export const CAMPOS_RECETA = ['titulo', 'precio', 'moneda', 'imagen', 'marca']

// "https://tienda.com/products/auricular-x12-pro?v=3" → "tienda.com/products/{x}"
// Agrupa las páginas que comparten diseño para usar una sola receta.
export function plantillaDeUrl(url) {
  const u = new URL(url)
  const segmentos = u.pathname.split('/').filter(Boolean).map((s, i, arr) => {
    if (/^\d+$/.test(s)) return '{n}'
    if (i === arr.length - 1 && (s.includes('-') || /\d/.test(s) || s.length > 24)) return '{x}'
    if (/\d/.test(s) && s.length > 6) return '{x}'
    return s.toLowerCase()
  })
  return `${u.hostname.replace(/^www\./, '')}/${segmentos.join('/')}`
}

// HTML reducido para mostrarle a la IA: sin scripts, estilos ni atributos irrelevantes
const ATRIBUTOS_UTILES = new Set(['class', 'id', 'itemprop', 'href', 'src', 'content', 'alt', 'data-price', 'data-product-id', 'property', 'name', 'aria-label'])
export function htmlCompacto(html, maxChars = 14000) {
  const $ = cheerio.load(html)
  $('script, style, noscript, svg, iframe, link, template, header nav, footer').remove()
  $('*').each((_, el) => {
    for (const a of Object.keys(el.attribs || {})) {
      if (!ATRIBUTOS_UTILES.has(a)) $(el).removeAttr(a)
      else if (el.attribs[a]?.length > 160) $(el).attr(a, el.attribs[a].slice(0, 160))
    }
  })
  const raiz = $('main').first().length ? $('main').first() : $('body')
  const titulo = $('title').text().trim()
  const cuerpo = (raiz.html() || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/>\s+</g, '><')
  return (`<title>${titulo}</title>` + cuerpo).slice(0, maxChars)
}

function valorDe($, campo, base) {
  if (!campo?.selector) return null
  let el
  try { el = $(campo.selector).first() } catch { return null } // selector inválido
  if (!el.length) return null
  const crudo = campo.atributo ? el.attr(campo.atributo) : el.text()
  const v = crudo?.replace(/\s+/g, ' ').trim()
  if (!v) return null
  if (campo.atributo && ['src', 'href', 'data-src'].includes(campo.atributo)) {
    try { return new URL(v, base).href } catch { return null }
  }
  return v
}

export function aplicarReceta(html, receta, url) {
  const $ = typeof html === 'string' ? cheerio.load(html) : html
  const c = receta?.campos || {}
  const monedaTxt = valorDe($, c.moneda, url)
  const precioTxt = valorDe($, c.precio, url)
  const p = parsearPrecio(precioTxt ? `${monedaTxt || ''} ${precioTxt}` : null, receta?.monedaPorDefecto || null)
  const imagen = valorDe($, c.imagen, url)
  return {
    titulo: valorDe($, c.titulo, url),
    precio: p?.valor ?? null,
    moneda: p?.moneda ?? receta?.monedaPorDefecto ?? null,
    marca: valorDe($, c.marca, url),
    imagenes: imagen ? [imagen] : [],
    metodo: 'receta',
  }
}

// Un hallazgo sirve si tiene nombre y precio
export const extraccionValida = p => !!(p && p.titulo && p.titulo.length >= 3 && p.titulo.length <= 300 && p.precio > 0)

// ── navegación ──────────────────────────────────────────────────────────────
const PATRON_PRODUCTO = /\/(products?|productos?|producto|item|items|p|dp|goods|detail|sku)\/|[-_/]p-?\d{3,}|\/\d{5,}(\.html?)?$|\.html?$/i
const NO_PRODUCTO = /\/(cart|carrito|login|account|cuenta|checkout|blog|ayuda|help|faq|contact|terms|privacy|search|buscar|wishlist|compare)(\/|$)|\.(jpe?g|png|gif|webp|pdf|zip|css|js)$/i

export function regexSegura(patron) {
  if (!patron || String(patron).length > 200) return null
  try { return new RegExp(patron, 'i') } catch { return null }
}

// ¿La URL parece una ficha de producto? Con patrón de la fuente manda el patrón.
export function pareceProducto(url, patron = null) {
  let u
  try { u = new URL(url) } catch { return false }
  if (NO_PRODUCTO.test(u.pathname)) return false
  const re = regexSegura(patron)
  return re ? re.test(u.href) : PATRON_PRODUCTO.test(u.pathname)
}

// Links internos que parecen fichas de producto (o que cumplen el patrón de la fuente)
export function linksDeProducto(html, url, patron = null) {
  const $ = typeof html === 'string' ? cheerio.load(html) : html
  const host = new URL(url).hostname
  const links = new Set()
  $('a[href]').each((_, a) => {
    let u
    try { u = new URL($(a).attr('href'), url) } catch { return }
    if (!/^https?:$/.test(u.protocol) || u.hostname !== host) return
    u.hash = ''
    if (pareceProducto(u.href, patron)) links.add(u.href)
  })
  return [...links]
}

// Página siguiente de un listado (rel=next o un link "Siguiente")
export function paginaSiguiente(html, url) {
  const $ = typeof html === 'string' ? cheerio.load(html) : html
  const cand = $('link[rel="next"]').attr('href') || $('a[rel="next"]').attr('href')
    || $('a').filter((_, a) => /^(siguiente|next|›|»|>)$/i.test($(a).text().trim())).first().attr('href')
  if (!cand) return null
  try {
    const u = new URL(cand, url)
    return u.hostname === new URL(url).hostname && u.href !== url ? u.href : null
  } catch { return null }
}
