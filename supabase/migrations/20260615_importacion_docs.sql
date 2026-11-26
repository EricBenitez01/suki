-- Sprint — Documentos de importación
-- Tabla importacion_docs (metadata) + bucket de Storage 'importacion-docs' + RLS org-scoped.
-- Los archivos se guardan en Storage bajo: {org_id}/{importacion_id}/{uuid}.{ext}

-- ──────────────────────────────────────────────────────────────
-- Tabla de metadata de documentos (factura comercial, packing list, BL, despacho, etc.)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS importacion_docs (
  id              BIGSERIAL PRIMARY KEY,
  org_id          UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  importacion_id  BIGINT NOT NULL REFERENCES importaciones(id) ON DELETE CASCADE,
  -- Tipo de documento de comercio exterior
  kind            TEXT NOT NULL DEFAULT 'otro'
                  CHECK (kind IN ('factura', 'packing_list', 'bl', 'despacho', 'certificado', 'otro')),
  -- Ruta dentro del bucket de Storage (no la URL pública)
  storage_path    TEXT NOT NULL,
  file_name       TEXT NOT NULL,
  mime_type       TEXT,
  size_bytes      BIGINT,
  notas           TEXT,
  uploaded_by     UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_importacion_docs_imp
  ON importacion_docs(importacion_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_importacion_docs_org
  ON importacion_docs(org_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────
-- RLS — scoped al org del usuario
-- ──────────────────────────────────────────────────────────────
ALTER TABLE importacion_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "docs_read_own_org"   ON importacion_docs;
DROP POLICY IF EXISTS "docs_insert_own_org" ON importacion_docs;
DROP POLICY IF EXISTS "docs_delete_own_org" ON importacion_docs;

CREATE POLICY "docs_read_own_org"
  ON importacion_docs FOR SELECT
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "docs_insert_own_org"
  ON importacion_docs FOR INSERT
  WITH CHECK (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));
CREATE POLICY "docs_delete_own_org"
  ON importacion_docs FOR DELETE
  USING (org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1));

-- ──────────────────────────────────────────────────────────────
-- Storage bucket privado para los archivos
-- ──────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public)
VALUES ('importacion-docs', 'importacion-docs', false)
ON CONFLICT (id) DO NOTHING;

-- Política de Storage: el usuario solo accede a objetos cuyo primer
-- segmento de path = su org_id. Path: {org_id}/{importacion_id}/{archivo}
DROP POLICY IF EXISTS "imp_docs_read_own_org"   ON storage.objects;
DROP POLICY IF EXISTS "imp_docs_insert_own_org" ON storage.objects;
DROP POLICY IF EXISTS "imp_docs_delete_own_org" ON storage.objects;

CREATE POLICY "imp_docs_read_own_org"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'importacion-docs'
    AND (storage.foldername(name))[1] = (SELECT org_id::text FROM profiles WHERE id = auth.uid() LIMIT 1)
  );

CREATE POLICY "imp_docs_insert_own_org"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'importacion-docs'
    AND (storage.foldername(name))[1] = (SELECT org_id::text FROM profiles WHERE id = auth.uid() LIMIT 1)
  );

CREATE POLICY "imp_docs_delete_own_org"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'importacion-docs'
    AND (storage.foldername(name))[1] = (SELECT org_id::text FROM profiles WHERE id = auth.uid() LIMIT 1)
  );
