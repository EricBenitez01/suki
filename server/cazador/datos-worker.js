// Datos del worker de barridos. Corre sin usuario (cron), con la service role:
// cada consulta filtra por el org_id del trabajo que se está procesando.
import { HttpError } from '../http.js'

const ok = ({ data, error }) => {
  if (error) throw new HttpError(500, error.message)
  return data
}

export function datosWorker(db) {
  const t = n => db.from(n)
  return {
    barridosVencidos: async ahoraIso => ok(await t('cazador_barridos').select('*')
      .eq('activo', true).neq('frecuencia', 'manual').lte('proximo_run_at', ahoraIso).limit(20)) || [],
    actualizarBarrido: async (id, cambios) => ok(await t('cazador_barridos').update(cambios).eq('id', id)),
    crearRun: async (orgId, fila) => ok(await t('cazador_barrido_runs').insert({ ...fila, org_id: orgId }).select().single()),
    run: async id => ok(await t('cazador_barrido_runs').select('*').eq('id', id).single()),
    actualizarRun: async (id, cambios) => ok(await t('cazador_barrido_runs').update(cambios).eq('id', id)),
    // Contadores de la corrida (nuevos, descartados, repetidos) sin pisar otras instancias
    sumarRun: async (id, sumas) => {
      const run = ok(await t('cazador_barrido_runs').select('nuevos, descartados, requests').eq('id', id).single())
      const cambios = {}
      if (sumas.nuevos) cambios.nuevos = run.nuevos + sumas.nuevos
      if (sumas.descartados) cambios.descartados = run.descartados + sumas.descartados
      if (sumas.repetidos) cambios.requests = { ...(run.requests || {}), repetidos: (run.requests?.repetidos || 0) + sumas.repetidos }
      ok(await t('cazador_barrido_runs').update(cambios).eq('id', id))
    },
    encolar: async (orgId, runId, jobs, ahoraMs) => jobs.length
      ? ok(await t('cazador_jobs').insert(jobs.map(j => ({
        org_id: orgId, run_id: runId, tipo: j.tipo, payload: j.payload || {},
        run_after: new Date(ahoraMs + (j.demoraMs || 0)).toISOString(),
      }))))
      : null,
    tomarJobs: async n => ok(await db.rpc('cazador_tomar_jobs', { p_limite: n })) || [],
    completar: async id => ok(await t('cazador_jobs').update({ estado: 'ok', locked_at: null }).eq('id', id)),
    reprogramar: async (id, cuandoMs, { error = null, devolverIntento = false } = {}) => {
      const cambios = { estado: 'pendiente', locked_at: null, run_after: new Date(cuandoMs).toISOString(), ...(error && { last_error: error }) }
      if (devolverIntento) {
        const job = ok(await t('cazador_jobs').select('intentos').eq('id', id).single())
        cambios.intentos = Math.max((job?.intentos || 1) - 1, 0)
      }
      ok(await t('cazador_jobs').update(cambios).eq('id', id))
    },
    fallar: async (job, mensaje) => {
      ok(await t('cazador_jobs').update({ estado: 'error', locked_at: null, last_error: mensaje }).eq('id', job.id))
      const run = ok(await t('cazador_barrido_runs').select('errores').eq('id', job.run_id).single())
      const errores = [...(run?.errores || []), { tipo: job.tipo, payload: job.payload, error: mensaje }].slice(-50)
      ok(await t('cazador_barrido_runs').update({ errores }).eq('id', job.run_id))
    },
    jobsPendientes: async (runId, excluirId) => {
      const { count, error } = await t('cazador_jobs').select('id', { count: 'exact', head: true })
        .eq('run_id', runId).in('estado', ['pendiente', 'corriendo']).neq('id', excluirId)
      if (error) throw new HttpError(500, error.message)
      return count || 0
    },
    contarJobs: async (runId, tipo) => {
      const { count, error } = await t('cazador_jobs').select('id', { count: 'exact', head: true }).eq('run_id', runId).eq('tipo', tipo)
      if (error) throw new HttpError(500, error.message)
      return count || 0
    },
    consumirCupo: async (clave, capacidad, porSegundo) => ok(await db.rpc('cazador_consumir_cupo', { p_clave: clave, p_capacidad: capacidad, p_por_segundo: porSegundo })),
    candidatoPorRef: async (orgId, ref) => ok(await t('cazador_candidatos').select('id').eq('org_id', orgId).eq('ref_origen', ref).maybeSingle()),
    // Devuelve null si otra instancia ya lo creó (índice único por ref de origen)
    crearCandidato: async (orgId, fila) => {
      const { data, error } = await t('cazador_candidatos').insert({ ...fila, org_id: orgId }).select('id').single()
      if (error?.code === '23505') return null
      return ok({ data, error })
    },
    agregarObservaciones: async (orgId, filas) => filas.length ? ok(await t('cazador_observaciones').insert(filas.map(f => ({ ...f, org_id: orgId })))) : null,
    perfil: async orgId => ok(await t('cazador_perfil').select('*').eq('org_id', orgId).order('version', { ascending: false }).limit(1).maybeSingle()),
    reglas: async orgId => ok(await t('cazador_reglas_vigentes').select('*').eq('org_id', orgId)) || [],
    crearAlerta: async (orgId, fila) => ok(await t('cazador_alertas').insert({ ...fila, org_id: orgId })),
    // ── scraper ──
    fuentesActivas: async orgId => ok(await t('cazador_fuentes').select('id').eq('org_id', orgId).eq('activo', true).eq('acepto_terminos', true)) || [],
    fuente: async (orgId, id) => ok(await t('cazador_fuentes').select('*').eq('org_id', orgId).eq('id', id).maybeSingle()),
    contarPaginas: async (runId, fuenteId) => {
      const { count, error } = await t('cazador_jobs').select('id', { count: 'exact', head: true })
        .eq('run_id', runId).eq('tipo', 'pagina').eq('payload->>fuente_id', String(fuenteId))
      if (error) throw new HttpError(500, error.message)
      return count || 0
    },
    jobsPendientesDeTipo: async (runId, tipos) => {
      const { count, error } = await t('cazador_jobs').select('id', { count: 'exact', head: true })
        .eq('run_id', runId).in('tipo', tipos).in('estado', ['pendiente', 'corriendo'])
      if (error) throw new HttpError(500, error.message)
      return count || 0
    },
    receta: async (orgId, plantilla) => ok(await t('cazador_recetas').select('*').eq('org_id', orgId).eq('plantilla', plantilla).maybeSingle()),
    actualizarReceta: async (id, cambios) => ok(await t('cazador_recetas').update({ ...cambios, updated_at: new Date().toISOString() }).eq('id', id)),
    guardarReceta: async (orgId, fila) => ok(await t('cazador_recetas')
      .upsert({ ...fila, org_id: orgId, updated_at: new Date().toISOString() }, { onConflict: 'org_id,plantilla' })),
    hallazgoPorHash: async (orgId, hash) => ok(await t('cazador_hallazgos').select('id').eq('org_id', orgId).eq('url_hash', hash).maybeSingle()),
    // De una lista de hashes, los que ya se leyeron alguna vez (para no gastar el tope de páginas en ellos)
    hashesConocidos: async (orgId, hashes) => hashes.length
      ? new Set((ok(await t('cazador_hallazgos').select('url_hash').eq('org_id', orgId).in('url_hash', hashes)) || []).map(h => h.url_hash))
      : new Set(),
    // Devuelve null si la misma URL ya estaba (índice único por org y URL)
    guardarHallazgo: async (orgId, fila) => {
      const { data, error } = await t('cazador_hallazgos').insert({ ...fila, org_id: orgId }).select('id').single()
      if (error?.code === '23505') return null
      return ok({ data, error })
    },
    hallazgosSinRefinar: async (orgId, runId, n) => ok(await t('cazador_hallazgos').select('id, titulo, marca, precio, moneda, url')
      .eq('org_id', orgId).eq('run_id', runId).eq('refinado', false).order('id').limit(n)) || [],
    marcarRefinados: async (orgId, ids) => ids.length ? ok(await t('cazador_hallazgos').update({ refinado: true }).eq('org_id', orgId).in('id', ids)) : null,
    // El plan está en cada perfil y es el mismo para toda la org
    planDeOrg: async orgId => ok(await t('profiles').select('plan').eq('org_id', orgId).limit(1).maybeSingle())?.plan || 'starter',
  }
}
