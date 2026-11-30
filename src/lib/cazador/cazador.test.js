import { describe, test, expect } from 'vitest'
import { calcularComparativa, DEFAULTS } from '../calculations.js'
import { fobParaCantidad, armarEmbarque, costear, compararCantidades, costoRapidoARS } from './costos.js'
import { nivelDemanda, demandaDeObservacion, cuotaCapturable, estimarVentasMes } from './demanda.js'
import { simularLote } from './simulacion.js'
import { estadisticasPrecios, posicionPrecio } from './precios.js'
import { evaluarReglas, REGLAS_POR_DEFECTO } from './reglas.js'
import { calcularPuntaje, recomendacionDesdePuntaje } from './puntaje.js'
import { analizarCandidato } from './pipeline.js'
import { avanzarA } from './perfil.js'

// Datos sintéticos (no son del negocio)
const cotizacion = {
  escalones: [{ desde: 10, hasta: 99, fobUsd: 20 }, { desde: 100, hasta: 499, fobUsd: 17 }, { desde: 500, fobUsd: 15 }],
  pesoUnitKg: 0.5,
  medidasUnitCm: [20, 15, 8],
  unidPorCaja: 20,
  pesoCajaKg: 11,
  medidasCajaCm: [50, 40, 35],
}
const tributos = { di: 16, tasaEstadisticaPct: 3, ivaPct: 21, ivaAdicionalPct: 20, gananciasPct: 6, iibbPct: 2.5 }
const TC = 1500

describe('costos', () => {
  test('fobParaCantidad elige el escalón y detecta el MOQ', () => {
    expect(fobParaCantidad(cotizacion.escalones, 50).fobUnit).toBe(20)
    expect(fobParaCantidad(cotizacion.escalones, 100).fobUnit).toBe(17)
    expect(fobParaCantidad(cotizacion.escalones, 2000).fobUnit).toBe(15)
    expect(fobParaCantidad(cotizacion.escalones, 5)).toMatchObject({ bajoMOQ: true, moq: 10 })
  })

  test('armarEmbarque usa la caja cuando hay datos de caja', () => {
    expect(armarEmbarque({ unidades: 50, ...cotizacion })).toEqual({ bultos: 3, pesoKg: 33, largoCm: 50, anchoCm: 40, altoCm: 35 })
    expect(armarEmbarque({ unidades: 4, pesoUnitKg: 1, medidasUnitCm: [10, 10, 10] })).toEqual({ bultos: 4, pesoKg: 4, largoCm: 10, anchoCm: 10, altoCm: 10 })
  })

  test('costear usa el motor existente y separa costo neto de desembolso', () => {
    const c = costear({ cotizacion, unidades: 100, tc: TC, tributos })
    expect(c.ok).toBe(true)
    const motor = calcularComparativa({ ...DEFAULTS, ...tributos, fob: 1700, unidades: 100, bultos: 5, pesoKg: 55, largoCm: 50, anchoCm: 40, altoCm: 35, tc: TC, fleteAereoModo: 'calculado', fleteAereoCotizacion: '' })
    expect(c.maritimo.desembolsoARS).toBeCloseTo(motor.maritimo.totalARS, 6)
    const creditos = motor.maritimo.ivaAmt + motor.maritimo.ivaAddAmt + motor.maritimo.ganAmt + motor.maritimo.iibbAmt
    expect(c.maritimo.costoUnitNetoARS).toBeCloseTo(((motor.maritimo.totalUSD - creditos) * TC) / 100, 6)
    expect(c.maritimo.costoUnitNetoARS).toBeLessThan(c.maritimo.costoUnitDesembolsoARS)
    expect(['courier', 'maritimo']).toContain(c.recomendado)
  })

  test('costear dice qué falta en vez de inventar', () => {
    expect(costear({ cotizacion, unidades: 100, tc: TC, tributos: {} })).toMatchObject({ ok: false, faltan: ['derecho de importación (NCM)'] })
    expect(costear({ cotizacion, unidades: 5, tc: TC, tributos })).toMatchObject({ ok: false, bajoMOQ: true, moq: 10 })
  })

  test('con más cantidad el marítimo gana terreno', () => {
    const filas = compararCantidades({ cotizacion, cantidades: [10, 500], tc: TC, tributos })
    expect(filas[0].recomendado).toBe('courier')
    expect(filas[1].maritimo).toBeLessThan(filas[0].maritimo)
  })

  test('costo rápido con el factor del perfil', () => {
    expect(costoRapidoARS({ fobUnitUSD: 10, factor: 1.6, tc: 1000 })).toBe(16000)
    expect(costoRapidoARS({ fobUnitUSD: 0, tc: 1000 })).toBeNull()
  })
})

describe('demanda', () => {
  test('niveles con los umbrales de la planilla', () => {
    expect([nivelDemanda(0), nivelDemanda(50), nivelDemanda(100), nivelDemanda(1000), nivelDemanda(5000)])
      .toEqual(['sin_ventas', 'muy_baja', 'baja', 'media', 'alta'])
  })

  test('el acumulado de ML se reparte por la antigüedad y tiene confianza baja', () => {
    const d = demandaDeObservacion({ tipo: 'acumulado', valor: 1000, antiguedadMeses: 10, fuente: 'ml' })
    expect(d.confianza).toBe('baja')
    expect(d.min).toBe(100) // 1000 / 10 meses
    expect(d.max).toBe(500) // el real puede llegar a 5000 / 10 meses
  })

  test('el delta entre barridos se lleva a 30 días', () => {
    expect(demandaDeObservacion({ tipo: 'delta', valor: 70, dias: 7 }).base).toBe(300)
    expect(demandaDeObservacion({ tipo: 'delta', valor: 210, dias: 21 }).confianza).toBe('alta')
  })

  test('la cuota baja con mucha competencia e internacionales', () => {
    const base = cuotaCapturable({})
    const dura = cuotaCapturable({ competidores: 40, pctInternacionales: 70, posicionPrecio: 'alto' })
    expect(dura.base).toBeLessThan(base.base)
    expect(dura.motivos).toHaveLength(3)
  })

  test('estimarVentasMes da rango, confianza y explicación', () => {
    const v = estimarVentasMes([{ tipo: 'mensual', valor: 600, fuente: 'nubimetrics' }], { competidores: 10 })
    expect(v.pesimista).toBeLessThan(v.base)
    expect(v.base).toBeLessThan(v.optimista)
    expect(v.confianza).toBe('alta')
    expect(v.metodo).toContain('cuota capturable')
    expect(v.fuentes[0]).toContain('nubimetrics')
  })

  test('prefiere las fuentes de más confianza y sube la confianza si dos coinciden', () => {
    const v = estimarVentasMes([
      { tipo: 'acumulado', valor: 5000, antiguedadMeses: 2, fuente: 'ml' },
      { tipo: 'delta', valor: 100, dias: 7, fuente: 'barrido' },
      { tipo: 'delta', valor: 110, dias: 7, fuente: 'barrido-2' },
    ])
    expect(v.confianza).toBe('alta')
    expect(v.descartadas).toHaveLength(1)
  })

  test('sin datos no inventa', () => {
    expect(estimarVentasMes([])).toMatchObject({ base: null, confianza: 'sin_datos' })
  })
})

describe('precios del mercado', () => {
  const comparables = [
    { precio: 30000, vendidos: 500, internacional: false },
    { precio: 35000, vendidos: 100, internacional: true },
    { precio: 40000, vendidos: 50, internacional: false, full: true },
    { precio: 45000, vendidos: 0 },
    { precio: 90000, vendidos: 25, marca: 'MarcaCara' },
  ]

  test('usa solo publicaciones con ventas y excluye marcas', () => {
    const s = estadisticasPrecios(comparables, { excluirMarcas: ['marcacara'] })
    expect(s).toMatchObject({ n: 3, nTotal: 5, nConVentas: 4, min: 30000, p50: 35000, max: 40000 })
    expect(s.pctInternacionales).toBeCloseTo(33.33, 1)
    expect(s.confianza).toBe('media')
  })

  test('posición del precio', () => {
    const s = estadisticasPrecios(comparables)
    expect(posicionPrecio(20000, s)).toBe('bajo')
    expect(posicionPrecio(100000, s)).toBe('alto')
  })
})

describe('simulación del lote', () => {
  const costeo = costear({ cotizacion, unidades: 100, tc: TC, tributos })
  const venta = { precio: 95000, cargos: { comisionPct: 15, envio: 7000 }, adsPct: 7, ivaPct: 21, iibbPct: 3.5 }
  const ventasMes = { pesimista: 10, base: 25, optimista: 50 }
  const s = simularLote({ costeo, venta, ventasMes })

  test('capital, tiempo de venta, retorno y punto de equilibrio', () => {
    expect(s.ok).toBe(true)
    expect(s.capitalInmovilizadoARS).toBeCloseTo(costeo[costeo.recomendado].desembolsoARS, 6)
    expect(s.mesesParaVender).toEqual({ pesimista: 10, base: 4, optimista: 2 })
    expect(s.utilidadLoteARS).toBeCloseTo(s.margen.margen * 100, 6)
    expect(s.puntoEquilibrioU).toBe(Math.ceil(s.capitalInmovilizadoARS / s.margen.netoSinIVA))
  })

  test('el equilibrio con créditos fiscales computados pide menos unidades que recuperar todo el desembolso', () => {
    const costoNeto = costeo[costeo.recomendado].costoUnitNetoARS * 100
    expect(s.puntoEquilibrioNetoU).toBe(Math.ceil(costoNeto / s.margen.netoSinIVA))
    expect(s.puntoEquilibrioNetoU).toBeLessThan(s.puntoEquilibrioU)
  })

  test('una devaluación baja el margen y el TC de equilibrio deja margen cero', () => {
    const [menos10, cero, mas10, mas20] = s.sensibilidadTC
    expect(menos10.margen).toBeGreaterThan(cero.margen)
    expect(mas20.margen).toBeLessThan(mas10.margen)
    const alEquilibrio = simularLote({ costeo: { ...costeo, inputs: { ...costeo.inputs } }, venta, ventasMes, sensibilidad: [(s.tcEquilibrio / TC - 1) * 100] })
    expect(alEquilibrio.sensibilidadTC[0].margen).toBeCloseTo(0, 4)
  })

  test('sin cotización o sin precio no simula', () => {
    expect(simularLote({ costeo: { ok: false }, venta }).ok).toBe(false)
    expect(simularLote({ costeo, venta: { ...venta, precio: 0 } }).ok).toBe(false)
  })
})

describe('reglas duras', () => {
  const ctxBueno = {
    candidato: { pesoKg: 0.5, marcaRegistrada: false, bateriaLitio: false, intervenciones: [] },
    simulacion: { precio: 60000, margen: { margenSPrecio: 30, margenSCosto: 80 } },
    costeo: { ok: true, recomendado: 'courier', courier: { totalUSD: 800 } },
    mercado: { nConVentas: 10, pctInternacionales: 20 },
    ventasMes: { demandaMercado: { base: 300 } },
    tc: 1500,
  }

  test('un candidato sano pasa sin marcas', () => {
    const r = evaluarReglas(REGLAS_POR_DEFECTO, ctxBueno)
    expect(r.pasa).toBe(true)
    expect(r.excluidoPor).toEqual([])
    expect(r.marcas).toEqual([])
  })

  test('margen bajo excluye; ENACOM y litio solo marcan', () => {
    const r = evaluarReglas(REGLAS_POR_DEFECTO, {
      ...ctxBueno,
      candidato: { ...ctxBueno.candidato, intervenciones: ['ENACOM'], bateriaLitio: true },
      simulacion: { ...ctxBueno.simulacion, margen: { margenSPrecio: 12, margenSCosto: 30 } },
    })
    expect(r.pasa).toBe(false)
    expect(r.excluidoPor.map(x => x.clave)).toEqual(['margen_min_s_precio', 'margen_min_s_costo'])
    expect(r.marcas.map(x => x.clave)).toEqual(['bateria_litio', 'intervenciones'])
  })

  test('si falta un dato no excluye: queda pendiente', () => {
    const r = evaluarReglas(REGLAS_POR_DEFECTO, { candidato: {} })
    expect(r.pasa).toBe(true)
    expect(r.sinDato.length).toBeGreaterThan(5)
  })

  test('las reglas apagadas no se evalúan', () => {
    const reglas = REGLAS_POR_DEFECTO.map(x => ({ ...x, activo: x.clave !== 'margen_min_s_precio' }))
    const r = evaluarReglas(reglas, { ...ctxBueno, simulacion: { ...ctxBueno.simulacion, margen: { margenSPrecio: 5, margenSCosto: 80 } } })
    expect(r.pasa).toBe(true)
  })
})

describe('puntaje', () => {
  test('explica cada criterio y reparte el peso de los que no tienen dato', () => {
    const p = calcularPuntaje({ simulacion: { margen: { margenSPrecio: 35 } } })
    expect(p.total).toBe(100)
    expect(p.cobertura).toBe(20)
    expect(p.criterios.find(c => c.clave === 'demanda').porque).toBe('Sin dato')
  })

  test('recomendación 1 a 4, y 4 si no pasa las reglas', () => {
    expect([80, 65, 50, 10].map(t => recomendacionDesdePuntaje(t))).toEqual([1, 2, 3, 4])
    // Sin ningún dato no hay veredicto (antes salía "Descartar")
    expect(recomendacionDesdePuntaje(null)).toBeNull()
    expect(recomendacionDesdePuntaje(null, { pasaReglas: false })).toBe(4)
    expect(recomendacionDesdePuntaje(95, { pasaReglas: false })).toBe(4)
  })

  test('sin margen no recomienda traer ni testear; con poca cobertura, como mucho testear', () => {
    expect(recomendacionDesdePuntaje(89, { conMargen: false })).toBe(3)
    expect(recomendacionDesdePuntaje(30, { conMargen: false })).toBe(4)
    expect(recomendacionDesdePuntaje(89, { cobertura: 45 })).toBe(2)
    expect(recomendacionDesdePuntaje(89, { cobertura: 80 })).toBe(1)
  })
})

describe('etapas', () => {
  test('un paso completado solo hace avanzar al candidato', () => {
    expect(avanzarA('detectado', 'origen')).toBe('origen')
    expect(avanzarA('simulado', 'origen')).toBeNull()
    expect(avanzarA('origen', 'origen')).toBeNull()
  })
})

describe('pipeline completo', () => {
  test('de cotización y comparables a recomendación, con fuentes', () => {
    const r = analizarCandidato({
      candidato: { titulo: 'Producto de prueba', pesoKg: 0.5, intervenciones: [], marcaRegistrada: false, bateriaLitio: false },
      cotizacion,
      unidades: 100,
      tributos,
      comparables: [
        { precio: 85000, vendidos: 300 }, { precio: 95000, vendidos: 150 }, { precio: 99000, vendidos: 80 },
        { precio: 110000, vendidos: 40, internacional: true },
      ],
      observaciones: [{ tipo: 'mensual', valor: 400, fuente: 'nubimetrics' }],
      venta: { cargos: { comisionPct: 15, envio: 7000 }, adsPct: 7, ivaPct: 21, iibbPct: 3.5 },
      perfil: { tc: TC, capitalDisponibleARS: 20_000_000 },
    })
    expect(r.faltan).toEqual([])
    expect(r.precioVenta).toMatchObject({ valor: 97000, fuente: 'p50 de 4 publicaciones comparables con ventas' })
    expect(r.simulacion.ok).toBe(true)
    expect(r.puntaje.total).toBeGreaterThan(0)
    expect([1, 2, 3, 4]).toContain(r.recomendacion)
    expect(r.ventasMes.fuentes[0]).toContain('nubimetrics')
  })

  test('sin el NCM no costea, pero mide ticket y brecha, y no recomienda traer', () => {
    const r = analizarCandidato({
      candidato: { titulo: 'Producto de prueba', pesoKg: 0.25, intervenciones: [], marcaRegistrada: false },
      cotizacion,
      unidades: 100,
      comparables: [{ precio: 45000, vendidos: 500 }, { precio: 52000, vendidos: 150 }],
      observaciones: [{ tipo: 'mensual', valor: 3000, fuente: 'nubimetrics' }],
      perfil: { tc: TC },
    })
    expect(r.faltan).toContain('derecho de importación (NCM)')
    expect(r.simulacion.ok).toBe(false)
    const brecha = r.puntaje.criterios.find(c => c.clave === 'brecha_precio')
    expect(brecha.valor).not.toBeNull()
    expect(brecha.porque).toContain('veces el FOB')
    expect(r.reglas.cumple.some(x => x.mensaje?.startsWith('Ticket US$'))).toBe(true)
    expect(r.reglas.cumple.some(x => x.mensaje?.includes('Pesa 0,25 kg'))).toBe(true)
    expect(r.recomendacion).toBeGreaterThanOrEqual(3)
  })

  test('sin cotización dice qué falta y no simula', () => {
    const r = analizarCandidato({ perfil: { tc: TC } })
    expect(r.faltan).toEqual(['cotización del proveedor', 'precio de venta (comparables o manual)'])
    expect(r.simulacion.ok).toBe(false)
  })
})
