// Acceso a Supabase desde el servidor.
// La service role saltea RLS: toda consulta con este cliente tiene que filtrar
// por el org_id que devuelve usuarioDeRequest(), nunca por uno que mande el cliente.
import { createClient } from '@supabase/supabase-js'
import { HttpError, bearer } from './http.js'

let _servicio = null

export function clienteServicio() {
  if (_servicio) return _servicio
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new HttpError(500, 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor')
  _servicio = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return _servicio
}

// Valida el JWT de Supabase del request y devuelve { userId, orgId, role }.
export async function usuarioDeRequest(req, db = clienteServicio()) {
  const jwt = bearer(req)
  if (!jwt) throw new HttpError(401, 'Iniciá sesión para continuar')
  const { data, error } = await db.auth.getUser(jwt)
  if (error || !data?.user) throw new HttpError(401, 'Sesión vencida o inválida')
  const { data: perfil, error: errPerfil } = await db
    .from('profiles')
    .select('org_id, role, status, plan')
    .eq('id', data.user.id)
    .single()
  if (errPerfil || !perfil?.org_id) throw new HttpError(403, 'Tu usuario no tiene organización')
  if (perfil.status && perfil.status !== 'active') throw new HttpError(403, 'Tu cuenta todavía no está activa')
  return { userId: data.user.id, orgId: perfil.org_id, role: perfil.role, plan: perfil.plan || 'starter' }
}
