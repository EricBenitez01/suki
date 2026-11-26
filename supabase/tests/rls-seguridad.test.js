// Tests de seguridad multi-tenant (RLS) contra un Postgres real.
//
// Cómo correrlo (necesita un Postgres al que se pueda crear bases):
//   PG_TEST_URL=postgres://postgres@localhost:54329/postgres npx vitest run supabase/tests
// Sin PG_TEST_URL los tests se saltean. Ver harness.js.

import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { PG_TEST_URL, MIGRATIONS_DIR, crearBase } from './harness.js'

let h, db, como, comoUsuario, perfil, existeFuncion, crearUsuario
const ids = {}

describe.skipIf(!PG_TEST_URL)('Seguridad multi-tenant (RLS)', () => {
  beforeAll(async () => {
    h = await crearBase('suki_rls')
    ;({ db, como, comoUsuario, perfil, existeFuncion, crearUsuario } = h)

    // Org A: un admin y un operador. Org B: un admin con un producto y un pago.
    ids.adminA = await crearUsuario('admin-a@test.local')
    ids.orgA = (await perfil(ids.adminA)).org_id
    ids.operA = await crearUsuario('oper-a@test.local', { org_code: ids.orgA })
    ids.adminB = await crearUsuario('admin-b@test.local')
    ids.orgB = (await perfil(ids.adminB)).org_id
    await db.query(`UPDATE profiles SET status = 'active'`)
    await db.query(`INSERT INTO productos (org_id, nombre) VALUES ($1, 'Producto de B')`, [ids.orgB])
    if ((await db.query(`SELECT to_regclass('public.payments') IS NOT NULL AS existe`)).rows[0].existe) {
      await db.query(`INSERT INTO payments (org_id, amount, status) VALUES ($1, 1000, 'approved')`, [ids.orgB])
    }
  }, 60_000)

  afterAll(async () => { await h?.cerrar() })

  test('los usuarios de prueba quedan en las orgs esperadas', async () => {
    expect((await perfil(ids.adminA)).role).toBe('admin')
    expect((await perfil(ids.operA)).role).toBe('operador')
    expect((await perfil(ids.operA)).org_id).toBe(ids.orgA)
    expect(ids.orgB).not.toBe(ids.orgA)
  })

  describe('perfil propio', () => {
    test('un operador no puede ascenderse a admin', async () => {
      await comoUsuario(ids.operA, c => c.query(`UPDATE profiles SET role = 'admin' WHERE id = $1`, [ids.operA]))
      expect((await perfil(ids.operA)).role).toBe('operador')
    })

    test('nadie puede mudarse a otra org ni leer sus datos', async () => {
      await comoUsuario(ids.operA, c => c.query(`UPDATE profiles SET org_id = $1 WHERE id = $2`, [ids.orgB, ids.operA]))
      expect((await perfil(ids.operA)).org_id).toBe(ids.orgA)
      const res = await comoUsuario(ids.operA, c => c.query('SELECT count(*)::int AS n FROM productos'))
      expect(res.rows[0].n).toBe(0)
    })

    test('nadie puede cambiarse el plan', async () => {
      await comoUsuario(ids.adminA, c => c.query(`UPDATE profiles SET plan = 'pro' WHERE id = $1`, [ids.adminA]))
      expect((await perfil(ids.adminA)).plan).toBe('starter')
    })

    test('un usuario pendiente no puede activarse solo', async () => {
      const pendiente = await crearUsuario('pendiente@test.local')
      expect((await perfil(pendiente)).status).toBe('pending')
      await comoUsuario(pendiente, c => c.query(`UPDATE profiles SET status = 'active' WHERE id = $1`, [pendiente]))
      expect((await perfil(pendiente)).status).toBe('pending')
    })

    test('un usuario sí puede cambiar su nombre', async () => {
      const res = await comoUsuario(ids.operA, c => c.query(`UPDATE profiles SET nombre = 'Nombre nuevo' WHERE id = $1`, [ids.operA]))
      expect(res.error).toBeUndefined()
      expect((await perfil(ids.operA)).nombre).toBe('Nombre nuevo')
    })
  })

  describe('gestión de equipo', () => {
    test('leer los perfiles de la org no da recursión infinita', async () => {
      const res = await comoUsuario(ids.adminA, c => c.query('SELECT count(*)::int AS n FROM profiles'))
      expect(res.error).toBeUndefined()
      expect(res.rows[0].n).toBe(2)
    })

    test('un admin puede suspender a un miembro de su org', async () => {
      const res = await comoUsuario(ids.adminA, c => c.query(`UPDATE profiles SET status = 'suspended' WHERE id = $1`, [ids.operA]))
      expect(res.error).toBeUndefined()
      expect((await perfil(ids.operA)).status).toBe('suspended')
      await db.query(`UPDATE profiles SET status = 'active' WHERE id = $1`, [ids.operA])
    })

    test('un admin no puede tocar miembros de otra org', async () => {
      await comoUsuario(ids.adminA, c => c.query(`UPDATE profiles SET status = 'suspended' WHERE id = $1`, [ids.adminB]))
      expect((await perfil(ids.adminB)).status).toBe('active')
    })

    test('un admin no puede cambiar el plan ni la org de un miembro', async () => {
      await comoUsuario(ids.adminA, c => c.query(`UPDATE profiles SET plan = 'pro' WHERE id = $1`, [ids.operA]))
      await comoUsuario(ids.adminA, c => c.query(`UPDATE profiles SET org_id = $1 WHERE id = $2`, [ids.orgB, ids.operA]))
      const p = await perfil(ids.operA)
      expect(p.plan).toBe('starter')
      expect(p.org_id).toBe(ids.orgA)
    })
  })

  describe('orgs y pagos', () => {
    test('cada usuario ve solo su org', async () => {
      const res = await comoUsuario(ids.adminA, c => c.query('SELECT id FROM orgs'))
      expect(res.rows.map(r => r.id)).toEqual([ids.orgA])
    })

    test('sin login no se ve ninguna org', async () => {
      const res = await como('anon', null, c => c.query('SELECT count(*)::int AS n FROM orgs'))
      expect(res.rows?.[0]?.n ?? 0).toBe(0)
    })

    test('un usuario no ve pagos de otra org ni puede cargar pagos', async ctx => {
      if (!(await db.query(`SELECT to_regclass('public.payments') IS NOT NULL AS e`)).rows[0].e) ctx.skip()
      const vistos = await comoUsuario(ids.adminA, c => c.query('SELECT count(*)::int AS n FROM payments'))
      expect(vistos.rows[0].n).toBe(0)
      await comoUsuario(ids.adminA, c => c.query(`INSERT INTO payments (org_id, amount, status) VALUES ($1, 1, 'approved')`, [ids.orgA]))
      const { rows } = await db.query('SELECT count(*)::int AS n FROM payments WHERE org_id = $1', [ids.orgA])
      expect(rows[0].n).toBe(0)
    })

    test('approve_org_plan no se puede llamar desde el cliente', async ctx => {
      if (!(await existeFuncion('public.approve_org_plan(uuid, text)'))) ctx.skip()
      await comoUsuario(ids.adminA, c => c.query(`SELECT approve_org_plan($1, 'pro')`, [ids.orgA]))
      expect((await perfil(ids.adminA)).plan).toBe('starter')
    })

    test('el servidor (sin usuario) sí puede cambiar el plan', async ctx => {
      if (!(await existeFuncion('public.approve_org_plan(uuid, text)'))) ctx.skip()
      await db.query(`SELECT approve_org_plan($1, 'pro')`, [ids.orgB])
      expect((await perfil(ids.adminB)).plan).toBe('pro')
      await db.query(`SELECT approve_org_plan($1, 'starter')`, [ids.orgB])
    })
  })

  describe('tokens de ML', () => {
    test('meli_connections no se puede leer ni escribir desde el cliente', async () => {
      await db.query(`INSERT INTO meli_connections (org_id, meli_user_id, access_token_enc, expires_at)
                      VALUES ($1, '1', 'v1.x.y.z', now())`, [ids.orgA])
      const lectura = await comoUsuario(ids.adminA, c => c.query('SELECT * FROM meli_connections'))
      expect(lectura.error?.code ?? lectura.rows.length).toBeTruthy()
      expect(lectura.rows ?? []).toHaveLength(0)
      const escritura = await comoUsuario(ids.adminA, c => c.query(
        `UPDATE meli_connections SET access_token_enc = 'robado' WHERE org_id = $1`, [ids.orgA]))
      expect(escritura.error).toBeDefined()
      const { rows } = await db.query('SELECT access_token_enc FROM meli_connections WHERE org_id = $1', [ids.orgA])
      expect(rows[0].access_token_enc).toBe('v1.x.y.z')
    })
  })

  describe('snapshots de margen', () => {
    test('snapshot_org_margins no acepta una org ajena', async ctx => {
      if (!(await existeFuncion('public.snapshot_org_margins(uuid)'))) ctx.skip()
      await db.query(`UPDATE productos SET precio_actual = 1000, costo_unit_ars = 500 WHERE org_id = $1`, [ids.orgB])
      await comoUsuario(ids.adminA, c => c.query('SELECT snapshot_org_margins($1)', [ids.orgB]))
      const { rows } = await db.query('SELECT count(*)::int AS n FROM margin_snapshots WHERE org_id = $1', [ids.orgB])
      expect(rows[0].n).toBe(0)
    })

    test('snapshot_org_margins sigue andando para la propia org', async ctx => {
      if (!(await existeFuncion('public.snapshot_org_margins(uuid)'))) ctx.skip()
      await db.query(`INSERT INTO productos (org_id, nombre, precio_actual, costo_unit_ars) VALUES ($1, 'Producto de A', 1000, 500)`, [ids.orgA])
      const res = await comoUsuario(ids.adminA, c => c.query('SELECT snapshot_org_margins($1) AS n', [ids.orgA]))
      expect(res.error).toBeUndefined()
      expect(res.rows[0].n).toBe(1)
    })
  })

  test('la migración de seguridad se puede volver a correr', async () => {
    await db.query(readFileSync(join(MIGRATIONS_DIR, '20261126_seguridad_roles.sql'), 'utf8'))
    await comoUsuario(ids.operA, c => c.query(`UPDATE profiles SET role = 'admin' WHERE id = $1`, [ids.operA]))
    expect((await perfil(ids.operA)).role).toBe('operador')
  })

  test('el alta de usuarios sigue creando org y perfil', async () => {
    const nuevo = await crearUsuario('nuevo@test.local', { nombre: 'Nuevo' })
    const p = await perfil(nuevo)
    expect(p.role).toBe('admin')
    expect(p.status).toBe('pending')
    expect(p.org_id).toBeTruthy()
  })
})
