import { describe, test, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { margenML, estadoMargen, esPrecioSano, netoMLDesdeCargos, precioObjetivo } from './pricing-ml.js'

// Filas reales de la planilla de pricing: quedan fuera del repo (es público).
// Formato: [{ fila, precio, netoML, adsPct, ivaPct, iibbPct, costoUnitARS, netoSinIVA, estado }]
const FIXTURE = process.env.PRICING_FIXTURE || join(process.cwd(), 'docs/privado.local/fixtures/planilla-pricing.json')
const filasPlanilla = existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf8')) : []

describe('margenML', () => {
  // Ejemplo sintético calculado a mano con la fórmula de la planilla
  const ejemplo = { precio: 100000, netoML: 72000, adsPct: 7, ivaPct: 21, iibbPct: 3.5, costoUnitARS: 30000 }

  test('descuenta IVA débito, suma crédito de cargos y Ads, resta IIBB', () => {
    const r = margenML(ejemplo)
    expect(r.precioSinIVA).toBeCloseTo(82644.628099, 5)
    expect(r.netoSinIVA).toBeCloseTo(50826.446281, 5)
    expect(r.margen).toBeCloseTo(20826.446281, 5)
    expect(r.margenSPrecio).toBeCloseTo(25.2, 5)
    expect(r.margenSCosto).toBeCloseTo(69.4215, 3)
    expect(r.estado).toBe('OK')
  })

  test('IVA 10,5% deja más neto que 21% con el mismo precio', () => {
    expect(margenML({ ...ejemplo, ivaPct: 10.5 }).margen).toBeGreaterThan(margenML(ejemplo).margen)
  })

  test('devuelve null si faltan datos', () => {
    expect(margenML({ ...ejemplo, precio: 0 })).toBeNull()
    expect(margenML({ ...ejemplo, costoUnitARS: undefined })).toBeNull()
  })

  test.skipIf(!filasPlanilla.length)('coincide al centavo con la planilla real (%s filas)', () => {
    for (const f of filasPlanilla) {
      const r = margenML(f)
      expect(r.netoSinIVA, `fila ${f.fila}`).toBeCloseTo(f.netoSinIVA, 2)
      expect(r.estado, `fila ${f.fila}`).toBe(f.estado)
    }
  })
})

describe('estadoMargen y precio sano', () => {
  test('PERDIENDO, RIESGOSO y OK', () => {
    expect(estadoMargen(-1, -5)).toBe('PERDIENDO')
    expect(estadoMargen(10, 49.9)).toBe('RIESGOSO')
    expect(estadoMargen(10, 50)).toBe('OK')
  })

  test('precio sano exige 20% sobre precio y 50% sobre costo', () => {
    expect(esPrecioSano({ margenSPrecio: 25, margenSCosto: 60 })).toBe(true)
    expect(esPrecioSano({ margenSPrecio: 19, margenSCosto: 80 })).toBe(false)
    expect(esPrecioSano({ margenSPrecio: 30, margenSCosto: 45 })).toBe(false)
  })
})

describe('netoMLDesdeCargos', () => {
  test('resta comisión, cuotas, cargo fijo y envío', () => {
    expect(netoMLDesdeCargos({ precio: 10000, comisionPct: 15, cuotasPct: 5, cargoFijo: 1000, envio: 500 })).toBeCloseTo(6500, 6)
  })
})

describe('precioObjetivo', () => {
  const base = { costoUnitARS: 30000, adsPct: 7, ivaPct: 21, iibbPct: 3.5 }

  test('con cargos fijos llega justo al margen sano que manda', () => {
    const r = precioObjetivo({ ...base, cargos: { comisionPct: 15, cuotasPct: 0, cargoFijo: 0, envio: 6000 } })
    expect(esPrecioSano(r)).toBe(true)
    const justo = Math.min(Math.abs(r.margenSPrecio - 20), Math.abs(r.margenSCosto - 50))
    expect(justo).toBeLessThan(1e-6)
  })

  test('un peso menos ya no es precio sano', () => {
    const cargos = { comisionPct: 15, envio: 6000 }
    const r = precioObjetivo({ ...base, cargos })
    const menos = margenML({ ...base, precio: r.precio - 1, netoML: netoMLDesdeCargos({ precio: r.precio - 1, ...cargos }) })
    expect(esPrecioSano(menos)).toBe(false)
  })

  test('acepta cargos que dependen del tramo de precio', () => {
    // cargo fijo por debajo de $33.000, envío gratis a cargo del vendedor por encima
    const cargos = p => (p < 33000 ? { comisionPct: 14, cargoFijo: 2500 } : { comisionPct: 14, envio: 7000 })
    const r = precioObjetivo({ ...base, costoUnitARS: 8000, cargos })
    expect(esPrecioSano(r)).toBe(true)
    const c = cargos(r.precio)
    expect(r.netoSinIVA).toBeCloseTo(margenML({ ...base, costoUnitARS: 8000, precio: r.precio, netoML: netoMLDesdeCargos({ precio: r.precio, ...c }) }).netoSinIVA, 6)
  })

  test('null si los cargos se comen todo el precio', () => {
    expect(precioObjetivo({ ...base, cargos: { comisionPct: 90 } })).toBeNull()
  })
})
