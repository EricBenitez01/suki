-- Avisos de seguridad de Supabase: funciones SECURITY DEFINER llamables sin login.
-- my_org_id y my_role las necesitan los usuarios logueados (las usan las políticas de RLS);
-- sin login no tienen nada que devolver. handle_new_user es un trigger: nadie la llama por RPC.
REVOKE EXECUTE ON FUNCTION my_org_id() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION my_org_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION my_role() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION handle_new_user() FROM PUBLIC, anon, authenticated;
