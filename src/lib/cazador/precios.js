// Distribución de precios de las publicaciones comparables en ML Argentina.
// comparables: [{ precio, vendidos?, marca?, internacional?, full? }]

function percentil(ordenados, p) {
  if (!ordenados.length) return null
  const i = (ordenados.length - 1) * (p / 100)
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return ordenados[lo] + (ordenados[hi] - ordenados[lo]) * (i - lo)
}

export function estadisticasPrecios(comparables = [], { soloConVentas = true, excluirMarcas = [] } = {}) {
  const excluir = excluirMarcas.map(m => m.toLowerCase())
  const todos = comparables.filter(c => c && c.precio > 0)
  const usados = todos.filter(c =>
    (!soloConVentas || c.vendidos > 0) && !(c.marca && excluir.includes(String(c.marca).toLowerCase())))
  const precios = usados.map(c => Number(c.precio)).sort((a, b) => a - b)
  const pct = f => (usados.length ? (usados.filter(f).length / usados.length) * 100 : null)
  return {
    n: usados.length,
    nTotal: todos.length,
    nConVentas: todos.filter(c => c.vendidos > 0).length,
    min: precios[0] ?? null,
    p25: percentil(precios, 25),
    p50: percentil(precios, 50),
    p75: percentil(precios, 75),
    max: precios[precios.length - 1] ?? null,
    pctInternacionales: pct(c => c.internacional),
    pctFull: pct(c => c.full),
    confianza: usados.length >= 8 ? 'alta' : usados.length >= 3 ? 'media' : usados.length ? 'baja' : 'sin_datos',
  }
}

export function precioEnPercentil(stats, p = 50) {
  return { 25: stats.p25, 50: stats.p50, 75: stats.p75 }[p] ?? stats.p50
}

// 'bajo' si está debajo de la mediana, 'alto' si está arriba del p75, si no 'medio'
export function posicionPrecio(precio, stats) {
  if (!(precio > 0) || stats.p50 == null) return null
  if (precio < stats.p50) return 'bajo'
  if (stats.p75 != null && precio > stats.p75) return 'alto'
  return 'medio'
}
