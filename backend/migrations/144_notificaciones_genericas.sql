-- Migración 144: notificaciones genéricas in-app.
-- Reconstruida desde el esquema real de la base de datos (la versión original no
-- estaba versionada en el repositorio). Es idempotente.

CREATE TABLE IF NOT EXISTS notificaciones (
  id           BIGSERIAL PRIMARY KEY,
  usuario_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tipo         VARCHAR NOT NULL,
  titulo       VARCHAR NOT NULL,
  mensaje      TEXT,
  url          TEXT,
  entidad_tipo VARCHAR,
  entidad_id   UUID,
  metadata     JSONB,
  dedup_key    VARCHAR NOT NULL UNIQUE,
  leida        BOOLEAN NOT NULL DEFAULT FALSE,
  leida_en     TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days')
);

CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario
  ON notificaciones (usuario_id, leida, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notificaciones_expira
  ON notificaciones (expires_at);
