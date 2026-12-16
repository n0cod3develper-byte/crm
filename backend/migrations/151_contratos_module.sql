-- ============================================================
-- Migración 151: Módulo de Control de Contratos
-- Fecha: 2026-12-01
--
-- Crea contratos, responsables, historial de ajustes y alertas;
-- agrega el tipo de entidad CONTRATO a documentos y siembra RBAC.
-- ============================================================

-- ─── Contratos ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contratos (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id                  UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  codigo                      VARCHAR(50) NOT NULL,
  objeto                      TEXT,
  fecha_inicio                DATE NOT NULL,
  fecha_fin                   DATE,
  periodicidad_ajuste_meses   SMALLINT NOT NULL DEFAULT 12
                              CHECK (periodicidad_ajuste_meses BETWEEN 1 AND 60),
  fecha_proximo_ajuste        DATE NOT NULL,
  tarifa_vigente              NUMERIC(15,2) NOT NULL DEFAULT 0
                              CHECK (tarifa_vigente >= 0),
  moneda                      VARCHAR(3) NOT NULL DEFAULT 'COP',
  unidad_tarifa               VARCHAR(50),
  estado                      VARCHAR(20) NOT NULL DEFAULT 'VIGENTE'
                              CHECK (estado IN ('VIGENTE','TERMINADO','ANULADO')),
  documento_id                UUID REFERENCES documentos(id) ON DELETE SET NULL,
  documento_url               TEXT,
  observaciones               TEXT,
  created_by                  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by                  UUID REFERENCES users(id) ON DELETE SET NULL,
  anulado_por                 UUID REFERENCES users(id) ON DELETE SET NULL,
  anulado_at                  TIMESTAMPTZ,
  motivo_anulacion            TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contratos_codigo_empresa_unique UNIQUE (empresa_id, codigo),
  CONSTRAINT contratos_fechas_check CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio)
);

CREATE INDEX IF NOT EXISTS idx_contratos_empresa ON contratos(empresa_id);
CREATE INDEX IF NOT EXISTS idx_contratos_fecha_ajuste ON contratos(fecha_proximo_ajuste);
CREATE INDEX IF NOT EXISTS idx_contratos_estado ON contratos(estado);

-- ─── Responsables ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contrato_responsables (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contrato_id   UUID NOT NULL REFERENCES contratos(id) ON DELETE CASCADE,
  usuario_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tipo          VARCHAR(10) NOT NULL DEFAULT 'PRINCIPAL'
                CHECK (tipo IN ('PRINCIPAL','COPIA')),
  activo        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contrato_responsables_unique UNIQUE (contrato_id, usuario_id)
);

CREATE INDEX IF NOT EXISTS idx_contrato_responsables_usuario
  ON contrato_responsables(usuario_id, activo);

-- ─── Historial de ajustes ────────────────────────────────────
CREATE TABLE IF NOT EXISTS contrato_ajustes (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contrato_id       UUID NOT NULL REFERENCES contratos(id) ON DELETE CASCADE,
  fecha_efectiva    DATE NOT NULL,
  tarifa_anterior   NUMERIC(15,2) NOT NULL,
  tarifa_nueva      NUMERIC(15,2) NOT NULL CHECK (tarifa_nueva >= 0),
  porcentaje        NUMERIC(7,2),
  aplicado_por      UUID REFERENCES users(id) ON DELETE SET NULL,
  nota              TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contrato_ajustes_ciclo_unique UNIQUE (contrato_id, fecha_efectiva)
);

CREATE INDEX IF NOT EXISTS idx_contrato_ajustes_contrato
  ON contrato_ajustes(contrato_id, fecha_efectiva DESC);

-- ─── Alertas ─────────────────────────────────────────────────
-- Las alertas EMAIL son una por contrato/ciclo/tipo (un correo con todos
-- los destinatarios). Las de CALENDARIO son una por usuario.
CREATE TABLE IF NOT EXISTS contrato_alertas (
  id                    BIGSERIAL PRIMARY KEY,
  contrato_id           UUID NOT NULL REFERENCES contratos(id) ON DELETE CASCADE,
  ciclo_ajuste          DATE NOT NULL,
  tipo_alerta           VARCHAR(10) NOT NULL
                        CHECK (tipo_alerta IN ('T-60','T-30','T-15','T-7','VENCIDO','DIA_AJUSTE')),
  canal                 VARCHAR(10) NOT NULL CHECK (canal IN ('EMAIL','CALENDARIO')),
  usuario_id            UUID REFERENCES users(id) ON DELETE CASCADE,
  destinatarios_email   TEXT[] NOT NULL DEFAULT '{}',
  fecha_programada      DATE NOT NULL,
  estado                VARCHAR(15) NOT NULL DEFAULT 'PENDIENTE'
                        CHECK (estado IN ('PENDIENTE','ENVIADA','ERROR','CANCELADA')),
  reintentable          BOOLEAN NOT NULL DEFAULT TRUE,
  graph_event_id        VARCHAR(255),
  intentos              SMALLINT NOT NULL DEFAULT 0,
  ultimo_error          TEXT,
  ultimo_error_codigo   VARCHAR(50),
  enviada_at            TIMESTAMPTZ,
  evento_borrado_at     TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS contrato_alertas_email_unique
  ON contrato_alertas(contrato_id, ciclo_ajuste, tipo_alerta, canal)
  WHERE canal = 'EMAIL';

CREATE UNIQUE INDEX IF NOT EXISTS contrato_alertas_calendario_unique
  ON contrato_alertas(contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id)
  WHERE canal = 'CALENDARIO';

CREATE INDEX IF NOT EXISTS idx_contrato_alertas_pendientes
  ON contrato_alertas(estado, fecha_programada);
CREATE INDEX IF NOT EXISTS idx_contrato_alertas_contrato_ciclo
  ON contrato_alertas(contrato_id, ciclo_ajuste);

-- ─── Configuración ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contratos_config (
  id                      SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  dias_alertas            INT[] NOT NULL DEFAULT '{60,30,15,7}',
  dias_escalamiento       INT[] NOT NULL DEFAULT '{7}',
  roles_destinatarios     TEXT[] NOT NULL DEFAULT '{}',
  roles_escalamiento      TEXT[] NOT NULL DEFAULT '{gerencia}',
  recordatorio_minutos    INT NOT NULL DEFAULT 1440
                          CHECK (recordatorio_minutos BETWEEN 0 AND 10080),
  evento_dia_ajuste       BOOLEAN NOT NULL DEFAULT TRUE,
  actualizado_por         UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO contratos_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ─── Documentos: permitir entidad CONTRATO ───────────────────
ALTER TABLE documentos DROP CONSTRAINT IF EXISTS documentos_entidad_tipo_check;
ALTER TABLE documentos ADD CONSTRAINT documentos_entidad_tipo_check
  CHECK (entidad_tipo IN ('EMPRESA','PROVEEDOR','OT','CONTRATO'));

-- ─── RBAC ────────────────────────────────────────────────────
INSERT INTO modulos_sistema (nombre, slug, icono, ruta_base, orden_menu)
VALUES ('Contratos', 'contratos', 'FileSignature', '/contratos', 6)
ON CONFLICT (slug) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  icono = EXCLUDED.icono,
  ruta_base = EXCLUDED.ruta_base,
  orden_menu = EXCLUDED.orden_menu;

INSERT INTO roles_permisos (
  rol_id, modulo_id, puede_ver, puede_crear, puede_editar,
  puede_eliminar, puede_exportar, puede_aprobar, puede_liquidar
)
SELECT r.id, m.id, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, FALSE
FROM roles r, modulos_sistema m
WHERE r.slug = 'admin' AND m.slug = 'contratos'
ON CONFLICT (rol_id, modulo_id) DO UPDATE SET
  puede_ver = TRUE, puede_crear = TRUE, puede_editar = TRUE,
  puede_eliminar = TRUE, puede_exportar = TRUE, puede_aprobar = TRUE;

INSERT INTO roles_permisos (
  rol_id, modulo_id, puede_ver, puede_crear, puede_editar,
  puede_eliminar, puede_exportar, puede_aprobar, puede_liquidar
)
SELECT r.id, m.id, TRUE, TRUE, TRUE, FALSE, TRUE, TRUE, FALSE
FROM roles r, modulos_sistema m
WHERE r.slug = 'gerencia' AND m.slug = 'contratos'
ON CONFLICT (rol_id, modulo_id) DO UPDATE SET
  puede_ver = TRUE, puede_crear = TRUE, puede_editar = TRUE,
  puede_eliminar = FALSE, puede_exportar = TRUE, puede_aprobar = TRUE;

INSERT INTO roles_permisos (
  rol_id, modulo_id, puede_ver, puede_crear, puede_editar,
  puede_eliminar, puede_exportar, puede_aprobar, puede_liquidar
)
SELECT r.id, m.id, TRUE, FALSE, FALSE, FALSE, TRUE, FALSE, FALSE
FROM roles r, modulos_sistema m
WHERE r.slug = 'consulta' AND m.slug = 'contratos'
ON CONFLICT (rol_id, modulo_id) DO UPDATE SET
  puede_ver = TRUE, puede_crear = FALSE, puede_editar = FALSE,
  puede_eliminar = FALSE, puede_exportar = TRUE, puede_aprobar = FALSE;
