// Estimación de ventas mensuales en rango (pesimista, base, optimista), con su
// confianza y de dónde sale. Nunca devuelve un número "exacto".

export const UMBRALES_DEMANDA = { alta: 5000, media: 1000, baja: 100 }

// Escalones que muestra ML en "+N vendidos" (el real está entre N y el siguiente)
const ESCALONES_ML = [1, 5, 25, 50, 100, 150, 250, 500, 1000, 5000, 10000, 25000, 50000, 100000, 500000, 1000000]

export function nivelDemanda(vendidos, u = UMBRALES_DEMANDA) {
  if (!(vendidos > 0)) return 'sin_ventas'
  if (vendidos >= u.alta) return 'alta'
  if (vendidos >= u.media) return 'media'
  if (vendidos >= u.baja) return 'baja'
  return 'muy_baja'
}

function siguienteEscalon(n) {
  return ESCALONES_ML.find(e => e > n) ?? n * 2
}

const RANK = { alta: 3, media: 2, baja: 1 }

// Convierte una observación en demanda mensual del mercado { min, base, max, confianza, detalle }
export function demandaDeObservacion(o) {
  const v = Number(o.valor)
  if (!(v >= 0)) return null
  switch (o.tipo) {
    case 'mensual': // dato de 30 días (Nubimetrics, cargado a mano)
      return { min: v * 0.8, base: v, max: v * 1.2, confianza: 'alta', detalle: `${v} ventas en 30 días (${o.fuente})` }
    case 'delta': { // diferencia de vendidos entre dos barridos
      const dias = Number(o.dias) || 7
      const mes = (v * 30) / dias
      return { min: mes * 0.75, base: mes, max: mes * 1.25, confianza: dias >= 21 ? 'alta' : 'media', detalle: `+${v} vendidos en ${dias} días entre barridos` }
    }
    case 'acumulado': { // "+N vendidos" de toda la vida de la publicación
      const meses = Number(o.antiguedadMeses)
      const conEdad = meses > 0
      const edad = conEdad ? Math.max(meses, 1) : 12
      const tope = siguienteEscalon(v)
      return {
        min: v / (conEdad ? edad : 24),
        base: (v + tope) / 2 / edad,
        max: tope / (conEdad ? edad : 6),
        confianza: 'baja',
        detalle: conEdad
          ? `+${v} vendidos en ${meses} meses de publicación (acumulado, el real está entre ${v} y ${tope})`
          : `+${v} vendidos acumulados sin fecha de publicación (se asumen 6 a 24 meses)`,
      }
    }
    default:
      return null
  }
}

// Cuota que puede capturar un vendedor nuevo, ajustada por el mercado
export const CUOTA_BASE = { min: 0.05, base: 0.10, max: 0.15 }

// base: cuota de un vendedor nuevo (se recalibra con ventas reales, ver aprendizaje.js)
export function cuotaCapturable({ competidores, posicionPrecio, pctInternacionales } = {}, base = CUOTA_BASE) {
  let f = 1
  const motivos = []
  if (competidores != null) {
    if (competidores < 5) { f *= 1.5; motivos.push(`pocos competidores (${competidores})`) }
    else if (competidores > 30) { f *= 0.5; motivos.push(`muchos competidores (${competidores})`) }
  }
  if (posicionPrecio === 'bajo') { f *= 1.2; motivos.push('precio debajo de la mediana') }
  if (posicionPrecio === 'alto') { f *= 0.7; motivos.push('precio arriba del p75') }
  if (pctInternacionales > 50) { f *= 0.8; motivos.push(`${Math.round(pctInternacionales)}% de vendedores internacionales`) }
  const ajustar = v => Math.min(Math.max(v * f, 0.01), 0.4)
  return { min: ajustar(base.min), base: ajustar(base.base), max: ajustar(base.max), motivos }
}

// observaciones: [{ fuente, tipo: 'mensual'|'delta'|'acumulado', valor, dias?, antiguedadMeses? }]
export function estimarVentasMes(observaciones = [], mercado = {}) {
  const estimaciones = observaciones.map(o => ({ o, d: demandaDeObservacion(o) })).filter(x => x.d)
  if (!estimaciones.length) {
    return { pesimista: null, base: null, optimista: null, confianza: 'sin_datos', metodo: 'No hay datos de ventas para estimar', fuentes: [] }
  }
  // Se usan las de mayor confianza; las demás quedan como referencia
  const mejor = Math.max(...estimaciones.map(x => RANK[x.d.confianza]))
  const usadas = estimaciones.filter(x => RANK[x.d.confianza] === mejor)
  const bases = usadas.map(x => x.d.base).sort((a, b) => a - b)
  const mediana = bases[Math.floor((bases.length - 1) / 2)] / 2 + bases[Math.ceil((bases.length - 1) / 2)] / 2
  const demanda = {
    min: Math.min(...usadas.map(x => x.d.min)),
    base: mediana,
    max: Math.max(...usadas.map(x => x.d.max)),
  }
  const cuota = cuotaCapturable(mercado, mercado.cuotaBase || CUOTA_BASE)
  let confianza = usadas[0].d.confianza
  // Dos fuentes independientes que coinciden (±50%) suben un escalón la confianza
  if (usadas.length >= 2 && new Set(usadas.map(x => x.o.fuente)).size >= 2 && bases[bases.length - 1] <= bases[0] * 1.5) {
    confianza = confianza === 'baja' ? 'media' : 'alta'
  }
  const pct = v => `${Math.round(v * 100)}%`
  return {
    pesimista: Math.floor(demanda.min * cuota.min),
    base: Math.round(demanda.base * cuota.base),
    optimista: Math.ceil(demanda.max * cuota.max),
    demandaMercado: { min: Math.round(demanda.min), base: Math.round(demanda.base), max: Math.round(demanda.max) },
    cuota,
    confianza,
    metodo: `Demanda del mercado ${Math.round(demanda.min)} a ${Math.round(demanda.max)} u/mes × cuota capturable ${pct(cuota.min)} a ${pct(cuota.max)}` +
      (cuota.motivos.length ? ` (${cuota.motivos.join(', ')})` : ''),
    fuentes: usadas.map(x => x.d.detalle),
    descartadas: estimaciones.filter(x => !usadas.includes(x)).map(x => x.d.detalle),
  }
}
