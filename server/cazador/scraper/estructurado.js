// Datos estructurados que publican las tiendas (schema.org Product en JSON-LD o microdata,
// y OpenGraph). Cuando están, el producto sale sin IA y sin recetas.
// Enfoque tomado de extruct (Scrapinghub, BSD-3) y de la especificación de schema.org/Product.
import * as cheerio from 'cheerio'
import { parsearPrecio } from './precio.js'

const tipos = n => [].concat(n?.['@type'] || []).map(t => String(t).replace(/^.*[/#]/, ''))
const texto = v => (v == null ? null : String(typeof v === 'object' ? (v.name ?? v['@value'] ?? '') : v).trim() || null)

function absoluta(u, base) {
  try { return new URL(u, base).href } catch { return null }
}

function imagenesDe(v, base) {
  return [].concat(v || [])
    .map(x => (typeof x === 'string' ? x : x?.url || x?.contentUrl))
    .filter(Boolean).map(x => absoluta(x, base)).filter(Boolean).slice(0, 6)
}

// Recorre arrays, @graph y nodos anidados
function* nodos(x) {
  if (Array.isArray(x)) { for (const y of x) yield* nodos(y); return }
  if (!x || typeof x !== 'object') return
  yield x
  if (x['@graph']) yield* nodos(x['@graph'])
  if (x.mainEntity) yield* nodos(x.mainEntity)
}

function jsonLd($) {
  const out = []
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text()
    try { out.push(JSON.parse(raw)) } catch {
      try { out.push(JSON.parse(raw.replace(/,\s*([}\]])/g, '$1'))) } catch { /* JSON roto: se ignora */ }
    }
  })
  return out
}

function ofertaDe(offers) {
  const lista = [].concat(offers || []).flatMap(o => (tipos(o).includes('AggregateOffer') && o.offers ? [o, ...[].concat(o.offers)] : [o]))
  for (const o of lista) {
    const moneda = texto(o.priceCurrency) || texto(o.priceSpecification?.priceCurrency)
    const bruto = o.price ?? o.lowPrice ?? o.priceSpecification?.price
    const p = parsearPrecio(bruto, moneda)
    if (p) {
      const max = parsearPrecio(o.highPrice, moneda)
      return { precio: p.valor, moneda: p.moneda || moneda, precioMax: max?.valor ?? null, disponible: o.availability ? /InStock|PreOrder/i.test(o.availability) : null }
    }
  }
  return {}
}

function desdeNodo(n, base) {
  const variante = tipos(n).includes('ProductGroup') ? [].concat(n.hasVariant || [])[0] : null
  const oferta = ofertaDe(n.offers || variante?.offers)
  return {
    titulo: texto(n.name),
    marca: texto(n.brand) || texto(n.manufacturer),
    sku: texto(n.sku) || texto(n.mpn),
    gtin: texto(n.gtin13 || n.gtin12 || n.gtin14 || n.gtin8 || n.gtin),
    descripcion: texto(n.description)?.slice(0, 600) || null,
    categoria: texto(n.category),
    imagenes: imagenesDe(n.image || variante?.image, base),
    rating: Number(n.aggregateRating?.ratingValue) || null,
    resenas: Number(n.aggregateRating?.reviewCount || n.aggregateRating?.ratingCount) || null,
    ...oferta,
  }
}

function microdata($, base) {
  const raiz = $('[itemscope][itemtype*="schema.org/Product"]').first()
  if (!raiz.length) return null
  // Texto para nombres y precios; src/href solo para imágenes y links
  const prop = n => {
    const el = raiz.find(`[itemprop="${n}"]`).first()
    if (!el.length) return null
    const v = n === 'image' ? (el.attr('content') || el.attr('src') || el.attr('href')) : (el.attr('content') || el.text())
    return (v || '').replace(/\s+/g, ' ').trim() || null
  }
  const moneda = prop('priceCurrency')
  const p = parsearPrecio(prop('price') || prop('lowPrice'), moneda)
  return {
    titulo: prop('name'), marca: prop('brand'), sku: prop('sku'), gtin: prop('gtin13'),
    descripcion: prop('description')?.slice(0, 600) || null,
    imagenes: imagenesDe(prop('image'), base),
    precio: p?.valor ?? null, moneda: p?.moneda || moneda,
  }
}

function openGraph($, base) {
  const meta = n => $(`meta[property="${n}"], meta[name="${n}"]`).first().attr('content')?.trim() || null
  const titulo = meta('og:title')
  if (!titulo) return null
  const moneda = meta('product:price:currency') || meta('og:price:currency')
  const p = parsearPrecio(meta('product:price:amount') || meta('og:price:amount'), moneda)
  return {
    titulo, marca: meta('product:brand') || meta('og:brand'),
    descripcion: meta('og:description')?.slice(0, 600) || null,
    imagenes: imagenesDe(meta('og:image'), base),
    precio: p?.valor ?? null, moneda: p?.moneda || moneda,
    esProducto: /product/i.test(meta('og:type') || ''),
  }
}

// Producto de la página o null. `metodo` dice de dónde salió.
export function productoEstructurado(html, url) {
  const $ = typeof html === 'string' ? cheerio.load(html) : html
  for (const bloque of jsonLd($)) {
    for (const n of nodos(bloque)) {
      if (tipos(n).some(t => t === 'Product' || t === 'ProductGroup')) {
        const p = desdeNodo(n, url)
        if (p.titulo) return { ...p, metodo: 'jsonld' }
      }
    }
  }
  const md = microdata($, url)
  if (md?.titulo) return { ...md, metodo: 'microdata' }
  const og = openGraph($, url)
  // OpenGraph solo cuenta si dice que es un producto o trae precio
  if (og && (og.esProducto || og.precio)) { const { esProducto, ...resto } = og; return { ...resto, metodo: 'og' } }
  return null
}

// Links a productos que la página declara en un ItemList (listados y categorías)
export function linksDeItemList(html, url) {
  const $ = typeof html === 'string' ? cheerio.load(html) : html
  const links = []
  for (const bloque of jsonLd($)) {
    for (const n of nodos(bloque)) {
      if (!tipos(n).includes('ItemList')) continue
      for (const e of [].concat(n.itemListElement || [])) {
        const u = e?.url || e?.item?.url || (typeof e?.item === 'string' ? e.item : null) || e?.['@id']
        const abs = u && absoluta(u, url)
        if (abs) links.push(abs)
      }
    }
  }
  return [...new Set(links)]
}
