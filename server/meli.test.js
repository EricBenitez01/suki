import { describe, test, expect, vi } from 'vitest'
import { cifrar, descifrar, generarClave } from './cifrado.js'
import { urlSegura, crearMeli } from './meli.js'
import { handlerProxy, handlerCuenta, handlerCallback } from './handlers/meli.js'

const CLAVE = generarClave()
process.env.MELI_TOKEN_KEY = CLAVE
const AHORA = Date.parse('2026-11-26T12:00:00Z')
const HORA = 60 * 60 * 1000

function repoMemoria(filas = {}) {
  return {
    filas,
    leer: async orgId => filas[orgId] ?? null,
    guardar: async fila => { filas[fila.org_id] = { ...fila } },
    borrar: async orgId => { delete filas[orgId] },
  }
}

function filaConexion({ access = 'AT-viejo', refresh = 'RT-viejo', venceEn = HORA } = {}) {
  return {
    org_id: 'org-1',
    meli_user_id: '123',
    access_token_enc: cifrar(access, CLAVE),
    refresh_token_enc: cifrar(refresh, CLAVE),
    expires_at: new Date(AHORA + venceEn).toISOString(),
  }
}

function respuesta(status, data) {
  return { ok: status >= 200 && status < 300, status, json: async () => data }
}

function fakeRes() {
  return {
    statusCode: 200, headers: {}, body: undefined, redirectUrl: null,
    status(c) { this.statusCode = c; return this },
    json(b) { this.body = b; return this },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    redirect(c, u) { this.statusCode = c; this.redirectUrl = u; return this },
  }
}

describe('cifrado', () => {
  test('ida y vuelta', () => {
    expect(descifrar(cifrar('APP_USR-123', CLAVE), CLAVE)).toBe('APP_USR-123')
  })

  test('detecta datos alterados', () => {
    const partes = cifrar('secreto', CLAVE).split('.')
    partes[3] = Buffer.from('otro texto').toString('base64url')
    expect(() => descifrar(partes.join('.'), CLAVE)).toThrow()
  })

  test('rechaza una clave que no es de 32 bytes', () => {
    expect(() => cifrar('x', Buffer.from('corta').toString('base64'))).toThrow(/32 bytes/)
  })
})

describe('urlSegura', () => {
  test.each([
    ['GET', '/users/123/items/search?status=active'],
    ['GET', '/items/bulk?ids=MLA1,MLA2'],
    ['GET', '/orders/search?seller=1&order.status=paid'],
    ['GET', '/trends/MLB/MLB1648'],
    ['GET', '/highlights/MLA/category/MLA1648'],
    ['GET', '/products/MLA123/items'],
    ['POST', '/items'],
    ['PUT', '/items/MLA123456'],
  ])('permite %s %s', (metodo, path) => {
    expect(urlSegura(metodo, path).startsWith('https://api.mercadolibre.com/')).toBe(true)
  })

  test.each([
    ['GET', '@otro-host.com/robar'],
    ['GET', '//otro-host.com/x'],
    ['GET', 'https://otro-host.com/x'],
    ['GET', '/items/MLA1@otro-host.com'],
    ['GET', '/users/123 /x'],
    ['GET', '/oauth/token'],
    ['POST', '/orders/search'],
    ['PUT', '/users/123'],
    ['DELETE', '/items/MLA1'],
  ])('rechaza %s %s', (metodo, path) => {
    expect(() => urlSegura(metodo, path)).toThrow()
  })
})

describe('crearMeli', () => {
  test('usa el token guardado si no está por vencer', async () => {
    const repo = repoMemoria({ 'org-1': filaConexion() })
    const fetch = vi.fn(async () => respuesta(200, { ok: true }))
    const meli = crearMeli({ repo, fetch, claveB64: CLAVE, ahora: () => AHORA })
    const r = await meli.request('org-1', 'GET', '/users/me')
    expect(r).toEqual({ status: 200, data: { ok: true } })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer AT-viejo')
  })

  test('renueva el token si vence en menos de 5 minutos y lo guarda cifrado', async () => {
    const repo = repoMemoria({ 'org-1': filaConexion({ venceEn: 60 * 1000 }) })
    const fetch = vi.fn(async url => url.endsWith('/oauth/token')
      ? respuesta(200, { access_token: 'AT-nuevo', refresh_token: 'RT-nuevo', expires_in: 21600, user_id: 123 })
      : respuesta(200, {}))
    const meli = crearMeli({ repo, fetch, claveB64: CLAVE, ahora: () => AHORA, clientId: 'c', clientSecret: 's' })
    await meli.request('org-1', 'GET', '/users/me')
    expect(fetch.mock.calls[0][1].body).toContain('grant_type=refresh_token')
    expect(fetch.mock.calls[0][1].body).toContain('refresh_token=RT-viejo')
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer AT-nuevo')
    const guardada = repo.filas['org-1']
    expect(guardada.access_token_enc).not.toContain('AT-nuevo')
    expect(descifrar(guardada.refresh_token_enc, CLAVE)).toBe('RT-nuevo')
  })

  test('si ML responde 401 renueva y reintenta una vez', async () => {
    const repo = repoMemoria({ 'org-1': filaConexion() })
    let llamadas = 0
    const fetch = vi.fn(async url => {
      if (url.endsWith('/oauth/token')) return respuesta(200, { access_token: 'AT-nuevo', refresh_token: 'RT-nuevo', expires_in: 21600 })
      llamadas++
      return llamadas === 1 ? respuesta(401, {}) : respuesta(200, { id: 1 })
    })
    const meli = crearMeli({ repo, fetch, claveB64: CLAVE, ahora: () => AHORA })
    expect(await meli.request('org-1', 'GET', '/users/me')).toEqual({ status: 200, data: { id: 1 } })
  })

  test('si la renovación falla porque otra instancia ya renovó, usa el token nuevo', async () => {
    const repo = repoMemoria({ 'org-1': filaConexion({ venceEn: 0 }) })
    const fetch = vi.fn(async url => {
      if (url.endsWith('/oauth/token')) {
        repo.filas['org-1'] = filaConexion({ access: 'AT-de-otra-instancia', venceEn: HORA })
        return respuesta(400, { message: 'invalid_grant' })
      }
      return respuesta(200, {})
    })
    const meli = crearMeli({ repo, fetch, claveB64: CLAVE, ahora: () => AHORA })
    await meli.request('org-1', 'GET', '/users/me')
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer AT-de-otra-instancia')
  })

  test('sin conexión devuelve 409 con código para la app', async () => {
    const meli = crearMeli({ repo: repoMemoria(), fetch: vi.fn(), claveB64: CLAVE })
    await expect(meli.request('org-1', 'GET', '/users/me')).rejects.toMatchObject({ status: 409, extra: { code: 'ml_no_conectado' } })
  })
})

describe('handlers', () => {
  const usuario = (role = 'admin') => async () => ({ userId: 'u-1', orgId: 'org-1', role })

  test('proxy: un viewer no puede publicar', async () => {
    const meli = { request: vi.fn() }
    const res = fakeRes()
    await handlerProxy({ usuario: usuario('viewer'), meli: () => meli })({ method: 'POST', query: { path: '/items' }, body: {} }, res)
    expect(res.statusCode).toBe(403)
    expect(meli.request).not.toHaveBeenCalled()
  })

  test('proxy: pasa el org del usuario, nunca uno del cliente', async () => {
    const meli = { request: vi.fn(async () => ({ status: 200, data: [] })) }
    const res = fakeRes()
    await handlerProxy({ usuario: usuario('viewer'), meli: () => meli })({ method: 'GET', query: { path: '/users/me', org_id: 'org-ajena' } }, res)
    expect(meli.request).toHaveBeenCalledWith('org-1', 'GET', '/users/me', undefined)
    expect(res.statusCode).toBe(200)
  })

  test('conectar: guarda el state en una cookie y redirige a ML con ese state', async () => {
    const res = fakeRes()
    await handlerCuenta({ config: { authUrl: 'https://auth.ml/authorization', clientId: 'cid', redirectUri: 'https://app/api/meli-callback' } })(
      { method: 'GET', query: { accion: 'conectar' } }, res)
    const state = new URL(res.redirectUrl).searchParams.get('state')
    expect(state).toMatch(/^[0-9a-f]{32}$/)
    expect(res.headers['set-cookie']).toContain(`meli_state=${state}`)
    expect(res.headers['set-cookie']).toContain('HttpOnly')
  })

  test('callback: rechaza un state distinto al de la cookie', async () => {
    const meli = { canjearCodigo: vi.fn() }
    const res = fakeRes()
    await handlerCallback({ meli: () => meli, config: { appUrl: 'https://app', redirectUri: 'x' } })(
      { query: { code: 'c', state: 'aaa' }, headers: { cookie: 'meli_state=bbb' } }, res)
    expect(res.redirectUrl).toBe('https://app/?meli_error=estado_invalido')
    expect(meli.canjearCodigo).not.toHaveBeenCalled()
  })

  // Tokens largos: el texto cifrado es aleatorio y podría contener uno corto ("AT") por casualidad
  const TOKEN_ACCESO = 'APP_USR-acceso-de-prueba-123456'
  const TOKEN_REFRESCO = 'TG-refresco-de-prueba-654321'

  test('callback + reclamar: los tokens viajan cifrados en cookie y se guardan para la org', async () => {
    const meli = {
      canjearCodigo: vi.fn(async () => ({ access_token: TOKEN_ACCESO, refresh_token: TOKEN_REFRESCO, user_id: 99, expires_in: 21600, scope: 'read' })),
      guardarConexion: vi.fn(async () => {}),
    }
    const cb = fakeRes()
    await handlerCallback({ meli: () => meli, config: { appUrl: 'https://app', redirectUri: 'x' } })(
      { query: { code: 'c', state: 'abc' }, headers: { cookie: 'meli_state=abc' } }, cb)
    expect(cb.redirectUrl).toBe('https://app/?meli_ok=1')
    expect(cb.redirectUrl).not.toContain(TOKEN_ACCESO)
    const pendiente = cb.headers['set-cookie'].find(c => c.startsWith('meli_pendiente='))
    expect(pendiente).not.toContain(TOKEN_ACCESO)
    expect(pendiente).not.toContain(TOKEN_REFRESCO)

    const valor = decodeURIComponent(pendiente.split(';')[0].split('=')[1])
    const res = fakeRes()
    await handlerCuenta({ usuario: usuario(), meli: () => meli })(
      { method: 'POST', query: { accion: 'reclamar' }, headers: { cookie: `meli_pendiente=${encodeURIComponent(valor)}` } }, res)
    expect(res.statusCode).toBe(200)
    expect(res.body).toMatchObject({ connected: true, user_id: '99' })
    expect(meli.guardarConexion).toHaveBeenCalledWith('org-1', expect.objectContaining({ access_token: TOKEN_ACCESO, refresh_token: TOKEN_REFRESCO }), 'u-1')
    expect(res.headers['set-cookie']).toContain('Max-Age=0')
  })

  test('migrar: rechaza un token que no corresponde al usuario de ML', async () => {
    const meli = { guardarConexion: vi.fn() }
    const fetch = vi.fn(async () => respuesta(200, { id: 555 }))
    const res = fakeRes()
    await handlerCuenta({ usuario: usuario(), meli: () => meli, fetch })(
      { method: 'POST', query: { accion: 'migrar' }, body: { access_token: 'AT', user_id: '123' } }, res)
    expect(res.statusCode).toBe(400)
    expect(meli.guardarConexion).not.toHaveBeenCalled()
  })
})
