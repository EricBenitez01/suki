// Handlers de las funciones /api de Mercado Libre. Cada uno es una fábrica que
// recibe sus dependencias, así los tests no necesitan red ni base.
import { randomBytes } from 'node:crypto'
import { HttpError, responderError, leerCookies, cookie, exigirMetodo, exigirEscritura } from '../http.js'
import { cifrar, descifrar } from '../cifrado.js'
import { clienteServicio, usuarioDeRequest } from '../supabase.js'
import { crearMeli, repoConexiones, ML_API } from '../meli.js'

const COOKIE_ESTADO = 'meli_state'
const COOKIE_PENDIENTE = 'meli_pendiente'
const DIEZ_MINUTOS = 600

export function configMeli(env = process.env) {
  const appUrl = env.APP_URL || 'https://suki-kyrax.vercel.app'
  return {
    appUrl,
    redirectUri: env.MELI_REDIRECT_URI || `${appUrl}/api/meli-callback`,
    clientId: env.MELI_CLIENT_ID,
    authUrl: env.MELI_AUTH_BASE || 'https://auth.mercadolibre.com.ar/authorization',
  }
}

function depsPorDefecto(deps) {
  return {
    usuario: req => usuarioDeRequest(req),
    meli: () => crearMeli({ repo: repoConexiones(clienteServicio()) }),
    fetch: globalThis.fetch,
    config: configMeli(),
    ...deps,
  }
}

// GET|POST|PUT /api/meli-proxy?path=/ruta-de-ml — con la sesión de Supabase
export function handlerProxy(deps = {}) {
  const d = depsPorDefecto(deps)
  return async (req, res) => {
    try {
      exigirMetodo(req, 'GET', 'POST', 'PUT')
      const usuario = await d.usuario(req)
      if (req.method !== 'GET') exigirEscritura(usuario)
      const body = req.method === 'GET' ? undefined : (req.body ?? {})
      const { status, data } = await d.meli().request(usuario.orgId, req.method, req.query?.path, body)
      return res.status(status).json(data)
    } catch (err) {
      return responderError(res, err)
    }
  }
}

// /api/meli-cuenta?accion=conectar|reclamar|estado|desconectar|migrar
export function handlerCuenta(deps = {}) {
  const d = depsPorDefecto(deps)
  return async (req, res) => {
    try {
      const accion = req.query?.accion
      if (accion === 'conectar') {
        exigirMetodo(req, 'GET')
        if (!d.config.clientId) throw new HttpError(500, 'Falta configurar MELI_CLIENT_ID en el servidor')
        const state = randomBytes(16).toString('hex')
        const url = new URL(d.config.authUrl)
        url.search = new URLSearchParams({
          response_type: 'code',
          client_id: d.config.clientId,
          redirect_uri: d.config.redirectUri,
          scope: 'offline_access write read',
          state,
        }).toString()
        res.setHeader('Set-Cookie', cookie(COOKIE_ESTADO, state, { maxAge: DIEZ_MINUTOS, path: '/api/meli-callback' }))
        return res.redirect(302, url.toString())
      }

      const usuario = await d.usuario(req)
      const meli = d.meli()

      if (accion === 'estado') {
        exigirMetodo(req, 'GET')
        return res.status(200).json(await meli.estado(usuario.orgId))
      }

      exigirMetodo(req, 'POST')
      exigirEscritura(usuario)

      if (accion === 'reclamar') {
        const pendiente = leerCookies(req)[COOKIE_PENDIENTE]
        if (!pendiente) throw new HttpError(400, 'No hay una conexión de Mercado Libre pendiente. Volvé a conectar.')
        let tokens
        try { tokens = JSON.parse(descifrar(pendiente)) } catch { throw new HttpError(400, 'La conexión pendiente es inválida. Volvé a conectar.') }
        await meli.guardarConexion(usuario.orgId, tokens, usuario.userId)
        res.setHeader('Set-Cookie', cookie(COOKIE_PENDIENTE, '', { maxAge: 0, path: '/api/meli-cuenta' }))
        return res.status(200).json({ connected: true, user_id: String(tokens.user_id), expires_at: tokens.expires_at })
      }

      if (accion === 'desconectar') {
        await meli.desconectar(usuario.orgId)
        return res.status(200).json({ connected: false })
      }

      if (accion === 'migrar') {
        // Pasa al servidor un token que quedó en el localStorage de una versión anterior
        const { access_token, refresh_token, user_id, expires_at } = req.body || {}
        if (!access_token || !user_id) throw new HttpError(400, 'Faltan datos del token')
        const yo = await d.fetch(`${ML_API}/users/me`, { headers: { Authorization: `Bearer ${access_token}` } })
        const datos = await yo.json().catch(() => ({}))
        if (!yo.ok || String(datos.id) !== String(user_id)) throw new HttpError(400, 'El token de ML no es válido. Volvé a conectar.')
        await meli.guardarConexion(usuario.orgId, { access_token, refresh_token, user_id, expires_at: Number(expires_at) || Date.now() }, usuario.userId)
        return res.status(200).json({ connected: true, user_id: String(user_id) })
      }

      throw new HttpError(400, 'Acción desconocida')
    } catch (err) {
      return responderError(res, err)
    }
  }
}

// GET /api/meli-callback?code=...&state=... — redirect de OAuth de ML.
// Los tokens quedan cifrados en una cookie HttpOnly hasta que la app (logueada) los reclama.
export function handlerCallback(deps = {}) {
  const d = depsPorDefecto(deps)
  return async (req, res) => {
    const { appUrl, redirectUri } = d.config
    const volver = qs => res.redirect(302, `${appUrl}/?${new URLSearchParams(qs).toString()}`)
    const borrarEstado = cookie(COOKIE_ESTADO, '', { maxAge: 0, path: '/api/meli-callback' })
    try {
      const { code, state, error } = req.query || {}
      if (error || !code) {
        res.setHeader('Set-Cookie', borrarEstado)
        return volver({ meli_error: error || 'sin_codigo' })
      }
      const esperado = leerCookies(req)[COOKIE_ESTADO]
      if (!state || !esperado || state !== esperado) {
        res.setHeader('Set-Cookie', borrarEstado)
        return volver({ meli_error: 'estado_invalido' })
      }
      const tokens = await d.meli().canjearCodigo(code, redirectUri)
      const pendiente = cifrar(JSON.stringify({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || null,
        user_id: String(tokens.user_id),
        scope: tokens.scope || null,
        expires_at: Date.now() + Number(tokens.expires_in || 0) * 1000,
      }))
      res.setHeader('Set-Cookie', [
        borrarEstado,
        cookie(COOKIE_PENDIENTE, pendiente, { maxAge: DIEZ_MINUTOS, path: '/api/meli-cuenta' }),
      ])
      return volver({ meli_ok: '1' })
    } catch (err) {
      console.error('meli-callback:', err.message)
      res.setHeader('Set-Cookie', borrarEstado)
      return volver({ meli_error: err instanceof HttpError ? err.message : 'error_token' })
    }
  }
}
