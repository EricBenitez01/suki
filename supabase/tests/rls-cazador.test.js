// Aislamiento entre organizaciones y reglas de escritura de las tablas del Cazador.
import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import { PG_TEST_URL, crearBase } from './harness.js'

let h, db, comoUsuario
const ids = {}

async function insertarCandidato(userId, orgId, extra = {}) {
  return comoUsuario(userId, c => c.query(
    `INSERT INTO cazador_candidatos (org_id, titulo, url_origen) VALUES ($1, $2, $3) RETURNING id`,
    [orgId, extra.titulo || 'Candidato', extra.url || null]))
}

describe.skipIf(!PG_TEST_URL)('Cazador: RLS', () => {
  beforeAll(async () => {
    h = await crearBase('suki_cz')
    ;({ db, comoUsuario } = h)
    ids.adminA = await h.crearUsuario('a@test.local')
    ids.orgA = (await h.perfil(ids.adminA)).org_id
    ids.viewerA = await h.crearUsuario('viewer-a@test.local', { org_code: ids.orgA })
    ids.adminB = await h.crearUsuario('b@test.local')
    ids.orgB = (await h.perfil(ids.adminB)).org_id
    await db.query(`UPDATE profiles SET status = 'active'`)
    await db.query(`UPDATE profiles SET role = 'viewer' WHERE id = $1`, [ids.viewerA])
    const { rows } = await db.query(`INSERT INTO cazador_candidatos (org_id, titulo) VALUES ($1, 'Candidato de B') RETURNING id`, [ids.orgB])
    ids.candB = rows[0].id
  }, 60_000)

  afterAll(async () => { await h?.cerrar() })

  test('un admin crea candidatos en su org y no en otra', async () => {
    const propio = await insertarCandidato(ids.adminA, ids.orgA)
    expect(propio.error).toBeUndefined()
    ids.candA = propio.rows[0].id
    const ajeno = await insertarCandidato(ids.adminA, ids.orgB)
    expect(ajeno.error?.message).toMatch(/row-level security|seguridad de registros|política/i)
  })

  test('nadie ve candidatos, observaciones ni cotizaciones de otra org', async () => {
    await db.query(`INSERT INTO cazador_observaciones (org_id, candidato_id, fuente, tipo, valor) VALUES ($1, $2, 'manual', 'mensual', 100)`, [ids.orgB, ids.candB])
    await db.query(`INSERT INTO cazador_cotizaciones (org_id, candidato_id) VALUES ($1, $2)`, [ids.orgB, ids.candB])
    for (const tabla of ['cazador_candidatos', 'cazador_observaciones', 'cazador_cotizaciones']) {
      const r = await comoUsuario(ids.adminA, c => c.query(`SELECT count(*)::int AS n FROM ${tabla} WHERE org_id = $1`, [ids.orgB]))
      expect(r.rows[0].n, tabla).toBe(0)
    }
  })

  test('un viewer lee pero no escribe', async () => {
    const lectura = await comoUsuario(ids.viewerA, c => c.query('SELECT count(*)::int AS n FROM cazador_candidatos'))
    expect(lectura.rows[0].n).toBe(1)
    const escritura = await insertarCandidato(ids.viewerA, ids.orgA)
    expect(escritura.error).toBeDefined()
  })

  test('el mismo link no entra dos veces en la misma org, pero sí en otra', async () => {
    const url = 'https://articulo.mercadolibre.com.br/MLB-123'
    expect((await insertarCandidato(ids.adminA, ids.orgA, { url })).error).toBeUndefined()
    expect((await insertarCandidato(ids.adminA, ids.orgA, { url })).error?.code).toBe('23505')
    expect((await insertarCandidato(ids.adminB, ids.orgB, { url })).error).toBeUndefined()
  })

  test('las decisiones no se pueden editar ni borrar', async () => {
    const alta = await comoUsuario(ids.adminA, c => c.query(
      `INSERT INTO cazador_decisiones (org_id, candidato_id, decision, motivo_codigo) VALUES ($1, $2, 'descartar', 'margen') RETURNING id`,
      [ids.orgA, ids.candA]))
    expect(alta.error).toBeUndefined()
    const id = alta.rows[0].id
    await comoUsuario(ids.adminA, c => c.query(`UPDATE cazador_decisiones SET decision = 'traer' WHERE id = $1`, [id]))
    await comoUsuario(ids.adminA, c => c.query('DELETE FROM cazador_decisiones WHERE id = $1', [id]))
    const { rows } = await db.query('SELECT decision FROM cazador_decisiones WHERE id = $1', [id])
    expect(rows[0].decision).toBe('descartar')
  })

  test('evaluaciones de IA, costos y cola solo las escribe el servidor', async () => {
    const evaluacion = await comoUsuario(ids.adminA, c => c.query(
      `INSERT INTO cazador_evaluaciones_ia (org_id, candidato_id, modelo, prompt_version, input_hash, resultado)
       VALUES ($1, $2, 'x', 'v1', 'h', '{}')`, [ids.orgA, ids.candA]))
    expect(evaluacion.error).toBeDefined()
    const costo = await comoUsuario(ids.adminA, c => c.query(
      `INSERT INTO cazador_costos_ia (org_id, modelo, operacion) VALUES ($1, 'x', 'evaluacion')`, [ids.orgA]))
    expect(costo.error).toBeDefined()
    const job = await comoUsuario(ids.adminA, c => c.query(`INSERT INTO cazador_jobs (org_id, tipo) VALUES ($1, 'x')`, [ids.orgA]))
    expect(job.error).toBeDefined()
    const tomar = await comoUsuario(ids.adminA, c => c.query('SELECT * FROM cazador_tomar_jobs(10)'))
    expect(tomar.error).toBeDefined()
  })

  test('reglas versionadas: la vista devuelve la última versión y respeta la org', async () => {
    for (const [version, valor] of [[1, 20], [2, 25]]) {
      const r = await comoUsuario(ids.adminA, c => c.query(
        `INSERT INTO cazador_reglas (org_id, tipo, clave, valor, modo, version, motivo_cambio)
         VALUES ($1, 'filtro', 'margen_min_s_precio', $2, 'excluir', $3, 'test')`, [ids.orgA, JSON.stringify(valor), version]))
      expect(r.error).toBeUndefined()
    }
    await db.query(`INSERT INTO cazador_reglas (org_id, tipo, clave, valor, version) VALUES ($1, 'filtro', 'margen_min_s_precio', '99', 1)`, [ids.orgB])
    const vigentes = await comoUsuario(ids.adminA, c => c.query('SELECT clave, valor, version FROM cazador_reglas_vigentes'))
    expect(vigentes.rows).toEqual([{ clave: 'margen_min_s_precio', valor: 25, version: 2 }])
  })

  test('tabla NCM: la base compartida se ve pero no se toca; la propia sí', async () => {
    await db.query(`INSERT INTO ncm_restricciones (org_id, ncm, di_pct) VALUES (NULL, '0000.00.00', 10)`)
    const ver = await comoUsuario(ids.adminA, c => c.query(`SELECT count(*)::int AS n FROM ncm_restricciones WHERE org_id IS NULL`))
    expect(ver.rows[0].n).toBe(1)
    await comoUsuario(ids.adminA, c => c.query(`UPDATE ncm_restricciones SET di_pct = 0 WHERE org_id IS NULL`))
    expect((await db.query(`SELECT di_pct FROM ncm_restricciones WHERE org_id IS NULL`)).rows[0].di_pct).toBe('10')
    const propia = await comoUsuario(ids.adminA, c => c.query(`INSERT INTO ncm_restricciones (org_id, ncm, di_pct) VALUES ($1, '0000.00.00', 5)`, [ids.orgA]))
    expect(propia.error).toBeUndefined()
  })

  test('cola de trabajos: dos workers no toman el mismo trabajo', async () => {
    await db.query(`INSERT INTO cazador_jobs (org_id, tipo) SELECT $1, 'prueba' FROM generate_series(1, 5)`, [ids.orgA])
    const a = await db.query('SELECT id FROM cazador_tomar_jobs(3)')
    const b = await db.query('SELECT id FROM cazador_tomar_jobs(3)')
    expect(a.rows).toHaveLength(3)
    expect(b.rows).toHaveLength(2)
    expect(a.rows.map(r => r.id).filter(id => b.rows.some(x => x.id === id))).toEqual([])
  })

  test('alertas: las crea el servidor, la app solo las marca', async () => {
    const crear = await comoUsuario(ids.adminA, c => c.query(`INSERT INTO cazador_alertas (org_id, titulo) VALUES ($1, 'x')`, [ids.orgA]))
    expect(crear.error).toBeDefined()
    const { rows } = await db.query(`INSERT INTO cazador_alertas (org_id, titulo) VALUES ($1, 'Nuevas') RETURNING id`, [ids.orgA])
    await db.query(`INSERT INTO cazador_alertas (org_id, titulo) VALUES ($1, 'De B')`, [ids.orgB])
    const ver = await comoUsuario(ids.adminA, c => c.query('SELECT titulo FROM cazador_alertas'))
    expect(ver.rows.map(r => r.titulo)).toEqual(['Nuevas'])
    const leer = await comoUsuario(ids.adminA, c => c.query(`UPDATE cazador_alertas SET estado = 'leida' WHERE id = $1`, [rows[0].id]))
    expect(leer.error).toBeUndefined()
  })

  test('un producto del barrido no entra dos veces en la misma org', async () => {
    const alta = () => db.query(`INSERT INTO cazador_candidatos (org_id, titulo, ref_origen, origen_ingreso) VALUES ($1, 'x', 'MLB999', 'barrido')`, [ids.orgA])
    await alta()
    await expect(alta()).rejects.toMatchObject({ code: '23505' })
  })

  test('cupo por fuente: token bucket', async () => {
    const pedir = () => db.query(`SELECT cazador_consumir_cupo('ml:org', 2, 0.0001) AS ok`).then(r => r.rows[0].ok)
    expect([await pedir(), await pedir(), await pedir()]).toEqual([true, true, false])
  })
})
