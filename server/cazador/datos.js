// Acceso a datos del Cazador desde el servidor.
// - dbUsuario: cliente con el JWT del usuario → RLS decide (tablas editables por la app)
// - dbServicio: service role → solo tablas del servidor, siempre filtrando por orgId
import { createClient } from '@supabase/supabase-js'
import { HttpError } from '../http.js'

export function clienteUsuario(jwt) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anon) throw new HttpError(500, 'Falta configurar Supabase en el servidor')
  return createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

const ok = ({ data, error }) => {
  if (error) throw new HttpError(error.code === 'PGRST116' ? 404 : 400, error.message)
  return data
}

function inicioDeMes(fecha) {
  const d = new Date(fecha.toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

export function datosCazador({ dbUsuario, dbServicio, orgId }) {
  const u = t => dbUsuario.from(t)
  const s = t => dbServicio.from(t)
  return {
    orgId,
    candidato: async id => ok(await u('cazador_candidatos').select('*').eq('id', id).single()),
    barrido: async id => ok(await u('cazador_barridos').select('*').eq('id', id).single()),
    candidatoPorUrl: async url => ok(await u('cazador_candidatos').select('id, titulo, etapa').eq('url_origen', url).maybeSingle()),
    crearCandidato: async fila => ok(await u('cazador_candidatos').insert({ ...fila, org_id: orgId }).select().single()),
    actualizarCandidato: async (id, cambios) => ok(await u('cazador_candidatos').update(cambios).eq('id', id).select().single()),
    crearCotizacion: async fila => ok(await u('cazador_cotizaciones').insert({ ...fila, org_id: orgId }).select().single()),
    ultimaCotizacion: async candidatoId => ok(await u('cazador_cotizaciones').select('*').eq('candidato_id', candidatoId)
      .order('verificado', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle()),
    agregarObservaciones: async filas => filas.length
      ? ok(await u('cazador_observaciones').insert(filas.map(f => ({ ...f, org_id: orgId }))).select('id'))
      : [],
    observaciones: async candidatoId => ok(await u('cazador_observaciones').select('*').eq('candidato_id', candidatoId)
      .order('observado_at', { ascending: false }).limit(500)),
    perfilVigente: async () => ok(await u('cazador_perfil_vigente').select('*').maybeSingle()),
    reglasVigentes: async () => ok(await u('cazador_reglas_vigentes').select('*')),
    ncm: async codigo => codigo
      ? ok(await u('ncm_restricciones').select('*').eq('ncm', codigo).order('org_id', { ascending: true, nullsFirst: false }).limit(1).maybeSingle())
      : null,
    decisionesParecidas: async ({ domainId, familiaId, excluirId, limite = 5 }) => {
      let q = u('cazador_decisiones')
        .select('decision, motivo_codigo, motivo_texto, cantidad_prueba, created_at, candidato:cazador_candidatos!inner(id, titulo, domain_id, familia_id, score_total)')
        .order('created_at', { ascending: false })
        .limit(limite)
      if (familiaId) q = q.eq('candidato.familia_id', familiaId)
      else if (domainId) q = q.eq('candidato.domain_id', domainId)
      const filas = ok(await q) || []
      return filas.filter(f => f.candidato?.id !== excluirId)
    },
    candidatosEnSeguimiento: async () => ok(await u('cazador_candidatos').select('id, producto_id').eq('etapa', 'seguimiento').not('producto_id', 'is', null)) || [],
    productos: async ids => ids.length ? ok(await u('productos').select('id, ml_item_id').in('id', ids)) : [],
    ventasSimuladas: async ids => ids.length
      ? ok(await u('cazador_simulaciones').select('candidato_id, ventas_base, created_at').in('candidato_id', ids).order('created_at', { ascending: false }))
      : [],
    // ── servidor ─────────────────────────────────────────────
    guardarSeguimiento: async filas => filas.length
      ? ok(await s('cazador_seguimiento').upsert(filas.map(f => ({ ...f, org_id: orgId })), { onConflict: 'candidato_id,mes' }).select('id'))
      : [],
    ...datosIA(dbServicio),
  }
}

// Gasto, uso y caché de la IA (service role, siempre filtrando por org). Lo usan la API y el worker.
export function datosIA(dbServicio) {
  const s = t => dbServicio.from(t)
  return {
    gastoIaMes: async (org, fecha = new Date()) => {
      const filas = ok(await s('cazador_costos_ia').select('costo_usd').eq('org_id', org).gte('fecha', inicioDeMes(fecha)).limit(10000))
      return (filas || []).reduce((t, f) => t + Number(f.costo_usd || 0), 0)
    },
    // Cantidad de llamadas a la IA del mes, por operación (para los límites del plan)
    usoMes: async (org, fecha = new Date()) => {
      const filas = ok(await s('cazador_costos_ia').select('operacion').eq('org_id', org).gte('fecha', inicioDeMes(fecha)).limit(20000)) || []
      return filas.reduce((acc, f) => ({ ...acc, [f.operacion]: (acc[f.operacion] || 0) + 1 }), {})
    },
    registrarCostoIa: async fila => ok(await s('cazador_costos_ia').insert(fila).select('id').single()),
    evaluacionPorHash: async (org, hash) => ok(await s('cazador_evaluaciones_ia').select('id, resultado').eq('org_id', org).eq('input_hash', hash).maybeSingle()),
    guardarEvaluacion: async fila => ok(await s('cazador_evaluaciones_ia').upsert(fila, { onConflict: 'org_id,input_hash' }).select('id').single()),
  }
}
