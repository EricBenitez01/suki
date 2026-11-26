import { describe, test, expect, vi, afterEach } from 'vitest'
import { fetchItemsDetail } from './meli.js'

// Simula el proxy: devuelve lo que diga `responder(pathDeML)` y registra los paths pedidos
function mockProxy(responder) {
  const paths = []
  vi.stubGlobal('fetch', vi.fn(async url => {
    const path = new URL(url, 'http://localhost').searchParams.get('path')
    paths.push(path)
    return { ok: true, json: async () => responder(path) }
  }))
  return paths
}

const idsDe = path => new URLSearchParams(path.split('?')[1]).get('ids').split(',')

afterEach(() => vi.unstubAllGlobals())

describe('fetchItemsDetail', () => {
  test('usa /items/bulk y lee status_code', async () => {
    const paths = mockProxy(path => idsDe(path).map(id => ({ id, status_code: 200, body: { id } })))
    const items = await fetchItemsDetail(['MLA1', 'MLA2'], 'token')
    expect(paths).toEqual(['/items/bulk?ids=MLA1,MLA2'])
    expect(items.map(i => i.id)).toEqual(['MLA1', 'MLA2'])
  })

  test('descarta los ítems que no vienen con 200', async () => {
    mockProxy(() => [
      { id: 'MLA1', status_code: 200, body: { id: 'MLA1' } },
      { id: 'MLA2', status_code: 404, body: { message: 'not found' } },
    ])
    const items = await fetchItemsDetail(['MLA1', 'MLA2'], 'token')
    expect(items.map(i => i.id)).toEqual(['MLA1'])
  })

  test('sigue aceptando el formato viejo con code', async () => {
    mockProxy(() => [{ code: 200, body: { id: 'MLA1' } }])
    const items = await fetchItemsDetail(['MLA1'], 'token')
    expect(items).toEqual([{ id: 'MLA1' }])
  })

  test('pide de a 20 ítems', async () => {
    const ids = Array.from({ length: 45 }, (_, i) => `MLA${i}`)
    const paths = mockProxy(path => idsDe(path).map(id => ({ id, status_code: 200, body: { id } })))
    const items = await fetchItemsDetail(ids, 'token')
    expect(paths.map(p => idsDe(p).length)).toEqual([20, 20, 5])
    expect(items).toHaveLength(45)
  })
})
