-- Scraper de fuentes web del Cazador.
-- cazador_fuentes:  sitios que la org decide rastrear (los edita la app; solo corren con los términos revisados)
-- cazador_recetas:  selectores CSS por plantilla de página, escritos por la IA (solo el servidor)
-- cazador_hallazgos: cada ficha leída (solo el servidor escribe; la org lee)

CREATE TABLE IF NOT EXISTS cazador_fuentes (
  id               BIGSERIAL PRIMARY KEY,
  org_id           UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  nombre           TEXT NOT NULL,
  urls_inicio      TEXT[] NOT NULL CHECK (cardinality(urls_inicio) BETWEEN 1 AND 10),
  usar_sitemap     BOOLEAN NOT NULL DEFAULT true,
  patron_producto  TEXT CHECK (patron_producto IS NULL OR length(patron_producto) <= 200),
  max_paginas      INT NOT NULL DEFAULT 40 CHECK (max_paginas BETWEEN 1 AND 200),
  activo           BOOLEAN NOT NULL DEFAULT true,
  -- La org confirma que revisó los términos del sitio y que su uso está permitido
  acepto_terminos  BOOLEAN NOT NULL DEFAULT false,
  notas            TEXT,
  created_by       UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_fuentes_org ON cazador_fuentes(org_id, activo);

CREATE TABLE IF NOT EXISTS cazador_recetas (
  id           BIGSERIAL PRIMARY KEY,
  org_id       UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  host         TEXT NOT NULL,
  plantilla    TEXT NOT NULL,
  receta       JSONB NOT NULL DEFAULT '{}'::JSONB,
  version      INT NOT NULL DEFAULT 1,
  modelo       TEXT,
  aciertos     INT NOT NULL DEFAULT 0,
  fallas       INT NOT NULL DEFAULT 0,
  estado       TEXT NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'rota')),
  url_ejemplo  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, plantilla)
);

CREATE TABLE IF NOT EXISTS cazador_hallazgos (
  id          BIGSERIAL PRIMARY KEY,
  org_id      UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  run_id      BIGINT REFERENCES cazador_barrido_runs(id) ON DELETE SET NULL,
  fuente_id   BIGINT REFERENCES cazador_fuentes(id) ON DELETE SET NULL,
  url         TEXT NOT NULL,
  url_hash    TEXT NOT NULL,
  titulo      TEXT NOT NULL,
  marca       TEXT,
  precio      NUMERIC,
  moneda      TEXT,
  imagenes    TEXT[] NOT NULL DEFAULT '{}',
  metodo      TEXT NOT NULL CHECK (metodo IN ('jsonld', 'microdata', 'og', 'receta')),
  datos       JSONB NOT NULL DEFAULT '{}'::JSONB,
  refinado    BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, url_hash)
);
CREATE INDEX IF NOT EXISTS idx_cz_hallazgos_run ON cazador_hallazgos(org_id, run_id, refinado);

-- Fuentes: lectura de la org, escritura para admin/operador
ALTER TABLE cazador_fuentes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "cz_select" ON cazador_fuentes;
DROP POLICY IF EXISTS "cz_insert" ON cazador_fuentes;
DROP POLICY IF EXISTS "cz_update" ON cazador_fuentes;
DROP POLICY IF EXISTS "cz_delete" ON cazador_fuentes;
CREATE POLICY "cz_select" ON cazador_fuentes FOR SELECT USING (org_id = my_org_id());
CREATE POLICY "cz_insert" ON cazador_fuentes FOR INSERT WITH CHECK (org_id = my_org_id() AND my_role() IN ('admin', 'operador'));
CREATE POLICY "cz_update" ON cazador_fuentes FOR UPDATE
  USING (org_id = my_org_id() AND my_role() IN ('admin', 'operador'))
  WITH CHECK (org_id = my_org_id() AND my_role() IN ('admin', 'operador'));
CREATE POLICY "cz_delete" ON cazador_fuentes FOR DELETE USING (org_id = my_org_id() AND my_role() IN ('admin', 'operador'));

-- Recetas y hallazgos: la org los lee, solo el servidor (service role) los escribe
ALTER TABLE cazador_recetas ENABLE ROW LEVEL SECURITY;
ALTER TABLE cazador_hallazgos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "cz_select" ON cazador_recetas;
DROP POLICY IF EXISTS "cz_select" ON cazador_hallazgos;
CREATE POLICY "cz_select" ON cazador_recetas FOR SELECT USING (org_id = my_org_id());
CREATE POLICY "cz_select" ON cazador_hallazgos FOR SELECT USING (org_id = my_org_id());

-- Costos de IA del scraper
ALTER TABLE cazador_costos_ia DROP CONSTRAINT IF EXISTS cazador_costos_ia_operacion_check;
ALTER TABLE cazador_costos_ia ADD CONSTRAINT cazador_costos_ia_operacion_check
  CHECK (operacion IN ('extraccion', 'prefiltro', 'evaluacion', 'investigacion', 'receta', 'refinamiento'));
