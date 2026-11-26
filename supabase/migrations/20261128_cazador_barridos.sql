-- Cazador fase 2: alertas de oportunidades y referencia de origen para deduplicar
-- (ver docs/cazador/PLAN.md §10, Fase 2)

CREATE TABLE IF NOT EXISTS cazador_alertas (
  id            BIGSERIAL PRIMARY KEY,
  org_id        UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  tipo          TEXT NOT NULL DEFAULT 'oportunidad' CHECK (tipo IN ('oportunidad', 'barrido', 'error')),
  titulo        TEXT NOT NULL,
  cuerpo        TEXT,
  candidato_id  BIGINT REFERENCES cazador_candidatos(id) ON DELETE CASCADE,
  run_id        BIGINT REFERENCES cazador_barrido_runs(id) ON DELETE CASCADE,
  estado        TEXT NOT NULL DEFAULT 'sin_leer' CHECK (estado IN ('sin_leer', 'leida', 'descartada')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_alertas_org ON cazador_alertas(org_id, estado, created_at DESC);

ALTER TABLE cazador_alertas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "cz_select" ON cazador_alertas;
DROP POLICY IF EXISTS "cz_update" ON cazador_alertas;
CREATE POLICY "cz_select" ON cazador_alertas FOR SELECT USING (org_id = my_org_id());
-- La app solo puede marcarlas como leídas o descartadas; las crea el servidor
CREATE POLICY "cz_update" ON cazador_alertas FOR UPDATE USING (org_id = my_org_id()) WITH CHECK (org_id = my_org_id());

-- Un producto del barrido (mismo ID de ML) no entra dos veces en la misma org:
-- las lecturas de semanas siguientes se suman como observaciones
CREATE UNIQUE INDEX IF NOT EXISTS uq_cz_cand_ref ON cazador_candidatos(org_id, ref_origen)
  WHERE ref_origen IS NOT NULL AND origen_ingreso = 'barrido';
