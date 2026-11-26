// Motor de barridos del Cazador: planifica trabajos, los procesa con límite de
// velocidad y reintentos, prefiltra con las reglas (sin IA) y acumula el histórico.
//
// Trabajos (cazador_jobs.tipo):
//   destacados  {site, categoria}       → top 20 más vendidos de la categoría
//   tendencias  {site, categoria}       → palabras clave de la semana
//   palabra     {site, palabra}         → productos de catálogo para esa palabra
//   detalle     {site, tipo, id, ...}   → ficha + competencia en MLA + prefiltro
//   cerrar      {}                      → cierra la corrida y avisa
import { evaluarReglas } from '../../src/lib/cazador/reglas.js'
import { estadisticasPrecios } from '../../src/lib/cazador/precios.js'
import { estimarVentasMes } from '../../src/lib/cazador/demanda.js'
import { reglasDeFilas } from '../../src/lib/cazador/entrada.js'
import { supuestosEfectivos } from '../../src/lib/cazador/perfil.js'
import * as ml from './ml.js'

export const LIMITES = { palabrasPorCategoria: 8, productosPorPalabra: 2, detallesPorRun: 150, intentosMax: 3 }
const SEMANA_MS = 7 * 24 * 3600 * 1000

export function categoriaEnSitio(categoriaMla, site) {
  return String(categoriaMla).replace(/^[A-Z]{3}/, site)
}

// Próxima ejecución semanal: el día de la semana configurado, a las 6 de Argentina (9 UTC)
export function proximaEjecucion(barrido, desde = new Date()) {
  if (barrido.frecuencia === 'manual') return null
  if (barrido.frecuencia === 'diaria') return new Date(desde.getTime() + 24 * 3600 * 1000)
  const d = new Date(desde)
  d.setUTCHours(9, 0, 0, 0)
  const dia = barrido.dia_semana ?? 1
  let delta = (dia - d.getUTCDay() + 7) % 7
  if (delta === 0 && d <= desde) delta = 7
  return new Date(d.getTime() + delta * 24 * 3600 * 1000)
}

export function planificar({ sites, categorias }) {
  const jobs = []
  for (const site of sites) {
    for (const cat of categorias) {
      const categoria = categoriaEnSitio(cat, site)
      jobs.push({ tipo: 'destacados', payload: { site, categoria } })
      jobs.push({ tipo: 'tendencias', payload: { site, categoria } })
    }
  }
  return jobs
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
  const { site, categoria, palabra: q } = job.payload
  const data = await ml.get(ctx.meli, job.org_id, `/products/search?status=active&site_id=${site}&q=${encodeURIComponent(q)}&limit=${LIMITES.productosPorPalabra}`)
  return (data?.results || []).map(p => ({ tipo: 'detalle', payload: { site, categoria, tipo: 'PRODUCT', id: p.id, palabra: q, fuente: 'ml_trends' } }))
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
    url: p.permalink || null,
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
  const tendencia = p.palabra ? [{ fuente: 'ml_trends', tipo: 'tendencia', site_id: p.site, ref_externa: p.id, metricas: { palabra: p.palabra, categoria: p.categoria } }] : []
  const obsOrigen = [...origen.observaciones, ...posicion, ...tendencia]

  // Ya lo teníamos: suma las lecturas de esta semana a la serie histórica
  const existente = await ctx.datos.candidatoPorRef(org, origen.ficha.ref_origen)
  if (existente) {
    await ctx.datos.agregarObservaciones(org, obsOrigen.map(o => ({ ...o, candidato_id: existente.id })))
    await ctx.datos.sumarRun(job.run_id, { repetidos: 1 })
    return []
  }

  // Prefiltro sin IA: lo que se puede evaluar sin cotización
  const site = p.site
  const mercadoMla = site === 'MLA' ? { comparables: [], dominio: origen.ficha.domain_id } : await mercadoEnMLA(ctx, org, origen.ficha)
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
    analisis: { prefiltro, mercado: stats, ventasMes: ventas, productoMla: mercadoMla.productoMla },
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
  if (run.nuevos > 0) {
    await ctx.datos.crearAlerta(job.org_id, {
      tipo: 'oportunidad', run_id: job.run_id,
      titulo: `${run.nuevos} oportunidades nuevas del barrido`,
      cuerpo: `${run.nuevos} candidatos pasaron las reglas; ${run.descartados} se descartaron sin gastar IA.${errores ? ` ${errores} errores.` : ''}`,
    })
  }
  return []
}

const PROCESADORES = { destacados, tendencias, palabra, detalle, cerrar }

// ── worker ──────────────────────────────────────────────────────────────────
export function crearWorker({ datos, meli, ahora = () => Date.now(), presupuestoMs = 45_000 }) {
  const ctx = { datos, meli, ahora }

  async function programarVencidos() {
    const vencidos = await datos.barridosVencidos(new Date(ahora()).toISOString())
    for (const b of vencidos) {
      await iniciarRun({ orgId: b.org_id, barrido: b, modo: 'programado' })
      await datos.actualizarBarrido(b.id, { proximo_run_at: proximaEjecucion(b, new Date(ahora()))?.toISOString() ?? null })
    }
    return vencidos.length
  }

  async function iniciarRun({ orgId, barrido = null, sites, categorias, modo = 'manual', userId = null, tc = null }) {
    const params = { sites: sites || barrido?.sites, categorias: categorias || barrido?.categorias, tc }
    if (!params.sites?.length || !params.categorias?.length) throw new Error('Elegí al menos un país y una categoría')
    const run = await datos.crearRun(orgId, { barrido_id: barrido?.id ?? null, modo, estado: 'corriendo', parametros: params, inicio: new Date(ahora()).toISOString(), created_by: userId })
    const jobs = planificar(params)
    await datos.encolar(orgId, run.id, [...jobs, { tipo: 'cerrar', payload: {}, demoraMs: 120_000 }], ahora())
    return run
  }

  async function procesar(job) {
    // Límite de velocidad por org para la API de ML (≈1 request/s sostenido, ráfagas de 10)
    if (job.tipo !== 'cerrar' && !(await datos.consumirCupo(`ml:${job.org_id}`, 10, 1))) {
      await datos.reprogramar(job.id, ahora() + 5_000, { devolverIntento: true })
      return 'demorado'
    }
    try {
      const nuevos = await PROCESADORES[job.tipo](ctx, job)
      if (nuevos?.length) {
        // tope de detalles por corrida para no barrer de más
        const detallesActuales = job.tipo === 'detalle' ? 0 : await datos.contarJobs(job.run_id, 'detalle')
        const permitidos = nuevos.filter(n => n.tipo !== 'detalle').concat(
          nuevos.filter(n => n.tipo === 'detalle').slice(0, Math.max(LIMITES.detallesPorRun - detallesActuales, 0)))
        await datos.encolar(job.org_id, job.run_id, permitidos, ahora())
      }
      await datos.completar(job.id)
      return 'ok'
    } catch (err) {
      if (job.intentos >= LIMITES.intentosMax || err.status === 403 || err.status === 404) {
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
    while (ahora() - inicio < presupuestoMs) {
      const jobs = await datos.tomarJobs(5)
      if (!jobs.length) break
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
