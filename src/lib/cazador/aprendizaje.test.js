import { describe, test, expect } from 'vitest'
import { seguimientoDesdeOrdenes, recalibrarCuota, recalibrarPesos, concordancia, informePorGrupo } from './aprendizaje.js'
import { estimarVentasMes } from './demanda.js'

describe('seguimiento real contra simulado', () => {
  test('suma unidades y precio promedio por publicación y calcula el desvío', () => {
    const ordenes = [
      { order_items: [{ item: { id: 'MLA1' }, quantity: 2, unit_price: 100 }, { item: { id: 'MLA9' }, quantity: 5, unit_price: 1 }] },
      { order_items: [{ item: { id: 'MLA1' }, quantity: 3, unit_price: 110 }] },
    ]
    const filas = seguimientoDesdeOrdenes({ mes: '2026-11-01', ordenes, candidatos: [{ id: 1, producto_id: 7, ml_item_id: 'MLA1', ventas_base: 10 }, { id: 2, ml_item_id: 'MLA2', ventas_base: 4 }, { id: 3 }] })
    expect(filas).toHaveLength(2)
    expect(filas[0]).toMatchObject({ candidato_id: 1, unidades_reales: 5, precio_prom_real: 106, desvio_pct: -50 })
    expect(filas[1]).toMatchObject({ candidato_id: 2, unidades_reales: 0, desvio_pct: -100 })
  })
})

describe('recalibración de la cuota', () => {
  test('pide al menos 3 meses-producto', () => {
    expect(recalibrarCuota([{ unidades_reales: 10, unidades_simuladas_base: 5 }]).propuesta).toBeNull()
  })

  test('si vendés el doble de lo simulado, la cuota se duplica (con tope)', () => {
    const s = [10, 20, 30].map(n => ({ unidades_reales: n * 2, unidades_simuladas_base: n }))
    const r = recalibrarCuota(s)
    expect(r.ratioMediano).toBe(2)
    expect(r.propuesta).toEqual({ min: 0.1, base: 0.2, max: 0.3 })
    expect(r.explicacion).toContain('200%')
  })

  test('la cuota calibrada cambia la estimación de ventas', () => {
    const obs = [{ tipo: 'mensual', valor: 1000, fuente: 'x' }]
    expect(estimarVentasMes(obs, { cuotaBase: { min: 0.1, base: 0.2, max: 0.3 } }).base).toBe(2 * estimarVentasMes(obs).base)
  })
})

describe('recalibración de pesos', () => {
  // Decisiones sintéticas: el dueño aprueba cuando el margen es alto, sin importar la demanda
  const decisiones = Array.from({ length: 40 }, (_, i) => {
    const aprobada = i % 2 === 0
    return {
      decision: aprobada ? 'testear' : 'descartar',
      criterios: [
        { clave: 'margen', valor: aprobada ? 80 : 20 },
        { clave: 'demanda', valor: aprobada ? 30 : 90 },
        { clave: 'competencia', valor: 50 },
      ],
    }
  })

  test('sube el peso de lo que separa tus aprobados de tus descartes y mejora la concordancia', () => {
    const r = recalibrarPesos(decisiones)
    expect(r.propuesta.margen).toBeGreaterThan(20)
    expect(r.propuesta.demanda).toBeLessThan(20)
    expect(Object.values(r.propuesta).reduce((s, v) => s + v, 0)).toBeCloseTo(100, -1)
    expect(r.despues).toBeGreaterThan(r.antes)
    expect(r.explicacion).toContain('40 decisiones')
  })

  test('con pocas decisiones no propone nada', () => {
    expect(recalibrarPesos(decisiones.slice(0, 10)).propuesta).toBeNull()
  })

  test('concordancia ignora las decisiones en espera', () => {
    expect(concordancia([{ decision: 'en_espera', criterios: [{ clave: 'margen', valor: 99 }] }], { margen: 1 })).toBeNull()
  })
})

describe('informe por grupo', () => {
  test('agrupa candidatos, decisiones, margen simulado y ventas reales', () => {
    const filas = informePorGrupo({
      candidatos: [
        { id: 1, domain_id: 'MLA-MONITORS', analisis: { simulacion: { margen: { margenSPrecio: 30 } } } },
        { id: 2, domain_id: 'MLA-MONITORS', analisis: { simulacion: { margen: { margenSPrecio: 10 } } } },
        { id: 3, domain_id: 'MLA-KEYBOARDS' },
      ],
      decisiones: [
        { candidato_id: 1, decision: 'descartar', created_at: '2026-11-01' },
        { candidato_id: 1, decision: 'traer', created_at: '2026-11-10' },
        { candidato_id: 2, decision: 'descartar', created_at: '2026-11-02' },
      ],
      seguimiento: [{ candidato_id: 1, unidades_reales: 40 }, { candidato_id: 1, unidades_reales: 60 }],
    })
    expect(filas[0]).toEqual({ grupo: 'MLA-MONITORS', candidatos: 2, decididos: 2, pctAprobados: 50, margenSimuladoMedio: 20, ventasRealesMes: 50 })
    expect(filas[1]).toMatchObject({ grupo: 'MLA-KEYBOARDS', decididos: 0, pctAprobados: null })
  })
})
