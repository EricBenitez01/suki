// Margen real de una venta en Mercado Libre.
//
// Misma fórmula que la planilla de pricing del negocio (verificada al centavo):
// el margen se mide sin IVA, descontando el IVA débito de la venta y sumando el
// crédito fiscal del IVA incluido en los cargos de ML y en Ads.
//
// Los porcentajes van como en el resto de la app: 21 = 21%.

export const IVA_SERVICIOS = 21
export const UMBRALES_SANO = { minSPrecio: 20, minSCosto: 50 }

const frac = v => (Number(v) || 0) / 100
const S = frac(IVA_SERVICIOS) / (1 + frac(IVA_SERVICIOS)) // parte de IVA dentro de un cargo con IVA

// precio: precio final al comprador (con IVA). netoML: lo que deja ML después de
// comisión, cargo fijo, envío y cuotas. costoUnitARS: costo puesto sin IVA.
export function margenML({ precio, netoML, adsPct = 0, ivaPct, iibbPct = 0, costoUnitARS }) {
  const p = Number(precio)
  const neto = Number(netoML)
  const costo = Number(costoUnitARS)
  if (!(p > 0) || !Number.isFinite(neto) || !Number.isFinite(costo)) return null

  const iva = frac(ivaPct)
  const precioSinIVA = p / (1 + iva)
  const ivaDebito = p - precioSinIVA
  const cargosML = p - neto
  const creditoML = cargosML * S
  const ads = p * frac(adsPct)
  const creditoAds = ads * S
  const iibb = precioSinIVA * frac(iibbPct)
  const netoSinIVA = neto - ivaDebito + creditoML - ads + creditoAds - iibb
  const margen = netoSinIVA - costo
  const margenSPrecio = (margen / precioSinIVA) * 100
  const margenSCosto = costo > 0 ? (margen / costo) * 100 : null

  return {
    precio: p, precioSinIVA, ivaDebito, cargosML, creditoML, ads, creditoAds, iibb,
    netoSinIVA, costo, margen, margenSPrecio, margenSCosto,
    estado: estadoMargen(margen, margenSCosto),
  }
}

// PERDIENDO si pierde plata, RIESGOSO si el margen sobre costo no llega al mínimo, si no OK
export function estadoMargen(margen, margenSCosto, { minSCosto = UMBRALES_SANO.minSCosto } = {}) {
  if (margen == null || Number.isNaN(margen)) return null
  if (margen < 0) return 'PERDIENDO'
  if (margenSCosto == null || margenSCosto < minSCosto) return 'RIESGOSO'
  return 'OK'
}

export function esPrecioSano(r, { minSPrecio = UMBRALES_SANO.minSPrecio, minSCosto = UMBRALES_SANO.minSCosto } = {}) {
  return !!r && r.margenSPrecio >= minSPrecio && r.margenSCosto != null && r.margenSCosto >= minSCosto
}

// Lo que deja ML a partir de sus cargos (cuando no se tiene el neto de la calculadora de ML)
export function netoMLDesdeCargos({ precio, comisionPct = 0, cuotasPct = 0, cargoFijo = 0, envio = 0 }) {
  return Number(precio) * (1 - frac(comisionPct) - frac(cuotasPct)) - (Number(cargoFijo) || 0) - (Number(envio) || 0)
}

// Precio mínimo que cumple el margen sano (sobre precio y sobre costo).
// `cargos` puede ser un objeto { comisionPct, cuotasPct, cargoFijo, envio } o una función
// precio => cargos, porque en ML el cargo fijo y el envío gratis dependen del tramo de precio.
export function precioObjetivo({
  costoUnitARS, cargos, adsPct = 0, ivaPct, iibbPct = 0,
  minSPrecio = UMBRALES_SANO.minSPrecio, minSCosto = UMBRALES_SANO.minSCosto,
}) {
  const C = Number(costoUnitARS)
  if (!(C > 0)) return null
  const iva = frac(ivaPct)
  const cargosPara = typeof cargos === 'function' ? cargos : () => cargos || {}

  // Con cargos fijos, netoSinIVA es lineal en el precio: k·p − F·(1 − S)
  const resolver = ({ comisionPct = 0, cuotasPct = 0, cargoFijo = 0, envio = 0 }) => {
    const a = 1 - frac(comisionPct) - frac(cuotasPct)
    const k = a * (1 - S) + S - (iva + frac(iibbPct)) / (1 + iva) - frac(adsPct) * (1 - S)
    const F = ((Number(cargoFijo) || 0) + (Number(envio) || 0)) * (1 - S)
    const denPrecio = k - frac(minSPrecio) / (1 + iva)
    if (k <= 0 || denPrecio <= 0) return null
    return Math.max((C * (1 + frac(minSCosto)) + F) / k, (C + F) / denPrecio)
  }

  let precio = resolver(cargosPara(0))
  for (let i = 0; precio != null && i < 10; i++) {
    const siguiente = resolver(cargosPara(precio))
    if (siguiente == null) return null
    if (Math.abs(siguiente - precio) < 0.5) { precio = siguiente; break }
    precio = siguiente
  }
  if (precio == null) return null
  const c = cargosPara(precio)
  return {
    precio,
    ...margenML({ precio, netoML: netoMLDesdeCargos({ precio, ...c }), adsPct, ivaPct, iibbPct, costoUnitARS: C }),
  }
}
