// Cifrado simétrico AES-256-GCM para guardar secretos (tokens de ML) en la base.
// Formato: v1.<iv>.<tag>.<texto cifrado>, todo en base64url.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

function clave(claveB64 = process.env.MELI_TOKEN_KEY) {
  const k = Buffer.from(claveB64 || '', 'base64')
  if (k.length !== 32) throw new Error('MELI_TOKEN_KEY tiene que ser una clave de 32 bytes en base64')
  return k
}

export function cifrar(texto, claveB64) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', clave(claveB64), iv)
  const ct = Buffer.concat([c.update(String(texto), 'utf8'), c.final()])
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.')
}

export function descifrar(blob, claveB64) {
  const [v, iv, tag, ct] = String(blob || '').split('.')
  if (v !== 'v1' || !iv || !tag || ct == null) throw new Error('Dato cifrado inválido')
  const d = createDecipheriv('aes-256-gcm', clave(claveB64), Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8')
}

export function generarClave() {
  return randomBytes(32).toString('base64')
}
