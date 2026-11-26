-- Verificación de solo lectura para el SQL editor de Supabase.
-- Correr ANTES de aplicar 20261126_seguridad_roles.sql (para ver el estado real)
-- y DESPUÉS (para confirmar que quedó aplicada). No modifica nada.

-- 1. RLS por tabla (después del parche: orgs y payments en true)
SELECT tablename, rowsecurity
  FROM pg_tables
 WHERE schemaname = 'public'
 ORDER BY tablename;

-- 2. Políticas de profiles, orgs y payments
--    Después del parche: "owner update" con with_check, admins_* usando my_org_id()
SELECT tablename, policyname, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'public' AND tablename IN ('profiles', 'orgs', 'payments')
 ORDER BY tablename, policyname;

-- 3. Trigger de protección de columnas (después del parche: 1 fila)
SELECT tgname
  FROM pg_trigger
 WHERE tgrelid = 'public.profiles'::regclass AND tgname = 'trg_protect_profile_columns';

-- 4. Quién puede ejecutar las funciones sensibles
--    Después del parche: approve_org_plan y snapshot_producto_margin sin anon ni authenticated
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('approve_org_plan', 'snapshot_org_margins', 'snapshot_producto_margin')
 ORDER BY p.proname;
