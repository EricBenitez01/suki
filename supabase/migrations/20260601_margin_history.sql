-- Sprint 1 — Margin Defender foundation
-- Creates 3 tables: margin_snapshots, alert_rules, alert_events
-- + indexes + RLS policies (org-scoped) + helper functions

-- ──────────────────────────────────────────────────────────────
-- margin_snapshots: daily/event-driven snapshot of margin per product
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS margin_snapshots (
  id              BIGSERIAL PRIMARY KEY,
  org_id          UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  producto_id     BIGINT NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  captured_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  captured_date   DATE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::DATE,
  -- Inputs at moment of snapshot
  precio_ars      NUMERIC,
  costo_unit_ars  NUMERIC,
  ml_pct          NUMERIC,
  ads_pct         NUMERIC,
  iva_pct         NUMERIC,
  iibb_pct        NUMERIC,
  otros_pct       NUMERIC,
  -- Computed outputs
  margen_ars      NUMERIC,
  margen_pct      NUMERIC,
  -- Source: 'cron' (daily snapshot), 'sale', 'manual', 'price_change', 'cost_change'
  source          TEXT NOT NULL DEFAULT 'cron'
                  CHECK (source IN ('cron', 'sale', 'manual', 'price_change', 'cost_change')),
  meta            JSONB DEFAULT '{}'::JSONB
);

CREATE INDEX IF NOT EXISTS idx_margin_snap_org_date
  ON margin_snapshots(org_id, captured_date DESC);
CREATE INDEX IF NOT EXISTS idx_margin_snap_producto_date
  ON margin_snapshots(producto_id, captured_date DESC);

-- One row per product per day (cron source only) — upserts replace prior intraday row
CREATE UNIQUE INDEX IF NOT EXISTS uq_margin_snap_daily
  ON margin_snapshots(producto_id, captured_date)
  WHERE source = 'cron';

-- ──────────────────────────────────────────────────────────────
-- alert_rules: user-configured rules per org
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alert_rules (
  id          BIGSERIAL PRIMARY KEY,
  org_id      UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  type        TEXT NOT NULL
              CHECK (type IN (
                'margin_drop_abs',   -- margen cae N puntos vs ayer/semana
                'margin_below_pct',  -- margen absoluto < X%
                'cost_up_pct',       -- costo unit sube > X%
                'price_change_ml',   -- competidor o nuestro precio cambió
                'iva_change',        -- tasa IVA del producto cambió
                'ml_fee_up',         -- ML aumentó comisión
                'stock_low'          -- stock < threshold
              )),
  -- scope: 'org' (todos los productos) o 'product:<id-bigint>'
  scope       TEXT NOT NULL DEFAULT 'org',
  threshold   NUMERIC,
  window_days INT DEFAULT 1,
  enabled     BOOLEAN NOT NULL DEFAULT true,
  channels    TEXT[] NOT NULL DEFAULT ARRAY['inapp'],
  created_by  UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_alert_rules_org_enabled
  ON alert_rules(org_id, enabled);

-- ──────────────────────────────────────────────────────────────
-- alert_events: triggered events log + inbox
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alert_events (
  id           BIGSERIAL PRIMARY KEY,
  org_id       UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  rule_id      BIGINT REFERENCES alert_rules(id) ON DELETE SET NULL,
  producto_id  BIGINT REFERENCES productos(id) ON DELETE CASCADE,
  type         TEXT NOT NULL,
  severity     TEXT NOT NULL DEFAULT 'info'
               CHECK (severity IN ('info', 'warning', 'critical')),
  title        TEXT NOT NULL,
  body         TEXT,
  payload      JSONB DEFAULT '{}'::JSONB,
  status       TEXT NOT NULL DEFAULT 'unread'
               CHECK (status IN ('unread', 'read', 'dismissed')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_alert_events_org_status_date
  ON alert_events(org_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alert_events_producto
  ON alert_events(producto_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────
-- RLS — every table scoped to user's org
-- ──────────────────────────────────────────────────────────────
ALTER TABLE margin_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_rules      ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_events     ENABLE ROW LEVEL SECURITY;

-- margin_snapshots
DROP POLICY IF EXISTS "snap_read_own_org"   ON margin_snapshots;
DROP POLICY IF EXISTS "snap_insert_own_org" ON margin_snapshots;
CREATE POLICY "snap_read_own_org"
  ON margin_snapshots FOR SELECT
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "snap_insert_own_org"
  ON margin_snapshots FOR INSERT
  WITH CHECK (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));

-- alert_rules
DROP POLICY IF EXISTS "rules_read_own_org"   ON alert_rules;
DROP POLICY IF EXISTS "rules_write_own_org"  ON alert_rules;
DROP POLICY IF EXISTS "rules_update_own_org" ON alert_rules;
DROP POLICY IF EXISTS "rules_delete_own_org" ON alert_rules;
CREATE POLICY "rules_read_own_org"
  ON alert_rules FOR SELECT
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "rules_write_own_org"
  ON alert_rules FOR INSERT
  WITH CHECK (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "rules_update_own_org"
  ON alert_rules FOR UPDATE
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "rules_delete_own_org"
  ON alert_rules FOR DELETE
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));

-- alert_events
DROP POLICY IF EXISTS "events_read_own_org"   ON alert_events;
DROP POLICY IF EXISTS "events_insert_own_org" ON alert_events;
DROP POLICY IF EXISTS "events_update_own_org" ON alert_events;
CREATE POLICY "events_read_own_org"
  ON alert_events FOR SELECT
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "events_insert_own_org"
  ON alert_events FOR INSERT
  WITH CHECK (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "events_update_own_org"
  ON alert_events FOR UPDATE
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));

-- ──────────────────────────────────────────────────────────────
-- Helper: snapshot a single product (idempotent for today)
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION snapshot_producto_margin(p_producto_id BIGINT)
RETURNS BIGINT AS $$
DECLARE
  v_id          BIGINT;
  v_org_id      UUID;
  v_precio      NUMERIC;
  v_costo       NUMERIC;
  v_ml          NUMERIC;
  v_ads         NUMERIC;
  v_iva         NUMERIC;
  v_iibb        NUMERIC;
  v_otros       NUMERIC;
  v_margen_ars  NUMERIC;
  v_margen_pct  NUMERIC;
BEGIN
  SELECT org_id, precio_actual, costo_unit_ars,
         COALESCE(ml_pct, 0), COALESCE(ads_pct, 0),
         COALESCE(iva_pct, 0), COALESCE(iibb_pct, 0), COALESCE(otros_pct, 0)
    INTO v_org_id, v_precio, v_costo, v_ml, v_ads, v_iva, v_iibb, v_otros
    FROM productos
   WHERE id = p_producto_id;

  IF v_precio IS NULL OR v_costo IS NULL THEN
    RETURN NULL;
  END IF;

  v_margen_ars := v_precio - v_costo
                  - (v_precio * (v_ml + v_ads + v_iva + v_iibb + v_otros) / 100.0);
  v_margen_pct := CASE WHEN v_precio > 0 THEN (v_margen_ars / v_precio) * 100 ELSE NULL END;

  INSERT INTO margin_snapshots (
    org_id, producto_id, precio_ars, costo_unit_ars,
    ml_pct, ads_pct, iva_pct, iibb_pct, otros_pct,
    margen_ars, margen_pct, source
  ) VALUES (
    v_org_id, p_producto_id, v_precio, v_costo,
    v_ml, v_ads, v_iva, v_iibb, v_otros,
    v_margen_ars, v_margen_pct, 'cron'
  )
  ON CONFLICT (producto_id, captured_date) WHERE source = 'cron'
  DO UPDATE SET
    precio_ars     = EXCLUDED.precio_ars,
    costo_unit_ars = EXCLUDED.costo_unit_ars,
    ml_pct         = EXCLUDED.ml_pct,
    ads_pct        = EXCLUDED.ads_pct,
    iva_pct        = EXCLUDED.iva_pct,
    iibb_pct       = EXCLUDED.iibb_pct,
    otros_pct      = EXCLUDED.otros_pct,
    margen_ars     = EXCLUDED.margen_ars,
    margen_pct     = EXCLUDED.margen_pct,
    captured_at    = now()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ──────────────────────────────────────────────────────────────
-- Helper: snapshot ALL products of an org (called by cron / edge fn)
-- ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION snapshot_org_margins(p_org_id UUID)
RETURNS INT AS $$
DECLARE
  v_count INT := 0;
  r RECORD;
BEGIN
  FOR r IN SELECT id FROM productos
            WHERE org_id = p_org_id
              AND precio_actual IS NOT NULL
              AND costo_unit_ars IS NOT NULL
  LOOP
    PERFORM snapshot_producto_margin(r.id);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
