// Datos del Cazador desde el navegador: Supabase con RLS para lo editable y
// /api/cazador para lo que necesita servidor (ML, IA).
import { supabase } from '../supabase.js'
import { avanzarA } from './perfil.js'
import { conOrigen } from './origen.js'

let _org = null
supabase.auth.onAuthStateChange(evento => { if (evento === 'SIGNED_OUT') _org = null })

async function orgId() {
  if (_org) return _org
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Iniciá sesión')
  const { data } = await supabase.from('profiles').select('org_id').eq('id', user.id).single()
  _org = { orgId: data?.org_id, userId: user.id }
  return _org
}

const ok = ({ data, error }) => {
  if (error) throw new Error(error.message)
  return data
}

export async function apiCazador(accion, body, method = 'POST') {
  const { data } = await supabase.auth.getSession()
  const jwt = data?.session?.access_token
  if (!jwt) throw new Error('Iniciá sesión')
  const res = await fetch(`/api/cazador/${accion}`, {
    method,
    headers: { Authorization: `Bearer ${jwt}`, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(out.error || `Error ${res.status}`)
    err.code = out.code
    throw err
  }
  return out
}

// ── candidatos ──────────────────────────────────────────────────────────────
// Para las tarjetas del tablero: el margen, lo que falta y el motivo del radar salen del último análisis guardado
const CAMPOS_LISTA = 'id, titulo, etapa, estado, score_total, recomendacion, site_origen, url_origen, imagenes, categoria_mla, rol_cuenta, origen_ingreso, created_at, updated_at, '
  + 'margen:analisis->simulacion->margen->margenSPrecio, faltan:analisis->faltan, radar:analisis->radar->por_que, radar_origen:analisis->radar->>origen, radar_ml_no_validado:analisis->radar->mlNoValidado, busqueda:analisis->busqueda->>texto'

export async function listarCandidatos() {
  return ok(await supabase.from('cazador_candidatos').select(CAMPOS_LISTA).order('updated_at', { ascending: false }).limit(500)) || []
}

export async function cargarCandidato(id) {
  const [candidato, cotizaciones, observaciones, evaluaciones, decisiones] = await Promise.all([
    supabase.from('cazador_candidatos').select('*').eq('id', id).single().then(ok),
    supabase.from('cazador_cotizaciones').select('*').eq('candidato_id', id).order('created_at', { ascending: false }).then(ok),
    supabase.from('cazador_observaciones').select('*').eq('candidato_id', id).order('observado_at', { ascending: false }).limit(500).then(ok),
    supabase.from('cazador_evaluaciones_ia').select('*').eq('candidato_id', id).order('created_at', { ascending: false }).limit(5).then(ok),
    supabase.from('cazador_decisiones').select('*').eq('candidato_id', id).order('created_at', { ascending: false }).then(ok),
  ])
  return { candidato, cotizaciones: cotizaciones || [], observaciones: observaciones || [], evaluaciones: evaluaciones || [], decisiones: decisiones || [] }
}

export async function crearCandidato(fila) {
  const { orgId: org, userId } = await orgId()
  return ok(await supabase.from('cazador_candidatos').insert({ ...fila, org_id: org, created_by: userId }).select().single())
}

export async function actualizarCandidato(id, cambios) {
  return ok(await supabase.from('cazador_candidatos').update(cambios).eq('id', id).select().single())
}

// Mueve el candidato en el embudo al completar un paso (nunca lo hace retroceder)
export async function avanzarEtapa(candidato, etapa) {
  const nueva = avanzarA(candidato.etapa, etapa)
  return nueva ? actualizarCandidato(candidato.id, { etapa: nueva }) : null
}

export async function borrarCandidato(id) {
  ok(await supabase.from('cazador_candidatos').delete().eq('id', id))
}

// ── cotizaciones y observaciones manuales ───────────────────────────────────
export async function guardarCotizacion(fila) {
  const { orgId: org, userId } = await orgId()
  if (fila.id) {
    const { id, org_id, created_by, created_at, ...cambios } = fila
    return ok(await supabase.from('cazador_cotizaciones').update(cambios).eq('id', id).select().single())
  }
  return ok(await supabase.from('cazador_cotizaciones').insert({ ...fila, org_id: org, created_by: userId, fuente_dato: 'manual' }).select().single())
}

export async function agregarObservacion(fila) {
  const { orgId: org, userId } = await orgId()
  return ok(await supabase.from('cazador_observaciones').insert({ ...fila, org_id: org, created_by: userId }).select().single())
}

// ── decisiones ──────────────────────────────────────────────────────────────
const ESTADO_POR_DECISION = { traer: 'aprobado', testear: 'aprobado', en_espera: 'en_espera', descartar: 'descartado' }

export async function decidir({ candidato, decision, motivoCodigo, motivoTexto, cantidadPrueba, recomendacionIa, origen = 'app' }) {
  const { orgId: org, userId } = await orgId()
  const fila = ok(await supabase.from('cazador_decisiones').insert({
    org_id: org, candidato_id: candidato.id, decision, motivo_codigo: motivoCodigo || 'otro', motivo_texto: motivoTexto || null,
    cantidad_prueba: cantidadPrueba || null, score_al_decidir: candidato.score_total ?? null, recomendacion_ia: recomendacionIa ?? null,
    criterios: candidato.analisis?.puntaje?.criterios?.map(c => ({ clave: c.clave, valor: c.valor })) ?? null,
    origen, decidido_por: userId,
  }).select().single())
  await actualizarCandidato(candidato.id, { estado: ESTADO_POR_DECISION[decision], etapa: candidato.etapa === 'seguimiento' ? 'seguimiento' : 'decision' })
  return fila
}

// ── perfil, reglas y NCM (versionados) ──────────────────────────────────────
export async function cargarPerfil() {
  return ok(await supabase.from('cazador_perfil_vigente').select('*').maybeSingle())
}

export async function guardarPerfil({ contenido_md, supuestos }) {
  const { orgId: org, userId } = await orgId()
  const actual = await cargarPerfil()
  return ok(await supabase.from('cazador_perfil').insert({
    org_id: org, version: (actual?.version || 0) + 1, contenido_md, supuestos, creado_por: userId,
  }).select().single())
}

export async function cargarReglas() {
  return ok(await supabase.from('cazador_reglas_vigentes').select('*')) || []
}

export async function historialRegla(tipo, clave) {
  return ok(await supabase.from('cazador_reglas').select('*').eq('tipo', tipo).eq('clave', clave).order('version', { ascending: false })) || []
}

export async function guardarRegla({ tipo, clave, valor, modo = null, activo = true, motivoCambio }) {
  const { orgId: org, userId } = await orgId()
  const previas = await historialRegla(tipo, clave)
  return ok(await supabase.from('cazador_reglas').insert({
    org_id: org, tipo, clave, valor, modo, activo, version: (previas[0]?.version || 0) + 1,
    motivo_cambio: motivoCambio || null, cambiado_por: userId,
  }).select().single())
}

export async function cargarNcm() {
  return ok(await supabase.from('ncm_restricciones').select('*').order('ncm')) || []
}

export async function guardarNcm(fila) {
  const { orgId: org, userId } = await orgId()
  const datos = { ...fila, org_id: org, verificado_por: userId, actualizado_at: fila.actualizado_at || new Date().toISOString().slice(0, 10) }
  if (fila.id && fila.org_id) {
    const { id, created_at, ...cambios } = datos
    return ok(await supabase.from('ncm_restricciones').update(cambios).eq('id', id).select().single())
  }
  const { id, created_at, ...nueva } = datos
  return ok(await supabase.from('ncm_restricciones').upsert(nueva, { onConflict: 'org_id,ncm' }).select().single())
}

export async function gastoIa() {
  return apiCazador('estado-ia', null, 'GET')
}

// Guarda la foto del análisis (simulación versionada) y la resume en el candidato
export async function guardarSimulacion({ candidato, cotizacionId, analisis, unidades }) {
  const { orgId: org, userId } = await orgId()
  const s = analisis.simulacion
  const fila = ok(await supabase.from('cazador_simulaciones').insert({
    org_id: org, candidato_id: candidato.id, cotizacion_id: cotizacionId ?? null, unidades,
    modo: s.ok ? s.modo : null, inputs: analisis.supuestos, resultado: analisis,
    precio_venta_ars: analisis.precioVenta.valor, margen_s_precio: s.ok ? s.margen.margenSPrecio : null,
    margen_s_costo: s.ok ? s.margen.margenSCosto : null, estado_margen: s.ok ? s.margen.estado : null,
    ventas_base: analisis.ventasMes.base, capital_ars: s.ok ? s.capitalInmovilizadoARS : null,
    roi_lote_pct: s.ok ? s.roiLotePct : null, created_by: userId,
  }).select().single())
  const etapa = avanzarA(candidato.etapa, s.ok ? 'simulado' : analisis.costeo?.ok ? 'cotizado' : 'detectado')
  await actualizarCandidato(candidato.id, {
    analisis: conOrigen(analisis, candidato.analisis), score_total: analisis.puntaje.total, recomendacion: analisis.recomendacion,
    ...(etapa ? { etapa } : {}),
  })
  return fila
}

// Candidato aprobado → importación (módulo Importaciones) + producto en el catálogo.
// El costo que queda en el catálogo es el neto de créditos fiscales (criterio de la planilla).
export async function pasarAImportacion({ candidato, cotizacion, analisis }) {
  const { saveImportacion, addProducto } = await import('../db.js')
  const c = analisis.costeo
  if (!c?.ok) throw new Error('Primero completá la cotización para poder costear')
  const modo = c.recomendado
  const idProducto = Date.now()
  const importacionId = await saveImportacion(null, {
    nombre: `Cazador: ${candidato.titulo}`.slice(0, 80),
    fecha: new Date().toISOString().split('T')[0],
    status: 'cotizando',
    fleteMode: modo === 'courier' ? 'aereo' : 'maritimo',
    tc: String(analisis.supuestos.tc ?? ''),
    notas: `Creada desde el Cazador (candidato #${candidato.id})`,
  }, [{
    id: idProducto,
    nombre: candidato.titulo,
    unidades: String(c.unidades),
    fobUnit: String(c.fobUnit),
    pesoKg: String(c.embarque.pesoKg),
    di: String(c.inputs.di ?? ''),
    ncm: candidato.ncm || '',
    proveedor: cotizacion?.proveedor || '',
    linkAlibaba: cotizacion?.url || candidato.url_origen || '',
  }])
  const producto = await addProducto({
    nombre: candidato.titulo,
    costoUnitARS: c[modo].costoUnitNetoARS,
    costoUnitUSD: c[modo].costoUnitNetoUSD,
    costoSource: 'importacion',
    importacionId,
    importacionProductoId: idProducto,
    precioActual: analisis.precioVenta.valor ?? null,
  })
  await actualizarCandidato(candidato.id, { importacion_id: importacionId, producto_id: producto.id, etapa: 'seguimiento', estado: 'importado' })
  return { importacionId, productoId: producto.id }
}

// ── barridos y alertas ──────────────────────────────────────────────────────
export async function listarBarridos() {
  return ok(await supabase.from('cazador_barridos').select('*').order('created_at', { ascending: false })) || []
}

export async function guardarBarrido(fila) {
  const { orgId: org, userId } = await orgId()
  const { proximaEjecucion } = await import('./barridos.js')
  const datos = { ...fila, proximo_run_at: proximaEjecucion(fila)?.toISOString() ?? null }
  if (fila.id) {
    const { id, org_id, created_by, created_at, updated_at, ...cambios } = datos
    return ok(await supabase.from('cazador_barridos').update(cambios).eq('id', id).select().single())
  }
  return ok(await supabase.from('cazador_barridos').insert({ ...datos, org_id: org, created_by: userId }).select().single())
}

export async function borrarBarrido(id) {
  ok(await supabase.from('cazador_barridos').delete().eq('id', id))
}

export async function listarRuns() {
  return ok(await supabase.from('cazador_barrido_runs').select('*').order('created_at', { ascending: false }).limit(20)) || []
}

export async function listarAlertas() {
  return ok(await supabase.from('cazador_alertas').select('*').eq('estado', 'sin_leer').order('created_at', { ascending: false }).limit(20)) || []
}

export async function marcarAlerta(id, estado = 'leida') {
  ok(await supabase.from('cazador_alertas').update({ estado }).eq('id', id))
}

// ── fuentes web (scraper) ───────────────────────────────────────────────────
export async function listarFuentes() {
  return ok(await supabase.from('cazador_fuentes').select('*').order('created_at', { ascending: false })) || []
}

export async function guardarFuente(fila) {
  const { orgId: org, userId } = await orgId()
  const { id, org_id, created_by, created_at, ...datos } = fila
  const cambios = { ...datos, updated_at: new Date().toISOString() }
  if (id) return ok(await supabase.from('cazador_fuentes').update(cambios).eq('id', id).select().single())
  return ok(await supabase.from('cazador_fuentes').insert({ ...cambios, org_id: org, created_by: userId }).select().single())
}

export async function borrarFuente(id) {
  ok(await supabase.from('cazador_fuentes').delete().eq('id', id))
}

// Solo las fichas de fuentes que siguen cargadas: al borrar una fuente, lo que leyó deja de mostrarse
export async function listarHallazgos(limite = 30) {
  return ok(await supabase.from('cazador_hallazgos').select('id, fuente_id, url, titulo, precio, moneda, metodo, created_at')
    .not('fuente_id', 'is', null).order('created_at', { ascending: false }).limit(limite)) || []
}

// ── aprendizaje ─────────────────────────────────────────────────────────────
export async function listarSeguimiento() {
  return ok(await supabase.from('cazador_seguimiento').select('*, candidato:cazador_candidatos(titulo)').order('mes', { ascending: false }).limit(500)) || []
}

export async function listarDecisiones() {
  return ok(await supabase.from('cazador_decisiones').select('candidato_id, decision, motivo_codigo, criterios, created_at').order('created_at', { ascending: false }).limit(2000)) || []
}

export async function listarCandidatosResumen() {
  return ok(await supabase.from('cazador_candidatos').select('id, titulo, domain_id, rol_cuenta, familia_id, site_origen, origen_ingreso, analisis').limit(2000)) || []
}
