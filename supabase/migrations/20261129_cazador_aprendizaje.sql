-- Cazador fase 3: cada decisión guarda los criterios del puntaje en el momento de decidir,
-- para recalibrar los pesos con lo que el dueño efectivamente aprobó o descartó.
ALTER TABLE cazador_decisiones ADD COLUMN IF NOT EXISTS criterios JSONB;
