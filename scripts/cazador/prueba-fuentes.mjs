// Prueba de concepto del scraper: corre un barrido "solo fuentes web" de una org con el
// worker real (misma cola, misma base), sin Mercado Libre, sin radar y sin evaluación.
// La IA solo usa Claude Haiku 4.5 (recetas y refinado) y la corrida se corta si el gasto
// de esta prueba supera el tope.
//
//   node --env-file=.env.local --env-file=.env.server.local scripts/cazador/prueba-fuentes.mjs <org_id> [tope_usd] [--run=<id>]
//
// Con --run procesa una corrida ya encolada (por ejemplo con "Leer solo las fuentes web" desde la app,
// que en local no tiene cron que la procese) en vez de empezar una nueva.
import Anthropic from '@anthropic-ai/sdk'
import { clienteServicio } from '../../server/supabase.js'
import { crearMeli, repoConexiones } from '../../server/meli.js'
import { datosIA } from '../../server/cazador/datos.js'
import { crearIA } from '../../server/cazador/ia.js'
import { crearWorker } from '../../server/cazador/barrido.js'
import { datosWorker } from '../../server/cazador/datos-worker.js'
import { crearDescargador } from '../../server/cazador/scraper/descarga.js'

const args = process.argv.slice(2)
const runArg = Number(args.find(a => a.startsWith('--run='))?.slice(6)) || null
const [orgId, topeArg] = args.filter(a => !a.startsWith('--'))
if (!/^[0-9a-f-]{36}$/.test(orgId || '')) { console.error('Uso: prueba-fuentes.mjs <org_id> [tope_usd]'); process.exit(1) }
const TOPE_USD = Number(topeArg) || 0.1
const MAX_MINUTOS = 15

const db = clienteServicio()
const datosCostos = datosIA(db)
let gastoPrueba = 0
// Registra el costo como siempre y además lo suma para el tope de esta prueba
const datosConTope = { ...datosCostos, registrarCostoIa: async fila => { gastoPrueba += Number(fila.costo_usd) || 0; return datosCostos.registrarCostoIa(fila) } }
const iaReal = crearIA({ cliente: new Anthropic(), datos: datosConTope })
const conTope = fn => async (...a) => {
  if (gastoPrueba >= TOPE_USD) throw Object.assign(new Error(`Tope de la prueba alcanzado (US$${TOPE_USD})`), { status: 403 })
  return fn(...a)
}
// Solo los dos usos de Haiku del scraper: sin radar (Sonnet + búsqueda) ni evaluación (Opus)
const ia = { generarReceta: conTope(iaReal.generarReceta), refinarHallazgos: conTope(iaReal.refinarHallazgos) }

const worker = crearWorker({ datos: datosWorker(db), meli: crearMeli({ repo: repoConexiones(db) }), ia, web: crearDescargador() })
const perfil = (await db.from('cazador_perfil').select('supuestos').eq('org_id', orgId).order('version', { ascending: false }).limit(1).maybeSingle()).data
const categorias = perfil?.supuestos?.categorias?.length ? perfil.supuestos.categorias : ['MLA1648']
let run
if (runArg) {
  run = (await db.from('cazador_barrido_runs').select('id, org_id, parametros').eq('id', runArg).single()).data
  if (run?.org_id !== orgId) { console.error(`La corrida ${runArg} no es de esa org`); process.exit(1) }
  if (run.parametros?.sites?.length || run.parametros?.radar) { console.error('Esta prueba solo procesa corridas de fuentes web (sin ML ni radar)'); process.exit(1) }
} else {
  run = await worker.iniciarRun({ orgId, categorias, soloFuentes: true, modo: 'manual' })
}
console.log(`Corrida ${run.id} · fuentes ${run.parametros.fuentes.join(', ')} · categorías ${(run.parametros.categorias || categorias).join(', ')}`)

const pendientes = async () => {
  const { count } = await db.from('cazador_jobs').select('id', { count: 'exact', head: true }).eq('run_id', run.id).in('estado', ['pendiente', 'corriendo'])
  return count || 0
}
const inicio = Date.now()
while (Date.now() - inicio < MAX_MINUTOS * 60_000) {
  const r = await worker.tick()
  const p = await pendientes()
  console.log(`${new Date().toLocaleTimeString('es-AR')} · procesados ${r.procesados} ${JSON.stringify(r.estados)} · pendientes ${p} · IA US$${gastoPrueba.toFixed(4)}`)
  if (!p) break
  await new Promise(res => setTimeout(res, 15_000))
}

const [{ data: corrida }, { data: hallazgos }, { data: candidatos }, { data: recetas }] = await Promise.all([
  db.from('cazador_barrido_runs').select('estado, nuevos, descartados, requests, errores').eq('id', run.id).single(),
  db.from('cazador_hallazgos').select('titulo, precio, moneda, metodo, refinado').eq('run_id', run.id).order('id'),
  db.from('cazador_candidatos').select('titulo, etapa, url_origen, analisis').eq('barrido_run_id', run.id),
  db.from('cazador_recetas').select('plantilla, estado, version, aciertos, fallas').eq('org_id', orgId),
])
console.log('\nCorrida:', JSON.stringify(corrida))
console.log(`\nFichas leídas (${hallazgos.length}):`)
console.table(hallazgos)
console.log('Recetas:'); console.table(recetas)
console.log(`Candidatos en el tablero (${candidatos.length}):`)
console.table(candidatos.map(c => ({ titulo: c.titulo, etapa: c.etapa, link: c.url_origen, por_que: c.analisis?.radar?.por_que, fuentes: c.analisis?.radar?.fuentes?.length, precio_usd: c.analisis?.radar?.precio_usd })))
const sinLink = candidatos.filter(c => !c.url_origen)
if (sinLink.length) console.log(`ATENCIÓN: ${sinLink.length} candidatos sin link de origen`)
console.log(`\nGasto de IA de esta prueba: US$${gastoPrueba.toFixed(4)}`)
