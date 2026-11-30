import { describe, test, expect, vi } from 'vitest'
import { planificar, proximaEjecucion, categoriaEnSitio, crearWorker, refDeIdea } from './cazador/barrido.js'
import { handlerCazador } from './handlers/cazador.js'

// ── cola y base en memoria con la misma interfaz que datosWorker ────────────
function datosMemoria({ cupo = () => true } = {}) {
  let seq = 1
  const db = { jobs: [], runs: [], candidatos: [], observaciones: [], alertas: [], barridos: [] }
  const reloj = { ahora: Date.parse('2026-11-26T12:00:00Z') }
  return {
    db, reloj,
    barridosVencidos: async iso => db.barridos.filter(b => b.activo && b.frecuencia !== 'manual' && b.proximo_run_at <= iso),
    actualizarBarrido: async (id, c) => Object.assign(db.barridos.find(b => b.id === id), c),
    crearRun: async (org_id, f) => { const r = { id: seq++, org_id, nuevos: 0, descartados: 0, errores: [], requests: {}, ...f }; db.runs.push(r); return r },
    run: async id => db.runs.find(r => r.id === id),
    actualizarRun: async (id, c) => Object.assign(db.runs.find(r => r.id === id), c),
    sumarRun: async (id, s) => {
      const r = db.runs.find(x => x.id === id)
      r.nuevos += s.nuevos || 0; r.descartados += s.descartados || 0
      r.requests.repetidos = (r.requests.repetidos || 0) + (s.repetidos || 0)
    },
    encolar: async (org_id, run_id, jobs, ahoraMs) => {
      for (const j of jobs) db.jobs.push({ id: seq++, org_id, run_id, tipo: j.tipo, payload: j.payload || {}, estado: 'pendiente', intentos: 0, run_after: ahoraMs + (j.demoraMs || 0) })
    },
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
    fallar: async (job, msg) => {
      Object.assign(db.jobs.find(j => j.id === job.id), { estado: 'error', last_error: msg })
      db.runs.find(r => r.id === job.run_id).errores.push({ tipo: job.tipo, error: msg })
    },
    jobsPendientes: async (run_id, excluir) => db.jobs.filter(j => j.run_id === run_id && j.id !== excluir && ['pendiente', 'corriendo'].includes(j.estado)).length,
    contarJobs: async (run_id, tipo) => db.jobs.filter(j => j.run_id === run_id && j.tipo === tipo).length,
    consumirCupo: async () => cupo(),
    candidatoPorRef: async (org, ref) => db.candidatos.find(c => c.org_id === org && c.ref_origen === ref) || null,
    crearCandidato: async (org_id, f) => { const c = { id: seq++, org_id, ...f }; db.candidatos.push(c); return c },
    agregarObservaciones: async (org_id, filas) => { db.observaciones.push(...filas.map(f => ({ org_id, ...f }))) },
    perfil: async () => null,
    reglas: async () => [],
    crearAlerta: async (org_id, f) => { db.alertas.push({ org_id, ...f }) },
    planDeOrg: async () => 'cazador',
  }
}

// ML simulado: MLB con un ítem y un producto destacados y una tendencia
const HACE_6_MESES = new Date(Date.parse('2026-11-26') - 6 * 30.44 * 864e5).toISOString()
function meliSimulado({ fallar = null, extra = {} } = {}) {
  const respuestas = {
    '/categories/MLB1648': { children_categories: [] },
    ...extra,
    '/highlights/MLB/category/MLB1648': { content: [{ id: 'MLB111', type: 'ITEM', position: 1 }, { id: 'MLB222', type: 'PRODUCT', position: 2 }, { id: 'MLBU9', type: 'USER_PRODUCT', position: 3 }] },
    '/trends/MLB/MLB1648': [{ keyword: 'monitor portatil' }],
    '/products/search?status=active&site_id=MLB&q=monitor%20portatil&limit=2': { results: [{ id: 'MLB333' }] },
    '/items/bulk?ids=MLB111': [{ status_code: 200, body: { id: 'MLB111', site_id: 'MLB', title: 'Monitor Portátil 15.6', price: 799, currency_id: 'BRL', domain_id: 'MLB-COMPUTER_MONITORS', attributes: [{ id: 'BRAND', value_name: 'Genérica' }], pictures: [], permalink: 'https://produto.mercadolivre.com.br/MLB-111' } }],
    '/products/MLB222': { id: 'MLB222', site_id: 'MLB', name: 'Teclado plegable', domain_id: 'MLB-KEYBOARDS', attributes: [], pictures: [], buy_box_winner: { price: 150, currency_id: 'BRL' } },
    '/products/MLB333': { id: 'MLB333', site_id: 'MLB', name: 'Monitor portátil 14', domain_id: 'MLB-COMPUTER_MONITORS', attributes: [], pictures: [] },
  }
  const competencia = {
    // monitores: mucha venta en MLA → pasa
    'MLA-COMPUTER_MONITORS': { producto: 'MLA900', items: [{ id: 'MLA1', price: 200000, sold_quantity: 5000, date_created: HACE_6_MESES }, { id: 'MLA2', price: 240000, sold_quantity: 1000, date_created: HACE_6_MESES }] },
    // teclados: casi sin ventas → no llega a la demanda mínima
    'MLA-KEYBOARDS': { producto: 'MLA901', items: [{ id: 'MLA3', price: 60000, sold_quantity: 1, date_created: '2024-11-26T00:00:00Z' }] },
  }
  return {
    request: vi.fn(async (_org, _m, path) => {
      if (fallar && path.includes(fallar.ruta)) return { status: fallar.status, data: {} }
      if (respuestas[path]) return { status: 200, data: respuestas[path] }
      const busq = path.match(/^\/products\/search\?status=active&site_id=MLA&q=[^&]+&domain_id=([^&]+)/)
      if (busq) return { status: 200, data: { results: competencia[busq[1]] ? [{ id: competencia[busq[1]].producto, name: 'x' }] : [] } }
      const ofertas = path.match(/^\/products\/(MLA\d+)\/items$/)
      if (ofertas) {
        const c = Object.values(competencia).find(x => x.producto === ofertas[1])
        return { status: 200, data: { results: c.items.map(i => ({ item_id: i.id })) } }
      }
      const bulk = path.match(/^\/items\/bulk\?ids=(.+)$/)
      if (bulk) {
        const todos = Object.values(competencia).flatMap(c => c.items)
        return { status: 200, data: bulk[1].split(',').map(id => ({ status_code: 200, body: { ...todos.find(i => i.id === id), currency_id: 'ARS', site_id: 'MLA' } })) }
      }
      return { status: 404, data: {} }
    }),
  }
}

async function correrHastaVaciar(worker, datos) {
  for (let i = 0; i < 20; i++) {
    await worker.tick()
    datos.reloj.ahora += 3 * 60_000
    if (!datos.db.jobs.some(j => ['pendiente', 'corriendo'].includes(j.estado))) break
  }
}

describe('planificación', () => {
  test('destacados, tendencias y subcategorías por país y categoría; el radar primero', () => {
    expect(categoriaEnSitio('MLA1648', 'MLB')).toBe('MLB1648')
    expect(planificar({ sites: ['MLB', 'MLM'], categorias: ['MLA1648'] })).toEqual([
      { tipo: 'destacados', payload: { site: 'MLB', categoria: 'MLB1648' } },
      { tipo: 'tendencias', payload: { site: 'MLB', categoria: 'MLB1648' } },
      { tipo: 'subcategorias', payload: { site: 'MLB', categoria: 'MLB1648' } },
      { tipo: 'destacados', payload: { site: 'MLM', categoria: 'MLM1648' } },
      { tipo: 'tendencias', payload: { site: 'MLM', categoria: 'MLM1648' } },
      { tipo: 'subcategorias', payload: { site: 'MLM', categoria: 'MLM1648' } },
    ])
    expect(planificar({ sites: ['MLB'], categorias: ['MLA1648'], radar: true })[0]).toEqual({ tipo: 'radar', payload: { categorias: ['MLA1648'] } })
  })

  test('cada idea del radar tiene una referencia estable', () => {
    expect(refDeIdea('Lámpara de escritorio con carga inalámbrica!')).toBe('web:lampara-de-escritorio-con-carga-inalambrica')
  })

  test('la corrida semanal cae el día elegido a las 6 de Argentina', () => {
    const miercoles = new Date('2026-11-25T15:00:00Z')
    expect(proximaEjecucion({ frecuencia: 'semanal', dia_semana: 1 }, miercoles).toISOString()).toBe('2026-11-30T09:00:00.000Z')
    expect(proximaEjecucion({ frecuencia: 'manual' }, miercoles)).toBeNull()
  })
})

describe('worker de barridos', () => {
  test('de los destacados a candidatos prefiltrados, con alerta al terminar', async () => {
    const datos = datosMemoria()
    const worker = crearWorker({ datos, meli: meliSimulado(), ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLB'], categorias: ['MLA1648'], tc: 1500 })
    await correrHastaVaciar(worker, datos)

    const titulos = datos.db.candidatos.map(c => c.titulo).sort()
    expect(titulos).toEqual(['Monitor Portátil 15.6', 'Monitor portátil 14'])
    const monitor = datos.db.candidatos.find(c => c.ref_origen === 'MLB111')
    expect(monitor).toMatchObject({ origen_ingreso: 'barrido', etapa: 'enriquecido', domain_id: 'MLA-COMPUTER_MONITORS', marca_registrada: false })
    expect(datos.db.observaciones.filter(o => o.candidato_id === monitor.id).map(o => o.tipo)).toEqual(
      expect.arrayContaining(['precio_origen', 'posicion', 'comparable', 'acumulado']))

    const run = datos.db.runs[0]
    expect(run).toMatchObject({ estado: 'ok', nuevos: 2, descartados: 1 })
    expect(datos.db.alertas[0].titulo).toBe('2 oportunidades nuevas del barrido')
    // USER_PRODUCT no se procesa
    expect(datos.db.jobs.some(j => j.payload.id === 'MLBU9')).toBe(false)
  })

  test('baja a las subcategorías más grandes con sus destacados y tendencias', async () => {
    const datos = datosMemoria()
    const meli = meliSimulado({ extra: { '/categories/MLB1648': { children_categories: [
      { id: 'MLB9', total_items_in_this_category: 10 }, { id: 'MLB7', total_items_in_this_category: 900 },
    ] } } })
    const worker = crearWorker({ datos, meli, ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLB'], categorias: ['MLA1648'], tc: 1500 })
    await worker.tick()
    const hijos = datos.db.jobs.filter(j => j.payload.padre === 'MLB1648').map(j => `${j.tipo}:${j.payload.categoria}`)
    expect(hijos).toEqual(['destacados:MLB7', 'tendencias:MLB7', 'destacados:MLB9', 'tendencias:MLB9'])
  })

  test('en Argentina mide la competencia del mismo producto y no lo toma como precio de origen', async () => {
    const datos = datosMemoria()
    const meli = meliSimulado({ extra: {
      '/highlights/MLA/category/MLA1648': { content: [{ id: 'MLA900', type: 'PRODUCT', position: 1 }] },
      '/trends/MLA/MLA1648': [],
      '/categories/MLA1648': { children_categories: [] },
      '/products/MLA900': { id: 'MLA900', site_id: 'MLA', name: 'Monitor 15 pulgadas', domain_id: 'MLA-COMPUTER_MONITORS', attributes: [], pictures: [], buy_box_winner: { price: 220000, currency_id: 'ARS' } },
    } })
    const worker = crearWorker({ datos, meli, ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLA'], categorias: ['MLA1648'], tc: 1500 })
    await correrHastaVaciar(worker, datos)
    const c = datos.db.candidatos.find(x => x.ref_origen === 'MLA900')
    expect(c).toMatchObject({ etapa: 'enriquecido', domain_id: 'MLA-COMPUTER_MONITORS' })
    const tipos = datos.db.observaciones.filter(o => o.candidato_id === c.id).map(o => o.tipo)
    expect(tipos).toEqual(expect.arrayContaining(['comparable', 'acumulado', 'posicion']))
    expect(tipos).not.toContain('precio_origen')
  })

  test('radar web: valida cada idea en el catálogo argentino y, si no está, la deja como idea a revisar', async () => {
    const datos = datosMemoria()
    const ia = { radar: vi.fn(async () => ({ costoUsd: 0.12, ideas: [
      { producto: 'Monitor portátil', busqueda: 'monitor portatil', por_que: 'Viral en TikTok', precio_usd: 60, fuentes: [{ url: 'https://ejemplo.com/a', titulo: 'A' }] },
      { producto: 'Lámpara de escritorio con carga inalámbrica', busqueda: 'lampara carga inalambrica', por_que: 'Top en Amazon', precio_usd: null, fuentes: [] },
    ] })) }
    const meli = meliSimulado({ extra: {
      '/products/search?status=active&site_id=MLA&q=monitor%20portatil&limit=2': { results: [{ id: 'MLA900' }] },
      '/products/search?status=active&site_id=MLA&q=lampara%20carga%20inalambrica&limit=2': { results: [] },
      '/products/MLA900': { id: 'MLA900', site_id: 'MLA', name: 'Monitor 15 pulgadas', domain_id: 'MLA-COMPUTER_MONITORS', attributes: [], pictures: [] },
    } })
    const worker = crearWorker({ datos, meli, ia, ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLB'], categorias: ['MLA1648'], tc: 1500 })
    await correrHastaVaciar(worker, datos)

    expect(ia.radar).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org', categorias: ['Computación'], topeUsd: 20 }))
    const monitor = datos.db.candidatos.find(x => x.ref_origen === 'MLA900')
    expect(monitor.analisis.radar.por_que).toBe('Viral en TikTok')
    expect(datos.db.observaciones.find(o => o.candidato_id === monitor.id && o.fuente === 'web')).toMatchObject({ tipo: 'tendencia', site_id: null })

    const lampara = datos.db.candidatos.find(x => x.ref_origen === 'web:lampara-de-escritorio-con-carga-inalambrica')
    expect(lampara).toMatchObject({ titulo: 'Lámpara de escritorio con carga inalámbrica', etapa: 'detectado', origen_ingreso: 'barrido' })
    expect(lampara.analisis.radar.sinCatalogoMla).toBe(true)
    expect(datos.db.runs[0].estado).toBe('ok')
  })

  test('búsqueda de un producto en otros mercados: traducida por país, con link y competencia en Argentina', async () => {
    const datos = datosMemoria()
    const ia = { traducirBusqueda: vi.fn(async () => ({ terminos: { MLB: 'monitor portátil' } })), radar: vi.fn() }
    const meli = meliSimulado({ extra: {
      '/products/search?status=active&site_id=MLB&q=monitor%20port%C3%A1til&limit=10': { results: [{ id: 'MLB333' }] },
      '/products/search?status=active&site_id=MLM&q=monitor%20portatil&limit=10': { results: [] },
    } })
    const worker = crearWorker({ datos, meli, ia, ahora: () => datos.reloj.ahora })
    const run = await worker.iniciarRun({ orgId: 'org', sites: ['MLB', 'MLM'], busqueda: '  monitor   portatil ' })
    expect(run.parametros).toMatchObject({ busqueda: 'monitor portatil', terminos: { MLB: 'monitor portátil' }, categorias: [], radar: false, fuentes: [] })
    expect(ia.traducirBusqueda).toHaveBeenCalledWith(expect.objectContaining({ texto: 'monitor portatil', sites: ['MLB', 'MLM'] }))
    await correrHastaVaciar(worker, datos)

    // Sin barrido de categorías ni radar: solo la búsqueda en cada país
    expect(datos.db.jobs.filter(j => ['destacados', 'tendencias', 'subcategorias', 'radar'].includes(j.tipo))).toEqual([])
    expect(ia.radar).not.toHaveBeenCalled()
    const [c] = datos.db.candidatos
    expect(datos.db.candidatos).toHaveLength(1)
    // Cada producto con el link de su publicación (el catálogo, si la API no trae permalink)
    expect(c).toMatchObject({ titulo: 'Monitor portátil 14', site_origen: 'MLB', url_origen: 'https://www.mercadolivre.com.br/p/MLB333', etapa: 'enriquecido' })
    expect(c.analisis.busqueda).toEqual({ texto: 'monitor portatil', palabra: 'monitor portátil', site: 'MLB' })
    expect(datos.db.observaciones.find(o => o.candidato_id === c.id && o.tipo === 'tendencia'))
      .toMatchObject({ fuente: 'ml_products', site_id: 'MLB', metricas: { busqueda: 'monitor portatil', palabra: 'monitor portátil' } })
    expect(datos.db.alertas[0].titulo).toBe('1 productos para "monitor portatil" en otros mercados')
  })

  test('una búsqueda sin resultados avisa igual; sin traducción se busca tal cual', async () => {
    const datos = datosMemoria()
    const meli = meliSimulado({ extra: { '/products/search?status=active&site_id=MLM&q=cosa%20rara&limit=10': { results: [] } } })
    const worker = crearWorker({ datos, meli, ahora: () => datos.reloj.ahora })
    await expect(worker.iniciarRun({ orgId: 'org', sites: [], busqueda: 'cosa rara' })).rejects.toThrow(/país/)
    await worker.iniciarRun({ orgId: 'org', sites: ['MLM'], busqueda: 'cosa rara' })
    await correrHastaVaciar(worker, datos)
    expect(datos.db.runs[0].estado).toBe('ok')
    expect(datos.db.alertas[0]).toMatchObject({ titulo: 'Sin productos nuevos para "cosa rara"' })
  })

  test('sin IA configurada el barrido corre igual, sin radar', async () => {
    const datos = datosMemoria()
    const worker = crearWorker({ datos, meli: meliSimulado(), ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLB'], categorias: ['MLA1648'], tc: 1500 })
    expect(datos.db.jobs.some(j => j.tipo === 'radar')).toBe(false)
  })

  test('la semana siguiente no duplica: suma la nueva lectura a la serie', async () => {
    const datos = datosMemoria()
    const worker = crearWorker({ datos, meli: meliSimulado(), ahora: () => datos.reloj.ahora })
    for (let semana = 0; semana < 2; semana++) {
      await worker.iniciarRun({ orgId: 'org', sites: ['MLB'], categorias: ['MLA1648'] })
      await correrHastaVaciar(worker, datos)
    }
    expect(datos.db.candidatos).toHaveLength(2)
    const posiciones = datos.db.observaciones.filter(o => o.tipo === 'posicion' && o.ref_externa === 'MLB111')
    expect(posiciones).toHaveLength(2)
    expect(datos.db.runs[1].requests.repetidos).toBeGreaterThanOrEqual(2)
  })

  test('sin cupo de ML el trabajo se demora sin gastar intentos', async () => {
    const datos = datosMemoria({ cupo: () => false })
    const worker = crearWorker({ datos, meli: meliSimulado(), ahora: () => datos.reloj.ahora, presupuestoMs: 0 })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLB'], categorias: ['MLA1648'] })
    const [job] = await datos.tomarJobs(1)
    expect(await worker.procesar(job)).toBe('demorado')
    const guardado = datos.db.jobs.find(j => j.id === job.id)
    expect(guardado).toMatchObject({ estado: 'pendiente', intentos: 0 })
    expect(guardado.run_after).toBeGreaterThan(datos.reloj.ahora)
  })

  test('un error transitorio se reintenta con espera creciente y al final queda registrado', async () => {
    const datos = datosMemoria()
    const worker = crearWorker({ datos, meli: meliSimulado({ fallar: { ruta: '/highlights/', status: 500 } }), ahora: () => datos.reloj.ahora })
    await worker.iniciarRun({ orgId: 'org', sites: ['MLB'], categorias: ['MLA1648'] })
    const job = datos.db.jobs.find(j => j.tipo === 'destacados')
    const esperas = []
    for (let i = 0; i < 3; i++) {
      Object.assign(job, { estado: 'pendiente', run_after: 0 })
      const [tomado] = await datos.tomarJobs(1)
      await worker.procesar(tomado)
      esperas.push(job.run_after - datos.reloj.ahora)
    }
    expect(esperas[0]).toBe(2 * 60_000)
    expect(esperas[1]).toBe(4 * 60_000)
    expect(job.estado).toBe('error')
    expect(datos.db.runs[0].errores[0]).toMatchObject({ tipo: 'destacados' })
  })

  test('los barridos programados vencidos arrancan solos y se reprograman', async () => {
    const datos = datosMemoria()
    datos.db.barridos.push({ id: 50, org_id: 'org', activo: true, frecuencia: 'semanal', dia_semana: 1, sites: ['MLB'], categorias: ['MLA1648'], proximo_run_at: '2026-11-23T09:00:00.000Z' })
    const worker = crearWorker({ datos, meli: meliSimulado(), ahora: () => datos.reloj.ahora })
    expect(await worker.programarVencidos()).toBe(1)
    expect(datos.db.runs[0]).toMatchObject({ barrido_id: 50, modo: 'programado' })
    expect(datos.db.barridos[0].proximo_run_at).toBe('2026-11-30T09:00:00.000Z')
  })
})

describe('/api/cazador/tick', () => {
  const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } })

  test('sin el secreto del cron no entra', async () => {
    const worker = { tick: vi.fn() }
    const r = res()
    await handlerCazador({ worker: () => worker, secretoCron: 'secreto' })({ method: 'POST', query: { accion: 'tick' }, headers: { 'x-cazador-cron': 'otro' } }, r)
    expect(r.statusCode).toBe(401)
    expect(worker.tick).not.toHaveBeenCalled()
  })

  test('con el secreto corre el worker', async () => {
    const worker = { tick: vi.fn(async () => ({ procesados: 3 })) }
    const r = res()
    await handlerCazador({ worker: () => worker, secretoCron: 'secreto' })({ method: 'POST', query: { accion: 'tick' }, headers: { 'x-cazador-cron': 'secreto' } }, r)
    expect(r.statusCode).toBe(200)
    expect(r.body).toEqual({ procesados: 3 })
  })

  test('sin secreto configurado nadie entra', async () => {
    const r = res()
    await handlerCazador({ worker: () => ({ tick: vi.fn() }), secretoCron: '' })({ method: 'POST', query: { accion: 'tick' }, headers: { 'x-cazador-cron': '' } }, r)
    expect(r.statusCode).toBe(401)
  })
})
