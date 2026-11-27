// Configuración de secretos en un solo paso (lo corrés vos: los secretos no pasan por nadie más).
//
//   node scripts/configurar.mjs            → secretos para correr todo en tu máquina (.env.server.local)
//   node scripts/configurar.mjs --vercel   → además los carga en Vercel (producción) con la CLI
//   node scripts/configurar.mjs --cron     → además programa el worker de barridos en Supabase
//
// Pide (podés dejar en blanco lo que no tengas):
//   - SUPABASE_SERVICE_ROLE_KEY: Supabase → Project Settings → API → service_role
//   - ANTHROPIC_API_KEY: console.anthropic.com → API Keys
//   - Cadena de conexión de la base (solo con --cron): Supabase → Connect → URI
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
const dbUrl = args.has('--cron') ? await preguntar('Cadena de conexión de Postgres (postgresql://...)', '') : ''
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

if (dbUrl) {
  const { default: pg } = await import('pg')
  const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } })
  await db.connect()
  await db.query('CREATE EXTENSION IF NOT EXISTS pg_cron')
  await db.query('CREATE EXTENSION IF NOT EXISTS pg_net')
  await db.query(`SELECT cron.unschedule('cazador-tick') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cazador-tick')`)
  await db.query(`SELECT cron.schedule('cazador-tick', '*/5 * * * *', $cmd$
    SELECT net.http_post(
      url := '${APP_URL}/api/cazador/tick',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cazador-cron', '${env.CAZADOR_CRON_SECRET}'),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000)
  $cmd$)`)
  await db.end()
  console.log(`✓ Worker de barridos programado cada 5 minutos contra ${APP_URL}`)
}
