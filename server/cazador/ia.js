// Llamadas a Claude para el Cazador: extracción (modelo chico) y evaluación
// (modelo capaz), con tope mensual de gasto, caché por hash y registro de costos.
import { createHash } from 'node:crypto'
import { HttpError } from '../http.js'
import {
  PROMPT_VERSION, SCHEMA_EXTRACCION, SISTEMA_EXTRACCION, SCHEMA_EVALUACION, SISTEMA_EVALUACION, SISTEMA_INVESTIGACION,
  consultaInvestigacion, SISTEMA_RADAR, consultaRadar, SCHEMA_RADAR, SISTEMA_RADAR_EXTRACCION, contextoOrg,
  SCHEMA_RECETA, SISTEMA_RECETA, SCHEMA_REFINADO, SISTEMA_REFINADO, SCHEMA_TRADUCCION, SISTEMA_TRADUCCION,
} from './prompts.js'

export const MODELO_EXTRACCION = 'claude-haiku-4-5'
export const MODELO_EVALUACION = 'claude-opus-5'
export const MODELO_INVESTIGACION = 'claude-sonnet-5'

export const PRECIO_BUSQUEDA_USD = 0.01 // US$10 cada 1.000 búsquedas web
// Mercado Libre se consulta solo por su API oficial: nunca como resultado de búsqueda web.
// Cada dominio cubre sus subdominios.
export const DOMINIOS_BLOQUEADOS = [
  'mercadolibre.com', 'mercadolibre.com.ar', 'mercadolivre.com.br', 'mercadolibre.com.mx', 'mercadolibre.cl',
  'mercadolibre.com.co', 'mercadolibre.com.uy', 'mercadolibre.com.pe', 'mercadolibre.com.ve', 'mercadolibre.com.ec',
  'mercadopago.com', 'mercadopago.com.ar', 'mlstatic.com',
]
const herramientaBusqueda = maxUsos => ({
  type: 'web_search_20260209', name: 'web_search', max_uses: maxUsos, blocked_domains: DOMINIOS_BLOQUEADOS,
  user_location: { type: 'approximate', country: 'AR', timezone: 'America/Argentina/Buenos_Aires' },
})
const MAX_CONTINUACIONES = 3
export const MAX_IDEAS_RADAR = 12

// USD por millón de tokens (precios de lista)
export const PRECIOS = {
  'claude-haiku-4-5': { in: 1, out: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  'claude-sonnet-5': { in: 2, out: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-opus-5': { in: 5, out: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { in: 5, out: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-fable-5-1': { in: 10, out: 50, cacheRead: 0.25, cacheWrite: 12.5 },
}

// La API devuelve el modelo con fecha ("claude-haiku-4-5-20251001"): se busca el precio por prefijo
export function precioDeModelo(modelo = '') {
  if (PRECIOS[modelo]) return PRECIOS[modelo]
  const base = Object.keys(PRECIOS).filter(k => modelo.startsWith(`${k}-`)).sort((a, b) => b.length - a.length)[0]
  return PRECIOS[base] || PRECIOS[MODELO_EVALUACION]
}

export function costoUsd(modelo, usage = {}) {
  const p = precioDeModelo(modelo)
  return (
    (usage.input_tokens || 0) * p.in +
    (usage.output_tokens || 0) * p.out +
    (usage.cache_read_input_tokens || 0) * p.cacheRead +
    (usage.cache_creation_input_tokens || 0) * p.cacheWrite
  ) / 1e6 + (usage.server_tool_use?.web_search_requests || 0) * PRECIO_BUSQUEDA_USD
}

// Texto final de una investigación web y las fuentes que citó (sin repetir URLs).
// El texto previo a la última búsqueda ("voy a buscar…") se descarta.
export function resumenConFuentes(contenido = []) {
  const ultimaHerramienta = contenido.findLastIndex(b => b.type !== 'text')
  const textos = contenido.slice(ultimaHerramienta + 1).filter(b => b.type === 'text')
  const fuentes = new Map()
  for (const b of contenido.filter(x => x.type === 'text')) {
    for (const c of b.citations || []) {
      if (c.url && !fuentes.has(c.url)) fuentes.set(c.url, { url: c.url, titulo: c.title || c.url, cita: c.cited_text || null })
    }
  }
  const resumen = textos.map(b => b.text).join('').trim()
  return { resumen: resumen || null, fuentes: [...fuentes.values()].slice(0, 12) }
}

export function hashEntrada(obj) {
  return createHash('sha256').update(PROMPT_VERSION).update(JSON.stringify(obj)).digest('hex')
}

function primerTexto(resp) {
  if (resp.stop_reason === 'refusal') throw new HttpError(422, 'La IA no quiso procesar este pedido', { code: 'ia_rechazo' })
  if (resp.stop_reason === 'max_tokens') throw new HttpError(502, 'La respuesta de la IA quedó cortada', { code: 'ia_cortada' })
  const bloque = (resp.content || []).find(b => b.type === 'text')
  if (!bloque) throw new HttpError(502, 'La IA no devolvió texto')
  try { return JSON.parse(bloque.text) } catch { throw new HttpError(502, 'La IA devolvió un JSON inválido') }
}

// datos: { gastoIaMes(orgId), registrarCostoIa(fila), evaluacionPorHash(orgId, hash), guardarEvaluacion(fila) }
export function crearIA({ cliente, datos, ahora = () => new Date() }) {
  async function controlarTope(orgId, topeUsd, factor) {
    const gastado = await datos.gastoIaMes(orgId, ahora())
    if (topeUsd != null && gastado >= topeUsd * factor) {
      throw new HttpError(429, `Llegaste al tope mensual de IA (US$${topeUsd}). Subilo en el perfil o esperá al mes que viene.`, { code: 'ia_tope', gastado })
    }
    return gastado
  }

  async function registrar(orgId, operacion, resp, candidatoId) {
    const modelo = resp.model || MODELO_EVALUACION
    const u = resp.usage || {}
    const costo = costoUsd(modelo, u)
    await datos.registrarCostoIa({
      org_id: orgId, modelo, operacion, candidato_id: candidatoId ?? null,
      tokens_in: u.input_tokens || 0, tokens_out: u.output_tokens || 0,
      tokens_cache_read: u.cache_read_input_tokens || 0, tokens_cache_write: u.cache_creation_input_tokens || 0,
      busquedas_web: u.server_tool_use?.web_search_requests || 0,
      costo_usd: costo,
    })
    return costo
  }

  // Búsqueda web con resumen y fuentes. No tira error: si falla (búsqueda deshabilitada en la
  // cuenta de Anthropic, error de la API) devuelve resumen null y el motivo, y quien llama sigue sin ella.
  async function buscarEnWeb({ orgId, candidatoId = null, sistema, consulta, maxUsos }) {
    const messages = [{ role: 'user', content: consulta }]
    const contenido = []
    let costo = 0
    try {
      for (let i = 0; i <= MAX_CONTINUACIONES; i++) {
        const resp = await cliente.messages.create({
          model: MODELO_INVESTIGACION, max_tokens: 4000, system: sistema, tools: [herramientaBusqueda(maxUsos)], messages,
        })
        costo += await registrar(orgId, 'investigacion', resp, candidatoId)
        contenido.push(...(resp.content || []))
        // Búsqueda larga pausada: se reenvía lo que vino tal cual para que siga
        if (resp.stop_reason !== 'pause_turn') break
        messages.push({ role: 'assistant', content: resp.content })
      }
    } catch (err) {
      const deshabilitada = /web search/i.test(err?.message || '') && err?.status === 400
      return { resumen: null, fuentes: [], costoUsd: costo, error: deshabilitada ? 'La búsqueda web está deshabilitada en la cuenta de Anthropic' : 'No se pudo investigar en la web' }
    }
    return { ...resumenConFuentes(contenido), costoUsd: costo }
  }

  // Investigación previa a la evaluación: regulación, reseñas y tendencias del candidato
  function investigar({ orgId, candidatoId, paquete }) {
    return buscarEnWeb({ orgId, candidatoId, sistema: SISTEMA_INVESTIGACION, consulta: consultaInvestigacion(paquete), maxUsos: 3 })
  }

  // Radar de los barridos: productos en alza en la web → ideas estructuradas.
  // Dos pasos porque las citas de la búsqueda no conviven con la salida JSON.
  async function radar({ orgId, categorias, perfilMd, topeUsd }) {
    await controlarTope(orgId, topeUsd, 1)
    const web = await buscarEnWeb({ orgId, sistema: SISTEMA_RADAR, consulta: consultaRadar({ categorias, perfilMd }), maxUsos: 5 })
    if (!web.resumen) return { ideas: [], costoUsd: web.costoUsd, error: web.error || 'La búsqueda web no encontró nada' }

    const resp = await cliente.messages.create({
      model: MODELO_EXTRACCION,
      max_tokens: 4000,
      system: SISTEMA_RADAR_EXTRACCION,
      messages: [{ role: 'user', content: `Investigación:\n${web.resumen}\n\nFuentes:\n${web.fuentes.map(f => `- ${f.titulo}: ${f.url}`).join('\n')}` }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA_RADAR } },
    })
    const costo = web.costoUsd + await registrar(orgId, 'investigacion', resp, null)
    // Solo fuentes que de verdad citó la búsqueda (la extracción no puede inventar links)
    const conocidas = new Map(web.fuentes.map(f => [f.url, f]))
    const ideas = (primerTexto(resp).ideas || [])
      .filter(i => i.producto?.trim() && i.busqueda?.trim())
      .slice(0, MAX_IDEAS_RADAR)
      .map(i => ({ ...i, fuentes: (i.fuentes || []).filter(u => conocidas.has(u)).map(u => conocidas.get(u)) }))
    return { ideas, costoUsd: costo }
  }

  // contenido: { texto?, archivo?: { base64, mime } } — mime image/* o application/pdf
  async function extraer({ orgId, contenido, topeUsd, candidatoId }) {
    await controlarTope(orgId, topeUsd, 1.2) // la extracción tiene 20% de margen sobre el tope
    const bloques = []
    if (contenido.archivo?.base64) {
      const { base64, mime } = contenido.archivo
      if (mime === 'application/pdf') bloques.push({ type: 'document', source: { type: 'base64', media_type: mime, data: base64 } })
      else if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) bloques.push({ type: 'image', source: { type: 'base64', media_type: mime, data: base64 } })
      else throw new HttpError(400, 'Formato de archivo no soportado (PDF, PNG, JPG, GIF o WEBP)')
    }
    const texto = (contenido.texto || '').trim()
    if (!texto && !bloques.length) throw new HttpError(400, 'Pegá el texto de la cotización o subí un archivo')
    bloques.push({ type: 'text', text: texto ? `Material del proveedor:\n\n${texto}` : 'Extraé los datos del archivo adjunto.' })

    const resp = await cliente.messages.create({
      model: MODELO_EXTRACCION,
      max_tokens: 8000,
      system: SISTEMA_EXTRACCION,
      messages: [{ role: 'user', content: bloques }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA_EXTRACCION } },
    })
    const costo = await registrar(orgId, 'extraccion', resp, candidatoId)
    return { datos: primerTexto(resp), costoUsd: costo, modelo: resp.model }
  }

  // paquete: lo que ve la IA del candidato (análisis, ficha, decisiones parecidas, NCM)
  async function evaluar({ orgId, candidatoId, simulacionId = null, paquete, perfilMd, reglas, modelo = MODELO_EVALUACION, topeUsd, investigarWeb = false }) {
    const inputHash = hashEntrada({ modelo, paquete, perfilMd, reglas, investigarWeb })
    const enCache = await datos.evaluacionPorHash(orgId, inputHash)
    if (enCache) return { ...enCache.resultado, _cache: true, _evaluacionId: enCache.id }

    await controlarTope(orgId, topeUsd, 1)
    const investigacion = investigarWeb ? await investigar({ orgId, candidatoId, paquete }) : null
    const entrada = investigacion?.resumen
      ? { ...paquete, investigacion_web: { resumen: investigacion.resumen, fuentes: investigacion.fuentes.map(f => ({ titulo: f.titulo, url: f.url })) } }
      : paquete
    const resp = await cliente.beta.messages.create({
      model: modelo,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA_EVALUACION } },
      system: [
        { type: 'text', text: SISTEMA_EVALUACION },
        // Perfil y reglas cambian poco: quedan en caché entre candidatos de la misma org
        { type: 'text', text: contextoOrg({ perfilMd, reglas }), cache_control: { type: 'ephemeral' } },
      ],
      messages: [{ role: 'user', content: `Evaluá este candidato.\n\n${JSON.stringify(entrada, null, 2)}` }],
    })
    const costo = await registrar(orgId, 'evaluacion', resp, candidatoId) + (investigacion?.costoUsd || 0)
    const resultado = {
      ...primerTexto(resp),
      ...(investigacion && { investigacion_web: { resumen: investigacion.resumen, fuentes: investigacion.fuentes, error: investigacion.error || null } }),
    }
    const fila = await datos.guardarEvaluacion({
      org_id: orgId, candidato_id: candidatoId, simulacion_id: simulacionId,
      modelo: resp.model || modelo, prompt_version: PROMPT_VERSION, input_hash: inputHash,
      puntaje: resultado.puntaje, recomendacion: resultado.recomendacion, resultado,
      tokens_in: resp.usage?.input_tokens, tokens_cache: resp.usage?.cache_read_input_tokens, tokens_out: resp.usage?.output_tokens,
      costo_usd: costo,
    })
    return { ...resultado, _cache: false, _evaluacionId: fila?.id, _costoUsd: costo, _modelo: resp.model || modelo }
  }

  // Scraper: la IA escribe la receta de selectores de un sitio mirando una ficha (una vez por plantilla)
  async function generarReceta({ orgId, url, html, topeUsd }) {
    await controlarTope(orgId, topeUsd, 1)
    const resp = await cliente.messages.create({
      model: MODELO_EXTRACCION,
      max_tokens: 1500,
      system: SISTEMA_RECETA,
      messages: [{ role: 'user', content: `URL: ${url}\n\nHTML reducido:\n${html}` }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA_RECETA } },
    })
    const costo = await registrar(orgId, 'receta', resp, null)
    const r = primerTexto(resp)
    if (!r.es_ficha_de_producto) return { receta: null, costoUsd: costo, modelo: resp.model }
    const campos = Object.fromEntries(Object.entries(r.campos || {}).filter(([, v]) => v?.selector))
    return { receta: { campos, monedaPorDefecto: r.moneda_por_defecto || null }, costoUsd: costo, modelo: resp.model || MODELO_EXTRACCION }
  }

  // Búsqueda en otros mercados: el mismo producto con las palabras de cada país (portugués para Brasil)
  async function traducirBusqueda({ orgId, texto, sites, topeUsd }) {
    await controlarTope(orgId, topeUsd, 1)
    const resp = await cliente.messages.create({
      model: MODELO_EXTRACCION,
      max_tokens: 300,
      system: SISTEMA_TRADUCCION,
      messages: [{ role: 'user', content: `Búsqueda: ${texto}
Sitios: ${sites.join(', ')}` }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA_TRADUCCION } },
    })
    const costo = await registrar(orgId, 'refinamiento', resp, null)
    const terminos = Object.fromEntries((primerTexto(resp).terminos || [])
      .filter(t => sites.includes(t.site) && t.q?.trim())
      .map(t => [t.site, t.q.trim().slice(0, 80)]))
    return { terminos, costoUsd: costo }
  }

  // Scraper: agrupa lo encontrado en ideas de producto del rubro del importador
  async function refinarHallazgos({ orgId, hallazgos, perfilMd, categorias = [], topeUsd }) {
    await controlarTope(orgId, topeUsd, 1)
    const lista = hallazgos.map((h, i) => `${i}. ${h.titulo}${h.marca ? ` (marca: ${h.marca})` : ''}${h.precio ? ` — ${h.moneda || ''} ${h.precio}` : ''} — ${h.url}`).join('\n')
    const resp = await cliente.messages.create({
      model: MODELO_EXTRACCION,
      max_tokens: 4000,
      system: [
        { type: 'text', text: SISTEMA_REFINADO },
        { type: 'text', text: `# Perfil del importador\n${perfilMd || '(sin completar)'}\n\n# Categorías que busca\n${categorias.join(', ') || '(todas)'}`, cache_control: { type: 'ephemeral' } },
      ],
      messages: [{ role: 'user', content: `Productos encontrados:\n${lista}` }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA_REFINADO } },
    })
    const costo = await registrar(orgId, 'refinamiento', resp, null)
    const ideas = (primerTexto(resp).ideas || [])
      .filter(i => i.producto?.trim() && i.busqueda?.trim())
      .map(i => ({ ...i, indices: [...new Set(i.indices || [])].filter(n => Number.isInteger(n) && n >= 0 && n < hallazgos.length) }))
      .filter(i => i.indices.length)
    return { ideas, costoUsd: costo }
  }

  return { extraer, evaluar, investigar, radar, generarReceta, refinarHallazgos, traducirBusqueda }
}
