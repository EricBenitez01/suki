// Configuración de secretos en un solo paso (lo corrés vos: los secretos no pasan por nadie más).
//
//   node scripts/configurar.mjs --todo     → todo: valida, carga en Vercel, programa el cron, publica y verifica
//   node scripts/configurar.mjs            → solo secretos para correr en tu máquina (.env.server.local)
//   node scripts/configurar.mjs --vercel   → además los carga en Vercel (producción) con la CLI
//   node scripts/configurar.mjs --cron     → además programa el worker de barridos en Supabase
//   node scripts/configurar.mjs --deploy   → además publica en producción y verifica la API
//
// Pide (Enter deja el valor que ya estaba):
//   - SUPABASE_SERVICE_ROLE_KEY: Supabase → Project Settings → API Keys → service_role (secret). Obligatoria.
//   - ANTHROPIC_API_KEY: console.anthropic.com → API Keys (la cuenta necesita saldo). Opcional: sin ella la IA queda apagada.
// Genera solo: MELI_TOKEN_KEY y CAZADOR_CRON_SECRET (si no existían).
import { createInterface } from 'node:readline/promises'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const ARCHIVO = '.env.server.local'
const args = new Set(process.argv.slice(2))
if (args.has('--todo')) for (const a of ['--vercel', '--cron', '--deploy']) args.add(a)
const APP_URL = process.env.APP_URL || 'https://suki-kyrax.vercel.app'

function leerEnv(archivo) {
  if (!existsSync(archivo)) return {}
  return Object.fromEntries(readFileSync(archivo, 'utf8').split(/\r?\n/)
    .map(l => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map(m => [m[1], m[2]]))
}

// En una terminal pregunta; con la entrada redirigida lee las respuestas de una vez (una por línea)
const rl = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null
const respuestas = rl ? null : readFileSync(0, 'utf8').split(/\r?\n/)
const preguntar = async (texto, actual) => {
  const r = (rl ? await rl.question(`${texto}${actual ? ' (Enter = dejar el actual)' : ''}: `) : respuestas.shift() ?? '').trim()
  return r || actual || ''
}

const env = leerEnv(ARCHIVO)
const publico = leerEnv('.env.local')
env.SUPABASE_SERVICE_ROLE_KEY = await preguntar('SUPABASE_SERVICE_ROLE_KEY', env.SUPABASE_SERVICE_ROLE_KEY)
env.ANTHROPIC_API_KEY = await preguntar('ANTHROPIC_API_KEY', env.ANTHROPIC_API_KEY)
env.MELI_TOKEN_KEY ||= randomBytes(32).toString('base64')
env.CAZADOR_CRON_SECRET ||= randomBytes(24).toString('hex')
rl?.close()

// Valida las claves antes de usarlas: una clave mal copiada acá ahorra un deploy roto
const avisos = []
async function validarClaves() {
  const errores = []
  if (!publico.VITE_SUPABASE_URL) errores.push('Falta VITE_SUPABASE_URL en .env.local')
  else if (!env.SUPABASE_SERVICE_ROLE_KEY) errores.push('Falta SUPABASE_SERVICE_ROLE_KEY')
  else {
    const { createClient } = await import('@supabase/supabase-js')
    const db = createClient(publico.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    // Solo la service_role puede listar usuarios: con la clave pública esto falla
    const { error } = await db.auth.admin.listUsers({ page: 1, perPage: 1 })
    if (error) errores.push(`SUPABASE_SERVICE_ROLE_KEY no sirve (${error.message}). Copiá la service_role, no la anon.`)
  }
  // Sin Anthropic el sistema arranca igual: barridos de ML, costeo y tablero andan; la IA queda apagada
  if (!env.ANTHROPIC_API_KEY) avisos.push('Sin ANTHROPIC_API_KEY: la IA queda apagada (radar web, evaluación y lectura de cotizaciones). Cargala después con este mismo comando.')
  else {
    const { default: Anthropic } = await import('@anthropic-ai/sdk')
    try { await new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }).models.list({ limit: 1 }) }
    catch (err) { errores.push(`ANTHROPIC_API_KEY no sirve (${err.error?.error?.message || err.message})`) }
  }
  return errores
}

const errores = await validarClaves()
for (const e of errores) console.log(`✗ ${e}`)
for (const a of avisos) console.log(`! ${a}`)
if (!errores.length) console.log(`✓ ${env.ANTHROPIC_API_KEY ? 'Claves de Supabase y Anthropic verificadas' : 'Clave de Supabase verificada'}`)

writeFileSync(ARCHIVO, Object.entries(env).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
console.log(`✓ ${ARCHIVO} actualizado (está en .gitignore)`)

const produccion = args.has('--vercel') || args.has('--cron') || args.has('--deploy')
if (produccion && errores.length) {
  console.log('\nNo toco producción hasta que las claves funcionen. Corregilas y volvé a correr el comando.')
  process.exit(1)
}

if (args.has('--vercel')) {
  const cargar = (nombre, valor) => {
    if (!valor) return console.log(`  - ${nombre}: vacío, no se carga`)
    spawnSync('vercel', ['env', 'rm', nombre, 'production', '--yes'], { stdio: 'ignore', shell: true })
    const r = spawnSync('vercel', ['env', 'add', nombre, 'production'], { input: valor, stdio: ['pipe', 'ignore', 'inherit'], shell: true })
    console.log(`  ${r.status === 0 ? '✓' : '✗'} ${nombre}`)
  }
  console.log('\nCargando variables en Vercel (producción)…')
  for (const k of ['SUPABASE_SERVICE_ROLE_KEY', 'ANTHROPIC_API_KEY', 'MELI_TOKEN_KEY', 'CAZADOR_CRON_SECRET']) cargar(k, env[k])
  for (const k of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']) cargar(k, publico[k])
}

if (args.has('--deploy')) {
  console.log('\nPublicando en producción…')
  const r = spawnSync('vercel', ['deploy', '--prod', '--yes'], { stdio: ['ignore', 'ignore', 'inherit'], shell: true })
  if (r.status !== 0) {
    console.log('✗ El deploy falló (el detalle está arriba). Producción sigue con la versión anterior.')
    process.exit(1)
  }
  console.log(`✓ Publicado en ${APP_URL}`)
  // Sin sesión la API tiene que pedir login (401). Un 500 es configuración faltante en el servidor.
  for (const ruta of ['/api/cazador/estado-ia', '/api/meli-cuenta?accion=estado']) {
    const res = await fetch(APP_URL + ruta).catch(() => null)
    console.log(`  ${res?.status === 401 ? '✓' : '✗'} ${ruta} → ${res?.status ?? 'sin respuesta'}${res?.status === 401 ? ' (pide login, bien)' : ''}`)
  }
}

if (args.has('--cron')) {
  const { createClient } = await import('@supabase/supabase-js')
  const db = createClient(publico.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const { error } = await db.rpc('cazador_programar_tick', { p_url: APP_URL, p_secreto: env.CAZADOR_CRON_SECRET })
  console.log(error ? `✗ No se pudo programar el worker: ${error.message}` : `✓ Worker de barridos programado cada 5 minutos contra ${APP_URL}`)
}

if (produccion) console.log('\nListo. Entrá a la app: si Mercado Libre aparece desconectado, conectalo una vez desde ML Publicaciones.')
