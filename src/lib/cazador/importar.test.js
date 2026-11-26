import { describe, test, expect } from 'vitest'
import { parsearCSV, parsearNumero, decisionDeTexto, filasDePlanilla } from './importar.js'

// CSV sintético con el formato de la planilla (no son datos reales)
const CSV = [
  'Nombre,Alibaba,Precio,Ticket,MELI,Funcion,Foto,Seleccionado ,Observaciones,Vendidos ML aprox,Demanda ML,Competencia ML,Rango de precio ML,FOB ref. US$,MOQ (u),Ticket US$,Ticket / FOB,Envío o cargo ML por u,Margen estimado,Specs verificadas en Alibaba,Riesgos,Comparativa en la familia,Recomendación',
  'Producto A,https://www.alibaba.com/product-detail/A_1601000000001.html?spm=x,7.5,"$47,398",,Volumen para la cuenta,,Si,"Sin WiFi, con pantalla","4,900",Media,66 publicaciones,$25 mil a $123 mil,7.50,2,30.2,4.0x,"$6,790",9.5%,ok,Ticket bajo,La mejor,"2. Testear 30 u. Publicarla como kit"',
  'Producto B,https://www.alibaba.com/product-detail/B_1601000000002.html,13.5,"$59,999",,,,Si,,50,Muy baja,,,13.50,"1,000",38.2,2.8x,"$7,290",-8.6%,,MOQ inviable para una prueba y sin demanda.,,4. Descartar.',
  ',,,,,,,,,,,,,,,,,,,,,,',
  'Prioridades de compra',
  'Prioridad,Producto,Vendidos ML',
].join('\n')

describe('parsearCSV', () => {
  test('respeta comillas, comas y saltos de línea dentro de un campo', () => {
    expect(parsearCSV('a,"b, c","d\ne"\n1,2,3')).toEqual([['a', 'b, c', 'd\ne'], ['1', '2', '3']])
  })
  test('detecta punto y coma como separador', () => {
    expect(parsearCSV('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('parsearNumero', () => {
  test.each([['7.5', 7.5], ['$47,398', 47398], ['4,900', 4900], ['1.234,5', 1234.5], ['12,5', 12.5], ['US$ 30', 30], ['', null], ['Sin ventas', null]])('%s → %s', (v, n) => {
    expect(parsearNumero(v)).toBe(n)
  })
})

describe('decisionDeTexto', () => {
  test('lee la escala 1 a 4 de la recomendación', () => {
    expect(decisionDeTexto({ recomendacion: '1. Traer 100 u para Navidad' })).toEqual({ recomendacion: 1, decision: 'traer' })
    expect(decisionDeTexto({ recomendacion: '4. Descartar.' })).toEqual({ recomendacion: 4, decision: 'descartar' })
  })
  test('usa "Seleccionado" cuando no hay recomendación', () => {
    expect(decisionDeTexto({ seleccionado: 'No' }).decision).toBe('descartar')
    expect(decisionDeTexto({ seleccionado: 'Testing' }).decision).toBe('testear')
    expect(decisionDeTexto({ seleccionado: 'Si' })).toBeNull()
  })
})

describe('filasDePlanilla', () => {
  const { items } = filasDePlanilla(CSV)

  test('arma candidato, cotización, comparable de referencia y decisión', () => {
    expect(items).toHaveLength(2)
    const a = items[0]
    expect(a.candidato).toMatchObject({ titulo: 'Producto A', origen_ingreso: 'planilla', rol_cuenta: 'volumen', etapa: 'decision', recomendacion: 2 })
    expect(a.candidato.url_origen).toBe('https://www.alibaba.com/product-detail/A_1601000000001.html')
    expect(a.cotizacion.escalones).toEqual([{ desde: 2, hasta: null, fobUsd: 7.5 }])
    expect(a.observaciones[0]).toMatchObject({ tipo: 'comparable', precio: 47398, valor: 4900 })
    expect(a.decision).toMatchObject({ decision: 'testear', origen: 'planilla', cantidadPrueba: 30 })
  })

  test('deduce el motivo de un descarte', () => {
    expect(items[1].decision).toMatchObject({ decision: 'descartar', motivoCodigo: 'moq' })
    expect(items[1].cotizacion.moq).toBe(1000)
  })

  test('"original" o "final" no se confunden con INAL', () => {
    const csv = 'Nombre,Recomendación\nX,"4. Descartar. Precio final muy alto, no es original"\nY,"4. Descartar. Requiere registro en INAL"'
    const [x, y] = filasDePlanilla(csv).items
    expect(x.decision.motivoCodigo).not.toBe('intervencion')
    expect(y.decision.motivoCodigo).toBe('intervencion')
  })

  test('prefiere "FOB ref. US$" sobre "Precio"', () => {
    const csv = 'Nombre,Precio,FOB ref. US$\nX,14.85,16.50'
    expect(filasDePlanilla(csv).items[0].cotizacion.escalones[0].fobUsd).toBe(16.5)
  })

  test('se detiene al llegar a otra tabla de la pestaña', () => {
    expect(items.map(i => i.candidato.titulo)).not.toContain('Prioridad')
  })

  test('avisa si no hay columna de nombre', () => {
    expect(filasDePlanilla('a,b\n1,2').error).toMatch(/Nombre/)
  })
})
