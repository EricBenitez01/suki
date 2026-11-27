-- Radar web de los barridos: las ideas que salen de la búsqueda web se guardan
-- como observaciones con fuente 'web' (tendencia, con el porqué y sus fuentes).

ALTER TABLE cazador_observaciones DROP CONSTRAINT IF EXISTS cazador_observaciones_fuente_check;
ALTER TABLE cazador_observaciones ADD CONSTRAINT cazador_observaciones_fuente_check
  CHECK (fuente IN ('ml_trends', 'ml_highlights', 'ml_products', 'ml_items', 'ml_competencia',
                    'nubimetrics', 'keepa', 'google_trends', 'manual', 'proveedor', 'web'));
