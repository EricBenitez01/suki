// Enriquecimiento de candidatos con la API oficial de ML (vía el cliente del servidor).
// Todo lo que devuelve son observaciones con fecha y fuente; nada se pisa.

const atributo = (item, id) => item?.attributes?.find(a => a.id === id)?.value_name ?? null

function mesesDesde(fecha, ahora = Date.now()) {
  const t = Date.parse(fecha)
  return Number.isFinite(t) ? Math.max((ahora - t) / (30.44 * 24 * 3600 * 1000), 0.25) : null
}

export function precioEfectivo(item) {
  return item?.sale_price?.amount ?? item?.price ?? null
}

async function getOk(meli, orgId, path) {
  const { status, data } = await meli.request(orgId, 'GET', path)
  if (status >= 400) {
    const err = new Error(`ML ${status} en ${path.split('?')[0]}`)
    err.status = status
    throw err
  }
  return data
}

export async function itemsBulk(meli, orgId, ids) {
  const out = []
  for (let i = 0; i < ids.length; i += 20) {
    const data = await getOk(meli, orgId, `/items/bulk?ids=${ids.slice(i, i + 20).join(',')}`)
    for (const e of data || []) if ((e.status_code ?? e.code) === 200 && e.body) out.push(e.body)
  }
  return out
}

// Ficha de una publicación de cualquier país
export function fichaDeItem(item) {
  return {
    titulo: item.title,
    marca: atributo(item, 'BRAND'),
    imagenes: (item.pictures || []).slice(0, 6).map(p => p.secure_url || p.url).filter(Boolean),
    atributos: Object.fromEntries((item.attributes || []).filter(a => a.value_name).slice(0, 40).map(a => [a.id, a.value_name])),
    ref_origen: item.id,
    site_origen: item.site_id || item.id?.slice(0, 3),
    domain_id: item.domain_id || null,
  }
}

export function observacionesDeItemOrigen(item, ahora = Date.now()) {
  const obs = [{
    fuente: 'ml_items', tipo: 'precio_origen', site_id: item.site_id, ref_externa: item.id,
    precio: precioEfectivo(item), moneda: item.currency_id, metricas: { titulo: item.title },
  }]
  if (item.sold_quantity > 0) {
    obs.push({
      fuente: 'ml_items', tipo: 'acumulado', site_id: item.site_id, ref_externa: item.id,
      valor: item.sold_quantity, antiguedad_meses: mesesDesde(item.date_created, ahora), confianza: 'baja',
    })
  }
  return obs
}

// Publicación de MLA → comparable
export function comparableDeItem(item, fuente = 'ml_items') {
  const pais = item.seller_address?.country?.id
  return {
    fuente, tipo: 'comparable', site_id: 'MLA', ref_externa: item.id,
    precio: precioEfectivo(item), moneda: item.currency_id, valor: item.sold_quantity ?? null,
    antiguedad_meses: mesesDesde(item.date_created),
    metricas: {
      titulo: item.title,
      marca: atributo(item, 'BRAND'),
      full: item.shipping?.logistic_type === 'fulfillment',
      internacional: pais ? pais !== 'AR' : null,
      vendedor: item.seller_id ?? null,
    },
  }
}

// Demanda del mercado: suma de lo vendido por las comparables (acumulado, confianza baja)
export function demandaAgregada(comparables) {
  const conVentas = comparables.filter(c => c.valor > 0)
  if (!conVentas.length) return null
  const total = conVentas.reduce((s, c) => s + c.valor, 0)
  const edades = conVentas.map(c => c.antiguedad_meses).filter(e => e > 0)
  return {
    fuente: 'ml_items', tipo: 'acumulado', site_id: 'MLA', valor: total,
    antiguedad_meses: edades.length ? edades.reduce((s, e) => s + e, 0) / edades.length : null,
    confianza: 'baja', metricas: { publicaciones: conVentas.length },
  }
}

export async function categoriaPara(meli, orgId, titulo, site = 'MLA') {
  const data = await getOk(meli, orgId, `/sites/${site}/domain_discovery/search?q=${encodeURIComponent(titulo)}&limit=1`)
  const d = Array.isArray(data) ? data[0] : null
  return d ? { domain_id: d.domain_id, categoria_mla: d.category_id, categoria_nombre: d.category_name } : null
}

// El dominio se llama igual entre países: MLB-COMPUTER_MONITORS → MLA-COMPUTER_MONITORS
export function dominioEnMLA(domainId) {
  return domainId ? domainId.replace(/^[A-Z]{3}-/, 'MLA-') : null
}

export async function catalogoEquivalente(meli, orgId, titulo, domainId) {
  const q = `/products/search?status=active&site_id=MLA&q=${encodeURIComponent(titulo)}${domainId ? `&domain_id=${domainId}` : ''}&limit=5`
  const data = await getOk(meli, orgId, q)
  return (data?.results || []).map(p => ({ id: p.id, nombre: p.name, domain_id: p.domain_id }))
}

export async function competenciaDeProducto(meli, orgId, productId) {
  const data = await getOk(meli, orgId, `/products/${productId}/items`)
  const ids = (data?.results || []).map(r => r.item_id).filter(Boolean).slice(0, 40)
  if (!ids.length) return []
  return (await itemsBulk(meli, orgId, ids)).map(i => comparableDeItem(i, 'ml_competencia'))
}
