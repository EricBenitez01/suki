-- Cazador fase 4: plan "cazador" (el Cazador como plan superior de Arribo)
-- Los límites de cada plan viven en src/lib/cazador/planes.js y los aplica el servidor.
-- El plan se cambia solo desde el servidor (ver protect_profile_columns en 20261126_seguridad_roles.sql).
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_plan_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_plan_check CHECK (plan IN ('starter', 'pro', 'cazador'));
