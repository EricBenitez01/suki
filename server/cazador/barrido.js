// Motor de barridos del Cazador: planifica trabajos, los procesa con límite de
// velocidad y reintentos, prefiltra con las reglas (sin IA) y acumula el histórico.
//
// Trabajos (cazador_jobs.tipo):
//   destacados  {site, categoria}       → top 20 más vendidos de la categoría
//   tendencias  {site, categoria}       → palabras clave de la semana
//   subcategorias {site, categoria}     → destacados y tendencias de las subcategorías más grandes
//   radar       {categorias}            → productos en alza en la web (IA + búsqueda web, nunca ML)
//   idea        {idea}                  → busca la idea del radar en el catálogo de ML Argentina
//   palabra     {site, palabra}         → productos de catálogo para esa palabra
//   detalle     {site, tipo, id, ...}   → ficha + competencia en MLA + prefiltro
//   fuente, lista, pagina, refinar      → scraper de fuentes web (ver scraper/procesos.js)
//   cerrar      {}                      → cierra la corrida y avisa
import { evaluarReglas } from '../../src/lib/cazador/reglas.js'
import { estadisticasPrecios } from '../../src/lib/cazador/precios.js'
import { estimarVentasMes } from '../../src/lib/cazador/demanda.js'
import { reglasDeFilas } from '../../src/lib/cazador/entrada.js'
import { supuestosEfectivos } from '../../src/lib/cazador/perfil.js'
import { topeIaEfectivo } from '../../src/lib/cazador/planes.js'
import { categoriaEnSitio, proximaEjecucion, NOMBRES_CATEGORIAS } from '../../src/lib/cazador/barridos.js'
import * as ml from './ml.js'
import { urlDeProductoML } from './links.js'
import { PROCESADORES_WEB, planificarWeb, hostDeJob, TIPOS_WEB } from './scraper/procesos.js'
import { ErrorDescarga } from './scraper/descarga.js'

export const LIMITES = {
  palabrasPorCategoria: 8, productosPorPalabra: 2, productosPorBusqueda: 10, subcategoriasPorCategoria: 12, detallesPorRun: 300, paginasPorRun: 600, intentosMax: 3,
}
const SEMANA_MS = 7 * 24 * 3600 * 1000
const ESPERA_MS = 2_000
const ESPERAS_POR_TICK = 30

export { categoriaEnSitio, proximaEjecucion }

export function planificar({ sites, categorias, radar = false, fuentes = [], busqueda = null, terminos = {} }) {
  // Búsqueda de un producto en otros mercados: el catálogo de cada país con lo que escribió el usuario
  // (en el idioma de cada sitio, si se pudo traducir)
  if (busqueda) return sites.map(site => ({ tipo: 'palabra', payload: { site, palabra: terminos[site] || busqueda, busqueda, limite: LIMITES.productosPorBusqueda } }))
  // El radar y las fuentes web van primero: sus ideas no deben quedarse sin cupo de detalles
  const jobs = radar ? [{ tipo: 'radar', payload: { categorias } }] : []
  jobs.push(...planificarWeb(fuentes.map(id => ({ id }))))
  for (const site of sites) {
    for (const cat of categorias) {
      const categoria = categoriaEnSitio(cat, site)
      jobs.push({ tipo: 'destacados', payload: { site, categoria } })
      jobs.push({ tipo: 'tendencias', payload: { site, categoria } })
      jobs.push({ tipo: 'subcategorias', payload: { site, categoria } })
    }
  }
  return jobs
}

// "Monitor portátil 15" → "web:monitor-portatil-15" (para no repetir la misma idea cada semana)
export function refDeIdea(producto) {
  const slug = String(producto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
  return `web:${slug}`
}

const esGenerica = marca => !marca || /^(gen[eé]ric[oa]|sin marca|otr[oa]s?|no aplica|n\/a)$/i.test(String(marca).trim())

// ── procesamiento de cada tipo ──────────────────────────────────────────────
async function destacados(ctx, job) {
  const { site, categoria } = job.payload
  const data = await ml.get(ctx.meli, job.org_id, `/highlights/${site}/category/${categoria}`)
  const contenido = (data?.content || []).filter(c => c.type === 'ITEM' || c.type === 'PRODUCT')
  return contenido.map(c => ({ tipo: 'detalle', payload: { site, categoria, tipo: c.type, id: c.id, posicion: c.position, fuente: 'ml_highlights' } }))
}

async function tendencias(ctx, job) {
  const { site, categoria } = job.payload
  const data = await ml.get(ctx.meli, job.org_id, `/trends/${site}/${categoria}`)
  return (Array.isArray(data) ? data : []).slice(0, LIMITES.palabrasPorCategoria)
    .map(t => ({ tipo: 'palabra', payload: { site, categoria, palabra: t.keyword } }))
}

async function palabra(ctx, job) {
  const { site, categoria, palabra: q, busqueda, limite } = job.payload
  const data = await ml.get(ctx.meli, job.org_id, `/products/search?status=active&site_id=${site}&q=${encodeURIComponent(q)}&limit=${limite || LIMITES.productosPorPalabra}`)
  return (data?.results || []).map(p => ({
    tipo: 'detalle',
    payload: { site, categoria, tipo: 'PRODUCT', id: p.id, palabra: q, fuente: busqueda ? 'ml_products' : 'ml_trends', ...(busqueda && { busqueda }) },
  }))
}

// Las subcategorías tienen sus propios más vendidos y tendencias: ahí está la mayor parte de las señales
async function subcategorias(ctx, job) {
  const { site, categoria } = job.payload
  const data = await ml.get(ctx.meli, job.org_id, `/categories/${categoria}`)
  return (data?.children_categories || [])
    .sort((a, b) => (b.total_items_in_this_category || 0) - (a.total_items_in_this_category || 0))
    .slice(0, LIMITES.subcategoriasPorCategoria)
    .flatMap(h => [
      { tipo: 'destacados', payload: { site, categoria: h.id, padre: categoria } },
      { tipo: 'tendencias', payload: { site, categoria: h.id, padre: categoria } },
    ])
}

async function radar(ctx, job) {
  if (!ctx.ia) throw Object.assign(new Error('Falta ANTHROPIC_API_KEY en el servidor: el radar web no corrió'), { status: 403 })
  const org = job.org_id
  const perfil = await ctx.datos.perfil(org)
  const s = supuestosEfectivos(perfil)
  const r = await ctx.ia.radar({
    orgId: org,
    categorias: (job.payload.categorias || []).map(c => NOMBRES_CATEGORIAS[c] || c),
    perfilMd: perfil?.contenido_md,
    topeUsd: topeIaEfectivo(await ctx.datos.planDeOrg(org), s.topeIaUsd),
  })
  if (!r.ideas.length && r.error) throw Object.assign(new Error(`Radar web: ${r.error}`), { status: 403 })
  return r.ideas.map(i => ({ tipo: 'idea', payload: { idea: i } }))
}

// Idea del radar → catálogo de ML Argentina. Si está, se analiza como cualquier detalle (con su
// competencia). Si no está en el catálogo, entra igual como idea a revisar: puede ser un hueco.
async function idea(ctx, job) {
  const org = job.org_id
  const i = job.payload.idea
  // Sin Mercado Libre conectado la idea entra igual, marcada para validar después en ML
  let productos = []
  let mlNoValidado = false
  try {
    const data = await ml.get(ctx.meli, org, `/products/search?status=active&site_id=MLA&q=${encodeURIComponent(i.busqueda)}&limit=${LIMITES.productosPorPalabra}`)
    productos = data?.results || []
  } catch (err) {
    if (err.status !== 409) throw err // 409: cuenta de ML sin conectar o para reconectar
    mlNoValidado = true
  }
  const senal = { producto: i.producto, por_que: i.por_que, fuentes: i.fuentes || [], precio_usd: i.precio_usd ?? null, ...(i.origen && { origen: i.origen }), ...(mlNoValidado && { mlNoValidado: true }) }
  if (productos.length) {
    return productos.map(p => ({ tipo: 'detalle', payload: { site: 'MLA', tipo: 'PRODUCT', id: p.id, palabra: i.busqueda, fuente: 'web', senal } }))
  }
  const ref = refDeIdea(i.producto)
  if (await ctx.datos.candidatoPorRef(org, ref)) {
    await ctx.datos.sumarRun(job.run_id, { repetidos: 1 })
    return []
  }
  const candidato = await ctx.datos.crearCandidato(org, {
    titulo: i.producto, ref_origen: ref, url_origen: senal.fuentes[0]?.url ?? null, origen_ingreso: 'barrido', barrido_run_id: job.run_id, etapa: 'detectado',
    analisis: { radar: { ...senal, sinCatalogoMla: !mlNoValidado } },
  })
  if (!candidato) return []
  await ctx.datos.agregarObservaciones(org, [{
    candidato_id: candidato.id, fuente: 'web', tipo: 'tendencia', ref_externa: ref, confianza: 'baja',
    precio: senal.precio_usd, moneda: senal.precio_usd != null ? 'USD' : null, metricas: { ...senal, palabra: i.busqueda },
  }])
  await ctx.datos.sumarRun(job.run_id, { nuevos: 1 })
  return []
}

async function fichaDeOrigen(ctx, orgId, { tipo, id }) {
  if (tipo === 'ITEM') {
    const [item] = await ml.itemsBulk(ctx.meli, orgId, [id])
    if (!item) return null
    return { ficha: ml.fichaDeItem(item), url: item.permalink || null, observaciones: ml.observacionesDeItemOrigen(item) }
  }
  const p = await ml.get(ctx.meli, orgId, `/products/${id}`)
  if (!p) return null
  const precio = p.buy_box_winner?.price ?? null
  return {
    ficha: {
      titulo: p.name,
      marca: p.attributes?.find(a => a.id === 'BRAND')?.value_name ?? null,
      imagenes: (p.pictures || []).slice(0, 6).map(x => x.url).filter(Boolean),
      atributos: Object.fromEntries((p.attributes || []).filter(a => a.value_name).slice(0, 40).map(a => [a.id, a.value_name])),
      ref_origen: p.id, site_origen: p.site_id || id.slice(0, 3), domain_id: p.domain_id || null,
    },
    url: p.permalink || urlDeProductoML(p.id),
    observaciones: precio != null ? [{ fuente: 'ml_products', tipo: 'precio_origen', site_id: p.site_id, ref_externa: p.id, precio, moneda: p.buy_box_winner?.currency_id }] : [],
  }
}

// Competencia en MLA del mismo producto (por dominio), para el prefiltro
async function mercadoEnMLA(ctx, orgId, ficha) {
  const dominio = ml.dominioEnMLA(ficha.domain_id)
  const catalogo = await ml.catalogoEquivalente(ctx.meli, orgId, ficha.titulo, dominio)
  if (!catalogo[0]) return { comparables: [], productoMla: null, dominio }
  const comparables = await ml.competenciaDeProducto(ctx.meli, orgId, catalogo[0].id)
  return { comparables, productoMla: catalogo[0], dominio }
}

async function detalle(ctx, job) {
  const org = job.org_id
  const p = job.payload
  const run = await ctx.datos.run(job.run_id)
  const origen = await fichaDeOrigen(ctx, org, p)
  if (!origen) return []

  const posicion = p.posicion ? [{ fuente: 'ml_highlights', tipo: 'posicion', site_id: p.site, ref_externa: p.id, posicion: p.posicion, metricas: { categoria: p.categoria } }] : []
  const web = p.fuente === 'web'
  const tendencia = p.palabra ? [{
    fuente: web ? 'web' : (p.fuente === 'ml_products' ? 'ml_products' : 'ml_trends'), tipo: 'tendencia', site_id: web ? null : p.site, ref_externa: p.id,
    metricas: { palabra: p.palabra, categoria: p.categoria, ...(p.busqueda && { busqueda: p.busqueda }), ...(p.senal || {}) },
  }] : []
  // En Argentina el precio del propio producto ya está en la competencia: no es un "precio de origen"
  const obsOrigen = [...(p.site === 'MLA' ? [] : origen.observaciones), ...posicion, ...tendencia]

  // Ya lo teníamos: suma las lecturas de esta semana a la serie histórica
  const existente = await ctx.datos.candidatoPorRef(org, origen.ficha.ref_origen)
  if (existente) {
    await ctx.datos.agregarObservaciones(org, obsOrigen.map(o => ({ ...o, candidato_id: existente.id })))
    await ctx.datos.sumarRun(job.run_id, { repetidos: 1 })
    return []
  }

  // Prefiltro sin IA: lo que se puede evaluar sin cotización
  const site = p.site
  // En Argentina se mide la competencia del mismo producto de catálogo; desde otro país, la del equivalente
  const mercadoMla = site === 'MLA' && p.tipo === 'PRODUCT'
    ? { comparables: await ml.competenciaDeProducto(ctx.meli, org, p.id), productoMla: { id: p.id, nombre: origen.ficha.titulo }, dominio: origen.ficha.domain_id }
    : await mercadoEnMLA(ctx, org, origen.ficha)
  const comparablesObs = mercadoMla.comparables
  const agregada = ml.demandaAgregada(comparablesObs)
  const stats = estadisticasPrecios(comparablesObs.map(c => ({ precio: c.precio, vendidos: c.valor, internacional: c.metricas?.internacional, marca: c.metricas?.marca })))
  const ventas = estimarVentasMes(agregada ? [{ tipo: 'acumulado', valor: agregada.valor, antiguedadMeses: agregada.antiguedad_meses, fuente: 'ml_items' }] : [])
  const perfil = await ctx.datos.perfil(org)
  const s = supuestosEfectivos(perfil)
  const reglas = reglasDeFilas(await ctx.datos.reglas(org))
    .filter(r => !['margen_min_s_precio', 'margen_min_s_costo', 'capital_max_prueba_usd', 'excluir_marcas_registradas'].includes(r.clave))
  const prefiltro = evaluarReglas(reglas, {
    candidato: {},
    simulacion: stats.p50 ? { precio: stats.p50 } : null,
    mercado: stats.nTotal ? stats : null,
    ventasMes: ventas,
    tc: run?.parametros?.tc ?? s.tc,
  })
  if (!prefiltro.pasa) {
    await ctx.datos.sumarRun(job.run_id, { descartados: 1 })
    return []
  }

  const candidato = await ctx.datos.crearCandidato(org, {
    ...origen.ficha,
    marca_registrada: esGenerica(origen.ficha.marca) ? false : null,
    domain_id: mercadoMla.dominio || origen.ficha.domain_id,
    url_origen: origen.url,
    origen_ingreso: 'barrido',
    barrido_run_id: job.run_id,
    etapa: comparablesObs.length ? 'enriquecido' : 'detectado',
    analisis: {
      prefiltro, mercado: stats, ventasMes: ventas, productoMla: mercadoMla.productoMla,
      ...(p.senal && { radar: p.senal }), ...(p.busqueda && { busqueda: { texto: p.busqueda, palabra: p.palabra, site: p.site } }),
    },
  })
  if (!candidato) { // otra instancia lo creó en paralelo
    await ctx.datos.sumarRun(job.run_id, { repetidos: 1 })
    return []
  }
  await ctx.datos.agregarObservaciones(org, [...obsOrigen, ...comparablesObs, ...(agregada ? [agregada] : [])].map(o => ({ ...o, candidato_id: candidato.id })))
  await ctx.datos.sumarRun(job.run_id, { nuevos: 1 })
  return []
}

async function cerrar(ctx, job) {
  const run = await ctx.datos.run(job.run_id)
  const pendientes = await ctx.datos.jobsPendientes(job.run_id, job.id)
  if (pendientes > 0) return [{ tipo: 'cerrar', payload: {}, demoraMs: 60_000 }]
  const errores = run.errores?.length || 0
  await ctx.datos.actualizarRun(job.run_id, { estado: errores ? 'parcial' : 'ok', fin: new Date(ctx.ahora()).toISOString() })
  const busqueda = run.parametros?.busqueda
  if (busqueda) {
    // Búsqueda pedida por el usuario: se avisa también si no trajo nada, para que no quede esperando
    await ctx.datos.crearAlerta(job.org_id, {
      tipo: 'oportunidad', run_id: job.run_id,
      titulo: run.nuevos > 0 ? `${run.nuevos} productos para "${busqueda}" en otros mercados` : `Sin productos nuevos para "${busqueda}"`,
      cuerpo: run.nuevos > 0
        ? 'Entraron a Nuevos con el link de cada publicación y su competencia en ML Argentina.'
        : `${run.descartados} no pasaron tus reglas y ${run.requests?.repetidos || 0} ya estaban en el tablero. Probá con otras palabras u otros países.`,
    })
  } else if (run.nuevos > 0) {
    // Solo fuentes web: las ideas todavía no se compararon con Mercado Libre
    const soloFuentes = !run.parametros?.sites?.length && run.parametros?.fuentes?.length
    await ctx.datos.crearAlerta(job.org_id, {
      tipo: 'oportunidad', run_id: job.run_id,
      titulo: soloFuentes ? `${run.nuevos} ideas nuevas de tus fuentes web` : `${run.nuevos} oportunidades nuevas del barrido`,
      cuerpo: (soloFuentes
        ? `Entraron a Nuevos con el link de cada ficha. Todavía no se compararon con Mercado Libre.`
        : `${run.nuevos} candidatos nuevos en el tablero; ${run.descartados} se descartaron por tus reglas sin gastar IA.`)
        + (errores ? ` ${errores} errores.` : ''),
    })
  }
  return []
}

const PROCESADORES = { destacados, tendencias, subcategorias, radar, idea, palabra, detalle, cerrar, ...PROCESADORES_WEB }
const SIN_CUPO_ML = new Set(['cerrar', 'refinar', ...TIPOS_WEB])

// ── worker ──────────────────────────────────────────────────────────────────
export function crearWorker({ datos, meli, ia = null, web = null, ahora = () => Date.now(), presupuestoMs = 45_000, dormir = ms => new Promise(r => setTimeout(r, ms)) }) {
  const ctx = { datos, meli, ia, web, ahora }

  async function programarVencidos() {
    const vencidos = await datos.barridosVencidos(new Date(ahora()).toISOString())
    for (const b of vencidos) {
      await iniciarRun({ orgId: b.org_id, barrido: b, modo: 'programado' })
      await datos.actualizarBarrido(b.id, { proximo_run_at: proximaEjecucion(b, new Date(ahora()))?.toISOString() ?? null })
    }
    return vencidos.length
  }

  async function iniciarRun({ orgId, barrido = null, sites, categorias, modo = 'manual', userId = null, tc = null, soloFuentes = false, busqueda = null }) {
    const supuestos = supuestosEfectivos(await datos.perfil(orgId))
    const texto = String(busqueda || '').replace(/\s+/g, ' ').trim().slice(0, 80)
    if (texto) return iniciarBusqueda({ orgId, sites, texto, supuestos, modo, userId, tc })
    // Scraper: las fuentes web activas de la org (con los términos revisados); se apaga en el perfil
    const fuentes = web && (soloFuentes || supuestos.scraperWeb !== false) ? (await datos.fuentesActivas(orgId)).map(f => f.id) : []
    if (soloFuentes && !fuentes.length) throw new Error('No hay fuentes web activas con los términos confirmados')
    // El radar web se prende o apaga en el perfil (por defecto, prendido); sin IA configurada no se planifica.
    // "Solo fuentes web" no usa ML ni el radar: lee las fuentes y refina con el modelo chico.
    const radarWeb = !soloFuentes && !!ia && supuestos.radarWeb !== false
    const params = { sites: soloFuentes ? [] : (sites || barrido?.sites), categorias: categorias || barrido?.categorias, tc, radar: radarWeb, fuentes }
    if (!params.categorias?.length || (!soloFuentes && !params.sites?.length)) throw new Error('Elegí al menos un país y una categoría')
    const run = await datos.crearRun(orgId, { barrido_id: barrido?.id ?? null, modo, estado: 'corriendo', parametros: params, inicio: new Date(ahora()).toISOString(), created_by: userId })
    const jobs = planificar(params)
    await datos.encolar(orgId, run.id, [...jobs, { tipo: 'cerrar', payload: {}, demoraMs: 120_000 }], ahora())
    return run
  }

  // Un producto o rubro buscado en el catálogo de otros países (sin barrido de categorías, radar ni fuentes)
  async function iniciarBusqueda({ orgId, sites, texto, supuestos, modo, userId, tc }) {
    if (!sites?.length) throw new Error('Elegí al menos un país')
    let terminos = {}
    if (ia?.traducirBusqueda) {
      try {
        const topeUsd = topeIaEfectivo(await datos.planDeOrg(orgId), supuestos.topeIaUsd)
        terminos = (await ia.traducirBusqueda({ orgId, texto, sites, topeUsd }))?.terminos || {}
      } catch { /* sin traducción se busca tal cual */ }
    }
    const params = { sites, categorias: [], tc, radar: false, fuentes: [], busqueda: texto, terminos }
    const run = await datos.crearRun(orgId, { barrido_id: null, modo, estado: 'corriendo', parametros: params, inicio: new Date(ahora()).toISOString(), created_by: userId })
    await datos.encolar(orgId, run.id, [...planificar(params), { tipo: 'cerrar', payload: {}, demoraMs: 60_000 }], ahora())
    return run
  }

  async function procesar(job) {
    // Límite de velocidad por org para la API de ML (≈1 request/s sostenido, ráfagas de 10)
    if (!SIN_CUPO_ML.has(job.tipo) && !(await datos.consumirCupo(`ml:${job.org_id}`, 10, 1))) {
      await datos.reprogramar(job.id, ahora() + 5_000, { devolverIntento: true })
      return 'demorado'
    }
    // Sitios web: como mucho una página cada 2 segundos por sitio (o lo que pida su Crawl-delay)
    if (TIPOS_WEB.includes(job.tipo) && web) {
      const host = await hostDeJob(ctx, job).catch(() => null)
      const demora = job.payload?.url ? (await web.permitido(job.payload.url).catch(() => null))?.demoraSeg : null
      const porSegundo = 1 / Math.min(Math.max(2, Number(demora) || 0), 60)
      if (host && !(await datos.consumirCupo(`web:${host}`, 1, porSegundo))) {
        await datos.reprogramar(job.id, ahora() + Math.ceil(1000 / porSegundo), { devolverIntento: true })
        return 'demorado'
      }
    }
    try {
      if (TIPOS_WEB.includes(job.tipo) && !web) throw Object.assign(new Error('El scraper no está disponible en este servidor'), { status: 403 })
      const nuevos = await PROCESADORES[job.tipo](ctx, job)
      if (nuevos?.length) {
        // topes por corrida para no barrer de más
        const conTope = async (tipo, max) => {
          const deTipo = nuevos.filter(n => n.tipo === tipo)
          if (!deTipo.length) return []
          const actuales = job.tipo === tipo ? 0 : await datos.contarJobs(job.run_id, tipo)
          return deTipo.slice(0, Math.max(max - actuales, 0))
        }
        const permitidos = [
          ...nuevos.filter(n => n.tipo !== 'detalle' && n.tipo !== 'pagina'),
          ...await conTope('detalle', LIMITES.detallesPorRun),
          ...await conTope('pagina', LIMITES.paginasPorRun),
        ]
        await datos.encolar(job.org_id, job.run_id, permitidos, ahora())
      }
      await datos.completar(job.id)
      return 'ok'
    } catch (err) {
      // Un sitio que bloquea, robots.txt que no deja o una URL inválida no se reintentan (sí los errores de red y 5xx)
      const webSinReintento = err instanceof ErrorDescarga && !(err.motivo === 'red' || (err.motivo === 'http' && err.status >= 500))
      if (job.intentos >= LIMITES.intentosMax || err.status === 403 || err.status === 404 || webSinReintento) {
        await datos.fallar(job, err.message)
        return 'error'
      }
      await datos.reprogramar(job.id, ahora() + 2 ** job.intentos * 60_000, { error: err.message })
      return 'reintento'
    }
  }

  async function tick() {
    const inicio = ahora()
    const resumen = { programados: await programarVencidos(), procesados: 0, estados: {} }
    let esperas = 0
    while (ahora() - inicio < presupuestoMs) {
      const jobs = await datos.tomarJobs(5)
      if (!jobs.length) {
        // Si hubo trabajos demorados por el límite de velocidad (p. ej. una página cada 2 s por sitio),
        // se espera un poco en vez de cortar la pasada: si no, el cron haría una página cada 5 minutos
        if (!resumen.estados.demorado || esperas >= ESPERAS_POR_TICK || presupuestoMs - (ahora() - inicio) < ESPERA_MS + 1_000) break
        esperas++
        await dormir(ESPERA_MS)
        continue
      }
      for (const job of jobs) {
        const estado = await procesar(job)
        resumen.procesados++
        resumen.estados[estado] = (resumen.estados[estado] || 0) + 1
        if (ahora() - inicio >= presupuestoMs) break
      }
    }
    return resumen
  }

  return { tick, iniciarRun, procesar, programarVencidos }
}

export { SEMANA_MS }
