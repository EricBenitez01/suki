// Pasa la salida de la extracción con IA a filas de cotización y cambios del candidato.
import { intervencionesDeFicha } from '../../src/lib/cazador/perfil.js'

const tres = m => (Array.isArray(m) && m.length === 3 && m.every(n => n > 0) ? m : null)

export function filaCotizacion(x, { candidatoId, url, archivoPath } = {}) {
  const escalones = (x.escalones || [])
    .filter(e => e.fob_usd > 0 && e.desde > 0)
    .map(e => ({ desde: e.desde, hasta: e.hasta ?? null, fobUsd: e.fob_usd }))
    .sort((a, b) => a.desde - b.desde)
  return {
    candidato_id: candidatoId,
    plataforma: x.proveedor?.plataforma || 'otro',
    proveedor: x.proveedor?.nombre ?? null,
    url: url ?? null,
    escalones,
    moq: x.moq ?? escalones[0]?.desde ?? null,
    peso_unit_kg: x.peso_unit_kg ?? null,
    medidas_unit_cm: tres(x.medidas_unit_cm),
    unid_por_caja: x.unid_por_caja ?? null,
    peso_caja_kg: x.peso_caja_kg ?? null,
    medidas_caja_cm: tres(x.medidas_caja_cm),
    dias_produccion: x.dias_produccion ?? null,
    certificaciones: x.certificaciones || [],
    proveedor_anios: x.proveedor?.anios ?? null,
    proveedor_rating: x.proveedor?.rating ?? null,
    pct_despacho_a_tiempo: x.proveedor?.pct_despacho_a_tiempo ?? null,
    fuente_dato: 'extraido_ia',
    archivo_path: archivoPath ?? null,
    confianza_extraccion: x.confianza,
    advertencias: [...(x.advertencias || []), ...(x.contradicciones || []).map(c => `Contradicción: ${c}`)],
    verificado: false,
  }
}

// Solo completa lo que el candidato no tiene: lo que cargó el usuario manda
export function cambiosCandidato(x, actual = {}) {
  const p = x.producto || {}
  const cambios = {}
  const poner = (campo, valor) => {
    if (valor !== null && valor !== undefined && (actual[campo] === null || actual[campo] === undefined)) cambios[campo] = valor
  }
  poner('marca', p.marca)
  if (p.es_generico != null) poner('marca_registrada', !p.es_generico && !!p.marca)
  poner('bateria_litio', p.bateria_litio)
  poner('peso_kg', x.peso_unit_kg)
  const interv = intervencionesDeFicha({
    conectividad: p.conectividad || [], voltaje220: p.voltaje_220, contactoAlimentos: p.contacto_alimentos, juguete: p.juguete,
  })
  if (!actual.intervenciones) cambios.intervenciones = interv
  if (p.especificaciones?.length) {
    cambios.atributos = { ...Object.fromEntries(p.especificaciones.map(e => [e.nombre, e.valor])), ...(actual.atributos || {}) }
  }
  return cambios
}
