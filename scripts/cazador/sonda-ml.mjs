// Sonda de solo lectura de la API de Mercado Libre (Fase 0b del Cazador).
// Muestra qué endpoints responden con un token de tu app y qué campos traen,
// sin imprimir datos de terceros. Guarda el detalle en docs/privado.local/.
//
//   ML_TOKEN=APP_USR-... node scripts/cazador/sonda-ml.mjs
//
// El token lo sacás de developers.mercadolibre.com.ar (tu app → token de prueba)
// o del navegador antes de migrar a la versión con tokens en el servidor.
import { mkdirSync, writeFileSync } from 'fs'

const TOKEN = process.env.ML_TOKEN
if (!TOKEN) {
  console.error('Falta ML_TOKEN. Ver el encabezado del script.')
  process.exit(1)
}
const API = 'https://api.mercadolibre.com'
const SITIOS = ['MLA', 'MLB', 'MLM', 'MLU', 'MLC', 'MCO']
const informe = { fecha: new Date().toISOString(), resultados: [] }
const espera = ms => new Promise(r => setTimeout(r, ms))

async function get(path) {
  await espera(400) // ~2 requests por segundo
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' } })
  const data = await res.json().catch(() => null)
  return { status: res.status, data }
}

const forma = d => (Array.isArray(d) ? `array(${d.length})${d[0] && typeof d[0] === 'object' ? ` de {${Object.keys(d[0]).slice(0, 8).join(', ')}}` : ''}` : d && typeof d === 'object' ? `{${Object.keys(d).slice(0, 12).join(', ')}}` : String(d))

async function probar(nombre, path, revisar) {
  const { status, data } = await get(path)
  const extra = status < 300 && revisar ? revisar(data) : {}
  informe.resultados.push({ nombre, path, status, forma: forma(data), ...extra })
  console.log(`${status}  ${nombre.padEnd(42)} ${status < 300 ? forma(data).slice(0, 70) : data?.message || data?.error || ''}${extra.nota ? `  → ${extra.nota}` : ''}`)
  return status < 300 ? data : null
}

const yo = await probar('Usuario del token', '/users/me', d => ({ nota: `sitio ${d.site_id}` }))

for (const s of SITIOS) await probar(`Tendencias ${s}`, `/trends/${s}`, d => ({ nota: `${d?.length ?? 0} palabras` }))
await probar('Tendencias MLB por categoría', '/trends/MLB/MLB1648')

let idsHighlights = []
for (const [s, cat] of [['MLA', 'MLA1648'], ['MLB', 'MLB1648'], ['MLM', 'MLM1648']]) {
  const d = await probar(`Más vendidos ${s} ${cat}`, `/highlights/${s}/category/${cat}`, x => ({
    nota: `${x?.content?.length ?? 0} posiciones; tipos ${[...new Set((x?.content || []).map(c => c.type))].join('/')}`,
  }))
  if (s === 'MLB') idsHighlights = d?.content || []
}

const producto = idsHighlights.find(c => c.type === 'PRODUCT')
if (producto) {
  await probar('Producto de catálogo (MLB)', `/products/${producto.id}`, d => ({ nota: `buy_box_winner: ${d?.buy_box_winner ? 'sí' : 'no'}` }))
  await probar('Ofertas de un producto (MLB)', `/products/${producto.id}/items`, d => ({ nota: `${d?.results?.length ?? 0} ofertas; campos ${Object.keys(d?.results?.[0] || {}).slice(0, 10).join(', ')}` }))
}

const busqueda = await probar('Buscador de catálogo MLA', `/products/search?status=active&site_id=MLA&q=${encodeURIComponent('monitor portatil 15.6')}&limit=3`, d => ({ nota: `${d?.results?.length ?? 0} resultados` }))
const prodMLA = busqueda?.results?.[0]?.id
let itemAjeno = null
if (prodMLA) {
  const ofertas = await probar('Competencia de un producto MLA', `/products/${prodMLA}/items`, d => ({ nota: `${d?.results?.length ?? 0} ofertas` }))
  itemAjeno = ofertas?.results?.[0]?.item_id
}
if (itemAjeno) {
  await probar('Ítem de un tercero (/items/bulk)', `/items/bulk?ids=${itemAjeno}`, d => {
    const b = d?.[0]?.body || {}
    return {
      nota: `sold_quantity: ${'sold_quantity' in b ? typeof b.sold_quantity : 'no viene'}; available_quantity: ${b.available_quantity ?? 'no viene'}; date_created: ${'date_created' in b ? 'sí' : 'no'}; seller_address.country: ${b.seller_address?.country?.id ?? 'no viene'}`,
      campos: Object.keys(b),
    }
  })
  await probar('Búsqueda abierta (esperado: cerrada)', `/sites/MLA/search?q=monitor&limit=1`)
}

await probar('Costos por vender (listing_prices)', '/sites/MLA/listing_prices?price=150000&category_id=MLA1648&listing_type_id=gold_special', d => ({ nota: forma(d).slice(0, 60) }))
if (yo?.id) await probar('Envío gratis (shipping_options/free)', `/users/${yo.id}/shipping_options/free?dimensions=30x20x10,1500&item_price=150000`)

mkdirSync('docs/privado.local', { recursive: true })
const archivo = `docs/privado.local/sonda-ml-${informe.fecha.slice(0, 10)}.json`
writeFileSync(archivo, JSON.stringify(informe, null, 2))
console.log(`\nDetalle guardado en ${archivo} (fuera de git)`)
