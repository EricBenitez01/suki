// Trabajos del scraper dentro de la cola de barridos.
//
//   fuente  {fuente_id}                        → URLs de inicio + sitemap → listas y páginas
//   lista   {fuente_id, url, profundidad, tope} → links a fichas de un listado (+ página siguiente)
//   pagina  {fuente_id, url}                   → ficha → hallazgo (datos estructurados, receta o IA)
//   refinar {}                                 → hallazgos de la corrida → ideas del rubro → trabajos `idea`
//
// La extracción masiva no usa IA: primero los datos estructurados que publica la tienda, después
// la receta de selectores del sitio. La IA solo escribe recetas (una vez por plantilla) y agrupa
// lo encontrado en ideas; después cada idea sigue el mismo camino que el radar (catálogo de ML
// Argentina, competencia y reglas).
import { createHash } from 'node:crypto'
import * as cheerio from 'cheerio'
import { productoEstructurado, linksDeItemList } from './estructurado.js'
import { plantillaDeUrl, htmlCompacto, aplicarReceta, extraccionValida, linksDeProducto, paginaSiguiente, pareceProducto } from './receta.js'
import { leerSitemap, ordenarSitemaps } from './sitemap.js'
import { supuestosEfectivos } from '../../../src/lib/cazador/perfil.js'
import { topeIaEfectivo } from '../../../src/lib/cazador/planes.js'
import { NOMBRES_CATEGORIAS } from '../../../src/lib/cazador/barridos.js'

export const LIMITES_WEB = {
  paginasPorFuente: 40, paginasMaxPorFuente: 200, linksPorLista: 60, profundidadListas: 3, urlsInicio: 10,
  sitemapsPorFuente: 4, hallazgosPorLote: 40, lotesPorRefinado: 4, ideasSinIa: 15, versionesReceta: 3,
}
export const TIPOS_WEB = ['fuente', 'lista', 'pagina']

export function normalizarUrl(url) {
  const u = new URL(url)
  u.hash = ''
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|srsltid$|ref$|_pos$|_sid$|_ss$)/i.test(k)) u.searchParams.delete(k)
  return u.href
}
export const hashUrl = url => createHash('sha256').update(normalizarUrl(url)).digest('hex').slice(0, 40)

// Una tarea por fuente y el refinado al final (espera a que terminen las páginas)
export function planificarWeb(fuentes) {
  if (!fuentes?.length) return []
  return [
    ...fuentes.map(f => ({ tipo: 'fuente', payload: { fuente_id: f.id } })),
    { tipo: 'refinar', payload: {}, demoraMs: 180_000 },
  ]
}

// Saca lo que robots.txt no permite antes de encolarlo (no cuenta como error)
async function soloPermitidas(ctx, urls) {
  const out = []
  for (const u of urls) if ((await ctx.web.permitido(u).catch(() => ({ ok: false }))).ok) out.push(u)
  return out
}

const topeDe = f => Math.min(Math.max(Number(f.max_paginas) || LIMITES_WEB.paginasPorFuente, 1), LIMITES_WEB.paginasMaxPorFuente)

async function fuenteUsable(ctx, job) {
  const f = await ctx.datos.fuente(job.org_id, job.payload.fuente_id)
  return f && f.activo && f.acepto_terminos ? f : null
}

async function topeIa(ctx, org) {
  const perfil = await ctx.datos.perfil(org)
  return { perfil, topeUsd: topeIaEfectivo(await ctx.datos.planDeOrg(org), supuestosEfectivos(perfil).topeIaUsd) }
}

// URLs de fichas desde los sitemaps del sitio, las más nuevas primero
async function productosDeSitemaps(ctx, origen, patron, tope) {
  let pendientes = ordenarSitemaps(await ctx.web.sitemapsDeRobots(origen))
  if (!pendientes.length) pendientes = [`${origen}/sitemap.xml`]
  const vistos = new Set()
  const urls = []
  let leidos = 0
  while (pendientes.length && leidos < LIMITES_WEB.sitemapsPorFuente) {
    const sm = pendientes.shift()
    if (vistos.has(sm)) continue
    vistos.add(sm)
    leidos++
    let doc
    try { doc = await ctx.web.obtener(sm, { aceptar: 'application/xml,text/xml;q=0.9,*/*;q=0.5' }) } catch { continue }
    const { urls: us, sitemaps } = leerSitemap(doc.html)
    pendientes = ordenarSitemaps([...pendientes, ...sitemaps.filter(s => new URL(s, origen).origin === origen)])
    urls.push(...us.filter(x => pareceProducto(x.url, patron)))
  }
  const ordenadas = urls
    .sort((a, b) => String(b.lastmod || '').localeCompare(String(a.lastmod || '')))
    .map(x => x.url).filter((u, i, arr) => arr.indexOf(u) === i)
  return (await soloPermitidas(ctx, ordenadas.slice(0, tope * 2))).slice(0, tope)
}

async function fuente(ctx, job) {
  const f = await fuenteUsable(ctx, job)
  if (!f) return []
  const tope = topeDe(f)
  const inicio = (f.urls_inicio || []).slice(0, LIMITES_WEB.urlsInicio)
  const jobs = inicio.map(url => ({ tipo: 'lista', payload: { fuente_id: f.id, url, profundidad: 0, tope } }))
  if (f.usar_sitemap && inicio[0]) {
    const urls = await productosDeSitemaps(ctx, new URL(inicio[0]).origin, f.patron_producto, tope)
    jobs.push(...urls.map(url => ({ tipo: 'pagina', payload: { fuente_id: f.id, url } })))
  }
  return jobs
}

async function lista(ctx, job) {
  const f = await fuenteUsable(ctx, job)
  if (!f) return []
  const { url, profundidad = 0, tope = topeDe(f) } = job.payload
  const doc = await ctx.web.obtener(url)
  const $ = cheerio.load(doc.html)
  const candidatos = [...new Set([...linksDeItemList($, doc.url), ...linksDeProducto($, doc.url, f.patron_producto)])]
    .filter(u => new URL(u).hostname === new URL(doc.url).hostname && normalizarUrl(u) !== normalizarUrl(doc.url))
  // Una URL de inicio que ya es una ficha se guarda directamente. Un listado también puede
  // marcar sus productos con datos estructurados: si tiene links a fichas, es un listado.
  if (profundidad === 0 && !candidatos.length) {
    const propio = productoEstructurado($, doc.url)
    if (extraccionValida(propio)) await guardar(ctx, job, f, doc, propio)
    return []
  }
  const ya = await ctx.datos.contarPaginas(job.run_id, f.id)
  const restantes = Math.max(tope - ya, 0)
  // Las fichas ya leídas en corridas anteriores no gastan el tope: así cada corrida llega a productos nuevos
  const conocidos = ctx.datos.hashesConocidos ? await ctx.datos.hashesConocidos(job.org_id, candidatos.map(hashUrl)) : new Set()
  const nuevos = candidatos.filter(u => !conocidos.has(hashUrl(u)))
  if (conocidos.size) await ctx.datos.sumarRun(job.run_id, { repetidos: candidatos.length - nuevos.length })
  const links = (await soloPermitidas(ctx, nuevos.slice(0, LIMITES_WEB.linksPorLista * 2)))
    .slice(0, Math.min(restantes, LIMITES_WEB.linksPorLista))
  const jobs = links.map(u => ({ tipo: 'pagina', payload: { fuente_id: f.id, url: u } }))
  const siguiente = paginaSiguiente($, doc.url)
  if (siguiente && profundidad < LIMITES_WEB.profundidadListas && restantes > links.length) {
    jobs.push({ tipo: 'lista', payload: { fuente_id: f.id, url: siguiente, profundidad: profundidad + 1, tope } })
  }
  return jobs
}

// Completa lo que la receta no trajo con lo que haya de datos estructurados (OpenGraph, etc.)
const completar = (a, b) => (b ? { ...b, ...Object.fromEntries(Object.entries(a).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))) } : a)

async function extraer(ctx, org, doc, $) {
  const est = productoEstructurado($, doc.url)
  if (extraccionValida(est)) return est
  const plantilla = plantillaDeUrl(doc.url)
  const host = new URL(doc.url).hostname.replace(/^www\./, '')
  const receta = await ctx.datos.receta(org, plantilla)

  if (receta?.estado === 'activa') {
    const r = completar(aplicarReceta($, receta.receta, doc.url), est)
    if (extraccionValida(r)) {
      await ctx.datos.actualizarReceta(receta.id, { aciertos: receta.aciertos + 1 })
      return r
    }
    // Falla seguida de una receta que andaba: el sitio cambió de diseño → se rehace
    const fallas = receta.fallas + 1
    const rota = fallas >= 3 && fallas > receta.aciertos * 0.2
    await ctx.datos.actualizarReceta(receta.id, { fallas, estado: rota ? 'rota' : 'activa' })
    if (!rota) return null
  }
  if (receta && receta.version >= LIMITES_WEB.versionesReceta) return null // ya se intentó varias veces
  if (!ctx.ia?.generarReceta) return null

  const { topeUsd } = await topeIa(ctx, org)
  const g = await ctx.ia.generarReceta({ orgId: org, url: doc.url, html: htmlCompacto(doc.html), topeUsd })
  const r = g?.receta ? completar(aplicarReceta($, g.receta, doc.url), est) : null
  const valida = extraccionValida(r)
  await ctx.datos.guardarReceta(org, {
    host, plantilla, receta: g?.receta || {}, version: (receta?.version || 0) + 1, modelo: g?.modelo || null,
    aciertos: valida ? 1 : 0, fallas: valida ? 0 : 1, estado: valida ? 'activa' : 'rota', url_ejemplo: doc.url,
  })
  return valida ? r : null
}

async function guardar(ctx, job, f, doc, p) {
  const fila = {
    run_id: job.run_id, fuente_id: f.id, url: normalizarUrl(doc.url), url_hash: hashUrl(doc.url),
    titulo: p.titulo.slice(0, 300), marca: p.marca || null, precio: p.precio, moneda: p.moneda || null,
    imagenes: (p.imagenes || []).slice(0, 6), metodo: p.metodo,
    datos: Object.fromEntries(Object.entries({
      sku: p.sku, gtin: p.gtin, descripcion: p.descripcion, categoria: p.categoria, rating: p.rating,
      resenas: p.resenas, disponible: p.disponible, precio_max: p.precioMax,
    }).filter(([, v]) => v != null)),
  }
  const creado = await ctx.datos.guardarHallazgo(job.org_id, fila)
  if (!creado) await ctx.datos.sumarRun(job.run_id, { repetidos: 1 })
}

async function pagina(ctx, job) {
  const f = await fuenteUsable(ctx, job)
  if (!f) return []
  const org = job.org_id
  if (await ctx.datos.hallazgoPorHash(org, hashUrl(job.payload.url))) {
    await ctx.datos.sumarRun(job.run_id, { repetidos: 1 })
    return []
  }
  const doc = await ctx.web.obtener(job.payload.url)
  const $ = cheerio.load(doc.html)
  const p = await extraer(ctx, org, doc, $)
  if (extraccionValida(p)) await guardar(ctx, job, f, doc, p)
  return []
}

// Ideas con la misma búsqueda (aunque vengan de lotes distintos) son la misma idea: se juntan sus fichas
const claveBusqueda = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
export function unirIdeas(ideas) {
  const porClave = new Map()
  for (const i of ideas) {
    const k = claveBusqueda(i.busqueda)
    const previa = porClave.get(k)
    if (!previa) { porClave.set(k, { ...i, hallazgos: [...i.hallazgos] }); continue }
    for (const h of i.hallazgos) if (!previa.hallazgos.some(x => x.id === h.id)) previa.hallazgos.push(h)
  }
  return [...porClave.values()]
}

// Solo hay precio de referencia en dólares si la tienda publica en dólares
const precioUsd = hs => hs.map(h => (h.moneda === 'USD' ? Number(h.precio) : null)).filter(n => n > 0).sort((a, b) => a - b)[0] ?? null

async function refinar(ctx, job) {
  const org = job.org_id
  if (await ctx.datos.jobsPendientesDeTipo(job.run_id, TIPOS_WEB) > 0) return [{ tipo: 'refinar', payload: {}, demoraMs: 60_000 }]
  const hallazgos = await ctx.datos.hallazgosSinRefinar(org, job.run_id, LIMITES_WEB.hallazgosPorLote * LIMITES_WEB.lotesPorRefinado)
  if (!hallazgos.length) return []

  let ideas = []
  if (ctx.ia?.refinarHallazgos) {
    const { perfil, topeUsd } = await topeIa(ctx, org)
    const run = await ctx.datos.run(job.run_id)
    const categorias = (run?.parametros?.categorias || []).map(c => NOMBRES_CATEGORIAS[c] || c)
    for (let i = 0; i < hallazgos.length; i += LIMITES_WEB.hallazgosPorLote) {
      const lote = hallazgos.slice(i, i + LIMITES_WEB.hallazgosPorLote)
      const r = await ctx.ia.refinarHallazgos({ orgId: org, hallazgos: lote, perfilMd: perfil?.contenido_md, categorias, topeUsd })
      ideas.push(...r.ideas.filter(x => x.relevante !== false).map(x => ({ ...x, hallazgos: x.indices.map(n => lote[n]) })))
    }
  } else {
    // Sin IA: cada hallazgo es una idea (con tope, porque cada una consulta la API de ML)
    ideas = hallazgos.slice(0, LIMITES_WEB.ideasSinIa).map(h => ({
      producto: h.titulo, busqueda: h.titulo.split(/\s+/).slice(0, 6).join(' '), por_que: 'Producto encontrado en una fuente web', hallazgos: [h],
    }))
  }
  await ctx.datos.marcarRefinados(org, hallazgos.map(h => h.id))
  return unirIdeas(ideas).map(i => ({
    tipo: 'idea',
    payload: {
      idea: {
        producto: i.producto, busqueda: i.busqueda, por_que: i.por_que, origen: 'scraper',
        precio_usd: precioUsd(i.hallazgos),
        fuentes: i.hallazgos.slice(0, 5).map(h => ({ url: h.url, titulo: h.titulo, precio: h.precio, moneda: h.moneda })),
      },
    },
  }))
}

export const PROCESADORES_WEB = { fuente, lista, pagina, refinar }

// Host del trabajo, para limitar la velocidad por sitio
export async function hostDeJob(ctx, job) {
  if (job.payload?.url) return new URL(job.payload.url).hostname
  if (job.tipo === 'fuente') {
    const f = await ctx.datos.fuente(job.org_id, job.payload.fuente_id)
    try { return f?.urls_inicio?.[0] ? new URL(f.urls_inicio[0]).hostname : null } catch { return null }
  }
  return null
}
