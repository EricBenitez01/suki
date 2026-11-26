import { supabase } from './supabase.js'

const STORAGE_KEY = 'suki_meli_connection'
const CACHE_KEY = 'suki_meli_items_cache'
const CACHE_TTL = 60 * 60 * 1000 // 1 hora

// Los tokens de ML viven cifrados en el servidor (tabla meli_connections, una
// conexión por org). En el navegador solo queda una marca { user_id, server: true }.
// getValidToken() devuelve esa marca y las funciones de abajo la siguen recibiendo
// por compatibilidad, pero el servidor autentica con la sesión de Supabase.
const TOKEN_SERVIDOR = 'server'

// El servidor arma la URL de autorización con un state anti-CSRF (scopes offline_access write read)
export const MELI_AUTH_URL = '/api/meli-cuenta?accion=conectar'

export function getMeliConnection() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) } catch { return null }
}

export function saveMeliConnection({ user_id, expires_at = null } = {}) {
  // Nunca guardar tokens en el navegador
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ user_id: String(user_id), expires_at, server: true }))
}

function olvidarConexionLocal() {
  localStorage.removeItem(STORAGE_KEY)
  localStorage.removeItem(CACHE_KEY)
}

export function clearMeliConnection() {
  olvidarConexionLocal()
  cuentaML('desconectar', { method: 'POST' }).catch(() => {})
}

async function authHeaders() {
  const { data } = await supabase.auth.getSession()
  const jwt = data?.session?.access_token
  if (!jwt) throw new Error('Iniciá sesión para usar Mercado Libre')
  return { Authorization: `Bearer ${jwt}` }
}

async function cuentaML(accion, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/meli-cuenta?accion=${accion}`, {
    method,
    headers: { ...(await authHeaders()), ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`)
  return data
}

// Después del OAuth: el servidor guarda los tokens para la org del usuario logueado
export async function claimMeliConnection() {
  saveMeliConnection(await cuentaML('reclamar', { method: 'POST' }))
  return getMeliConnection()
}

// Alinea la marca local con el servidor (otro miembro de la org pudo conectar o desconectar)
export async function refreshMeliConnectionStatus() {
  try {
    const estado = await cuentaML('estado')
    if (estado.connected) saveMeliConnection(estado)
    else olvidarConexionLocal()
  } catch { /* sin sesión o sin red: queda la marca como estaba */ }
  return getMeliConnection()
}

export async function getValidToken() {
  const conn = getMeliConnection()
  if (!conn) return null
  if (conn.access_token) {
    // Versión anterior: el token estaba en el navegador. Se pasa al servidor una sola vez.
    try {
      await cuentaML('migrar', {
        method: 'POST',
        body: { access_token: conn.access_token, refresh_token: conn.refresh_token, user_id: conn.user_id, expires_at: conn.expires_at },
      })
      saveMeliConnection(conn)
    } catch {
      olvidarConexionLocal()
      return null
    }
  }
  return TOKEN_SERVIDOR
}

// Request a la API de ML a través del proxy autenticado. Devuelve { ok, status, data }.
export async function meliRequest(method, path, body) {
  const res = await fetch(`/api/meli-proxy?path=${encodeURIComponent(path)}`, {
    method,
    headers: { ...(await authHeaders()), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 409 && ['ml_no_conectado', 'ml_reconectar'].includes(data.code)) olvidarConexionLocal()
  return { ok: res.ok, status: res.status, data }
}

async function meliGet(path) {
  const { ok, status, data } = await meliRequest('GET', path)
  if (!ok) throw new Error(`ML API ${status}: ${path}`)
  return data
}

export async function fetchAllItemIds(userId, token, status = 'active') {
  const ids = []
  let offset = 0
  const limit = 50
  while (true) {
    const data = await meliGet(
      `/users/${userId}/items/search?status=${status}&limit=${limit}&offset=${offset}`,
      token
    )
    ids.push(...(data.results || []))
    const total = data.paging?.total || 0
    offset += limit
    if (offset >= total || offset >= 200) break // cap at 200 items
  }
  return ids
}

export async function fetchItemsDetail(ids, token) {
  const items = []
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20)
    // /items?ids= quedó deprecado (oct 2026). En /items/bulk "code" pasa a ser "status_code"
    const data = await meliGet(`/items/bulk?ids=${chunk.join(',')}`, token)
    for (const entry of data) {
      const status = entry.status_code ?? entry.code
      if (status === 200 && entry.body) items.push(entry.body)
    }
  }
  return items
}

export async function fetchUserInfo(userId, token) {
  try { return await meliGet(`/users/${userId}`, token) } catch { return null }
}

export async function syncMeliItems(userId, token, statuses = ['active', 'paused', 'closed']) {
  const allIds = []
  for (const status of statuses) {
    const ids = await fetchAllItemIds(userId, token, status)
    allIds.push(...ids)
  }
  const items = await fetchItemsDetail(allIds, token)
  const cache = { items, synced_at: Date.now() }
  localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  return items
}

export async function fetchOrders(userId, token, from, to) {
  const orders = []
  let offset = 0
  const limit = 50
  while (true) {
    const data = await meliGet(
      `/orders/search?seller=${userId}&order.status=paid` +
      `&order.date_closed.from=${encodeURIComponent(from)}` +
      `&order.date_closed.to=${encodeURIComponent(to)}` +
      `&sort=date_desc` +
      `&limit=${limit}&offset=${offset}`,
      token
    )
    orders.push(...(data.results || []))
    const total = data.paging?.total || 0
    offset += limit
    if (offset >= total || offset >= 200) break
  }
  return orders
}

// Updates an existing ML item (typically price). itemId like "MLA1234567890"
// body example: { price: 12345 }  → ML expects "price" in ARS as number
export async function updateMLItem(itemId, body) {
  const { ok, status, data } = await meliRequest('PUT', `/items/${itemId}`, body)
  if (!ok) throw new Error(data?.message || data?.error || `ML API error ${status}`)
  return data
}

export async function createMLItem(itemData) {
  const { ok, status, data } = await meliRequest('POST', '/items', itemData)
  if (!ok) throw new Error(data.message || data.error || `ML API error ${status}`)
  return data
}

export async function searchMLCategories(query) {
  const { ok, data } = await meliRequest('GET', `/sites/MLA/domain_discovery/search?q=${encodeURIComponent(query)}&limit=8`)
  if (!ok) return []
  return Array.isArray(data) ? data : []
}

// Gasto en ads del mes. Intenta la API de Product Ads de ML.
// Retorna { total, source: 'api'|'unavailable' } o null si hay error de auth.
export async function fetchAdsSpend(userId, token, dateFrom, dateTo) {
  // dateFrom / dateTo: 'YYYY-MM-DD'
  try {
    const path = `/advertising/product_ads/ads/summary/billing?user_id=${userId}&date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}`
    const res = await meliRequest('GET', path)
    if (res.status === 403 || res.status === 401) return { total: null, source: 'no_permission' }
    if (res.status === 404) {
      // Intentar endpoint alternativo
      const path2 = `/advertising/product_ads/reports/billing?user_id=${userId}&date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}`
      const res2 = await meliRequest('GET', path2)
      if (!res2.ok) return { total: null, source: 'unavailable' }
      const d2 = res2.data
      const total = d2.total_amount ?? d2.amount ?? d2.total ?? null
      return { total, source: total != null ? 'api' : 'unavailable' }
    }
    if (!res.ok) return { total: null, source: 'unavailable' }
    const data = res.data
    // Diferentes shapes según versión de API
    const total = data.total_amount ?? data.amount ?? data.total ?? data.costs?.total ?? null
    return { total, source: total != null ? 'api' : 'unavailable' }
  } catch {
    return { total: null, source: 'unavailable' }
  }
}

export function getCachedItems() {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const cache = JSON.parse(raw)
    return cache
  } catch { return null }
}

export function isCacheStale() {
  const cache = getCachedItems()
  if (!cache) return true
  return Date.now() - cache.synced_at > CACHE_TTL
}
