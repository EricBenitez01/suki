// Aprendizaje del Cazador (Fase 3): comparar lo real contra lo simulado y proponer
// ajustes explicables. Nada se aplica solo: todo vuelve como propuesta.
import { CUOTA_BASE } from './demanda.js'
import { PESOS_POR_DEFECTO } from './puntaje.js'

const mediana = xs => {
  const o = [...xs].sort((a, b) => a - b)
  if (!o.length) return null
  const m = Math.floor(o.length / 2)
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2
}
const media = xs => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
const limitar = (v, a, b) => Math.min(Math.max(v, a), b)

// ordenes: órdenes pagas de ML del mes. candidatos: [{ id, producto_id, ml_item_id, ventas_base }]
export function seguimientoDesdeOrdenes({ candidatos, ordenes, mes }) {
  const porItem = new Map()
  for (const o of ordenes || []) {
    for (const it of o.order_items || []) {
      const id = it.item?.id
      if (!id) continue
      const acc = porItem.get(id) || { unidades: 0, facturado: 0 }
      acc.unidades += Number(it.quantity) || 0
      acc.facturado += (Number(it.quantity) || 0) * (Number(it.unit_price) || 0)
      porItem.set(id, acc)
    }
  }
  return candidatos.filter(c => c.ml_item_id).map(c => {
    const real = porItem.get(c.ml_item_id) || { unidades: 0, facturado: 0 }
    const simulado = c.ventas_base != null ? Number(c.ventas_base) : null
    return {
      candidato_id: c.id,
      producto_id: c.producto_id ?? null,
      mes,
      unidades_reales: real.unidades,
      precio_prom_real: real.unidades ? real.facturado / real.unidades : null,
      unidades_simuladas_base: simulado,
      desvio_pct: simulado > 0 ? ((real.unidades - simulado) / simulado) * 100 : null,
    }
  })
}

// Cuota capturable: si en promedio vendés el doble de lo simulado, la cuota base se duplica
export function recalibrarCuota(seguimientos, actual = CUOTA_BASE, { minMeses = 3 } = {}) {
  const validos = (seguimientos || []).filter(s => s.unidades_simuladas_base > 0)
  if (validos.length < minMeses) {
    return { propuesta: null, n: validos.length, explicacion: `Hacen falta al menos ${minMeses} meses de productos con ventas reales y simuladas (hay ${validos.length}).` }
  }
  const ratio = limitar(mediana(validos.map(s => s.unidades_reales / s.unidades_simuladas_base)), 0.25, 4)
  const ajustar = v => Math.round(limitar(v * ratio, 0.01, 0.4) * 1000) / 1000
  const propuesta = { min: ajustar(actual.min), base: ajustar(actual.base), max: ajustar(actual.max) }
  return {
    propuesta,
    ratioMediano: ratio,
    n: validos.length,
    explicacion: `En ${validos.length} meses-producto vendiste en la mediana ${Math.round(ratio * 100)}% de lo simulado. La cuota base pasaría de ${Math.round(actual.base * 100)}% a ${Math.round(propuesta.base * 100)}%.`,
  }
}

const POSITIVAS = ['traer', 'testear']

// Puntaje con otros pesos a partir de los valores por criterio ya guardados
export function puntajeConPesos(criterios, pesos) {
  const con = (criterios || []).filter(c => c.valor != null && pesos[c.clave] > 0)
  const total = con.reduce((s, c) => s + pesos[c.clave], 0)
  return total ? con.reduce((s, c) => s + c.valor * pesos[c.clave], 0) / total : null
}

// % de decisiones en que el puntaje (≥ 60 = aprobar) coincide con lo que decidiste
export function concordancia(decisiones, pesos, umbral = 60) {
  const evaluables = decisiones.filter(d => d.decision !== 'en_espera' && puntajeConPesos(d.criterios, pesos) != null)
  if (!evaluables.length) return null
  const aciertos = evaluables.filter(d => (puntajeConPesos(d.criterios, pesos) >= umbral) === POSITIVAS.includes(d.decision)).length
  return Math.round((aciertos / evaluables.length) * 100)
}

// decisiones: [{ decision, criterios: [{ clave, valor }] }] (criterios del análisis al decidir)
export function recalibrarPesos(decisiones = [], actuales = PESOS_POR_DEFECTO, { minDecisiones = 30, minPorClase = 5 } = {}) {
  const con = decisiones.filter(d => d.criterios?.length && d.decision !== 'en_espera')
  const pos = con.filter(d => POSITIVAS.includes(d.decision))
  const neg = con.filter(d => d.decision === 'descartar')
  if (con.length < minDecisiones || pos.length < minPorClase || neg.length < minPorClase) {
    return { propuesta: null, n: con.length, explicacion: `Hacen falta ${minDecisiones} decisiones con análisis (al menos ${minPorClase} aprobadas y ${minPorClase} descartadas). Hay ${con.length}: ${pos.length} aprobadas y ${neg.length} descartadas.` }
  }
  const valores = (lista, clave) => lista.map(d => d.criterios.find(c => c.clave === clave)?.valor).filter(v => v != null)
  const sumaActual = Object.values(actuales).reduce((s, p) => s + p, 0)
  const detalle = Object.keys(actuales).map(clave => {
    const mp = media(valores(pos, clave))
    const mn = media(valores(neg, clave))
    return { clave, mediaAprobadas: mp, mediaDescartadas: mn, separa: mp != null && mn != null ? Math.max(mp - mn, 0) : null }
  })
  const totalSepara = detalle.reduce((s, d) => s + (d.separa || 0), 0)
  if (!totalSepara) return { propuesta: null, n: con.length, detalle, explicacion: 'Ningún criterio distingue lo que aprobaste de lo que descartaste.' }
  // Mitad el peso actual, mitad lo que muestran tus decisiones
  const crudo = Object.fromEntries(detalle.map(d => [d.clave, 0.5 * actuales[d.clave] + 0.5 * (d.separa != null ? (d.separa / totalSepara) * sumaActual : actuales[d.clave])]))
  const factor = sumaActual / Object.values(crudo).reduce((s, v) => s + v, 0)
  const propuesta = Object.fromEntries(Object.entries(crudo).map(([k, v]) => [k, Math.round(v * factor)]))
  const antes = concordancia(con, actuales)
  const despues = concordancia(con, propuesta)
  return {
    propuesta,
    n: con.length,
    detalle,
    antes,
    despues,
    explicacion: `Con ${con.length} decisiones, el puntaje actual coincide con lo que decidiste en el ${antes}% de los casos; con los pesos propuestos, en el ${despues}%.`,
  }
}

// Informe por grupo (dominio, familia, rol): qué tipos de producto te funcionan
export function informePorGrupo({ candidatos = [], decisiones = [], seguimiento = [] }, clave = 'domain_id') {
  const ultimaDecision = new Map()
  for (const d of [...decisiones].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) ultimaDecision.set(d.candidato_id, d)
  const grupos = new Map()
  for (const c of candidatos) {
    const g = c[clave] || 'sin dato'
    const acc = grupos.get(g) || { grupo: g, candidatos: 0, decididos: 0, aprobados: 0, margenes: [], ventas: [] }
    acc.candidatos++
    const d = ultimaDecision.get(c.id)
    if (d) { acc.decididos++; if (POSITIVAS.includes(d.decision)) acc.aprobados++ }
    const m = c.analisis?.simulacion?.margen?.margenSPrecio
    if (m != null) acc.margenes.push(m)
    for (const s of seguimiento.filter(x => x.candidato_id === c.id)) acc.ventas.push(Number(s.unidades_reales) || 0)
    grupos.set(g, acc)
  }
  return [...grupos.values()].map(g => ({
    grupo: g.grupo,
    candidatos: g.candidatos,
    decididos: g.decididos,
    pctAprobados: g.decididos ? Math.round((g.aprobados / g.decididos) * 100) : null,
    margenSimuladoMedio: media(g.margenes),
    ventasRealesMes: media(g.ventas),
  })).sort((a, b) => b.candidatos - a.candidatos)
}
