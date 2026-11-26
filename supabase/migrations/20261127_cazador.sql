-- Cazador de productos — modelo de datos (ver docs/cazador/PLAN.md §5)
-- Todo con org_id y RLS. Patrón de acceso:
--   lectura: la propia org
--   escritura desde la app: admin y operador de la propia org
--   tablas que solo escribe el servidor (IA, costos, cola): sin políticas de escritura
--   historial (decisiones, observaciones, reglas, perfil): solo se agrega, no se edita

-- ──────────────────────────────────────────────────────────────
-- Familias de producto (para comparar variantes)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_familias (
  id          BIGSERIAL PRIMARY KEY,
  org_id      UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  nombre      TEXT NOT NULL,
  domain_id   TEXT,
  notas       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ──────────────────────────────────────────────────────────────
-- Barridos (antes que candidatos, que los referencian)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_barridos (
  id              BIGSERIAL PRIMARY KEY,
  org_id          UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  nombre          TEXT NOT NULL,
  sites           TEXT[] NOT NULL DEFAULT ARRAY['MLB','MLM']::TEXT[],
  categorias      TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  frecuencia      TEXT NOT NULL DEFAULT 'semanal' CHECK (frecuencia IN ('semanal', 'diaria', 'manual')),
  dia_semana      SMALLINT CHECK (dia_semana BETWEEN 0 AND 6),
  proximo_run_at  TIMESTAMPTZ,
  activo          BOOLEAN NOT NULL DEFAULT true,
  filtros         JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_by      UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cazador_barrido_runs (
  id           BIGSERIAL PRIMARY KEY,
  org_id       UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  barrido_id   BIGINT REFERENCES cazador_barridos(id) ON DELETE CASCADE,
  modo         TEXT NOT NULL DEFAULT 'programado' CHECK (modo IN ('programado', 'manual')),
  estado       TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'corriendo', 'ok', 'parcial', 'error')),
  parametros   JSONB NOT NULL DEFAULT '{}'::JSONB,
  inicio       TIMESTAMPTZ,
  fin          TIMESTAMPTZ,
  requests     JSONB NOT NULL DEFAULT '{}'::JSONB,
  nuevos       INT NOT NULL DEFAULT 0,
  descartados  INT NOT NULL DEFAULT 0,
  errores      JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_by   UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_runs_org ON cazador_barrido_runs(org_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────
-- Candidatos
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_candidatos (
  id                BIGSERIAL PRIMARY KEY,
  org_id            UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  titulo            TEXT NOT NULL,
  titulo_norm       TEXT,
  marca             TEXT,
  marca_registrada  BOOLEAN,
  domain_id         TEXT,
  categoria_mla     TEXT,
  site_origen       TEXT,
  url_origen        TEXT,
  ref_origen        TEXT,
  atributos         JSONB NOT NULL DEFAULT '{}'::JSONB,
  variantes         JSONB NOT NULL DEFAULT '[]'::JSONB,
  imagenes          TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  peso_kg           NUMERIC,
  largo_cm          NUMERIC,
  ancho_cm          NUMERIC,
  alto_cm           NUMERIC,
  bateria_litio     BOOLEAN,
  intervenciones    TEXT[],
  riesgos           JSONB NOT NULL DEFAULT '{}'::JSONB,
  ncm               TEXT,
  ncm_confianza     TEXT,
  familia_id        BIGINT REFERENCES cazador_familias(id) ON DELETE SET NULL,
  rol_cuenta        TEXT CHECK (rol_cuenta IN ('volumen', 'ticket')),
  etapa             TEXT NOT NULL DEFAULT 'detectado'
                    CHECK (etapa IN ('detectado', 'enriquecido', 'origen', 'cotizado', 'simulado', 'decision', 'seguimiento')),
  estado            TEXT NOT NULL DEFAULT 'activo'
                    CHECK (estado IN ('activo', 'en_espera', 'descartado', 'aprobado', 'importado')),
  origen_ingreso    TEXT NOT NULL DEFAULT 'manual'
                    CHECK (origen_ingreso IN ('barrido', 'link', 'manual', 'cotizacion', 'planilla')),
  barrido_run_id    BIGINT REFERENCES cazador_barrido_runs(id) ON DELETE SET NULL,
  score_total       INT,
  recomendacion     SMALLINT CHECK (recomendacion BETWEEN 1 AND 4),
  analisis          JSONB,
  producto_id       BIGINT REFERENCES productos(id) ON DELETE SET NULL,
  importacion_id    BIGINT REFERENCES importaciones(id) ON DELETE SET NULL,
  created_by        UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_cand_org_etapa  ON cazador_candidatos(org_id, etapa);
CREATE INDEX IF NOT EXISTS idx_cz_cand_org_estado ON cazador_candidatos(org_id, estado);
CREATE INDEX IF NOT EXISTS idx_cz_cand_org_domain ON cazador_candidatos(org_id, domain_id);
-- El mismo link no entra dos veces en la misma org
CREATE UNIQUE INDEX IF NOT EXISTS uq_cz_cand_url ON cazador_candidatos(org_id, url_origen) WHERE url_origen IS NOT NULL;

-- ──────────────────────────────────────────────────────────────
-- Observaciones de mercado (append-only: la serie histórica)
-- tipo: mensual | delta | acumulado | comparable | posicion | tendencia | precio_origen
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_observaciones (
  id                BIGSERIAL PRIMARY KEY,
  org_id            UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  candidato_id      BIGINT REFERENCES cazador_candidatos(id) ON DELETE CASCADE,
  fuente            TEXT NOT NULL
                    CHECK (fuente IN ('ml_trends', 'ml_highlights', 'ml_products', 'ml_items', 'ml_competencia',
                                      'nubimetrics', 'keepa', 'google_trends', 'manual', 'proveedor')),
  tipo              TEXT NOT NULL
                    CHECK (tipo IN ('mensual', 'delta', 'acumulado', 'comparable', 'posicion', 'tendencia', 'precio_origen')),
  site_id           TEXT,
  ref_externa       TEXT,
  observado_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  precio            NUMERIC,
  moneda            TEXT,
  valor             NUMERIC,
  dias              INT,
  antiguedad_meses  NUMERIC,
  posicion          INT,
  metricas          JSONB NOT NULL DEFAULT '{}'::JSONB,
  payload           JSONB,
  confianza         TEXT,
  created_by        UUID REFERENCES profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_cz_obs_cand ON cazador_observaciones(candidato_id, observado_at DESC);
CREATE INDEX IF NOT EXISTS idx_cz_obs_ref  ON cazador_observaciones(org_id, fuente, ref_externa, observado_at DESC);

-- ──────────────────────────────────────────────────────────────
-- Cotizaciones de proveedores
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_cotizaciones (
  id                     BIGSERIAL PRIMARY KEY,
  org_id                 UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  candidato_id           BIGINT NOT NULL REFERENCES cazador_candidatos(id) ON DELETE CASCADE,
  plataforma             TEXT NOT NULL DEFAULT 'alibaba' CHECK (plataforma IN ('alibaba', '1688', 'made_in_china', 'otro')),
  proveedor              TEXT,
  url                    TEXT,
  escalones              JSONB NOT NULL DEFAULT '[]'::JSONB,
  moq                    INT,
  peso_unit_kg           NUMERIC,
  medidas_unit_cm        NUMERIC[],
  unid_por_caja          INT,
  peso_caja_kg           NUMERIC,
  medidas_caja_cm        NUMERIC[],
  dias_produccion        INT,
  incoterm               TEXT NOT NULL DEFAULT 'FOB',
  certificaciones        TEXT[],
  proveedor_anios        NUMERIC,
  proveedor_rating       NUMERIC,
  pct_despacho_a_tiempo  NUMERIC,
  fuente_dato            TEXT NOT NULL DEFAULT 'manual' CHECK (fuente_dato IN ('extraido_ia', 'manual')),
  archivo_path           TEXT,
  confianza_extraccion   TEXT,
  advertencias           TEXT[],
  verificado             BOOLEAN NOT NULL DEFAULT false,
  created_by             UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_cot_cand ON cazador_cotizaciones(candidato_id);

-- ──────────────────────────────────────────────────────────────
-- Simulaciones (cotizado + simulado, versionadas)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_simulaciones (
  id                BIGSERIAL PRIMARY KEY,
  org_id            UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  candidato_id      BIGINT NOT NULL REFERENCES cazador_candidatos(id) ON DELETE CASCADE,
  cotizacion_id     BIGINT REFERENCES cazador_cotizaciones(id) ON DELETE SET NULL,
  unidades          INT,
  modo              TEXT CHECK (modo IN ('courier', 'maritimo')),
  inputs            JSONB NOT NULL DEFAULT '{}'::JSONB,
  resultado         JSONB NOT NULL DEFAULT '{}'::JSONB,
  precio_venta_ars  NUMERIC,
  margen_s_precio   NUMERIC,
  margen_s_costo    NUMERIC,
  estado_margen     TEXT,
  ventas_base       NUMERIC,
  capital_ars       NUMERIC,
  roi_lote_pct      NUMERIC,
  created_by        UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_sim_cand ON cazador_simulaciones(candidato_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────
-- Evaluaciones de IA (las escribe el servidor)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_evaluaciones_ia (
  id               BIGSERIAL PRIMARY KEY,
  org_id           UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  candidato_id     BIGINT NOT NULL REFERENCES cazador_candidatos(id) ON DELETE CASCADE,
  simulacion_id    BIGINT REFERENCES cazador_simulaciones(id) ON DELETE SET NULL,
  modelo           TEXT NOT NULL,
  prompt_version   TEXT NOT NULL,
  input_hash       TEXT NOT NULL,
  puntaje          INT,
  recomendacion    SMALLINT CHECK (recomendacion BETWEEN 1 AND 4),
  resultado        JSONB NOT NULL,
  tokens_in        INT,
  tokens_cache     INT,
  tokens_out       INT,
  costo_usd        NUMERIC,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cz_eval_hash ON cazador_evaluaciones_ia(org_id, input_hash);
CREATE INDEX IF NOT EXISTS idx_cz_eval_cand ON cazador_evaluaciones_ia(candidato_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────
-- Decisiones (append-only) y seguimiento real contra simulado
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_decisiones (
  id                  BIGSERIAL PRIMARY KEY,
  org_id              UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  candidato_id        BIGINT NOT NULL REFERENCES cazador_candidatos(id) ON DELETE CASCADE,
  decision            TEXT NOT NULL CHECK (decision IN ('traer', 'testear', 'en_espera', 'descartar')),
  motivo_codigo       TEXT NOT NULL DEFAULT 'otro'
                      CHECK (motivo_codigo IN ('sin_demanda', 'margen', 'moq', 'intervencion', 'marca', 'competencia_internacional',
                                               'competencia', 'temporada', 'capital', 'devoluciones', 'ficha_dudosa', 'ticket_bajo',
                                               'oportunidad', 'otro')),
  motivo_texto        TEXT,
  cantidad_prueba     INT,
  score_al_decidir    INT,
  recomendacion_ia    SMALLINT,
  origen              TEXT NOT NULL DEFAULT 'app' CHECK (origen IN ('app', 'planilla')),
  decidido_por        UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_dec_cand ON cazador_decisiones(candidato_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cz_dec_org  ON cazador_decisiones(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cazador_seguimiento (
  id                       BIGSERIAL PRIMARY KEY,
  org_id                   UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  candidato_id             BIGINT NOT NULL REFERENCES cazador_candidatos(id) ON DELETE CASCADE,
  producto_id              BIGINT REFERENCES productos(id) ON DELETE SET NULL,
  mes                      DATE NOT NULL,
  unidades_reales          INT NOT NULL DEFAULT 0,
  precio_prom_real         NUMERIC,
  margen_real              NUMERIC,
  unidades_simuladas_base  NUMERIC,
  desvio_pct               NUMERIC,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidato_id, mes)
);

-- ──────────────────────────────────────────────────────────────
-- Reglas y perfil de importador (versionados: cada cambio es una fila nueva)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_reglas (
  id             BIGSERIAL PRIMARY KEY,
  org_id         UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  tipo           TEXT NOT NULL CHECK (tipo IN ('filtro', 'peso')),
  clave          TEXT NOT NULL,
  valor          JSONB NOT NULL,
  modo           TEXT CHECK (modo IN ('excluir', 'marcar')),
  activo         BOOLEAN NOT NULL DEFAULT true,
  version        INT NOT NULL DEFAULT 1,
  motivo_cambio  TEXT,
  cambiado_por   UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, tipo, clave, version)
);

CREATE OR REPLACE VIEW cazador_reglas_vigentes WITH (security_invoker = true) AS
  SELECT DISTINCT ON (org_id, tipo, clave) *
    FROM cazador_reglas
   ORDER BY org_id, tipo, clave, version DESC;

CREATE TABLE IF NOT EXISTS cazador_perfil (
  id            BIGSERIAL PRIMARY KEY,
  org_id        UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  version       INT NOT NULL DEFAULT 1,
  contenido_md  TEXT NOT NULL DEFAULT '',
  supuestos     JSONB NOT NULL DEFAULT '{}'::JSONB,
  creado_por    UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, version)
);

CREATE OR REPLACE VIEW cazador_perfil_vigente WITH (security_invoker = true) AS
  SELECT DISTINCT ON (org_id) *
    FROM cazador_perfil
   ORDER BY org_id, version DESC;

-- ──────────────────────────────────────────────────────────────
-- Tabla arancelaria e intervenciones. org_id NULL = tabla base compartida
-- (la carga el servidor; cada org puede agregar o pisar posiciones propias)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ncm_restricciones (
  id               BIGSERIAL PRIMARY KEY,
  org_id           UUID REFERENCES orgs(id) ON DELETE CASCADE,
  ncm              TEXT NOT NULL,
  descripcion      TEXT,
  di_pct           NUMERIC,
  te_pct           NUMERIC,
  iva_pct          NUMERIC,
  iva_adic_pct     NUMERIC,
  ganancias_pct    NUMERIC,
  iibb_pct         NUMERIC,
  intervenciones   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  licencias        TEXT,
  notas            TEXT,
  fuente           TEXT,
  actualizado_at   DATE,
  verificado_por   UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ncm_org ON ncm_restricciones(org_id, ncm) NULLS NOT DISTINCT;

-- ──────────────────────────────────────────────────────────────
-- Servidor: cola de trabajos, gasto de IA y límites por fuente
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cazador_jobs (
  id          BIGSERIAL PRIMARY KEY,
  org_id      UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  run_id      BIGINT REFERENCES cazador_barrido_runs(id) ON DELETE CASCADE,
  tipo        TEXT NOT NULL,
  payload     JSONB NOT NULL DEFAULT '{}'::JSONB,
  estado      TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'corriendo', 'ok', 'error')),
  intentos    INT NOT NULL DEFAULT 0,
  run_after   TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at   TIMESTAMPTZ,
  last_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_jobs_pend ON cazador_jobs(estado, run_after) WHERE estado = 'pendiente';

CREATE TABLE IF NOT EXISTS cazador_costos_ia (
  id                 BIGSERIAL PRIMARY KEY,
  org_id             UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  fecha              DATE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE,
  modelo             TEXT NOT NULL,
  operacion          TEXT NOT NULL CHECK (operacion IN ('extraccion', 'prefiltro', 'evaluacion')),
  tokens_in          INT NOT NULL DEFAULT 0,
  tokens_cache_read  INT NOT NULL DEFAULT 0,
  tokens_cache_write INT NOT NULL DEFAULT 0,
  tokens_out         INT NOT NULL DEFAULT 0,
  costo_usd          NUMERIC NOT NULL DEFAULT 0,
  candidato_id       BIGINT REFERENCES cazador_candidatos(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cz_costos_org_fecha ON cazador_costos_ia(org_id, fecha);

CREATE TABLE IF NOT EXISTS cazador_rate_limits (
  clave          TEXT PRIMARY KEY,
  tokens         NUMERIC NOT NULL,
  actualizado_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Toma N trabajos pendientes sin pisarse con otra instancia del worker
CREATE OR REPLACE FUNCTION cazador_tomar_jobs(p_limite INT DEFAULT 10)
RETURNS SETOF cazador_jobs AS $$
  UPDATE cazador_jobs j
     SET estado = 'corriendo', locked_at = now(), intentos = j.intentos + 1
   WHERE j.id IN (
     SELECT id FROM cazador_jobs
      WHERE (estado = 'pendiente' AND run_after <= now())
         OR (estado = 'corriendo' AND locked_at < now() - interval '10 minutes')
      ORDER BY run_after
      LIMIT p_limite
      FOR UPDATE SKIP LOCKED)
  RETURNING j.*;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;
REVOKE EXECUTE ON FUNCTION cazador_tomar_jobs(INT) FROM PUBLIC, anon, authenticated;

-- Token bucket: true si hay cupo para una llamada más a la fuente
CREATE OR REPLACE FUNCTION cazador_consumir_cupo(p_clave TEXT, p_capacidad NUMERIC, p_por_segundo NUMERIC)
RETURNS BOOLEAN AS $$
DECLARE
  v_tokens NUMERIC;
BEGIN
  INSERT INTO cazador_rate_limits (clave, tokens, actualizado_at)
  VALUES (p_clave, p_capacidad, now())
  ON CONFLICT (clave) DO UPDATE
     SET tokens = LEAST(p_capacidad, cazador_rate_limits.tokens
                  + EXTRACT(EPOCH FROM (now() - cazador_rate_limits.actualizado_at)) * p_por_segundo),
         actualizado_at = now()
  RETURNING tokens INTO v_tokens;
  IF v_tokens >= 1 THEN
    UPDATE cazador_rate_limits SET tokens = tokens - 1 WHERE clave = p_clave;
    RETURN true;
  END IF;
  RETURN false;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
REVOKE EXECUTE ON FUNCTION cazador_consumir_cupo(TEXT, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;

-- ──────────────────────────────────────────────────────────────
-- updated_at automático
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION cazador_touch_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_cz_cand_updated ON cazador_candidatos;
CREATE TRIGGER trg_cz_cand_updated BEFORE UPDATE ON cazador_candidatos
  FOR EACH ROW EXECUTE FUNCTION cazador_touch_updated_at();
DROP TRIGGER IF EXISTS trg_cz_barr_updated ON cazador_barridos;
CREATE TRIGGER trg_cz_barr_updated BEFORE UPDATE ON cazador_barridos
  FOR EACH ROW EXECUTE FUNCTION cazador_touch_updated_at();

-- ──────────────────────────────────────────────────────────────
-- RLS
-- ──────────────────────────────────────────────────────────────
DO $$
DECLARE
  t TEXT;
  -- lectura de la org + escritura completa para admin/operador
  editables TEXT[] := ARRAY['cazador_familias', 'cazador_barridos', 'cazador_candidatos', 'cazador_cotizaciones', 'cazador_simulaciones'];
  -- lectura de la org + solo agregar (historial)
  agregables TEXT[] := ARRAY['cazador_observaciones', 'cazador_decisiones', 'cazador_reglas', 'cazador_perfil', 'cazador_barrido_runs'];
  -- lectura de la org; las escribe solo el servidor
  servidor TEXT[] := ARRAY['cazador_evaluaciones_ia', 'cazador_costos_ia', 'cazador_jobs', 'cazador_seguimiento'];
  escribe TEXT := 'org_id = my_org_id() AND my_role() IN (''admin'', ''operador'')';
BEGIN
  FOREACH t IN ARRAY editables || agregables || servidor LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "cz_select" ON %I', t);
    EXECUTE format('CREATE POLICY "cz_select" ON %I FOR SELECT USING (org_id = my_org_id())', t);
  END LOOP;
  FOREACH t IN ARRAY editables || agregables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "cz_insert" ON %I', t);
    EXECUTE format('CREATE POLICY "cz_insert" ON %I FOR INSERT WITH CHECK (%s)', t, escribe);
  END LOOP;
  FOREACH t IN ARRAY editables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "cz_update" ON %I', t);
    EXECUTE format('CREATE POLICY "cz_update" ON %I FOR UPDATE USING (%s) WITH CHECK (%s)', t, escribe, escribe);
    EXECUTE format('DROP POLICY IF EXISTS "cz_delete" ON %I', t);
    EXECUTE format('CREATE POLICY "cz_delete" ON %I FOR DELETE USING (%s)', t, escribe);
  END LOOP;
END $$;

-- ncm: la tabla base (org_id NULL) la ve todo el mundo pero solo la escribe el servidor
ALTER TABLE ncm_restricciones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "ncm_select" ON ncm_restricciones;
DROP POLICY IF EXISTS "ncm_insert" ON ncm_restricciones;
DROP POLICY IF EXISTS "ncm_update" ON ncm_restricciones;
DROP POLICY IF EXISTS "ncm_delete" ON ncm_restricciones;
CREATE POLICY "ncm_select" ON ncm_restricciones FOR SELECT USING (org_id IS NULL OR org_id = my_org_id());
CREATE POLICY "ncm_insert" ON ncm_restricciones FOR INSERT WITH CHECK (org_id = my_org_id() AND my_role() IN ('admin', 'operador'));
CREATE POLICY "ncm_update" ON ncm_restricciones FOR UPDATE
  USING (org_id = my_org_id() AND my_role() IN ('admin', 'operador'))
  WITH CHECK (org_id = my_org_id() AND my_role() IN ('admin', 'operador'));
CREATE POLICY "ncm_delete" ON ncm_restricciones FOR DELETE USING (org_id = my_org_id() AND my_role() IN ('admin', 'operador'));

-- Límites por fuente: solo el servidor
ALTER TABLE cazador_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cazador_rate_limits FROM anon, authenticated;

