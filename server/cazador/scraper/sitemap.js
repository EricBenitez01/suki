// Sitemaps (protocolo de sitemaps.org): URLs de páginas y sitemaps anidados.
// Es la forma más barata y respetuosa de listar los productos de un sitio.
import * as cheerio from 'cheerio'

export function leerSitemap(xml) {
  const $ = cheerio.load(String(xml || ''), { xml: true })
  const urls = []
  const sitemaps = []
  $('sitemap > loc').each((_, el) => { const v = $(el).text().trim(); if (v) sitemaps.push(v) })
  $('url').each((_, el) => {
    const loc = $(el).children('loc').text().trim()
    if (loc) urls.push({ url: loc, lastmod: $(el).children('lastmod').text().trim() || null })
  })
  return { urls, sitemaps }
}

// Entre varios sitemaps, primero los que suenan a productos
export function ordenarSitemaps(lista) {
  const peso = u => (/product|producto|item|catalog/i.test(u) ? 0 : /categor|collection|page|post|blog|image|video/i.test(u) ? 2 : 1)
  return [...lista].filter(u => !/\.gz($|\?)/i.test(u)).sort((a, b) => peso(a) - peso(b))
}
