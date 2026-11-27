// Configuración de secretos en un solo paso (lo corrés vos: los secretos no pasan por nadie más).
//
//   node scripts/configurar.mjs            → secretos para correr todo en tu máquina (.env.server.local)
//   node scripts/configurar.mjs --vercel   → además los carga en Vercel (producción) con la CLI
//   node scripts/configurar.mjs --cron     → además programa el worker de barridos en Supabase
//
// Pide (podés dejar en blanco lo que no tengas):
//   - SUPABASE_SERVICE_ROLE_KEY: Supabase → Project Settings → API Keys → service_role (secret)
//   - ANTHROPIC_API_KEY: console.anthropic.com → API Keys
// Genera solo: MELI_TOKEN_KEY y CAZADOR_CRON_SECRET (si no existían).
import { createInterface } from 'node:readline/promises'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const ARCHIVO = '.env.server.local'
const args = new Set(process.argv.slice(2))
const APP_URL = process.env.APP_URL || 'https://suki-kyrax.vercel.app'

function leerEnv(archivo) {
  if (!existsSync(archivo)) return {}
  return Object.fromEntries(readFileSync(archivo, 'utf8').split(/\r?\n/)
    .map(l => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map(m => [m[1], m[2]]))
}

const rl = createInterface({ input: process.stdin, output: process.stdout })
const preguntar = async (texto, actual) => {
  const r = (await rl.question(`${texto}${actual ? ' (Enter = dejar el actual)' : ''}: `)).trim()
  return r || actual || ''
}

const env = leerEnv(ARCHIVO)
const publico = leerEnv('.env.local')
env.SUPABASE_SERVICE_ROLE_KEY = await preguntar('SUPABASE_SERVICE_ROLE_KEY', env.SUPABASE_SERVICE_ROLE_KEY)
env.ANTHROPIC_API_KEY = await preguntar('ANTHROPIC_API_KEY', env.ANTHROPIC_API_KEY)
env.MELI_TOKEN_KEY ||= randomBytes(32).toString('base64')
env.CAZADOR_CRON_SECRET ||= randomBytes(24).toString('hex')
rl.close()

writeFileSync(ARCHIVO, Object.entries(env).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
console.log(`\n✓ ${ARCHIVO} actualizado (está en .gitignore)`)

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
  console.log('Listo. Hace falta un nuevo deploy para que tomen efecto.')
}

if (args.has('--cron')) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !publico.VITE_SUPABASE_URL) {
    console.log('✗ Para programar el worker hacen falta SUPABASE_SERVICE_ROLE_KEY y VITE_SUPABASE_URL (.env.local)')
  } else {
    const { createClient } = await import('@supabase/supabase-js')
    const db = createClient(publico.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const { error } = await db.rpc('cazador_programar_tick', { p_url: APP_URL, p_secreto: env.CAZADOR_CRON_SECRET })
    console.log(error ? `✗ No se pudo programar el worker: ${error.message}` : `✓ Worker de barridos programado cada 5 minutos contra ${APP_URL}`)
  }
}
