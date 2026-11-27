import { describe, test, expect } from 'vitest'
import { codigoMarcador, hrefMarcador, leerFichaRecibida, MAX_TEXTO } from './marcador.js'
import { textoSenal } from '../../components/cazador/CandidatoDetalle.jsx'

// Corre el marcador como si estuviera en la página del proveedor y devuelve la URL que abre
function correrMarcador({ href, titulo, texto }) {
  let abierta = null
  const window = { open: url => { abierta = url } }
  new Function('location', 'document', 'window', codigoMarcador('https://app.ejemplo'))(
    { href }, { title: titulo, body: { innerText: texto } }, window)
  return abierta
}

describe('botón Enviar al Cazador', () => {
  test('abre la app con la página en el fragmento y la app la lee', () => {
    const url = correrMarcador({ href: 'https://www.alibaba.com/product/123', titulo: 'Auriculares TWS', texto: 'FOB US$ 6,5 · MOQ 100 #promo' })
    expect(url.startsWith('https://app.ejemplo/?cazador=recibir#')).toBe(true)
    const ficha = leerFichaRecibida(url.slice(url.indexOf('#')))
    expect(ficha).toEqual({ url: 'https://www.alibaba.com/product/123', texto: 'Auriculares TWS\n\nFOB US$ 6,5 · MOQ 100 #promo' })
  })

  test('recorta páginas enormes', () => {
    const url = correrMarcador({ href: 'https://x.com', titulo: '', texto: 'a'.repeat(MAX_TEXTO + 5000) })
    expect(leerFichaRecibida(url.slice(url.indexOf('#'))).texto).toHaveLength(MAX_TEXTO)
  })

  test('el href va codificado para que el navegador lo guarde entero', () => {
    const href = hrefMarcador('https://app.ejemplo')
    expect(href.startsWith('javascript:')).toBe(true)
    expect(href).not.toMatch(/[ #"{}]/)
    expect(decodeURIComponent(href.slice('javascript:'.length))).toBe(codigoMarcador('https://app.ejemplo'))
  })

  test('descarta fragmentos vacíos, rotos o con links raros', () => {
    expect(leerFichaRecibida('')).toBeNull()
    expect(leerFichaRecibida('#no-es-json')).toBeNull()
    expect(leerFichaRecibida(`#${encodeURIComponent(JSON.stringify({ u: 'https://x.com', x: '   ' }))}`)).toBeNull()
    const ficha = leerFichaRecibida(`#${encodeURIComponent(JSON.stringify({ u: 'javascript:alert(1)', x: 'texto' }))}`)
    expect(ficha).toEqual({ url: null, texto: 'texto' })
  })
})

describe('por qué apareció un candidato', () => {
  test('explica cada señal con su país', () => {
    expect(textoSenal({ tipo: 'posicion', posicion: 3, site_id: 'MLB' })).toBe('Puesto 3 entre los más vendidos de Brasil')
    expect(textoSenal({ tipo: 'tendencia', fuente: 'ml_trends', site_id: 'MLA', metricas: { palabra: 'mouse vertical' } }))
      .toBe('Búsqueda en tendencia en Argentina: "mouse vertical"')
    expect(textoSenal({ tipo: 'tendencia', fuente: 'web', metricas: { por_que: 'Viral en TikTok' } })).toBe('Radar web: Viral en TikTok')
  })
})
