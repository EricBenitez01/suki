// Cliente de la API de Mercado Libre del lado del servidor.
// Los tokens viven cifrados en meli_connections (una conexión por org) y nunca
// llegan al navegador. Solo se permiten las rutas de la lista blanca.
import { HttpError } from './http.js'
import { cifrar, descifrar } from './cifrado.js'

export const ML_API = 'https://api.mercadolibre.com'
const MARGEN_RENOVACION_MS = 5 * 60 * 1000

const ID_ITEM = '[A-Z]{3}\\d+'
const ID = '[A-Z0-9_-]+'
const SITIO = '[A-Z]{3}'
const RUTAS = {
  GET: [
    '/users/me',
    '/users/\\d+',
    '/users/\\d+/items/search',
    '/users/\\d+/shipping_options/free',
    '/items/bulk',
    `/items/${ID_ITEM}`,
    `/items/${ID_ITEM}/description`,
    '/orders/search',
    `/sites/${SITIO}/domain_discovery/search`,
    `/sites/${SITIO}/listing_prices`,
    `/sites/${SITIO}/categories`,
    `/categories/${ID}`,
    `/categories/${ID}/attributes`,
    `/trends/${SITIO}`,
    `/trends/${SITIO}/${ID}`,
    `/highlights/${SITIO}/(category|product|item)/${ID}`,
    '/products/search',
    `/products/${ID}`,
    `/products/${ID}/items`,
    '/advertising/product_ads/ads/summary/billing',
    '/advertising/product_ads/reports/billing',
  ],
  POST: ['/items'],
  PUT: [`/items/${ID_ITEM}`],
}
const RUTAS_RE = Object.fromEntries(
  Object.entries(RUTAS).map(([m, lista]) => [m, lista.map(r => new RegExp(`^${r}$`))]),
)

// Arma la URL de ML validando que no se pueda salir del host ni de la lista blanca.
export function urlSegura(metodo, path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') ||
      /[@\\\s]/.test(path) || path.length > 2000) {
    throw new HttpError(400, 'Ruta de ML inválida')
  }
  const url = new URL(path, ML_API)
  if (url.origin !== ML_API) throw new HttpError(400, 'Ruta de ML inválida')
  const permitidas = RUTAS_RE[metodo] || []
  if (!permitidas.some(re => re.test(url.pathname))) {
    throw new HttpError(403, `Ruta de ML no permitida: ${metodo} ${url.pathname}`)
  }
  return url.toString()
}

// Repositorio de conexiones sobre el cliente service role de Supabase.
export function repoConexiones(db) {
  return {
    async leer(orgId) {
      const { data, error } = await db.from('meli_connections').select('*').eq('org_id', orgId).maybeSingle()
      if (error) throw error
      return data
    },
    async guardar(fila) {
      const { error } = await db.from('meli_connections').upsert(fila, { onConflict: 'org_id' })
      if (error) throw error
    },
    async borrar(orgId) {
      const { error } = await db.from('meli_connections').delete().eq('org_id', orgId)
      if (error) throw error
    },
  }
}

export function crearMeli({
  repo,
  fetch = globalThis.fetch,
  claveB64 = process.env.MELI_TOKEN_KEY,
  clientId = process.env.MELI_CLIENT_ID,
  clientSecret = process.env.MELI_CLIENT_SECRET,
  ahora = () => Date.now(),
} = {}) {
  async function pedirToken(params) {
    const res = await fetch(`${ML_API}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }).toString(),
    })
    const data = await res.json().catch(() => ({}))
    if (!data.access_token) throw new HttpError(502, data.message || 'ML no devolvió un token')
    return data
  }

  // Guarda los tokens cifrados. tokens = respuesta de /oauth/token
  async function guardarConexion(orgId, tokens, userId = null) {
    await repo.guardar({
      org_id: orgId,
      meli_user_id: String(tokens.user_id),
      access_token_enc: cifrar(tokens.access_token, claveB64),
      refresh_token_enc: tokens.refresh_token ? cifrar(tokens.refresh_token, claveB64) : null,
      expires_at: new Date(tokens.expires_at ?? ahora() + Number(tokens.expires_in || 0) * 1000).toISOString(),
      scopes: tokens.scope || null,
      connected_by: userId,
      updated_at: new Date(ahora()).toISOString(),
    })
  }

  async function conexion(orgId) {
    const fila = await repo.leer(orgId)
    if (!fila) throw new HttpError(409, 'La cuenta de Mercado Libre no está conectada', { code: 'ml_no_conectado' })
    return fila
  }

  async function renovar(fila) {
    if (!fila.refresh_token_enc) throw new HttpError(409, 'Reconectá tu cuenta de Mercado Libre', { code: 'ml_reconectar' })
    try {
      const tokens = await pedirToken({ grant_type: 'refresh_token', refresh_token: descifrar(fila.refresh_token_enc, claveB64) })
      await guardarConexion(fila.org_id, { ...tokens, user_id: tokens.user_id ?? fila.meli_user_id }, fila.connected_by)
      return tokens.access_token
    } catch (err) {
      // Los refresh token de ML son de un solo uso: si otra instancia ya renovó, usamos el nuevo
      const actual = await repo.leer(fila.org_id)
      if (actual && actual.access_token_enc !== fila.access_token_enc &&
          new Date(actual.expires_at).getTime() - MARGEN_RENOVACION_MS > ahora()) {
        return descifrar(actual.access_token_enc, claveB64)
      }
      if (err instanceof HttpError && err.status === 502) {
        throw new HttpError(409, 'Reconectá tu cuenta de Mercado Libre', { code: 'ml_reconectar' })
      }
      throw err
    }
  }

  async function tokenDeOrg(orgId, { forzarRenovacion = false } = {}) {
    const fila = await conexion(orgId)
    const vence = new Date(fila.expires_at).getTime()
    if (!forzarRenovacion && vence - MARGEN_RENOVACION_MS > ahora()) {
      return descifrar(fila.access_token_enc, claveB64)
    }
    return renovar(fila)
  }

  async function request(orgId, metodo, path, body) {
    const url = urlSegura(metodo, path)
    const llamar = async token => {
      const res = await fetch(url, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
      const data = await res.json().catch(() => ({}))
      return { status: res.status, data }
    }
    let r = await llamar(await tokenDeOrg(orgId))
    if (r.status === 401) r = await llamar(await tokenDeOrg(orgId, { forzarRenovacion: true }))
    return r
  }

  async function canjearCodigo(code, redirectUri) {
    return pedirToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
  }

  async function estado(orgId) {
    const fila = await repo.leer(orgId)
    return fila
      ? { connected: true, user_id: fila.meli_user_id, scopes: fila.scopes, updated_at: fila.updated_at }
      : { connected: false }
  }

  return {
    request,
    tokenDeOrg,
    guardarConexion,
    canjearCodigo,
    estado,
    desconectar: orgId => repo.borrar(orgId),
  }
}
