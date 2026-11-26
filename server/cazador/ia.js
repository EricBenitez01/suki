// Llamadas a Claude para el Cazador: extracción (modelo chico) y evaluación
// (modelo capaz), con tope mensual de gasto, caché por hash y registro de costos.
import { createHash } from 'node:crypto'
import { HttpError } from '../http.js'
import { PROMPT_VERSION, SCHEMA_EXTRACCION, SISTEMA_EXTRACCION, SCHEMA_EVALUACION, SISTEMA_EVALUACION, contextoOrg } from './prompts.js'

export const MODELO_EXTRACCION = 'claude-haiku-4-5'
export const MODELO_EVALUACION = 'claude-opus-5'

// USD por millón de tokens (precios de lista)
export const PRECIOS = {
  'claude-haiku-4-5': { in: 1, out: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  'claude-sonnet-5': { in: 2, out: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-opus-5': { in: 5, out: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { in: 5, out: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-fable-5-1': { in: 10, out: 50, cacheRead: 0.25, cacheWrite: 12.5 },
}

export function costoUsd(modelo, usage = {}) {
  const p = PRECIOS[modelo] || PRECIOS[MODELO_EVALUACION]
  return (
    (usage.input_tokens || 0) * p.in +
    (usage.output_tokens || 0) * p.out +
    (usage.cache_read_input_tokens || 0) * p.cacheRead +
    (usage.cache_creation_input_tokens || 0) * p.cacheWrite
  ) / 1e6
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
      costo_usd: costo,
    })
    return costo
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
  async function evaluar({ orgId, candidatoId, simulacionId = null, paquete, perfilMd, reglas, modelo = MODELO_EVALUACION, topeUsd }) {
    const inputHash = hashEntrada({ modelo, paquete, perfilMd, reglas })
    const enCache = await datos.evaluacionPorHash(orgId, inputHash)
    if (enCache) return { ...enCache.resultado, _cache: true, _evaluacionId: enCache.id }

    await controlarTope(orgId, topeUsd, 1)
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
      messages: [{ role: 'user', content: `Evaluá este candidato.\n\n${JSON.stringify(paquete, null, 2)}` }],
    })
    const costo = await registrar(orgId, 'evaluacion', resp, candidatoId)
    const resultado = primerTexto(resp)
    const fila = await datos.guardarEvaluacion({
      org_id: orgId, candidato_id: candidatoId, simulacion_id: simulacionId,
      modelo: resp.model || modelo, prompt_version: PROMPT_VERSION, input_hash: inputHash,
      puntaje: resultado.puntaje, recomendacion: resultado.recomendacion, resultado,
      tokens_in: resp.usage?.input_tokens, tokens_cache: resp.usage?.cache_read_input_tokens, tokens_out: resp.usage?.output_tokens,
      costo_usd: costo,
    })
    return { ...resultado, _cache: false, _evaluacionId: fila?.id, _costoUsd: costo, _modelo: resp.model || modelo }
  }

  return { extraer, evaluar }
}
