-- Tokens de Mercado Libre cifrados en el servidor — ver docs/cazador/PLAN.md §1.3
-- Una conexión por org. Los tokens se cifran con AES-256-GCM en server/cifrado.js
-- (clave MELI_TOKEN_KEY, solo en Vercel). Ni anon ni authenticated pueden leer
-- ni escribir esta tabla: solo las funciones de /api con la service role.

CREATE TABLE IF NOT EXISTS meli_connections (
  org_id            UUID PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  meli_user_id      TEXT NOT NULL,
  access_token_enc  TEXT NOT NULL,
  refresh_token_enc TEXT,
  expires_at        TIMESTAMPTZ NOT NULL,
  scopes            TEXT,
  connected_by      UUID REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE meli_connections ENABLE ROW LEVEL SECURITY;
-- Sin políticas a propósito
REVOKE ALL ON meli_connections FROM anon, authenticated;
