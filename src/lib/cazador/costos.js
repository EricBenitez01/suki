// Costeo de un candidato con el motor existente (calculations.js), sin duplicarlo.
//
// calcularComparativa() suma como costo todos los tributos de importación. Para un
// Responsable Inscripto el IVA, el IVA adicional y las percepciones de Ganancias e
// IIBB son crédito fiscal o pago a cuenta: se separan para tener dos números,
//   costo neto  → el que va al margen (costo puesto sin IVA, como en la planilla)
//   desembolso  → la plata que sale el día de la importación (capital inmovilizado)
import { calcularComparativa, DEFAULTS } from '../calculations.js'

export const CREDITOS_FISCALES_RI = { iva: true, ivaAdicional: true, ganancias: true, iibb: true }

// Precio FOB unitario según la cantidad. escalones: [{ desde, hasta?, fobUsd }]
export function fobParaCantidad(escalones = [], unidades) {
  const lista = [...escalones].filter(e => e && e.fobUsd > 0).sort((a, b) => a.desde - b.desde)
  if (!lista.length || !(unidades > 0)) return null
  if (unidades < lista[0].desde) return { fobUnit: null, escalon: null, bajoMOQ: true, moq: lista[0].desde }
  const escalon = lista.filter(e => unidades >= e.desde && (e.hasta == null || unidades <= e.hasta)).pop()
    ?? lista[lista.length - 1]
  return { fobUnit: escalon.fobUsd, escalon, bajoMOQ: false, moq: lista[0].desde }
}

// Peso y bultos del embarque a partir de los datos por unidad o por caja
export function armarEmbarque({ unidades, pesoUnitKg, medidasUnitCm, unidPorCaja, pesoCajaKg, medidasCajaCm }) {
  if (unidPorCaja > 0 && medidasCajaCm) {
    const bultos = Math.ceil(unidades / unidPorCaja)
    const pesoKg = pesoCajaKg > 0 ? bultos * pesoCajaKg : unidades * (pesoUnitKg || 0)
    return { bultos, pesoKg, ...dims(medidasCajaCm) }
  }
  return { bultos: unidades, pesoKg: unidades * (pesoUnitKg || 0), ...dims(medidasUnitCm) }
}

function dims(m) {
  if (!m) return { largoCm: '', anchoCm: '', altoCm: '' }
  const [largoCm, anchoCm, altoCm] = Array.isArray(m) ? m : [m.largo, m.ancho, m.alto]
  return { largoCm, anchoCm, altoCm }
}

function resumirModo(r, { unidades, tc, creditos }) {
  const creditosUSD =
    (creditos.iva ? r.ivaAmt : 0) + (creditos.ivaAdicional ? r.ivaAddAmt : 0) +
    (creditos.ganancias ? r.ganAmt : 0) + (creditos.iibb ? r.iibbAmt : 0)
  const costoNetoUSD = r.totalUSD - creditosUSD
  return {
    totalUSD: r.totalUSD,
    desembolsoARS: r.totalUSD * tc,
    creditosFiscalesUSD: creditosUSD,
    costoNetoUSD,
    costoUnitNetoUSD: costoNetoUSD / unidades,
    costoUnitNetoARS: (costoNetoUSD * tc) / unidades,
    costoUnitDesembolsoARS: r.costoUnitARS,
    tiempo: r.tiempo,
    detalle: r,
  }
}

// cotizacion: { escalones, pesoUnitKg, medidasUnitCm, unidPorCaja, pesoCajaKg, medidasCajaCm }
// tributos: { di, tasaEstadisticaPct, ivaPct, ivaAdicionalPct, gananciasPct, iibbPct } (DI obligatorio)
export function costear({ cotizacion, unidades, tc, tributos = {}, logistica = {}, creditos = CREDITOS_FISCALES_RI }) {
  const faltan = []
  if (!(tc > 0)) faltan.push('tipo de cambio')
  if (tributos.di === undefined || tributos.di === null || tributos.di === '') faltan.push('derecho de importación (NCM)')
  if (!(cotizacion?.pesoUnitKg > 0) && !(cotizacion?.pesoCajaKg > 0)) faltan.push('peso')
  const fob = fobParaCantidad(cotizacion?.escalones, unidades)
  if (!fob) faltan.push('precio FOB')
  if (faltan.length) return { ok: false, faltan }
  if (fob.bajoMOQ) return { ok: false, faltan: [], bajoMOQ: true, moq: fob.moq }

  const embarque = armarEmbarque({ unidades, ...cotizacion })
  const inputs = {
    ...DEFAULTS,
    ...logistica,
    ...tributos,
    fob: fob.fobUnit * unidades,
    unidades,
    ...embarque,
    tc,
    fleteAereoModo: logistica.fleteAereoModo || 'calculado',
    fleteAereoCotizacion: logistica.fleteAereoCotizacion || '',
  }
  const r = calcularComparativa(inputs)
  if (!r) return { ok: false, faltan: ['datos para el motor de costos'] }

  const courier = resumirModo(r.aereo, { unidades, tc, creditos })
  const maritimo = resumirModo(r.maritimo, { unidades, tc, creditos })
  const recomendado = maritimo.costoUnitNetoARS < courier.costoUnitNetoARS ? 'maritimo' : 'courier'
  return { ok: true, unidades, fobUnit: fob.fobUnit, escalon: fob.escalon, embarque, courier, maritimo, recomendado, inputs }
}

// Qué modo conviene para distintas cantidades (desde el MOQ)
export function compararCantidades({ cotizacion, cantidades, ...resto }) {
  return cantidades.map(unidades => {
    const c = costear({ cotizacion, unidades, ...resto })
    return c.ok
      ? { unidades, recomendado: c.recomendado, courier: c.courier.costoUnitNetoARS, maritimo: c.maritimo.costoUnitNetoARS, fobUnit: c.fobUnit }
      : { unidades, error: c.bajoMOQ ? `debajo del MOQ (${c.moq} u)` : `faltan: ${c.faltan.join(', ')}` }
  })
}

// Prefiltro barato antes de cotizar: FOB × factor costo puesto/FOB del perfil
export function costoRapidoARS({ fobUnitUSD, factor = 1.6, tc }) {
  if (!(fobUnitUSD > 0) || !(tc > 0)) return null
  return fobUnitUSD * factor * tc
}
