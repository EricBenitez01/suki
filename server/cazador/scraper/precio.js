// Precios escritos a mano en una página → número y moneda.
// "US$ 1.234,56", "USD 1,234.56", "R$ 99,90", "$12.99", "€ 12", "12,5" …
const MONEDAS = [
  [/US\s?\$|U\$S|USD|U\$D/i, 'USD'],
  [/R\$|BRL/i, 'BRL'],
  [/€|EUR/i, 'EUR'],
  [/¥|CN¥|RMB|CNY|元/i, 'CNY'],
  [/£|GBP/i, 'GBP'],
  [/MXN|MX\$/i, 'MXN'],
  [/ARS|AR\$/i, 'ARS'],
  [/CLP/i, 'CLP'],
  [/COP/i, 'COP'],
]

export function monedaDeTexto(texto, porDefecto = null) {
  const t = String(texto || '')
  for (const [re, codigo] of MONEDAS) if (re.test(t)) return codigo
  return porDefecto
}

// Decide cuál es el separador decimal mirando el último separador del número
export function numeroDeTexto(texto) {
  const m = String(texto ?? '').replace(/\s/g, '').match(/\d[\d.,]*/)
  if (!m) return null
  let s = m[0].replace(/[.,]$/, '')
  const ultPunto = s.lastIndexOf('.'), ultComa = s.lastIndexOf(',')
  if (ultPunto >= 0 && ultComa >= 0) {
    const decimal = ultPunto > ultComa ? '.' : ','
    const miles = decimal === '.' ? ',' : '.'
    s = s.split(miles).join('').replace(decimal, '.')
  } else if (ultComa >= 0 || ultPunto >= 0) {
    const sep = ultComa >= 0 ? ',' : '.'
    const partes = s.split(sep)
    // "1.234.567" o "1,234" (grupos de 3 exactos) son miles; "12,50" o "12.5" son decimales
    const sonMiles = partes.length > 2 || (partes[1]?.length === 3 && partes[0].length <= 3 && partes[0] !== '0')
    s = sonMiles ? partes.join('') : partes.join('.')
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export function parsearPrecio(texto, monedaPorDefecto = null) {
  if (texto == null) return null
  if (typeof texto === 'number') return Number.isFinite(texto) ? { valor: texto, moneda: monedaPorDefecto } : null
  const valor = numeroDeTexto(texto)
  if (valor == null || valor <= 0) return null
  return { valor, moneda: monedaDeTexto(texto, monedaPorDefecto) }
}
