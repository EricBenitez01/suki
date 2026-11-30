// Puntaje ponderado (0 a 100) con la explicación de cada criterio.
// Los criterios sin dato no cuentan: su peso se reparte entre los demás.

export const PESOS_POR_DEFECTO = {
  demanda: 20,
  margen: 20,
  brecha_precio: 15,
  competencia: 15,
  facilidad: 10,
  riesgo: 10,
  capital: 10,
}

export const NOMBRES_CRITERIOS = {
  demanda: 'Demanda',
  margen: 'Margen',
  brecha_precio: 'Brecha de precio (ticket / FOB)',
  competencia: 'Competencia local',
  facilidad: 'Facilidad de importación',
  riesgo: 'Riesgo',
  capital: 'Capital requerido',
}

// Interpolación lineal entre (x0 → 0 puntos) y (x1 → 100 puntos), recortada
const escala = (x, x0, x1) => Math.round(Math.min(Math.max((x - x0) / (x1 - x0), 0), 1) * 100)
const fmt = n => Number(n).toLocaleString('es-AR', { maximumFractionDigits: 1 })

const CRITERIOS = {
  demanda: ({ ventasMes }) => {
    const d = ventasMes?.demandaMercado?.base
    if (d == null) return null
    // escala logarítmica: 10 u/mes = 0, 1000 u/mes = 100
    return { valor: escala(Math.log10(Math.max(d, 1)), 1, 3), porque: `Mercado de ~${fmt(d)} u/mes (confianza ${ventasMes.confianza})` }
  },
  margen: ({ simulacion }) => {
    const m = simulacion?.margen?.margenSPrecio
    if (m == null) return null
    return { valor: escala(m, 5, 35), porque: `${fmt(m)}% sobre precio sin IVA` }
  },
  brecha_precio: ({ simulacion, costeo, tc, precio, fobUnit }) => {
    const fob = costeo?.fobUnit ?? fobUnit
    const p = simulacion?.precio ?? precio
    if (!(fob > 0) || !(p > 0) || !(tc > 0)) return null
    const ratio = p / tc / fob
    return { valor: escala(ratio, 2, 6), porque: `El ticket es ${fmt(ratio)} veces el FOB` }
  },
  competencia: ({ mercado }) => {
    const n = mercado?.nConVentas
    if (n == null) return null
    let v = escala(-n, -50, -3) // 3 o menos = 100, 50 o más = 0
    const intl = mercado.pctInternacionales
    if (intl > 50) v = Math.round(v * 0.8)
    return { valor: v, porque: `${n} competidores con ventas${intl != null ? `, ${fmt(intl)}% internacionales` : ''}` }
  },
  facilidad: ({ candidato }) => {
    if (!candidato || (candidato.pesoKg == null && candidato.intervenciones == null)) return null
    let v = 100
    const motivos = []
    for (const i of candidato.intervenciones || []) { v -= 30; motivos.push(i) }
    if (candidato.pesoKg > 2) { v -= 20; motivos.push(`${fmt(candidato.pesoKg)} kg`) }
    if (candidato.bateriaLitio) { v -= 20; motivos.push('litio') }
    return { valor: Math.max(v, 0), porque: motivos.length ? `Penalizan: ${motivos.join(', ')}` : 'Liviano y sin intervenciones' }
  },
  riesgo: ({ candidato }) => {
    const r = candidato?.riesgos
    if (r == null) return null
    const pesos = { fragil: 20, garantia: 20, devoluciones_familia: 30, estacional: 15, ficha_dudosa: 15 }
    const activos = Object.keys(pesos).filter(k => r[k])
    return { valor: Math.max(100 - activos.reduce((s, k) => s + pesos[k], 0), 0), porque: activos.length ? `Riesgos: ${activos.join(', ')}` : 'Sin riesgos marcados' }
  },
  capital: ({ simulacion, perfil }) => {
    const cap = simulacion?.capitalInmovilizadoARS
    const disp = perfil?.capitalDisponibleARS
    if (!(cap > 0) || !(disp > 0)) return null
    const pct = (cap / disp) * 100
    return { valor: escala(-pct, -100, -10), porque: `La prueba usa ${fmt(pct)}% del capital disponible` }
  },
}

export function calcularPuntaje(ctx = {}, pesos = PESOS_POR_DEFECTO) {
  const criterios = Object.entries(pesos).map(([clave, peso]) => {
    const out = CRITERIOS[clave]?.(ctx) ?? null
    return { clave, nombre: NOMBRES_CRITERIOS[clave] || clave, peso, valor: out?.valor ?? null, porque: out?.porque ?? 'Sin dato' }
  })
  const conDato = criterios.filter(c => c.valor != null && c.peso > 0)
  const pesoTotal = conDato.reduce((s, c) => s + c.peso, 0)
  const total = pesoTotal ? Math.round(conDato.reduce((s, c) => s + c.valor * c.peso, 0) / pesoTotal) : null
  return {
    total,
    criterios,
    cobertura: Math.round((pesoTotal / Object.values(pesos).reduce((s, p) => s + p, 0)) * 100),
  }
}

// Escala 1 a 4 de la planilla (solo una sugerencia: la decisión es del usuario)
export const RECOMENDACIONES = { 1: 'Traer', 2: 'Testear', 3: 'Esperar', 4: 'Descartar' }

// Sin margen calculado no se recomienda traer ni testear: falta el dato principal.
// Con poca cobertura del puntaje, como mucho testear.
export function recomendacionDesdePuntaje(total, { pasaReglas = true, conMargen = true, cobertura = 100 } = {}) {
  if (!pasaReglas) return 4
  if (total == null) return null // sin datos todavía: no hay veredicto
  const r = total >= 75 ? 1 : total >= 60 ? 2 : total >= 45 ? 3 : 4
  if (!conMargen) return Math.max(r, 3)
  if (cobertura < 70) return Math.max(r, 2)
  return r
}
