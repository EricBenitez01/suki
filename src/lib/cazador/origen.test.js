import { describe, test, expect } from 'vitest'
import { conOrigen, radarDeObservaciones, linksDeOrigen, tituloDesdeUrl, hostDe } from './origen.js'

const radar = { por_que: 'Barato y con buenas reseñas', origen: 'scraper', mlNoValidado: true, fuentes: [{ url: 'https://tienda.example/products/auricular', titulo: 'Auricular BT X1', precio: 8.5 }] }

describe('origen del candidato', () => {
  test('al recalcular el análisis no se pierde de dónde salió', () => {
    const nuevo = { puntaje: { total: 60 }, recomendacion: 2, radar: undefined }
    const guardado = { puntaje: { total: 10 }, radar, prefiltro: { pasa: true }, productoMla: null }
    expect(conOrigen(nuevo, guardado)).toEqual({ puntaje: { total: 60 }, recomendacion: 2, radar, prefiltro: { pasa: true } })
    expect(conOrigen(nuevo, null)).toEqual(nuevo)
  })

  test('si el análisis ya lo perdió, se recupera de la observación de la idea', () => {
    const obs = [
      { fuente: 'ml', tipo: 'posicion', metricas: { posicion: 3 } },
      { fuente: 'web', tipo: 'tendencia', metricas: { palabra: 'auricular', ...radar } },
    ]
    expect(radarDeObservaciones(obs)).toEqual(radar)
    expect(radarDeObservaciones([{ fuente: 'web', tipo: 'tendencia', metricas: { palabra: 'x' } }])).toBeNull()
    expect(radarDeObservaciones()).toBeNull()
  })

  test('links de origen: el del candidato primero, sin repetir y con el sitio', () => {
    const c = { url_origen: 'https://tienda.example/products/auricular', analisis: { radar: { ...radar, fuentes: [...radar.fuentes, { url: 'https://otra.example/p/1', titulo: 'Otro' }, { url: 'no es un link' }] } } }
    expect(linksDeOrigen(c)).toEqual([
      { url: 'https://tienda.example/products/auricular', titulo: null, host: 'tienda.example' },
      { url: 'https://otra.example/p/1', titulo: 'Otro', host: 'otra.example' },
    ])
    // sin radar en el análisis, sale de las observaciones
    expect(linksDeOrigen({}, [{ fuente: 'web', tipo: 'tendencia', metricas: radar }]).map(l => l.host)).toEqual(['tienda.example'])
    expect(linksDeOrigen()).toEqual([])
  })

  test('título legible desde el link cuando la ficha no se pudo leer', () => {
    expect(tituloDesdeUrl('https://produto.mercadolivre.com.br/MLB-3456789012-fone-de-ouvido-bluetooth-tws-_JM')).toBe('Fone de ouvido bluetooth tws')
    expect(tituloDesdeUrl('https://www.amazon.com/Soundcore-Wireless-Earbuds/dp/B0CHWRXH8B')).toBe('Soundcore Wireless Earbuds')
    expect(tituloDesdeUrl('https://www.amazon.com/dp/B0CHWRXH8B')).toBe('Producto de amazon.com (B0CHWRXH8B)')
    expect(tituloDesdeUrl('https://www.alibaba.com/product-detail/Mini-Portable-Fan_1600123456789.html')).toBe('Mini Portable Fan')
    expect(tituloDesdeUrl('no es un link')).toBeNull()
    expect(hostDe('https://www.tienda.example/x')).toBe('tienda.example')
  })
})
