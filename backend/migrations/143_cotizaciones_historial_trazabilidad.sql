-- Migración 143: trazabilidad de cotizaciones (historial inmutable) y bitácora de correos.
-- Reconstruida desde el esquema real de la base de datos (la versión original no
-- estaba versionada en el repositorio). Es idempotente para poder aplicarse
-- tanto en bases nuevas como en las que ya la tienen registrada.

-- ─── Bitácora de envíos de correo (cola con reintentos) ─────────────────────
CREATE TABLE IF NOT EXISTS notificaciones_email_log (
  id              BIGSERIAL PRIMARY KEY,
  dedup_key       VARCHAR NOT NULL UNIQUE,
  tipo_envio      VARCHAR NOT NULL CHECK (tipo_envio IN ('cliente', 'interno')),
  modulo          VARCHAR NOT NULL,
  entidad_tipo    VARCHAR,
  entidad_id      UUID,
  usuario_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  destinatarios   TEXT NOT NULL,
  cc              TEXT,
  asunto          VARCHAR NOT NULL,
  plantilla       VARCHAR,
  html_cuerpo     TEXT,
  adjunto_nombre  VARCHAR,
  adjunto_mime    VARCHAR,
  adjunto_tamano  INTEGER,
  estado          VARCHAR NOT NULL DEFAULT 'pendiente'
                  CHECK (estado IN ('pendiente', 'enviando', 'enviado', 'error', 'cancelado')),
  intentos        SMALLINT NOT NULL DEFAULT 0,
  max_intentos    SMALLINT NOT NULL DEFAULT 5,
  proximo_intento TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at       TIMESTAMPTZ,
  locked_by       TEXT,
  last_error      TEXT,
  message_id      TEXT,
  enviado_en      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_email_created
  ON notificaciones_email_log (created_at);
CREATE INDEX IF NOT EXISTS idx_notif_email_entidad
  ON notificaciones_email_log (modulo, entidad_tipo, entidad_id);
CREATE INDEX IF NOT EXISTS idx_notif_email_pendientes
  ON notificaciones_email_log (estado, proximo_intento)
  WHERE estado IN ('pendiente', 'enviando');

CREATE OR REPLACE FUNCTION notificaciones_email_log_touch()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notif_email_log_touch ON notificaciones_email_log;
CREATE TRIGGER trg_notif_email_log_touch
  BEFORE UPDATE ON notificaciones_email_log
  FOR EACH ROW EXECUTE FUNCTION notificaciones_email_log_touch();

-- ─── Historial inmutable de cotizaciones ────────────────────────────────────
CREATE TABLE IF NOT EXISTS cotizacion_historial (
  id                BIGSERIAL PRIMARY KEY,
  modulo            VARCHAR NOT NULL CHECK (modulo IN ('cliente', 'servicio')),
  cotizacion_id     UUID NOT NULL,
  cotizacion_numero VARCHAR NOT NULL,
  tipo              VARCHAR NOT NULL CHECK (tipo IN (
                      'CREACION', 'MODIFICACION', 'CAMBIO_ESTADO',
                      'DESCUENTO_AUTORIZADO', 'ENVIO_CLIENTE', 'ACEPTACION_OT',
                      'VENCIMIENTO', 'ARCHIVADO', 'RESTAURACION', 'VISTA',
                      'PDF_GENERADO', 'DESCUENTO_SOLICITADO', 'DESCUENTO_RECHAZADO'
                    )),
  estado_anterior   VARCHAR,
  estado_nuevo      VARCHAR,
  valor_anterior    JSONB,
  valor_nuevo       JSONB,
  nota              TEXT CHECK (nota IS NULL OR char_length(nota) <= 1000),
  origen            VARCHAR NOT NULL DEFAULT 'usuario' CHECK (origen IN (
                      'usuario', 'sistema', 'email', 'pdf',
                      'integracion_ot', 'job', 'backfill'
                    )),
  usuario_id        UUID,
  usuario_nombre    VARCHAR,
  empleado_id       UUID,
  empleado_nombre   VARCHAR,
  email_log_id      BIGINT,
  metadata          JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  registrado_en     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cotizacion_historial_cotizacion
  ON cotizacion_historial (modulo, cotizacion_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_cotizacion_historial_tipo
  ON cotizacion_historial (modulo, tipo, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cotizacion_historial_creacion
  ON cotizacion_historial (modulo, cotizacion_id)
  WHERE tipo = 'CREACION';

-- Inmutabilidad: prohíbe UPDATE y DELETE salvo borrado explícito vía
-- `SET LOCAL app.permite_borrar_historial = 'on'` (usado por pruebas/limpieza).
CREATE OR REPLACE FUNCTION cotizacion_historial_proteger()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.permite_borrar_historial', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'cotizacion_historial es inmutable: no se permite eliminar eventos (id=%)', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  RAISE EXCEPTION 'cotizacion_historial es inmutable: no se permite modificar eventos (id=%)', OLD.id
    USING ERRCODE = 'restrict_violation';
END;
$function$;

DROP TRIGGER IF EXISTS trg_cotizacion_historial_proteger ON cotizacion_historial;
CREATE TRIGGER trg_cotizacion_historial_proteger
  BEFORE DELETE OR UPDATE ON cotizacion_historial
  FOR EACH ROW EXECUTE FUNCTION cotizacion_historial_proteger();
