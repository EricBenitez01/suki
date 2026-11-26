// Arnés para tests de RLS contra un Postgres real: crea una base descartable con
// supabase-stub.sql + schema.sql + migraciones, y simula requests de la API.
//
// PG_TEST_URL=postgres://postgres@localhost:54329/postgres
// RLS_OMITIR=archivo.sql,... omite migraciones (para reproducir bases viejas)
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import pg from 'pg'

export const PG_TEST_URL = process.env.PG_TEST_URL
export const ROOT = join(import.meta.dirname, '..')
export const MIGRATIONS_DIR = join(ROOT, 'migrations')
const OMITIR = (process.env.RLS_OMITIR || '').split(',').map(s => s.trim()).filter(Boolean)

export const sqlFiles = () => [
  join(ROOT, 'tests', 'supabase-stub.sql'),
  join(ROOT, 'schema.sql'),
  ...readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql') && !OMITIR.includes(f))
    .sort()
    .map(f => join(MIGRATIONS_DIR, f)),
]

export async function crearBase(prefijo = 'suki_rls') {
  const admin = new pg.Client({ connectionString: PG_TEST_URL })
  await admin.connect()
  const dbName = `${prefijo}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`
  await admin.query(`CREATE DATABASE ${dbName}`)
  const url = new URL(PG_TEST_URL)
  url.pathname = `/${dbName}`
  const db = new pg.Client({ connectionString: url.toString() })
  await db.connect()
  for (const file of sqlFiles()) {
    try {
      await db.query(readFileSync(file, 'utf8'))
    } catch (err) {
      throw new Error(`Falló ${file}: ${err.message}`)
    }
  }

  // Ejecuta fn en una transacción con el rol y el JWT de un usuario.
  // Devuelve { rows, rowCount } o { error } (y hace rollback).
  async function como(rol, userId, fn) {
    await db.query('BEGIN')
    try {
      await db.query(`SET LOCAL ROLE ${rol}`)
      const claims = userId ? { sub: userId, role: rol } : { role: rol }
      await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
      const res = await fn(db)
      await db.query('COMMIT')
      return res
    } catch (error) {
      await db.query('ROLLBACK')
      return { error }
    }
  }

  return {
    db,
    como,
    comoUsuario: (userId, fn) => como('authenticated', userId, fn),
    async crearUsuario(email, meta = {}) {
      const { rows } = await db.query('INSERT INTO auth.users (email, raw_user_meta_data) VALUES ($1, $2) RETURNING id', [email, meta])
      return rows[0].id
    },
    async perfil(id) {
      const { rows } = await db.query('SELECT org_id, role, status, plan, nombre FROM profiles WHERE id = $1', [id])
      return rows[0]
    },
    async existeFuncion(firma) {
      const { rows } = await db.query('SELECT to_regprocedure($1) IS NOT NULL AS existe', [firma])
      return rows[0].existe
    },
    async cerrar() {
      await db.end()
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
      await admin.end()
    },
  }
}
