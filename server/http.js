// Helpers HTTP compartidos por las funciones de /api (runtime Node de Vercel)

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

export function responderError(res, err) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...err.extra })
  }
  console.error('[api] error inesperado:', err)
  return res.status(500).json({ error: 'Error interno' })
}

export function bearer(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || ''
  const m = /^Bearer\s+(.+)$/i.exec(h)
  return m ? m[1].trim() : null
}

export function leerCookies(req) {
  if (req.cookies && typeof req.cookies === 'object') return req.cookies
  const out = {}
  for (const parte of (req.headers?.cookie || '').split(';')) {
    const i = parte.indexOf('=')
    if (i < 1) continue
    out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim())
  }
  return out
}

// Cookie HttpOnly + Secure + SameSite=Lax. maxAge 0 la borra.
export function cookie(nombre, valor, { maxAge, path = '/' } = {}) {
  const partes = [`${nombre}=${encodeURIComponent(valor)}`, `Path=${path}`, 'HttpOnly', 'Secure', 'SameSite=Lax']
  if (maxAge != null) partes.push(`Max-Age=${maxAge}`)
  return partes.join('; ')
}

export function exigirMetodo(req, ...metodos) {
  if (!metodos.includes(req.method)) throw new HttpError(405, 'Método no permitido')
}

export const ROLES_ESCRITURA = ['admin', 'operador']

export function exigirEscritura(usuario) {
  if (!ROLES_ESCRITURA.includes(usuario.role)) throw new HttpError(403, 'Tu rol no permite esta acción')
}
