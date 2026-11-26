-- Seguridad multi-tenant — ver docs/cazador/PLAN.md §1.2
-- Idempotente: se puede correr más de una vez, y sirve tanto si las migraciones
-- de mayo/junio están aplicadas como si no.
--
-- Cierra:
--   a) un usuario podía cambiarse role, plan, status y org_id desde el cliente
--      (y con otro org_id leía y escribía los datos de esa org)
--   b) orgs sin RLS: cualquiera listaba las orgs y los emails de quienes se registraron
--   c) payments sin RLS
--   d) approve_org_plan() ejecutable por cualquier usuario (se subía a 'pro')
--   e) snapshot_org_margins() y snapshot_producto_margin() sin chequeo de org
--   f) políticas de admin con subconsulta a profiles dentro de profiles
--      ("infinite recursion detected in policy"): rompían toda lectura de perfiles

-- ──────────────────────────────────────────────────────────────
-- Helpers SECURITY DEFINER con search_path fijo
-- ──────────────────────────────────────────────────────────────
ALTER FUNCTION my_org_id()       SET search_path = public, pg_temp;
ALTER FUNCTION my_role()         SET search_path = public, pg_temp;
ALTER FUNCTION handle_new_user() SET search_path = public, pg_temp;

-- ──────────────────────────────────────────────────────────────
-- a) Columnas privilegiadas de profiles
-- ──────────────────────────────────────────────────────────────
-- Sin usuario en la request (service role, SQL editor, triggers) no hay
-- restricción. Con usuario: org_id, plan e id no se tocan nunca, y nadie
-- cambia su propio role ni su propio status. Compara vía jsonb para no
-- depender de que existan las columnas plan y status.
CREATE OR REPLACE FUNCTION protect_profile_columns() RETURNS trigger AS $$
DECLARE
  n JSONB := to_jsonb(NEW);
  o JSONB := to_jsonb(OLD);
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF n->'id' IS DISTINCT FROM o->'id'
     OR n->'org_id' IS DISTINCT FROM o->'org_id'
     OR n->'plan' IS DISTINCT FROM o->'plan' THEN
    RAISE EXCEPTION 'No autorizado: la org y el plan solo se cambian desde el servidor'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.id = auth.uid()
     AND (n->'role' IS DISTINCT FROM o->'role' OR n->'status' IS DISTINCT FROM o->'status') THEN
    RAISE EXCEPTION 'No autorizado: no podés cambiar tu propio rol ni tu estado'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_protect_profile_columns ON profiles;
CREATE TRIGGER trg_protect_profile_columns
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION protect_profile_columns();

DROP POLICY IF EXISTS "owner update" ON profiles;
CREATE POLICY "owner update" ON profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- ──────────────────────────────────────────────────────────────
-- f) Políticas de admin sin recursión (my_org_id y my_role son SECURITY DEFINER)
-- ──────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "admins_read_org_profiles"   ON profiles;
DROP POLICY IF EXISTS "admins_update_org_profiles" ON profiles;

CREATE POLICY "admins_read_org_profiles" ON profiles FOR SELECT
  USING (org_id = my_org_id());

CREATE POLICY "admins_update_org_profiles" ON profiles FOR UPDATE
  USING (id <> auth.uid() AND org_id = my_org_id() AND my_role() = 'admin')
  WITH CHECK (org_id = my_org_id());

-- ──────────────────────────────────────────────────────────────
-- b) orgs: cada usuario ve solo la suya. Sin políticas de escritura:
--    las orgs las crea handle_new_user()
-- ──────────────────────────────────────────────────────────────
ALTER TABLE orgs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "org read own" ON orgs;
CREATE POLICY "org read own" ON orgs FOR SELECT USING (id = my_org_id());

-- ──────────────────────────────────────────────────────────────
-- c) y d) Billing (si la migración de billing está aplicada)
-- ──────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.payments') IS NOT NULL THEN
    ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "payments read own org" ON payments;
    -- Solo lectura de la propia org; los pagos los escribe el webhook con service role
    CREATE POLICY "payments read own org" ON payments FOR SELECT USING (org_id = my_org_id());
  END IF;

  IF to_regprocedure('public.approve_org_plan(uuid, text)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION approve_org_plan(UUID, TEXT) FROM PUBLIC, anon, authenticated;
    ALTER FUNCTION approve_org_plan(UUID, TEXT) SET search_path = public, pg_temp;
  END IF;
END $$;

-- ──────────────────────────────────────────────────────────────
-- e) Snapshots de margen (si la migración de junio está aplicada)
-- ──────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regprocedure('public.snapshot_producto_margin(bigint)') IS NOT NULL THEN
    -- Solo se llama desde snapshot_org_margins (que corre como su dueño) o desde el cron
    REVOKE EXECUTE ON FUNCTION snapshot_producto_margin(BIGINT) FROM PUBLIC, anon, authenticated;
    ALTER FUNCTION snapshot_producto_margin(BIGINT) SET search_path = public, pg_temp;
  END IF;

  IF to_regprocedure('public.snapshot_org_margins(uuid)') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION snapshot_org_margins(p_org_id UUID)
      RETURNS INT AS $body$
      DECLARE
        v_count INT := 0;
        r RECORD;
      BEGIN
        -- Desde el cliente, solo la propia org. Sin usuario (cron), cualquiera.
        IF auth.uid() IS NOT NULL AND p_org_id IS DISTINCT FROM my_org_id() THEN
          RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
        END IF;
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
      $body$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
    $fn$;
    REVOKE EXECUTE ON FUNCTION snapshot_org_margins(UUID) FROM PUBLIC, anon;
    GRANT  EXECUTE ON FUNCTION snapshot_org_margins(UUID) TO authenticated;
  END IF;
END $$;
