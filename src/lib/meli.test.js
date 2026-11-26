import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest'

vi.mock('./supabase.js', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'jwt-supabase' } } }) } },
}))

const { fetchItemsDetail, saveMeliConnection, getMeliConnection, getValidToken } = await import('./meli.js')

function localStorageMemoria() {
  const datos = new Map()
  return {
    getItem: k => (datos.has(k) ? datos.get(k) : null),
    setItem: (k, v) => datos.set(k, String(v)),
    removeItem: k => datos.delete(k),
  }
}

// Simula el proxy: devuelve lo que diga `responder(pathDeML)` y registra los paths y headers pedidos
let headersPedidos = []
function mockProxy(responder) {
  const paths = []
  headersPedidos = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    const path = new URL(url, 'http://localhost').searchParams.get('path')
    paths.push(path)
    headersPedidos.push(opts.headers || {})
    return { ok: true, status: 200, json: async () => responder(path) }
  }))
  return paths
}

const idsDe = path => new URLSearchParams(path.split('?')[1]).get('ids').split(',')

beforeEach(() => vi.stubGlobal('localStorage', localStorageMemoria()))
afterEach(() => vi.unstubAllGlobals())

describe('conexión con ML', () => {
  test('nunca guarda tokens en el navegador', () => {
    saveMeliConnection({ access_token: 'APP_USR-x', refresh_token: 'TG-y', user_id: 7, expires_at: 1 })
    const raw = localStorage.getItem('suki_meli_connection')
    expect(raw).not.toContain('APP_USR')
    expect(raw).not.toContain('TG-')
    expect(getMeliConnection()).toEqual({ user_id: '7', expires_at: 1, server: true })
  })

  test('getValidToken devuelve la marca del servidor, no un token real', async () => {
    saveMeliConnection({ user_id: 7 })
    expect(await getValidToken()).toBe('server')
  })

  test('migra al servidor un token viejo que quedó en localStorage y lo borra', async () => {
    localStorage.setItem('suki_meli_connection', JSON.stringify({ access_token: 'APP_USR-viejo', refresh_token: 'TG-viejo', user_id: '7', expires_at: 5 }))
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ connected: true }) }))
    vi.stubGlobal('fetch', fetch)
    expect(await getValidToken()).toBe('server')
    expect(fetch.mock.calls[0][0]).toBe('/api/meli-cuenta?accion=migrar')
    expect(localStorage.getItem('suki_meli_connection')).not.toContain('APP_USR')
  })
})

describe('fetchItemsDetail', () => {
  test('usa /items/bulk y lee status_code', async () => {
    const paths = mockProxy(path => idsDe(path).map(id => ({ id, status_code: 200, body: { id } })))
    const items = await fetchItemsDetail(['MLA1', 'MLA2'], 'token')
    expect(paths).toEqual(['/items/bulk?ids=MLA1,MLA2'])
    expect(items.map(i => i.id)).toEqual(['MLA1', 'MLA2'])
    expect(headersPedidos[0].Authorization).toBe('Bearer jwt-supabase')
    expect(headersPedidos[0]).not.toHaveProperty('x-meli-token')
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
