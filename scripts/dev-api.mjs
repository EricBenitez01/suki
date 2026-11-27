// Servidor local para las funciones de /api (las mismas que corren en Vercel).
// Vite (npm run dev) le reenvía /api/* a este servidor; ver vite.config.js.
//
//   npm run dev:api        (o npm run dev:todo para levantar los dos)
//
// Lee .env.local y .env.server.local (este último para secretos del servidor;
// los dos están en .gitignore por el patrón *.local).
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const PUERTO = Number(process.env.API_PORT || 3001)
const RAIZ = process.cwd()

for (const archivo of ['.env.local', '.env.server.local']) {
  if (!existsSync(archivo)) continue
  for (const linea of readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
process.env.APP_URL ||= `http://localhost:${process.env.VITE_PORT || 5173}`

// /api/cazador/evaluar → api/cazador/[accion].js con query.accion = 'evaluar'
function resolver(pathname) {
  const partes = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean)
  const directo = join(RAIZ, 'api', ...partes) + '.js'
  if (existsSync(directo)) return { archivo: directo, params: {} }
  if (partes.length >= 2) {
    const dinamico = join(RAIZ, 'api', ...partes.slice(0, -1), '[accion].js')
    if (existsSync(dinamico)) return { archivo: dinamico, params: { accion: partes[partes.length - 1] } }
  }
  return null
}

function leerCuerpo(req) {
  return new Promise(resolve => {
    let datos = ''
    req.on('data', c => { datos += c })
    req.on('end', () => {
      if (!datos) return resolve(undefined)
      try { resolve(JSON.parse(datos)) } catch { resolve(datos) }
    })
  })
}

// Adapta req/res de Node a la forma de las funciones de Vercel
function adaptarRes(res) {
  res.status = code => { res.statusCode = code; return res }
  res.json = obj => {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(obj))
    return res
  }
  res.send = body => { res.end(typeof body === 'string' ? body : JSON.stringify(body)); return res }
  res.redirect = (code, url) => {
    if (typeof code === 'string') { url = code; code = 302 }
    res.statusCode = code
    res.setHeader('Location', url)
    res.end()
    return res
  }
  return res
}

// En localhost no hay HTTPS: las cookies Secure no se guardarían en algunos navegadores
function cookiesSinSecure(res) {
  const original = res.setHeader.bind(res)
  res.setHeader = (nombre, valor) => {
    if (String(nombre).toLowerCase() === 'set-cookie') {
      const quitar = v => String(v).replace(/;\s*Secure/gi, '')
      valor = Array.isArray(valor) ? valor.map(quitar) : quitar(valor)
    }
    return original(nombre, valor)
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PUERTO}`)
  const ruta = resolver(url.pathname)
  adaptarRes(res)
  cookiesSinSecure(res)
  if (!ruta) return res.status(404).json({ error: `No existe ${url.pathname}` })
  try {
    req.query = { ...Object.fromEntries(url.searchParams), ...ruta.params }
    req.body = await leerCuerpo(req)
    const mod = await import(pathToFileURL(ruta.archivo).href)
    await mod.default(req, res)
  } catch (err) {
    console.error(`[api] ${req.method} ${url.pathname}:`, err)
    if (!res.headersSent) res.status(500).json({ error: 'Error interno' })
  }
}).listen(PUERTO, () => console.log(`API local en http://localhost:${PUERTO} (Vite le reenvía /api)`))
