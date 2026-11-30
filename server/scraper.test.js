import { describe, test, expect, vi } from 'vitest'
import { parsearPrecio } from './cazador/scraper/precio.js'
import { productoEstructurado, linksDeItemList } from './cazador/scraper/estructurado.js'
import { plantillaDeUrl, aplicarReceta, htmlCompacto, linksDeProducto, paginaSiguiente, pareceProducto } from './cazador/scraper/receta.js'
import { leerSitemap, ordenarSitemaps } from './cazador/scraper/sitemap.js'
import { crearDescargador, exigirUrlPublica, ErrorDescarga } from './cazador/scraper/descarga.js'
import { hashUrl, normalizarUrl, planificarWeb, unirIdeas } from './cazador/scraper/procesos.js'
import { crearWorker, planificar } from './cazador/barrido.js'
import { costoUsd } from './cazador/ia.js'

describe('costo de la IA', () => {
  test('el modelo con fecha que devuelve la API se cobra a su precio (no al de Opus)', () => {
    const u = { input_tokens: 4289, output_tokens: 108 }
    expect(costoUsd('claude-haiku-4-5-20251001', u)).toBeCloseTo(costoUsd('claude-haiku-4-5', u), 10)
    expect(costoUsd('claude-haiku-4-5-20251001', u)).toBeCloseTo(0.004829, 6)
  })
})

describe('precios', () => {
  test.each([
    ['US$ 1.234,56', 1234.56, 'USD'],
    ['USD 1,234.56', 1234.56, 'USD'],
    ['R$ 99,90', 99.9, 'BRL'],
    ['$12.99', 12.99, null],
    ['$ 12.999', 12999, null],
    ['€ 12', 12, 'EUR'],
    ['¥45.5', 45.5, 'CNY'],
    ['1.234.567', 1234567, null],
  ])('%s', (txt, valor, moneda) => {
    expect(parsearPrecio(txt)).toEqual({ valor, moneda })
  })
  test('sin número o en cero no es precio', () => {
    expect(parsearPrecio('Consultar')).toBeNull()
    expect(parsearPrecio('$0')).toBeNull()
  })
})

const JSONLD = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[
  {"@type":"BreadcrumbList"},
  {"@type":"Product","name":"Auricular BT X1","brand":{"@type":"Brand","name":"Genérico"},"sku":"X1","image":["/img/x1.jpg"],
   "aggregateRating":{"ratingValue":"4.6","reviewCount":"128"},
   "offers":{"@type":"AggregateOffer","lowPrice":"8.5","highPrice":"12","priceCurrency":"USD","availability":"https://schema.org/InStock"}}]}
</script></head><body><h1>Auricular BT X1</h1></body></html>`

describe('datos estructurados', () => {
  test('JSON-LD con @graph y AggregateOffer', () => {
    expect(productoEstructurado(JSONLD, 'https://tienda.example/products/x1')).toMatchObject({
      titulo: 'Auricular BT X1', marca: 'Genérico', sku: 'X1', precio: 8.5, precioMax: 12, moneda: 'USD', disponible: true,
      imagenes: ['https://tienda.example/img/x1.jpg'], rating: 4.6, resenas: 128, metodo: 'jsonld',
    })
  })
  test('JSON-LD con coma de más igual se lee', () => {
    const html = '<script type="application/ld+json">{"@type":"Product","name":"Soporte","offers":{"price":"3.20","priceCurrency":"USD",},}</script>'
    expect(productoEstructurado(html, 'https://a.example/p/1')).toMatchObject({ titulo: 'Soporte', precio: 3.2 })
  })
  test('microdata', () => {
    const html = `<div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Lámpara LED Z</h1>
      <img itemprop="image" src="/z.jpg"><span itemprop="price" content="1299.00">$1.299</span><meta itemprop="priceCurrency" content="ARS"></div>`
    expect(productoEstructurado(html, 'https://t.example/products/z')).toMatchObject({ titulo: 'Lámpara LED Z', precio: 1299, moneda: 'ARS', metodo: 'microdata' })
  })
  test('microdata con el nombre dentro de un link: se lee el texto, no la URL', () => {
    const html = '<div itemscope itemtype="https://schema.org/Product"><a itemprop="name" href="/product/1"> Galaxy Tab 3 </a><span itemprop="price" content="97.99">$97.99</span><meta itemprop="priceCurrency" content="USD"><img itemprop="image" src="/t.png"></div>'
    expect(productoEstructurado(html, 'https://t.example/product/1')).toMatchObject({ titulo: 'Galaxy Tab 3', precio: 97.99, imagenes: ['https://t.example/t.png'] })
  })
  test('OpenGraph solo si es un producto o trae precio', () => {
    const og = '<meta property="og:title" content="Nota del blog"><meta property="og:type" content="article">'
    expect(productoEstructurado(og, 'https://t.example/blog/x')).toBeNull()
    const prod = '<meta property="og:title" content="Cable USB-C"><meta property="product:price:amount" content="2.10"><meta property="product:price:currency" content="USD">'
    expect(productoEstructurado(prod, 'https://t.example/p/c')).toMatchObject({ titulo: 'Cable USB-C', precio: 2.1, moneda: 'USD', metodo: 'og' })
  })
  test('links de un ItemList', () => {
    const html = '<script type="application/ld+json">{"@type":"ItemList","itemListElement":[{"@type":"ListItem","url":"/products/a"},{"@type":"ListItem","item":{"url":"https://t.example/products/b"}}]}</script>'
    expect(linksDeItemList(html, 'https://t.example/coleccion')).toEqual(['https://t.example/products/a', 'https://t.example/products/b'])
  })
})

describe('recetas y navegación', () => {
  test('la plantilla agrupa fichas del mismo diseño', () => {
    expect(plantillaDeUrl('https://www.tienda.example/products/auricular-x12-pro?v=3')).toBe('tienda.example/products/{x}')
    expect(plantillaDeUrl('https://tienda.example/products/cable-usb-c')).toBe('tienda.example/products/{x}')
    expect(plantillaDeUrl('https://t.example/item/123456')).toBe('t.example/item/{n}')
  })
  test('aplicar una receta', () => {
    const html = '<h1 class="product-title"> Soporte tablet 9 </h1><span class="price-old">US$ 9</span><span class="price-now">US$ 4,50</span><img class="main" src="/s.jpg">'
    const receta = { campos: { titulo: { selector: 'h1.product-title' }, precio: { selector: '.price-now' }, imagen: { selector: 'img.main', atributo: 'src' } } }
    expect(aplicarReceta(html, receta, 'https://t.example/products/s9')).toEqual({
      titulo: 'Soporte tablet 9', precio: 4.5, moneda: 'USD', marca: null, imagenes: ['https://t.example/s.jpg'], metodo: 'receta',
    })
  })
  test('una receta con un selector inválido no rompe', () => {
    expect(aplicarReceta('<h1>x</h1>', { campos: { titulo: { selector: 'h1[[' } } }, 'https://t.example/p').titulo).toBeNull()
  })
  test('el HTML para la IA va sin scripts ni estilos', () => {
    const c = htmlCompacto('<html><head><title>T</title><style>.a{}</style></head><body><script>alert(1)</script><main><h1 class="t" onclick="x()">Hola</h1></main></body></html>')
    expect(c).toBe('<title>T</title><h1 class="t">Hola</h1>')
  })
  test('links de fichas, sin carrito ni otros sitios, y la página siguiente', () => {
    const html = `<a href="/products/a">A</a><a href="/cart">C</a><a href="https://otro.example/products/x">X</a>
      <a href="/blog/nota">B</a><a href="/coleccion?page=2" rel="next">Siguiente</a>`
    expect(linksDeProducto(html, 'https://t.example/coleccion')).toEqual(['https://t.example/products/a'])
    expect(paginaSiguiente(html, 'https://t.example/coleccion')).toBe('https://t.example/coleccion?page=2')
    expect(pareceProducto('https://t.example/catalogo/zz', 'catalogo/')).toBe(true)
  })
  test('sitemaps', () => {
    const xml = `<urlset><url><loc>https://t.example/products/a</loc><lastmod>2026-11-20</lastmod></url></urlset>`
    expect(leerSitemap(xml).urls).toEqual([{ url: 'https://t.example/products/a', lastmod: '2026-11-20' }])
    const idx = '<sitemapindex><sitemap><loc>https://t.example/sm-blog.xml</loc></sitemap><sitemap><loc>https://t.example/sm-products.xml</loc></sitemap></sitemapindex>'
    expect(ordenarSitemaps(leerSitemap(idx).sitemaps)).toEqual(['https://t.example/sm-products.xml', 'https://t.example/sm-blog.xml'])
  })
  test('URLs iguales salvo el tracking dan el mismo hash', () => {
    expect(normalizarUrl('https://t.example/p/a?utm_source=x&color=rojo#fotos')).toBe('https://t.example/p/a?color=rojo')
    expect(hashUrl('https://t.example/p/a?utm_medium=y')).toBe(hashUrl('https://t.example/p/a'))
  })
})

// ── un sitio simulado ───────────────────────────────────────────────────────
const PUBLICA = async () => [{ address: '93.184.216.34' }]
const ficha = (titulo, precio) => `<html><body><h1 class="product-title">${titulo}</h1><span class="price-now">US$ ${precio}</span></body></html>`
const SITIO = {
  'https://tienda.example/robots.txt': { tipo: 'text/plain', cuerpo: 'User-agent: *\nDisallow: /privado\nSitemap: https://tienda.example/sitemap.xml' },
  'https://tienda.example/sitemap.xml': { tipo: 'application/xml', cuerpo: `<urlset>
    <url><loc>https://tienda.example/products/auricular-bt-x1</loc><lastmod>2026-11-20</lastmod></url>
    <url><loc>https://tienda.example/products/lampara-led-z</loc><lastmod>2026-11-25</lastmod></url>
    <url><loc>https://tienda.example/privado/products/secreto</loc></url>
    <url><loc>https://tienda.example/blog/nota</loc></url></urlset>` },
  'https://tienda.example/coleccion': { cuerpo: '<div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Miniatura</span><span itemprop="price" content="9.99"></span></div><a href="/products/auricular-bt-x1">A</a><a href="/products/soporte-tablet-9">S</a><a href="/coleccion?page=2" rel="next">Siguiente</a>' },
  'https://tienda.example/coleccion?page=2': { cuerpo: '<a href="/products/cable-usb-c">C</a>' },
  'https://tienda.example/products/auricular-bt-x1': { cuerpo: JSONLD },
  'https://tienda.example/products/lampara-led-z': { cuerpo: '<div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Lámpara LED Z</h1><span itemprop="price" content="6.90"></span><meta itemprop="priceCurrency" content="USD"></div>' },
  'https://tienda.example/products/soporte-tablet-9': { cuerpo: ficha('Soporte tablet 9', '4,50') },
  'https://tienda.example/products/cable-usb-c': { cuerpo: ficha('Cable USB-C 1 m', '1,20') },
}
function fetchSimulado(sitio = SITIO) {
  return vi.fn(async url => {
    const r = sitio[url]
    if (!r) return new Response('no', { status: 404, headers: { 'content-type': 'text/html' } })
    if (r.status) return new Response('', { status: r.status, headers: r.headers || {} })
    return new Response(r.cuerpo, { status: 200, headers: { 'content-type': r.tipo || 'text/html; charset=utf-8' } })
  })
}

describe('descarga cortés', () => {
  test('no deja salir a hosts privados ni a Mercado Libre', async () => {
    await expect(exigirUrlPublica('http://localhost:3000/x')).rejects.toMatchObject({ motivo: 'privado' })
    await expect(exigirUrlPublica('http://10.0.0.5/x', { resolver: PUBLICA })).rejects.toMatchObject({ motivo: 'privado' })
    await expect(exigirUrlPublica('https://interna.example/x', { resolver: async () => [{ address: '192.168.1.10' }] })).rejects.toMatchObject({ motivo: 'privado' })
    await expect(exigirUrlPublica('https://articulo.mercadolibre.com.ar/MLA-1', { resolver: PUBLICA })).rejects.toMatchObject({ motivo: 'bloqueado' })
    await expect(exigirUrlPublica('file:///etc/passwd')).rejects.toBeInstanceOf(ErrorDescarga)
  })
  test('no lee sitios cuyos términos prohíben el scraping, aunque robots.txt lo permita', async () => {
    for (const u of ['https://www.amazon.com/dp/B0X', 'https://www.amazon.com.br/s?k=tablet', 'https://es.aliexpress.com/item/1.html', 'https://www.temu.com/x.html']) {
      await expect(exigirUrlPublica(u, { resolver: PUBLICA })).rejects.toMatchObject({ motivo: 'terminos' })
    }
    await expect(exigirUrlPublica('https://amazonia-tienda.example/p/1', { resolver: PUBLICA })).resolves.toBeTruthy()
  })
  test('respeta robots.txt y se identifica', async () => {
    const fetch = fetchSimulado()
    const web = crearDescargador({ fetch, resolver: PUBLICA })
    await expect(web.obtener('https://tienda.example/privado/products/secreto')).rejects.toMatchObject({ motivo: 'robots' })
    const doc = await web.obtener('https://tienda.example/coleccion')
    expect(doc.html).toContain('soporte-tablet-9')
    expect(fetch.mock.calls[0][1].headers['user-agent']).toMatch(/^SukiCazadorBot/)
    expect(fetch.mock.calls.filter(c => c[0].endsWith('robots.txt'))).toHaveLength(1) // robots en caché
  })
  test('una redirección a la red interna se corta', async () => {
    const web = crearDescargador({
      fetch: fetchSimulado({ 'https://tienda.example/robots.txt': { cuerpo: '' }, 'https://tienda.example/go': { status: 302, headers: { location: 'http://127.0.0.1/admin' } } }),
      resolver: PUBLICA,
    })
    await expect(web.obtener('https://tienda.example/go')).rejects.toMatchObject({ motivo: 'privado' })
  })
  test('un sitio que bloquea (403) no se reintenta ni se esquiva', async () => {
    const web = crearDescargador({ fetch: fetchSimulado({ 'https://b.example/robots.txt': { cuerpo: '' }, 'https://b.example/p/1': { status: 403 } }), resolver: PUBLICA })
    await expect(web.obtener('https://b.example/p/1')).rejects.toMatchObject({ motivo: 'bloqueo', status: 403 })
  })
})

// ── barrido completo con una fuente web ─────────────────────────────────────
function datosMemoria({ fuentes }) {
  let seq = 1
  const db = { jobs: [], runs: [], candidatos: [], observaciones: [], alertas: [], hallazgos: [], recetas: [] }
  const reloj = { ahora: Date.parse('2026-11-26T12:00:00Z') }
  const pendiente = j => ['pendiente', 'corriendo'].includes(j.estado)
  return {
    db, reloj,
    barridosVencidos: async () => [],
    crearRun: async (org_id, f) => { const r = { id: seq++, org_id, nuevos: 0, descartados: 0, errores: [], requests: {}, ...f }; db.runs.push(r); return r },
    run: async id => db.runs.find(r => r.id === id),
    actualizarRun: async (id, c) => Object.assign(db.runs.find(r => r.id === id), c),
    sumarRun: async (id, s) => { const r = db.runs.find(x => x.id === id); r.nuevos += s.nuevos || 0; r.descartados += s.descartados || 0; r.requests.repetidos = (r.requests.repetidos || 0) + (s.repetidos || 0) },
    encolar: async (org_id, run_id, jobs, ahoraMs) => { for (const j of jobs) db.jobs.push({ id: seq++, org_id, run_id, tipo: j.tipo, payload: j.payload || {}, estado: 'pendiente', intentos: 0, run_after: ahoraMs + (j.demoraMs || 0) }) },
    tomarJobs: async n => {
      const listos = db.jobs.filter(j => j.estado === 'pendiente' && j.run_after <= reloj.ahora).slice(0, n)
      for (const j of listos) { j.estado = 'corriendo'; j.intentos++ }
      return listos.map(j => ({ ...j }))
    },
    completar: async id => { db.jobs.find(j => j.id === id).estado = 'ok' },
    reprogramar: async (id, cuando, { error, devolverIntento } = {}) => {
      const j = db.jobs.find(x => x.id === id)
      Object.assign(j, { estado: 'pendiente', run_after: cuando, last_error: error })
      if (devolverIntento) j.intentos = Math.max(j.intentos - 1, 0)
    },
    fallar: async (job, msg) => { Object.assign(db.jobs.find(j => j.id === job.id), { estado: 'error', last_error: msg }); db.runs.find(r => r.id === job.run_id).errores.push({ tipo: job.tipo, error: msg }) },
    jobsPendientes: async (run_id, excluir) => db.jobs.filter(j => j.run_id === run_id && j.id !== excluir && pendiente(j)).length,
    jobsPendientesDeTipo: async (run_id, tipos) => db.jobs.filter(j => j.run_id === run_id && tipos.includes(j.tipo) && pendiente(j)).length,
    contarJobs: async (run_id, tipo) => db.jobs.filter(j => j.run_id === run_id && j.tipo === tipo).length,
    contarPaginas: async (run_id, fid) => db.jobs.filter(j => j.run_id === run_id && j.tipo === 'pagina' && j.payload.fuente_id === fid).length,
    consumirCupo: async () => true,
    candidatoPorRef: async (org, ref) => db.candidatos.find(c => c.org_id === org && c.ref_origen === ref) || null,
    crearCandidato: async (org_id, f) => { const c = { id: seq++, org_id, ...f }; db.candidatos.push(c); return c },
    agregarObservaciones: async (org_id, filas) => { db.observaciones.push(...filas.map(f => ({ org_id, ...f }))) },
    perfil: async () => ({ contenido_md: 'Rubro: tecnología y accesorios.', supuestos: {} }),
    reglas: async () => [],
    crearAlerta: async (org_id, f) => { db.alertas.push({ org_id, ...f }) },
    planDeOrg: async () => 'cazador',
    fuentesActivas: async () => fuentes.filter(f => f.activo && f.acepto_terminos),
    fuente: async (_org, id) => fuentes.find(f => f.id === id) || null,
    receta: async (org, plantilla) => db.recetas.find(r => r.org_id === org && r.plantilla === plantilla) || null,
    actualizarReceta: async (id, c) => Object.assign(db.recetas.find(r => r.id === id), c),
    guardarReceta: async (org_id, f) => {
      const previa = db.recetas.find(r => r.org_id === org_id && r.plantilla === f.plantilla)
      if (previa) Object.assign(previa, f); else db.recetas.push({ id: seq++, org_id, ...f })
    },
    hallazgoPorHash: async (org, h) => db.hallazgos.find(x => x.org_id === org && x.url_hash === h) || null,
    hashesConocidos: async (org, hs) => new Set(db.hallazgos.filter(x => x.org_id === org && hs.includes(x.url_hash)).map(x => x.url_hash)),
    guardarHallazgo: async (org_id, f) => {
      if (db.hallazgos.some(x => x.org_id === org_id && x.url_hash === f.url_hash)) return null
      const h = { id: seq++, org_id, refinado: false, ...f }; db.hallazgos.push(h); return h
    },
    hallazgosSinRefinar: async (org, run_id, n) => db.hallazgos.filter(h => h.org_id === org && h.run_id === run_id && !h.refinado).slice(0, n),
    marcarRefinados: async (org, ids) => { for (const h of db.hallazgos) if (ids.includes(h.id)) h.refinado = true },
  }
}

const meliVacio = () => ({
  request: vi.fn(async (_o, _m, path) => {
    if (path.startsWith('/highlights/')) return { status: 200, data: { content: [] } }
    if (path.startsWith('/trends/')) return { status: 200, data: [] }
    if (path.startsWith('/categories/')) return { status: 200, data: { children_categories: [] } }
    if (path.startsWith('/products/search')) return { status: 200, data: { results: [] } } // no está en el catálogo de MLA
    return { status: 404, data: {} }
  }),
})

function iaSimulada() {
  return {
    generarReceta: vi.fn(async () => ({ receta: { campos: { titulo: { selector: 'h1.product-title', atributo: null }, precio: { selector: '.price-now', atributo: null } }, monedaPorDefecto: null }, costoUsd: 0.002, modelo: 'claude-haiku-4-5' })),
    refinarHallazgos: vi.fn(async ({ hallazgos }) => ({
      ideas: [
        { producto: 'Auricular bluetooth', busqueda: 'auricular bluetooth', por_que: 'Barato y con buenas reseñas', indices: [hallazgos.findIndex(h => /Auricular/.test(h.titulo))], relevante: true },
        { producto: 'Soporte para tablet', busqueda: 'soporte tablet', por_que: 'Nicho con precio bajo', indices: [hallazgos.findIndex(h => /Soporte/.test(h.titulo))], relevante: true },
        { producto: 'Lámpara LED', busqueda: 'lampara led', por_que: 'Fuera del rubro', indices: [hallazgos.findIndex(h => /Lámpara/.test(h.titulo))], relevante: false },
      ].filter(i => i.indices[0] >= 0),
      costoUsd: 0.003,
    })),
  }
}

async function correrHastaVaciar(worker, datos) {
  for (let i = 0; i < 40; i++) {
    await worker.tick()
    datos.reloj.ahora += 3 * 60_000
    if (!datos.db.jobs.some(j => ['pendiente', 'corriendo'].includes(j.estado))) break
  }
}

describe('refinado', () => {
  test('ideas con la misma búsqueda se juntan en una, con todas sus fichas y sin repetir', () => {
    const h = id => ({ id, url: `https://t.example/p/${id}` })
    const ideas = unirIdeas([
      { producto: 'Notebook 15,6 pulgadas', busqueda: 'Notebook 15.6 pulgadas', hallazgos: [h(1), h(2)] },
      { producto: 'Tablet 10 pulgadas', busqueda: 'tablet 10 pulgadas', hallazgos: [h(3)] },
      { producto: 'Notebook de entrada', busqueda: 'notebook 15 6  pulgadas', hallazgos: [h(2), h(4)] },
    ])
    expect(ideas.map(i => i.producto)).toEqual(['Notebook 15,6 pulgadas', 'Tablet 10 pulgadas'])
    expect(ideas[0].hallazgos.map(x => x.id)).toEqual([1, 2, 4])
  })
})

describe('barrido con fuentes web', () => {
  test('planificación: una tarea por fuente y el refinado al final', () => {
    expect(planificarWeb([{ id: 7 }])).toEqual([{ tipo: 'fuente', payload: { fuente_id: 7 } }, { tipo: 'refinar', payload: {}, demoraMs: 180_000 }])
    expect(planificar({ sites: ['MLB'], categorias: ['MLA1648'], fuentes: [7] }).slice(0, 2).map(j => j.tipo)).toEqual(['fuente', 'refinar'])
  })

  test('de la tienda a ideas en el tablero, con una sola receta de IA para todo el sitio', async () => {
    const fuentes = [{ id: 7, activo: true, acepto_terminos: true, nombre: 'Tienda', urls_inicio: ['https://tienda.example/coleccion'], usar_sitemap: true, max_paginas: 40 }]
    const datos = datosMemoria({ fuentes })
    const ia = iaSimulada()
    const fetch = fetchSimulado()
    const worker = crearWorker({ datos, meli: meliVacio(), ia: { ...ia, radar: async () => ({ ideas: [] }) }, web: crearDescargador({ fetch, resolver: PUBLICA }), ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLA'], categorias: ['MLA1648'] })
    await correrHastaVaciar(worker, datos)

    const porTitulo = Object.fromEntries(datos.db.hallazgos.map(h => [h.titulo, h]))
    expect(Object.keys(porTitulo).sort()).toEqual(['Auricular BT X1', 'Cable USB-C 1 m', 'Lámpara LED Z', 'Soporte tablet 9'])
    expect(porTitulo['Auricular BT X1']).toMatchObject({ metodo: 'jsonld', precio: 8.5, moneda: 'USD', fuente_id: 7 })
    expect(porTitulo['Lámpara LED Z'].metodo).toBe('microdata')
    expect(porTitulo['Soporte tablet 9']).toMatchObject({ metodo: 'receta', precio: 4.5, moneda: 'USD' })
    expect(porTitulo['Cable USB-C 1 m']).toMatchObject({ metodo: 'receta', precio: 1.2 })
    // Una sola receta para las dos fichas sin datos estructurados
    expect(ia.generarReceta).toHaveBeenCalledTimes(1)
    expect(datos.db.recetas[0]).toMatchObject({ plantilla: 'tienda.example/products/{x}', estado: 'activa', aciertos: 2 })
    // Nunca se pidió lo que robots.txt prohíbe, ni el blog
    expect(fetch.mock.calls.map(c => c[0])).not.toContain('https://tienda.example/privado/products/secreto')
    expect(fetch.mock.calls.map(c => c[0])).not.toContain('https://tienda.example/blog/nota')

    // Refinado: ideas del rubro → catálogo de MLA → candidatos para revisar (la lámpara quedó afuera)
    expect(ia.refinarHallazgos).toHaveBeenCalledTimes(1)
    expect(datos.db.hallazgos.every(h => h.refinado)).toBe(true)
    const candidatos = datos.db.candidatos.map(c => c.titulo).sort()
    expect(candidatos).toEqual(['Auricular bluetooth', 'Soporte para tablet'])
    const auricular = datos.db.candidatos.find(c => c.titulo === 'Auricular bluetooth')
    expect(auricular.analisis.radar).toMatchObject({ sinCatalogoMla: true, precio_usd: 8.5 })
    expect(auricular.analisis.radar.fuentes[0]).toMatchObject({ url: 'https://tienda.example/products/auricular-bt-x1', precio: 8.5 })
    // Cada producto queda con el link de dónde salió
    expect(auricular.url_origen).toBe('https://tienda.example/products/auricular-bt-x1')
    expect(datos.db.runs[0].errores).toEqual([])
    expect(datos.db.runs[0].estado).toBe('ok')
  })

  test('"solo fuentes web": sin ML ni radar, y las ideas entran marcadas para validar en ML', async () => {
    const fuentes = [{ id: 7, activo: true, acepto_terminos: true, urls_inicio: ['https://tienda.example/coleccion'], usar_sitemap: false, max_paginas: 40 }]
    const datos = datosMemoria({ fuentes })
    const ia = iaSimulada()
    const radar = vi.fn()
    // ML sin conectar: cada pedido falla con 409
    const meli = { request: vi.fn(async () => { throw Object.assign(new Error('La cuenta de Mercado Libre no está conectada'), { status: 409 }) }) }
    const worker = crearWorker({ datos, meli, ia: { ...ia, radar }, web: crearDescargador({ fetch: fetchSimulado(), resolver: PUBLICA }), ahora: () => datos.reloj.ahora })
    const run = await worker.iniciarRun({ orgId: 'org', categorias: ['MLA1648'], soloFuentes: true })
    expect(run.parametros).toMatchObject({ sites: [], radar: false, fuentes: [7] })
    await correrHastaVaciar(worker, datos)
    expect(radar).not.toHaveBeenCalled()
    expect(datos.db.jobs.filter(j => ['destacados', 'tendencias', 'radar'].includes(j.tipo))).toEqual([])
    expect(datos.db.candidatos.map(c => c.titulo).sort()).toEqual(['Auricular bluetooth', 'Soporte para tablet'])
    expect(datos.db.candidatos[0].analisis.radar).toMatchObject({ mlNoValidado: true, sinCatalogoMla: false, origen: 'scraper' })
    expect(datos.db.candidatos.every(c => c.url_origen?.startsWith('https://tienda.example/products/'))).toBe(true)
    expect(datos.db.runs[0].errores).toEqual([])
    // El aviso no promete lo que no pasó: no hubo comparación con ML
    expect(datos.db.alertas[0]).toMatchObject({ titulo: '2 ideas nuevas de tus fuentes web' })
    expect(datos.db.alertas[0].cuerpo).toMatch(/Todavía no se compararon con Mercado Libre/)
  })

  test('"solo fuentes web" sin fuentes activas avisa', async () => {
    const datos = datosMemoria({ fuentes: [] })
    const worker = crearWorker({ datos, meli: meliVacio(), web: crearDescargador({ fetch: fetchSimulado(), resolver: PUBLICA }), ahora: () => datos.reloj.ahora })
    await expect(worker.iniciarRun({ orgId: 'org', categorias: ['MLA1648'], soloFuentes: true })).rejects.toThrow(/fuentes web/)
  })

  test('la corrida siguiente no gasta el tope en fichas ya leídas: llega a productos nuevos', async () => {
    const fuentes = [{ id: 7, activo: true, acepto_terminos: true, urls_inicio: ['https://tienda.example/coleccion'], usar_sitemap: false, max_paginas: 2 }]
    const datos = datosMemoria({ fuentes })
    const fetch = fetchSimulado()
    const worker = crearWorker({ datos, meli: meliVacio(), ia: { ...iaSimulada(), radar: async () => ({ ideas: [] }) }, web: crearDescargador({ fetch, resolver: PUBLICA }), ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', categorias: ['MLA1648'], soloFuentes: true })
    await correrHastaVaciar(worker, datos)
    const primera = datos.db.hallazgos.map(h => h.url)
    expect(primera).toHaveLength(2)
    await worker.iniciarRun({ orgId: 'org', categorias: ['MLA1648'], soloFuentes: true })
    await correrHastaVaciar(worker, datos)
    const segunda = datos.db.hallazgos.map(h => h.url).filter(u => !primera.includes(u))
    // antes los dos ya leídos ocupaban el tope y no se pasaba a la página 2
    expect(segunda).toEqual(['https://tienda.example/products/cable-usb-c'])
    // las fichas de la primera corrida no se volvieron a pedir
    for (const u of primera) expect(fetch.mock.calls.filter(c => c[0] === u)).toHaveLength(1)
    expect(datos.db.runs[1].requests.repetidos).toBe(2)
  })

  test('una sola pasada del cron lee varias páginas del mismo sitio, de a una cada 2 s', async () => {
    const fuentes = [{ id: 7, activo: true, acepto_terminos: true, urls_inicio: ['https://tienda.example/coleccion'], usar_sitemap: true, max_paginas: 40 }]
    const datos = datosMemoria({ fuentes })
    // Balde de un token por sitio que se recarga cada 2 s (como cazador_consumir_cupo)
    const ultimo = {}
    datos.consumirCupo = async clave => {
      if (!clave.startsWith('web:')) return true
      if (ultimo[clave] != null && datos.reloj.ahora - ultimo[clave] < 2000) return false
      ultimo[clave] = datos.reloj.ahora
      return true
    }
    const dormir = vi.fn(async ms => { datos.reloj.ahora += ms })
    const pedidos = []
    const fetch = vi.fn(async (url, o) => { pedidos.push({ url, t: datos.reloj.ahora }); return fetchSimulado()(url, o) })
    const worker = crearWorker({ datos, meli: meliVacio(), ia: { ...iaSimulada(), radar: async () => ({ ideas: [] }) }, web: crearDescargador({ fetch, resolver: PUBLICA }),
      ahora: () => datos.reloj.ahora, dormir, presupuestoMs: 45_000 })
    await worker.iniciarRun({ orgId: 'org', categorias: ['MLA1648'], soloFuentes: true })
    await worker.tick()
    expect(datos.db.hallazgos.length).toBe(4) // todas las fichas en la primera pasada
    expect(dormir).toHaveBeenCalled()
    // Entre dos pedidos de fichas al mismo sitio pasan al menos 2 s
    const fichas = pedidos.filter(p => p.url.includes('/products/')).map(p => p.t)
    for (let i = 1; i < fichas.length; i++) expect(fichas[i] - fichas[i - 1]).toBeGreaterThanOrEqual(2000)
  })

  test('una fuente sin los términos revisados no corre', async () => {
    const fuentes = [{ id: 8, activo: true, acepto_terminos: false, urls_inicio: ['https://tienda.example/coleccion'] }]
    const datos = datosMemoria({ fuentes })
    const fetch = fetchSimulado()
    const worker = crearWorker({ datos, meli: meliVacio(), web: crearDescargador({ fetch, resolver: PUBLICA }), ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLA'], categorias: ['MLA1648'] })
    await correrHastaVaciar(worker, datos)
    expect(fetch).not.toHaveBeenCalled()
    expect(datos.db.hallazgos).toEqual([])
  })

  test('sin IA cada ficha entra como idea, con tope', async () => {
    const fuentes = [{ id: 9, activo: true, acepto_terminos: true, urls_inicio: ['https://tienda.example/coleccion'], usar_sitemap: false, max_paginas: 40 }]
    const datos = datosMemoria({ fuentes })
    const worker = crearWorker({ datos, meli: meliVacio(), web: crearDescargador({ fetch: fetchSimulado(), resolver: PUBLICA }), ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLA'], categorias: ['MLA1648'] })
    await correrHastaVaciar(worker, datos)
    // Sin IA no hay receta: entra solo la ficha con datos estructurados
    expect(datos.db.hallazgos.map(h => h.titulo)).toEqual(['Auricular BT X1'])
    expect(datos.db.candidatos.map(c => c.titulo)).toEqual(['Auricular BT X1'])
  })
})
