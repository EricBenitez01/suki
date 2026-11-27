import { describe, test, expect, vi } from 'vitest'
import { parsearLink } from './cazador/links.js'
import { filaCotizacion, cambiosCandidato } from './cazador/extraccion.js'
import { crearIA, costoUsd, MODELO_EXTRACCION } from './cazador/ia.js'
import { comparableDeItem, demandaAgregada, dominioEnMLA, observacionesDeItemOrigen } from './cazador/ml.js'
import { handlerCazador } from './handlers/cazador.js'

// ── helpers ─────────────────────────────────────────────────────────────────
function fakeRes() {
  return {
    statusCode: 200, body: undefined,
    status(c) { this.statusCode = c; return this },
    json(b) { this.body = b; return this },
  }
}

const EXTRACCION = {
  producto: {
    titulo: 'Monitor portátil 15,6"', marca: null, es_generico: true,
    especificaciones: [{ nombre: 'Panel', valor: 'IPS' }],
    conectividad: ['ninguna'], bateria_litio: false, voltaje_220: false, contacto_alimentos: false, juguete: false,
  },
  proveedor: { nombre: 'Proveedor X', plataforma: 'alibaba', anios: 8, rating: 4.7, pct_despacho_a_tiempo: 95 },
  escalones: [{ desde: 50, hasta: null, fob_usd: 36 }, { desde: 1, hasta: 49, fob_usd: 38 }, { desde: 0, hasta: 0, fob_usd: 1 }],
  moq: null, peso_unit_kg: 1.6, medidas_unit_cm: [40, 28, 4], unid_por_caja: 10, peso_caja_kg: 17, medidas_caja_cm: [45, 32, 42],
  dias_produccion: 7, certificaciones: ['CE'], contradicciones: ['El título dice IPS y la ficha TN'], advertencias: [], confianza: 'media',
}

function respuestaClaude(json, { model = 'claude-opus-5', stop = 'end_turn', usage = { input_tokens: 1000, output_tokens: 500 } } = {}) {
  return { model, stop_reason: stop, usage, content: [{ type: 'text', text: JSON.stringify(json) }] }
}

function datosFalsos(extra = {}) {
  const costos = []
  const evaluaciones = new Map()
  return {
    costos,
    gastoIaMes: vi.fn(async () => costos.reduce((s, c) => s + c.costo_usd, 0)),
    registrarCostoIa: vi.fn(async fila => { costos.push(fila); return { id: costos.length } }),
    evaluacionPorHash: vi.fn(async (_org, hash) => evaluaciones.get(hash) || null),
    guardarEvaluacion: vi.fn(async fila => { evaluaciones.set(fila.input_hash, { id: 1, resultado: fila.resultado }); return { id: 1 } }),
    ...extra,
  }
}

// ── links ───────────────────────────────────────────────────────────────────
describe('parsearLink', () => {
  test.each([
    ['https://articulo.mercadolibre.com.ar/MLA-2124203969-algo-_JM', { tipo: 'ml_item', site: 'MLA', id: 'MLA2124203969' }],
    ['https://produto.mercadolivre.com.br/MLB-4012345678-monitor', { tipo: 'ml_item', site: 'MLB', id: 'MLB4012345678' }],
    ['https://www.mercadolibre.com.mx/monitor/p/MLM12345678', { tipo: 'ml_producto', site: 'MLM', id: 'MLM12345678' }],
    ['https://www.amazon.com/dp/B0ABCDEFGH?ref=x', { tipo: 'amazon', id: 'B0ABCDEFGH' }],
    ['https://www.alibaba.com/product-detail/Portable-Monitor_1601933293953.html?spm=a', { tipo: 'alibaba', id: '1601933293953' }],
    ['https://detail.1688.com/offer/123456789.html', { tipo: '1688', id: '123456789' }],
  ])('%s', (url, esperado) => {
    expect(parsearLink(url)).toMatchObject(esperado)
  })

  test('saca los parámetros de seguimiento y rechaza basura', () => {
    expect(parsearLink('https://www.alibaba.com/product-detail/X_1601933293953.html?spm=a&priceId=b').url)
      .toBe('https://www.alibaba.com/product-detail/X_1601933293953.html')
    expect(parsearLink('javascript:alert(1)').tipo).toBe('invalido')
    expect(parsearLink('no es un link').tipo).toBe('invalido')
  })
})

// ── extracción → filas ──────────────────────────────────────────────────────
describe('mapeo de la extracción', () => {
  test('ordena escalones, descarta los inválidos y deduce el MOQ', () => {
    const f = filaCotizacion(EXTRACCION, { candidatoId: 7 })
    expect(f.escalones).toEqual([{ desde: 1, hasta: 49, fobUsd: 38 }, { desde: 50, hasta: null, fobUsd: 36 }])
    expect(f.moq).toBe(1)
    expect(f.fuente_dato).toBe('extraido_ia')
    expect(f.verificado).toBe(false)
    expect(f.advertencias).toContain('Contradicción: El título dice IPS y la ficha TN')
  })

  test('las intervenciones salen de la ficha, no de la IA', () => {
    const conWifi = { ...EXTRACCION, producto: { ...EXTRACCION.producto, conectividad: ['wifi', 'bluetooth'], voltaje_220: true } }
    expect(cambiosCandidato(conWifi).intervenciones).toEqual(['ENACOM', 'SEGURIDAD_ELECTRICA'])
  })

  test('no pisa lo que el usuario ya cargó', () => {
    const c = cambiosCandidato(EXTRACCION, { peso_kg: 2, marca: 'Propia', intervenciones: ['ENACOM'] })
    expect(c.peso_kg).toBeUndefined()
    expect(c.marca).toBeUndefined()
    expect(c.intervenciones).toBeUndefined()
    expect(c.marca_registrada).toBe(false)
  })
})

// ── IA ──────────────────────────────────────────────────────────────────────
describe('IA del Cazador', () => {
  test('costo con caché de lectura y escritura', () => {
    const c = costoUsd('claude-opus-5', { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 })
    expect(c).toBeCloseTo(5 + 25 + 0.5 + 6.25, 6)
  })

  test('extracción: modelo chico, salida con esquema y PDF como documento', async () => {
    const cliente = { messages: { create: vi.fn(async () => respuestaClaude(EXTRACCION, { model: MODELO_EXTRACCION })) } }
    const datos = datosFalsos()
    const ia = crearIA({ cliente, datos })
    const out = await ia.extraer({ orgId: 'o', contenido: { texto: 'cotización', archivo: { base64: 'JVBERg==', mime: 'application/pdf' } }, topeUsd: 20 })
    const req = cliente.messages.create.mock.calls[0][0]
    expect(req.model).toBe('claude-haiku-4-5')
    expect(req.output_config.format.type).toBe('json_schema')
    expect(req.messages[0].content[0].type).toBe('document')
    expect(out.datos.proveedor.nombre).toBe('Proveedor X')
    expect(datos.costos[0]).toMatchObject({ operacion: 'extraccion', modelo: 'claude-haiku-4-5' })
  })

  test('evaluación: fallback por defecto, caché del perfil y no repite una evaluación igual', async () => {
    const evaluacion = { puntaje: 70, recomendacion: 2, resumen: 'r', fortalezas: [], riesgos: [], preguntas_proveedor: [], ncm_sugerido: null, intervenciones_probables: [], datos_faltantes: [], cantidad_prueba_sugerida: 30, explicacion: 'e' }
    const cliente = { beta: { messages: { create: vi.fn(async () => respuestaClaude(evaluacion)) } } }
    const datos = datosFalsos()
    const ia = crearIA({ cliente, datos })
    const args = { orgId: 'o', candidatoId: 1, paquete: { a: 1 }, perfilMd: 'perfil', reglas: [], topeUsd: 20 }
    const primera = await ia.evaluar(args)
    const req = cliente.beta.messages.create.mock.calls[0][0]
    expect(req.model).toBe('claude-opus-5')
    expect(req.fallbacks).toBe('default')
    expect(req.betas).toContain('server-side-fallback-2026-07-01')
    expect(req.thinking).toEqual({ type: 'adaptive' })
    expect(req.system[1].cache_control).toEqual({ type: 'ephemeral' })
    expect(primera).toMatchObject({ puntaje: 70, _cache: false })

    const segunda = await ia.evaluar(args)
    expect(segunda._cache).toBe(true)
    expect(cliente.beta.messages.create).toHaveBeenCalledTimes(1)
  })

  test('respeta el tope mensual', async () => {
    const cliente = { beta: { messages: { create: vi.fn() } } }
    const datos = datosFalsos({ gastoIaMes: vi.fn(async () => 20.01) })
    await expect(crearIA({ cliente, datos }).evaluar({ orgId: 'o', paquete: {}, topeUsd: 20 }))
      .rejects.toMatchObject({ status: 429, extra: { code: 'ia_tope' } })
    expect(cliente.beta.messages.create).not.toHaveBeenCalled()
  })

  describe('investigación web antes de evaluar', () => {
    const EVALUACION = { puntaje: 60, recomendacion: 3, resumen: 'r', fortalezas: [], riesgos: [], preguntas_proveedor: [], ncm_sugerido: null, intervenciones_probables: [], datos_faltantes: [], cantidad_prueba_sugerida: null, explicacion: 'e' }
    const busqueda = (stop, extra = []) => ({
      model: 'claude-sonnet-5', stop_reason: stop,
      usage: { input_tokens: 2000, output_tokens: 300, server_tool_use: { web_search_requests: 2 } },
      content: [
        { type: 'text', text: 'Voy a buscar.' },
        { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'auriculares bluetooth ENACOM' } },
        { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [] },
        ...extra,
      ],
    })
    const conclusion = [
      { type: 'text', text: '- Requiere homologación ENACOM', citations: [{ url: 'https://www.enacom.gob.ar/x', title: 'ENACOM', cited_text: 'equipos Bluetooth' }] },
      { type: 'text', text: '\n- Quejas por batería', citations: [{ url: 'https://www.enacom.gob.ar/x', title: 'ENACOM' }] },
    ]

    test('busca sin Mercado Libre, sigue las pausas y pasa el resumen con fuentes a la evaluación', async () => {
      const cliente = {
        messages: { create: vi.fn().mockResolvedValueOnce(busqueda('pause_turn')).mockResolvedValueOnce(busqueda('end_turn', conclusion)) },
        beta: { messages: { create: vi.fn(async () => respuestaClaude(EVALUACION)) } },
      }
      const datos = datosFalsos()
      const out = await crearIA({ cliente, datos }).evaluar({ orgId: 'o', candidatoId: 1, paquete: { candidato: { titulo: 'Auriculares' } }, topeUsd: 20, investigarWeb: true })

      const [primera, segunda] = cliente.messages.create.mock.calls.map(c => c[0])
      expect(primera.model).toBe('claude-sonnet-5')
      expect(primera.tools[0]).toMatchObject({ type: 'web_search_20260209', max_uses: 3 })
      expect(primera.tools[0].blocked_domains).toEqual(expect.arrayContaining(['mercadolibre.com.ar', 'mercadolivre.com.br']))
      expect(segunda.messages.at(-1)).toMatchObject({ role: 'assistant' })

      const pedidoEvaluacion = cliente.beta.messages.create.mock.calls[0][0].messages[0].content
      expect(pedidoEvaluacion).toContain('investigacion_web')
      expect(pedidoEvaluacion).toContain('Requiere homologación ENACOM')
      expect(out.investigacion_web.resumen).toBe('- Requiere homologación ENACOM\n- Quejas por batería')
      expect(out.investigacion_web.fuentes).toEqual([{ url: 'https://www.enacom.gob.ar/x', titulo: 'ENACOM', cita: 'equipos Bluetooth' }])

      const investigacion = datos.costos.filter(c => c.operacion === 'investigacion')
      expect(investigacion).toHaveLength(2)
      expect(investigacion[0].busquedas_web).toBe(2)
      expect(investigacion[0].costo_usd).toBeCloseTo((2000 * 2 + 300 * 10) / 1e6 + 2 * 0.01, 6)
    })

    test('si la búsqueda está deshabilitada en la cuenta, evalúa igual y lo avisa', async () => {
      const error = Object.assign(new Error('web search is not enabled for this organization'), { status: 400 })
      const cliente = {
        messages: { create: vi.fn().mockRejectedValue(error) },
        beta: { messages: { create: vi.fn(async () => respuestaClaude(EVALUACION)) } },
      }
      const out = await crearIA({ cliente, datos: datosFalsos() }).evaluar({ orgId: 'o', paquete: {}, topeUsd: 20, investigarWeb: true })
      expect(out.puntaje).toBe(60)
      expect(out.investigacion_web).toMatchObject({ resumen: null, error: 'La búsqueda web está deshabilitada en la cuenta de Anthropic' })
      expect(cliente.beta.messages.create.mock.calls[0][0].messages[0].content).not.toContain('investigacion_web')
    })

    test('radar: busca en la web, extrae ideas y descarta links que la búsqueda no citó', async () => {
      const ideas = { ideas: [
        { producto: 'Lámpara con carga inalámbrica', busqueda: 'lampara carga inalambrica', por_que: 'Top en Amazon', precio_usd: 25, fuentes: ['https://www.enacom.gob.ar/x', 'https://inventado.com'] },
        { producto: '', busqueda: 'x', por_que: 'sin nombre', precio_usd: null, fuentes: [] },
      ] }
      const cliente = {
        messages: { create: vi.fn().mockResolvedValueOnce(busqueda('end_turn', conclusion)).mockResolvedValueOnce(respuestaClaude(ideas, { model: MODELO_EXTRACCION })) },
      }
      const datos = datosFalsos()
      const r = await crearIA({ cliente, datos }).radar({ orgId: 'o', categorias: ['Computación'], perfilMd: 'tecnología', topeUsd: 20 })

      const [web, extraccion] = cliente.messages.create.mock.calls.map(c => c[0])
      expect(web.tools[0]).toMatchObject({ max_uses: 5 })
      expect(web.messages[0].content).toContain('Computación')
      expect(extraccion).toMatchObject({ model: 'claude-haiku-4-5', output_config: { format: { type: 'json_schema' } } })
      expect(r.ideas).toHaveLength(1)
      expect(r.ideas[0].fuentes).toEqual([{ url: 'https://www.enacom.gob.ar/x', titulo: 'ENACOM', cita: 'equipos Bluetooth' }])
      expect(datos.costos.map(c => c.operacion)).toEqual(['investigacion', 'investigacion'])
    })

    test('radar sin resultados de la web no gasta la extracción', async () => {
      const cliente = { messages: { create: vi.fn().mockRejectedValue(Object.assign(new Error('boom'), { status: 500 })) } }
      const r = await crearIA({ cliente, datos: datosFalsos() }).radar({ orgId: 'o', categorias: [], topeUsd: 20 })
      expect(r).toMatchObject({ ideas: [], error: 'No se pudo investigar en la web' })
      expect(cliente.messages.create).toHaveBeenCalledTimes(1)
    })

    test('apagada en el perfil no busca', async () => {
      const cliente = { messages: { create: vi.fn() }, beta: { messages: { create: vi.fn(async () => respuestaClaude(EVALUACION)) } } }
      const out = await crearIA({ cliente, datos: datosFalsos() }).evaluar({ orgId: 'o', paquete: {}, topeUsd: 20 })
      expect(cliente.messages.create).not.toHaveBeenCalled()
      expect(out.investigacion_web).toBeUndefined()
    })
  })

  test('un rechazo de la IA no se guarda como evaluación', async () => {
    const cliente = { beta: { messages: { create: vi.fn(async () => ({ stop_reason: 'refusal', content: [], usage: {} })) } } }
    const datos = datosFalsos()
    await expect(crearIA({ cliente, datos }).evaluar({ orgId: 'o', paquete: {}, topeUsd: 20 })).rejects.toMatchObject({ status: 422 })
    expect(datos.guardarEvaluacion).not.toHaveBeenCalled()
  })
})

// ── ML ──────────────────────────────────────────────────────────────────────
describe('enriquecimiento con ML', () => {
  const item = {
    id: 'MLA1', title: 'Monitor', price: 200000, sale_price: { amount: 180000 }, currency_id: 'ARS', site_id: 'MLA',
    sold_quantity: 500, date_created: new Date(Date.now() - 10 * 30.44 * 864e5).toISOString(),
    attributes: [{ id: 'BRAND', value_name: 'Genérica' }], shipping: { logistic_type: 'fulfillment' },
    seller_address: { country: { id: 'CN' } },
  }

  test('comparable con precio efectivo, Full e internacional', () => {
    const c = comparableDeItem(item)
    expect(c).toMatchObject({ tipo: 'comparable', precio: 180000, valor: 500 })
    expect(c.metricas).toMatchObject({ marca: 'Genérica', full: true, internacional: true })
    expect(c.antiguedad_meses).toBeCloseTo(10, 0)
  })

  test('la demanda del mercado suma lo vendido por las comparables', () => {
    const d = demandaAgregada([comparableDeItem(item), comparableDeItem({ ...item, id: 'MLA2', sold_quantity: 100 }), comparableDeItem({ ...item, sold_quantity: 0 })])
    expect(d).toMatchObject({ tipo: 'acumulado', valor: 600, metricas: { publicaciones: 2 } })
  })

  test('dominio entre países y observaciones del ítem de origen', () => {
    expect(dominioEnMLA('MLB-COMPUTER_MONITORS')).toBe('MLA-COMPUTER_MONITORS')
    const obs = observacionesDeItemOrigen({ ...item, site_id: 'MLB', currency_id: 'BRL' })
    expect(obs.map(o => o.tipo)).toEqual(['precio_origen', 'acumulado'])
    expect(obs[0]).toMatchObject({ site_id: 'MLB', moneda: 'BRL' })
  })
})

// ── handler ─────────────────────────────────────────────────────────────────
describe('/api/cazador', () => {
  const usuario = (role, plan = 'cazador') => async () => ({ userId: 'u', orgId: 'org-1', role, plan })

  test('un viewer no puede ingresar candidatos', async () => {
    const res = fakeRes()
    await handlerCazador({ usuario: usuario('viewer'), datos: () => ({}), meli: () => ({}), ia: () => ({}) })(
      { method: 'POST', query: { accion: 'ingresar' }, body: { titulo: 'x' } }, res)
    expect(res.statusCode).toBe(403)
  })

  test('ingresar un link de ML de otro país trae la ficha y guarda el precio de origen', async () => {
    const creados = []
    const obs = []
    const datos = {
      candidatoPorUrl: async () => null,
      crearCandidato: async f => { creados.push(f); return { id: 9, ...f } },
      agregarObservaciones: async o => { obs.push(...o) },
    }
    const meli = {
      request: vi.fn(async () => ({ status: 200, data: [{ status_code: 200, body: { id: 'MLB4012345678', site_id: 'MLB', title: 'Monitor portátil', price: 799, currency_id: 'BRL', attributes: [], pictures: [] } }] })),
    }
    const res = fakeRes()
    await handlerCazador({ usuario: usuario('admin'), datos: () => datos, meli: () => meli, ia: () => ({}) })(
      { method: 'POST', query: { accion: 'ingresar' }, body: { url: 'https://produto.mercadolivre.com.br/MLB-4012345678-monitor' } }, res)
    expect(res.statusCode).toBe(200)
    expect(meli.request).toHaveBeenCalledWith('org-1', 'GET', '/items/bulk?ids=MLB4012345678')
    expect(creados[0]).toMatchObject({ titulo: 'Monitor portátil', site_origen: 'MLB', origen_ingreso: 'link' })
    expect(obs[0]).toMatchObject({ tipo: 'precio_origen', precio: 799, moneda: 'BRL', candidato_id: 9 })
  })

  test('un link de Alibaba no se descarga: pide el texto', async () => {
    const datos = { candidatoPorUrl: async () => null, crearCandidato: async f => ({ id: 1, ...f }), agregarObservaciones: vi.fn() }
    const meli = { request: vi.fn() }
    const res = fakeRes()
    await handlerCazador({ usuario: usuario('admin'), datos: () => datos, meli: () => meli, ia: () => ({}) })(
      { method: 'POST', query: { accion: 'ingresar' }, body: { url: 'https://www.alibaba.com/product-detail/X_1601933293953.html', titulo: 'Monitor' } }, res)
    expect(meli.request).not.toHaveBeenCalled()
    expect(res.body.avisos[0]).toContain('Pegá el texto')
  })

  test('extraer guarda la cotización y pasa el candidato a la etapa de origen', async () => {
    const actualizaciones = []
    const datos = {
      perfilVigente: async () => null,
      usoMes: async () => ({}),
      candidato: async () => ({ id: 3, etapa: 'detectado', peso_kg: null, intervenciones: null }),
      crearCotizacion: async f => ({ id: 11, ...f }),
      actualizarCandidato: async (id, c) => { actualizaciones.push(c); return { id, ...c } },
    }
    const ia = () => ({ extraer: async () => ({ datos: EXTRACCION, costoUsd: 0.01 }) })
    const res = fakeRes()
    await handlerCazador({ usuario: usuario('operador'), datos: () => datos, meli: () => ({}), ia })(
      { method: 'POST', query: { accion: 'extraer' }, body: { candidato_id: 3, texto: '...' } }, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.cotizacion).toMatchObject({ id: 11, candidato_id: 3, proveedor: 'Proveedor X' })
    expect(actualizaciones[0]).toMatchObject({ etapa: 'origen', peso_kg: 1.6, intervenciones: [] })
  })

  test('seguimiento: trae las órdenes pagas del mes y guarda real contra simulado', async () => {
    const guardadas = []
    const datos = {
      candidatosEnSeguimiento: async () => [{ id: 5, producto_id: 70 }],
      productos: async () => [{ id: 70, ml_item_id: 'MLA555' }],
      ventasSimuladas: async () => [{ candidato_id: 5, ventas_base: 20 }],
      guardarSeguimiento: async f => { guardadas.push(...f) },
    }
    const meli = {
      estado: async () => ({ connected: true, user_id: '123' }),
      request: vi.fn(async () => ({ status: 200, data: { paging: { total: 1 }, results: [{ order_items: [{ item: { id: 'MLA555' }, quantity: 25, unit_price: 1000 }] }] } })),
    }
    const res = fakeRes()
    await handlerCazador({ usuario: usuario('admin'), datos: () => datos, meli: () => meli, ia: () => ({}) })(
      { method: 'POST', query: { accion: 'seguimiento' }, body: { mes: '2026-10' } }, res)
    expect(res.statusCode).toBe(200)
    const path = meli.request.mock.calls[0][2]
    expect(path).toContain('seller=123')
    expect(decodeURIComponent(path)).toContain('order.date_closed.from=2026-10-01T00:00:00.000-03:00')
    expect(decodeURIComponent(path)).toContain('order.date_closed.to=2026-11-01T00:00:00.000-03:00')
    expect(guardadas[0]).toMatchObject({ candidato_id: 5, mes: '2026-10-01', unidades_reales: 25, desvio_pct: 25 })
  })

  test('un plan sin Cazador recibe 402', async () => {
    const res = fakeRes()
    await handlerCazador({ usuario: usuario('admin', 'starter'), datos: () => ({}), meli: () => ({}), ia: () => ({}) })(
      { method: 'POST', query: { accion: 'ingresar' }, body: { titulo: 'x' } }, res)
    expect(res.statusCode).toBe(402)
    expect(res.body.code).toBe('plan_sin_cazador')
  })

  test('acción desconocida → 404', async () => {
    const res = fakeRes()
    await handlerCazador({ usuario: usuario('admin') })({ method: 'GET', query: { accion: 'nada' } }, res)
    expect(res.statusCode).toBe(404)
  })
})
