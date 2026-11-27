-- Investigación web previa a la evaluación con IA: se registra como operación propia
-- (no consume el cupo de evaluaciones del plan) y se cuentan las búsquedas para el costo.

ALTER TABLE cazador_costos_ia DROP CONSTRAINT IF EXISTS cazador_costos_ia_operacion_check;
ALTER TABLE cazador_costos_ia ADD CONSTRAINT cazador_costos_ia_operacion_check
  CHECK (operacion IN ('extraccion', 'prefiltro', 'evaluacion', 'investigacion'));

ALTER TABLE cazador_costos_ia ADD COLUMN IF NOT EXISTS busquedas_web INT NOT NULL DEFAULT 0;
