import { supabase } from './supabase.js'

// ─── Context cache (evita re-fetching org_id en cada operación) ───────────────
let _ctx = null

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') _ctx = null
})

async function getCtx() {
  if (_ctx) return _ctx
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase
    .from('profiles')
    .select('org_id, role')
    .eq('id', user.id)
    .single()
  _ctx = { userId: user.id, orgId: profile?.org_id, role: profile?.role }
  return _ctx
}

export function clearCtxCache() { _ctx = null }

// ─── Simulaciones ─────────────────────────────────────────────────────────────
export async function loadSimulaciones() {
  const { data, error } = await supabase
    .from('simulaciones')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) { console.error(error); return [] }
  return (data || []).map(row => ({
    id: row.id,
    nombre: row.nombre,
    notas: row.notas || '',
    fecha: row.created_at,
    inputs: row.inputs,
    ganador: row.ganador,
    aereo: row.aereo,
    maritimo: row.maritimo,
  }))
}

export async function saveSimulacion(inputs, results, titulo, notas) {
  const ctx = await getCtx()
  if (!ctx) throw new Error('No autenticado')
  const ganador = results.aereo.totalUSD <= results.maritimo.totalUSD ? 'aereo' : 'maritimo'
  const { data, error } = await supabase
    .from('simulaciones')
    .insert({
      org_id: ctx.orgId,
      user_id: ctx.userId,
      nombre: (titulo || inputs.producto || 'Sin nombre').trim(),
      notas: notas || '',
      ganador,
      inputs,
      aereo: {
        totalUSD: results.aereo.totalUSD,
        totalARS: results.aereo.totalARS,
        costoUnitUSD: results.aereo.costoUnitUSD,
        costoUnitARS: results.aereo.costoUnitARS,
      },
      maritimo: {
        totalUSD: results.maritimo.totalUSD,
        totalARS: results.maritimo.totalARS,
        costoUnitUSD: results.maritimo.costoUnitUSD,
        costoUnitARS: results.maritimo.costoUnitARS,
      },
    })
    .select()
    .single()
  if (error) throw error
  return { ...data, fecha: data.created_at }
}

export async function deleteSimulacion(id) {
  const { error } = await supabase.from('simulaciones').delete().eq('id', id)
  if (error) throw error
}

export async function clearSimulaciones() {
  const ctx = await getCtx()
  if (!ctx) return
  const { error } = await supabase.from('simulaciones').delete().eq('org_id', ctx.orgId)
  if (error) throw error
}

// ─── Productos ────────────────────────────────────────────────────────────────
export async function loadProductos() {
  const { data, error } = await supabase
    .from('productos')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) { console.error(error); return [] }
  return (data || []).map(rowToProducto)
}

function rowToProducto(row) {
  return {
    id: row.id,
    nombre: row.nombre,
    sku: row.sku || '',
    mlPct: row.ml_pct,
    adsPct: row.ads_pct,
    ivaPct: row.iva_pct,
    iibbPct: row.iibb_pct,
    otrosPct: row.otros_pct,
    precioActual: row.precio_actual,
    costoUnitARS: row.costo_unit_ars,
    costoUnitUSD: row.costo_unit_usd,
    costoSource: row.costo_source,
    simulacionId: row.simulacion_id,
    importacionId: row.importacion_id,
    importacionProductoId: row.importacion_producto_id,
    mlItemId: row.ml_item_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function addProducto(data) {
  const ctx = await getCtx()
  if (!ctx) throw new Error('No autenticado')
  const { data: row, error } = await supabase
    .from('productos')
    .insert({
      org_id: ctx.orgId,
      user_id: ctx.userId,
      nombre: data.nombre,
      sku: data.sku || '',
      ml_pct: data.mlPct ?? 25,
      ads_pct: data.adsPct ?? 12,
      iva_pct: data.ivaPct ?? 14,
      iibb_pct: data.iibbPct ?? 0,
      otros_pct: data.otrosPct ?? 0,
      precio_actual: data.precioActual ?? null,
      costo_unit_ars: data.costoUnitARS ?? null,
      costo_unit_usd: data.costoUnitUSD ?? null,
      costo_source: data.costoSource ?? 'manual',
      simulacion_id: data.simulacionId ?? null,
      importacion_id: data.importacionId ?? null,
      importacion_producto_id: data.importacionProductoId ?? null,
      ml_item_id: data.mlItemId ?? null,
    })
    .select()
    .single()
  if (error) throw error
  return rowToProducto(row)
}

export async function updateProducto(id, changes) {
  const payload = { updated_at: new Date().toISOString() }
  const map = {
    nombre: 'nombre', sku: 'sku',
    mlPct: 'ml_pct', adsPct: 'ads_pct', ivaPct: 'iva_pct',
    iibbPct: 'iibb_pct', otrosPct: 'otros_pct',
    precioActual: 'precio_actual',
    costoUnitARS: 'costo_unit_ars', costoUnitUSD: 'costo_unit_usd',
    costoSource: 'costo_source',
    simulacionId: 'simulacion_id',
    importacionId: 'importacion_id',
    importacionProductoId: 'importacion_producto_id',
    mlItemId: 'ml_item_id',
  }
  for (const [k, col] of Object.entries(map)) {
    if (changes[k] !== undefined) payload[col] = changes[k]
  }
  const { error } = await supabase.from('productos').update(payload).eq('id', id)
  if (error) throw error
}

export async function deleteProducto(id) {
  const { error } = await supabase.from('productos').delete().eq('id', id)
  if (error) throw error
}

// ─── Importaciones ────────────────────────────────────────────────────────────
export async function loadImportaciones() {
  const { data, error } = await supabase
    .from('importaciones')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) { console.error(error); return [] }
  return (data || []).map(row => ({
    id: row.id,
    form: row.form,
    productos: row.productos || [],
  }))
}

export async function saveImportacion(existingId, form, productos) {
  if (existingId) {
    const { error } = await supabase
      .from('importaciones')
      .update({ form, productos, updated_at: new Date().toISOString() })
      .eq('id', existingId)
    if (error) throw error
    return existingId
  }
  const ctx = await getCtx()
  if (!ctx) throw new Error('No autenticado')
  const { data, error } = await supabase
    .from('importaciones')
    .insert({ org_id: ctx.orgId, user_id: ctx.userId, form, productos })
    .select('id')
    .single()
  if (error) throw error
  return data.id
}

export async function deleteImportacion(id) {
  const { error } = await supabase.from('importaciones').delete().eq('id', id)
  if (error) throw error
}

// ─── Documentos de importación (Storage) ──────────────────────────────────────
const DOCS_BUCKET = 'importacion-docs'

export const DOC_KINDS = [
  { id: 'factura',      label: 'Factura comercial' },
  { id: 'packing_list', label: 'Packing list' },
  { id: 'bl',           label: 'BL / Conocimiento' },
  { id: 'despacho',     label: 'Despacho aduanero' },
  { id: 'certificado',  label: 'Certificado' },
  { id: 'otro',         label: 'Otro' },
]

export async function loadImportacionDocs(importacionId) {
  const { data, error } = await supabase
    .from('importacion_docs')
    .select('*')
    .eq('importacion_id', importacionId)
    .order('created_at', { ascending: false })
  if (error) { console.error('loadImportacionDocs:', error); return [] }
  return data || []
}

export async function uploadImportacionDoc(importacionId, file, { kind = 'otro', notas = '' } = {}) {
  const ctx = await getCtx()
  if (!ctx) throw new Error('No autenticado')
  const ext = file.name.includes('.') ? file.name.split('.').pop() : 'bin'
  const rand = (crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const path = `${ctx.orgId}/${importacionId}/${rand}.${ext}`

  const { error: upErr } = await supabase.storage
    .from(DOCS_BUCKET)
    .upload(path, file, { contentType: file.type || undefined, upsert: false })
  if (upErr) throw upErr

  const { data, error } = await supabase
    .from('importacion_docs')
    .insert({
      org_id: ctx.orgId,
      importacion_id: importacionId,
      kind,
      storage_path: path,
      file_name: file.name,
      mime_type: file.type || null,
      size_bytes: file.size ?? null,
      notas: notas || null,
      uploaded_by: ctx.userId,
    })
    .select()
    .single()
  if (error) {
    // rollback del objeto subido si falla la metadata
    await supabase.storage.from(DOCS_BUCKET).remove([path])
    throw error
  }
  return data
}

export async function getImportacionDocUrl(storagePath, { expiresIn = 3600 } = {}) {
  const { data, error } = await supabase.storage
    .from(DOCS_BUCKET)
    .createSignedUrl(storagePath, expiresIn)
  if (error) throw error
  return data.signedUrl
}

export async function deleteImportacionDoc(doc) {
  await supabase.storage.from(DOCS_BUCKET).remove([doc.storage_path])
  const { error } = await supabase.from('importacion_docs').delete().eq('id', doc.id)
  if (error) throw error
}

// ─── Stats ────────────────────────────────────────────────────────────────────
export async function getStats() {
  const [sims, prods, imps] = await Promise.all([
    supabase.from('simulaciones').select('id', { count: 'exact', head: true }),
    supabase.from('productos').select('id', { count: 'exact', head: true }),
    supabase.from('importaciones').select('id', { count: 'exact', head: true }),
  ])
  return {
    simulaciones: sims.count ?? 0,
    productos: prods.count ?? 0,
    importaciones: imps.count ?? 0,
  }
}

// ─── Export / Import ──────────────────────────────────────────────────────────
export async function exportarTodo() {
  const [sims, prods, imps] = await Promise.all([
    loadSimulaciones(),
    loadProductos(),
    loadImportaciones(),
  ])
  const blob = new Blob([JSON.stringify({ simulaciones: sims, productos: prods, importaciones: imps }, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `suki_backup_${new Date().toISOString().split('T')[0]}.json`
  a.click()
  URL.revokeObjectURL(url)
}

export async function exportarCSVContador() {
  const prods = await loadProductos()
  const date = new Date().toISOString().split('T')[0]

  const escape = (v) => {
    const s = v == null ? '' : String(v)
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s
  }

  const rows = [
    ['Producto', 'MLItemId', 'Costo unitario ARS', 'Comisión ML %', 'Stock', 'Precio ML ARS', 'Margen %'],
    ...prods.map(p => [
      p.nombre,
      p.mlItemId || '',
      p.costoUnitARS != null ? p.costoUnitARS : '',
      p.mlPct != null ? p.mlPct : '',
      p.stock != null ? p.stock : '',
      p.precioML != null ? p.precioML : '',
      (p.costoUnitARS && p.precioML)
        ? Math.round(((p.precioML - p.costoUnitARS) / p.precioML) * 100)
        : '',
    ]),
  ]

  const csv = rows.map(r => r.map(escape).join(',')).join('\n')
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `suki_productos_${date}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export async function importarTodo(file) {
  const text = await file.text()
  const backup = JSON.parse(text)
  const ctx = await getCtx()
  if (!ctx) throw new Error('No autenticado')

  if (backup.simulaciones?.length) {
    const rows = backup.simulaciones.map(s => ({
      org_id: ctx.orgId, user_id: ctx.userId,
      nombre: s.nombre, notas: s.notas || '',
      ganador: s.ganador, inputs: s.inputs,
      aereo: s.aereo, maritimo: s.maritimo,
    }))
    const { error } = await supabase.from('simulaciones').insert(rows)
    if (error) throw error
  }
  if (backup.importaciones?.length) {
    const rows = backup.importaciones.map(i => ({
      org_id: ctx.orgId, user_id: ctx.userId,
      form: i.form, productos: i.productos,
    }))
    const { error } = await supabase.from('importaciones').insert(rows)
    if (error) throw error
  }
  if (backup.productos?.length) {
    const rows = backup.productos.map(p => ({
      org_id: ctx.orgId, user_id: ctx.userId,
      nombre: p.nombre, sku: p.sku || '',
      ml_pct: p.mlPct ?? 25, ads_pct: p.adsPct ?? 12,
      iva_pct: p.ivaPct ?? 14, iibb_pct: p.iibbPct ?? 0, otros_pct: p.otrosPct ?? 0,
      precio_actual: p.precioActual ?? null,
      costo_unit_ars: p.costoUnitARS ?? null, costo_unit_usd: p.costoUnitUSD ?? null,
      costo_source: p.costoSource ?? 'manual',
    }))
    const { error } = await supabase.from('productos').insert(rows)
    if (error) throw error
  }
}

// ─── Margin snapshots / Alerts ────────────────────────────────────────────────
// Snapshot all products of the current org (idempotent for today).
export async function snapshotOrgNow() {
  const ctx = await getCtx()
  if (!ctx) return 0
  const { data, error } = await supabase.rpc('snapshot_org_margins', { p_org_id: ctx.orgId })
  if (error) { console.error('snapshot_org_margins:', error); return 0 }
  return data || 0
}

export async function loadMarginSnapshots({ days = 90, productoId = null } = {}) {
  const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
  let q = supabase
    .from('margin_snapshots')
    .select('id, producto_id, captured_date, captured_at, precio_ars, costo_unit_ars, ml_pct, ads_pct, iva_pct, iibb_pct, otros_pct, margen_ars, margen_pct, source')
    .gte('captured_date', from)
    .order('captured_date', { ascending: true })
  if (productoId) q = q.eq('producto_id', productoId)
  const { data, error } = await q
  if (error) { console.error('loadMarginSnapshots:', error); return [] }
  return data || []
}

export async function loadAlertRules() {
  const { data, error } = await supabase
    .from('alert_rules')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) { console.error(error); return [] }
  return data || []
}

export async function saveAlertRule(rule) {
  const ctx = await getCtx()
  if (!ctx) throw new Error('No autenticado')
  const payload = {
    org_id: ctx.orgId,
    type: rule.type,
    scope: rule.scope || 'org',
    threshold: rule.threshold,
    window_days: rule.windowDays ?? 1,
    enabled: rule.enabled ?? true,
    channels: rule.channels || ['inapp'],
    created_by: ctx.userId,
    updated_at: new Date().toISOString(),
  }
  if (rule.id) {
    const { error } = await supabase.from('alert_rules').update(payload).eq('id', rule.id)
    if (error) throw error
    return rule.id
  }
  const { data, error } = await supabase.from('alert_rules').insert(payload).select('id').single()
  if (error) throw error
  return data.id
}

export async function deleteAlertRule(id) {
  const { error } = await supabase.from('alert_rules').delete().eq('id', id)
  if (error) throw error
}

export async function loadAlertEvents({ status = null, limit = 50 } = {}) {
  let q = supabase
    .from('alert_events')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (status) q = q.eq('status', status)
  const { data, error } = await q
  if (error) { console.error(error); return [] }
  return data || []
}

export async function markAlertEvent(id, status) {
  const payload = { status }
  if (status === 'read') payload.read_at = new Date().toISOString()
  const { error } = await supabase.from('alert_events').update(payload).eq('id', id)
  if (error) throw error
}

export async function insertAlertEvents(events) {
  if (!events?.length) return 0
  const ctx = await getCtx()
  if (!ctx) throw new Error('No autenticado')
  const payload = events.map(e => ({
    org_id: ctx.orgId,
    rule_id: e.ruleId ?? null,
    producto_id: e.productoId ?? null,
    type: e.type,
    severity: e.severity || 'info',
    title: e.title,
    body: e.body || null,
    payload: e.payload || {},
  }))
  const { error, count } = await supabase
    .from('alert_events')
    .insert(payload, { count: 'exact' })
  if (error) throw error
  return count ?? payload.length
}

export async function markAllAlertEventsRead() {
  const ctx = await getCtx()
  if (!ctx) return 0
  const { error, count } = await supabase
    .from('alert_events')
    .update({ status: 'read', read_at: new Date().toISOString() }, { count: 'exact' })
    .eq('org_id', ctx.orgId)
    .eq('status', 'unread')
  if (error) throw error
  return count ?? 0
}

// ─── Team management (admin only) ─────────────────────────────────────────────
export async function loadOrgMembers() {
  const ctx = await getCtx()
  if (!ctx) return []
  const { data, error } = await supabase
    .from('profiles')
    .select('id, nombre, role, status, plan, created_at')
    .eq('org_id', ctx.orgId)
    .order('created_at', { ascending: true })
  if (error) { console.error(error); return [] }
  return data || []
}

export async function setMemberStatus(memberId, status) {
  const { error } = await supabase
    .from('profiles')
    .update({ status })
    .eq('id', memberId)
  if (error) throw error
}

export async function removeMember(memberId) {
  const { error } = await supabase
    .from('profiles')
    .delete()
    .eq('id', memberId)
  if (error) throw error
}
