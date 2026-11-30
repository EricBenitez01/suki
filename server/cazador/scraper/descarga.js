// Descarga cortés de páginas públicas:
// - se identifica con un User-Agent propio (no se hace pasar por un navegador)
// - respeta robots.txt (RFC 9309) en cada salto de redirección
// - no sigue a hosts privados ni a Mercado Libre (ML solo por su API oficial)
// - corta por tiempo y por tamaño
// No resuelve CAPTCHAs ni evade bloqueos: si el sitio responde 403/429, se registra y se sigue.
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import robotsParser from 'robots-parser'
import { DOMINIOS_BLOQUEADOS } from '../ia.js'

export const USER_AGENT = 'SukiCazadorBot/1.0 (+https://suki-kyrax.vercel.app/bot)'
export const AGENTE_ROBOTS = 'SukiCazadorBot'
const MAX_REDIRECCIONES = 5

export class ErrorDescarga extends Error {
  constructor(mensaje, { status = 0, motivo = 'red' } = {}) { super(mensaje); this.status = status; this.motivo = motivo }
}

export function dominioBloqueado(host) {
  const h = String(host).toLowerCase().replace(/\.$/, '')
  return DOMINIOS_BLOQUEADOS.some(d => h === d || h.endsWith(`.${d}`))
}

// Sitios cuyos términos de uso prohíben expresamente robots y scrapers. No se leen aunque su
// robots.txt lo permita: para estos queda el ingreso asistido ("Enviar al Cazador") o una API
// con licencia (por ejemplo Keepa para Amazon).
export const SITIOS_TERMINOS_EN_CONTRA = [
  [/(^|\.)amazon\.[a-z.]+$/, 'Amazon'],
  [/(^|\.)(aliexpress|alibaba|1688)\.[a-z.]+$/, 'Alibaba / AliExpress / 1688'],
  [/(^|\.)temu\.com$/, 'Temu'],
  [/(^|\.)shein\.[a-z.]+$/, 'Shein'],
]
export function sitioConTerminosEnContra(host) {
  const h = String(host).toLowerCase().replace(/\.$/, '')
  return SITIOS_TERMINOS_EN_CONTRA.find(([re]) => re.test(h))?.[1] || null
}

function ipPrivada(ip) {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase()
    if (v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true
    const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    return m ? ipPrivada(m[1]) : false
  }
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
}

// Valida protocolo, host y que el nombre no resuelva a la red interna
export async function exigirUrlPublica(url, { resolver = lookup } = {}) {
  let u
  try { u = new URL(url) } catch { throw new ErrorDescarga('URL inválida', { motivo: 'url' }) }
  if (!/^https?:$/.test(u.protocol)) throw new ErrorDescarga('Solo http y https', { motivo: 'url' })
  if (u.username || u.password) throw new ErrorDescarga('URL con credenciales', { motivo: 'url' })
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) throw new ErrorDescarga('Host privado', { motivo: 'privado' })
  if (dominioBloqueado(host)) throw new ErrorDescarga('Mercado Libre se consulta solo por su API oficial', { motivo: 'bloqueado' })
  const prohibido = sitioConTerminosEnContra(host)
  if (prohibido) throw new ErrorDescarga(`Los términos de ${prohibido} prohíben el scraping: usá "Enviar al Cazador"`, { motivo: 'terminos' })
  const ips = isIP(host) ? [host] : (await resolver(host, { all: true })).map(r => r.address)
  if (!ips.length || ips.some(ipPrivada)) throw new ErrorDescarga('Host privado', { motivo: 'privado' })
  return u
}

async function leerConTope(resp, maxBytes) {
  const reader = resp.body?.getReader?.()
  if (!reader) return await resp.text()
  const partes = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) { await reader.cancel(); break } // alcanza con el principio de la página
    partes.push(value)
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(partes.map(p => Buffer.from(p))))
}

export function crearDescargador({ fetch = globalThis.fetch, resolver = lookup, timeoutMs = 15_000, maxBytes = 3 * 1024 * 1024 } = {}) {
  const robotsCache = new Map() // por origen, vive lo que dura el tick

  async function pedir(url, aceptar) {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      return await fetch(url, {
        redirect: 'manual', signal: ctrl.signal,
        headers: { 'user-agent': USER_AGENT, accept: aceptar, 'accept-language': 'es-AR,es;q=0.9,en;q=0.8' },
      })
    } catch (err) {
      throw new ErrorDescarga(err.name === 'AbortError' ? 'Tiempo de espera agotado' : `No se pudo conectar (${err.message})`)
    } finally { clearTimeout(t) }
  }

  async function robots(origen) {
    if (robotsCache.has(origen)) return robotsCache.get(origen)
    let r
    try {
      let destino = `${origen}/robots.txt`
      let resp
      for (let i = 0; i <= MAX_REDIRECCIONES; i++) { // RFC 9309: seguir hasta 5 redirecciones
        await exigirUrlPublica(destino, { resolver })
        resp = await pedir(destino, 'text/plain')
        if (resp.status < 300 || resp.status >= 400 || !resp.headers.get('location')) break
        destino = new URL(resp.headers.get('location'), destino).href
      }
      if (resp.status >= 500) r = { bloqueaTodo: true } // RFC 9309: servidor caído = no rastrear
      else if (resp.status >= 300) r = robotsParser(`${origen}/robots.txt`, '') // 4xx: sin restricciones
      else r = robotsParser(`${origen}/robots.txt`, await leerConTope(resp, 500 * 1024))
    } catch {
      r = { bloqueaTodo: true }
    }
    robotsCache.set(origen, r)
    return r
  }

  async function permitido(url) {
    const r = await robots(new URL(url).origin)
    if (r.bloqueaTodo) return { ok: false, demoraSeg: null }
    return { ok: r.isAllowed(url, AGENTE_ROBOTS) !== false, demoraSeg: r.getCrawlDelay(AGENTE_ROBOTS) ?? null }
  }

  async function sitemapsDeRobots(origen) {
    const r = await robots(origen)
    return r.bloqueaTodo ? [] : r.getSitemaps()
  }

  // Devuelve { url (final), status, html, tipo }. Tira ErrorDescarga si no se puede o no se debe.
  async function obtener(url, { aceptar = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5' } = {}) {
    let actual = url
    for (let i = 0; i <= MAX_REDIRECCIONES; i++) {
      await exigirUrlPublica(actual, { resolver })
      const p = await permitido(actual)
      if (!p.ok) throw new ErrorDescarga('robots.txt no permite esta página', { motivo: 'robots' })
      const resp = await pedir(actual, aceptar)
      if (resp.status >= 300 && resp.status < 400 && resp.headers.get('location')) {
        actual = new URL(resp.headers.get('location'), actual).href
        continue
      }
      if (resp.status === 403 || resp.status === 429 || resp.status === 503) {
        throw new ErrorDescarga(`El sitio no permite el acceso automático (${resp.status})`, { status: resp.status, motivo: 'bloqueo' })
      }
      if (!resp.ok) throw new ErrorDescarga(`Respuesta ${resp.status}`, { status: resp.status, motivo: 'http' })
      const tipo = resp.headers.get('content-type') || ''
      if (!/html|xml|text\/plain/i.test(tipo)) throw new ErrorDescarga(`Tipo de contenido no soportado (${tipo})`, { motivo: 'tipo' })
      return { url: actual, status: resp.status, html: await leerConTope(resp, maxBytes), tipo, demoraSeg: p.demoraSeg }
    }
    throw new ErrorDescarga('Demasiadas redirecciones', { motivo: 'http' })
  }

  return { obtener, permitido, sitemapsDeRobots }
}
