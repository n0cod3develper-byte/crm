# FASE 1 — Diseño técnico: Control de Contratos con Ajuste Anual de Tarifa

**Proyecto:** CRM CARGAR S.A.S.  
**Fecha:** 2026-12-01  
**Rama de trabajo:** `feat/contratos-alertas` (creada desde `main`, sin commits todavía).  
**Estado:** diseño, sin implementación.  
**Base:** hallazgos de `reconocimiento-contratos.md`.

---

## 1. Resumen ejecutivo

Se propone un módulo nuevo `contratos` con CRUD completo (crear, consultar, editar y anular; sin borrado físico), responsables por contrato, historial de ajustes, programación idempotente de alertas por correo y calendario, y un job diario a las 06:00 America/Bogota protegido con advisory lock.

La integración de calendario se construye sobre el cliente Graph existente (`graphMailClient.js`) sin duplicar autenticación: se agrega un `graphCalendarService.js` que usa `POST/PATCH/DELETE /users/{email}/events` con `Calendars.ReadWrite` de aplicación. El usuario deberá agregar ese permiso en Entra ID, dar consentimiento y ampliar el grupo de la ApplicationAccessPolicy.

Se crean cuatro tablas (`contratos`, `contrato_responsables`, `contrato_ajustes`, `contrato_alertas`) y una de configuración (`contratos_config`). Dos migraciones nuevas: `150_fix_users_rol_id.sql` (reparación necesaria para entornos nuevos) y `151_contratos_module.sql`.

La UI reutiliza los patrones existentes: React Query, `Modal`, `SearchableSelect`, tablas y clases CSS actuales, importación Excel en 3 pasos y exportación con ExcelJS. Se integra en la campana mediante un endpoint propio de notificaciones de contratos y un cambio acotado en `Topbar.jsx`.

No se requieren dependencias nuevas. No se toca `main`: todo el trabajo va en `feat/contratos-alertas`.

---

## 2. Decisiones asumidas (D1–D9)

El Gate 0 fue aprobado sin respuestas explícitas a D1–D9. Se adoptan las recomendaciones por defecto; cualquier cambio se puede indicar en el Gate 1 sin rehacer el diseño.

| # | Decisión adoptada |
|---|---|
| D1 | `fecha_proximo_ajuste` es un campo propio por contrato, editable. Por defecto se calcula como `fecha_inicio + periodicidad_ajuste_meses`. |
| D2 | `fecha_fin` opcional (contrato indefinido permitido), con alerta de vencimiento propia. |
| D3 | 30 días obligatorio; 60 y 15 configurables en `contratos_config` (no hardcodeados). Se agrega además el tipo `VENCIDO`. |
| D4 | Destinatarios: responsables del contrato (principal/copia) + usuarios activos de los roles globales configurados. Solo usuarios con correo reciben alertas; el calendario requiere buzón M365 dentro de la política. |
| D5 | Evento de día completo en la fecha de la alerta T-30 y evento adicional el día del ajuste (`evento_dia_ajuste = true` por defecto). Cada evento se crea en el buzón de cada destinatario del correo de ese mismo tipo. |
| D6 | Tarifa vigente + historial `contrato_ajustes` (anterior, nueva, %, fecha efectiva, quién, nota). |
| D7 | `documento_url` con enlace al documento existente. No se crea almacenamiento nuevo ni se amplía `documentos.entidad_tipo` en v1. |
| D8 | Carga inicial por importación Excel con validación y vista previa; no se insertan datos a mano. |
| D9 | Se implementan T-15, T-7 (configurable) y VENCIDO. El escalamiento automático a gerencia queda como mejora posterior, salvo que se pida en v1. |

**Nota sobre “CRUD completo”:** se implementa crear, listar/consultar, editar y **anular** (borrado lógico de negocio, sin `DELETE` físico). No se ofrece borrado físico para preservar historial y auditoría.

---

## 3. Modelo de datos

### 3.1 Migración `150_fix_users_rol_id.sql` (reparación previa)

Motivo: `users.rol_id` se usa en `auth.js` pero ninguna migración lo crea; una base nueva fallaría. Es idempotente y solo agrega lo que el código ya asume.

```sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS rol_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'users'
      AND c.contype = 'f'
      AND pg_get_constraintdef(c.oid) ILIKE '%REFERENCES roles%'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_rol_id_fkey
      FOREIGN KEY (rol_id) REFERENCES roles(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_rol_id ON users(rol_id);
```

> Esta migración toca una tabla existente. **Requiere autorización explícita en el Gate 1.**

### 3.2 Migración `151_contratos_module.sql`

```sql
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

CREATE TABLE IF NOT EXISTS contrato_alertas (
  id                    BIGSERIAL PRIMARY KEY,
  contrato_id           UUID NOT NULL REFERENCES contratos(id) ON DELETE CASCADE,
  ciclo_ajuste          DATE NOT NULL,
  tipo_alerta           VARCHAR(10) NOT NULL
                        CHECK (tipo_alerta IN ('T-60','T-30','T-15','T-7','VENCIDO','DIA_AJUSTE')),
  canal                 VARCHAR(10) NOT NULL CHECK (canal IN ('EMAIL','CALENDARIO')),
  usuario_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  destinatario_email    VARCHAR(255) NOT NULL,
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
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contrato_alertas_unique
    UNIQUE (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id)
);

CREATE INDEX IF NOT EXISTS idx_contrato_alertas_pendientes
  ON contrato_alertas(estado, fecha_programada);
CREATE INDEX IF NOT EXISTS idx_contrato_alertas_contrato_ciclo
  ON contrato_alertas(contrato_id, ciclo_ajuste);

CREATE TABLE IF NOT EXISTS contratos_config (
  id                      SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  dias_alertas            INT[] NOT NULL DEFAULT '{60,30,15}',
  dias_seguimiento        INT[] NOT NULL DEFAULT '{7}',
  roles_destinatarios     TEXT[] NOT NULL DEFAULT '{}',
  recordatorio_minutos    INT NOT NULL DEFAULT 1440,
  evento_dia_ajuste       BOOLEAN NOT NULL DEFAULT TRUE,
  actualizado_por         UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO contratos_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
```

### 3.3 Semilla RBAC

```sql
INSERT INTO modulos_sistema (nombre, slug, icono, ruta_base, orden_menu)
VALUES ('Contratos', 'contratos', 'FileSignature', '/contratos', 6)
ON CONFLICT (slug) DO NOTHING;

-- admin: todos los permisos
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

-- gerencia
INSERT INTO roles_permisos (
  rol_id, modulo_id, puede_ver, puede_crear, puede_editar,
  puede_eliminar, puede_exportar, puede_aprobar
)
SELECT r.id, m.id, TRUE, TRUE, TRUE, FALSE, TRUE, TRUE
FROM roles r, modulos_sistema m
WHERE r.slug = 'gerencia' AND m.slug = 'contratos'
ON CONFLICT (rol_id, modulo_id) DO UPDATE SET
  puede_ver = TRUE, puede_crear = TRUE, puede_editar = TRUE,
  puede_exportar = TRUE, puede_aprobar = TRUE;

-- consulta
INSERT INTO roles_permisos (rol_id, modulo_id, puede_ver, puede_exportar)
SELECT r.id, m.id, TRUE, TRUE
FROM roles r, modulos_sistema m
WHERE r.slug = 'consulta' AND m.slug = 'contratos'
ON CONFLICT (rol_id, modulo_id) DO UPDATE SET
  puede_ver = TRUE, puede_exportar = TRUE;
```

Roles reales disponibles: `admin`, `gerencia`, `consulta`, `contabilidad`, `facturador`, `gestion_humana`, `mantenimiento`, `tecnico`, `comprador`, `almacenista`, `supervisor_mant`, `aprobador_1/2/3`. No se crean roles nuevos.

### 3.4 Estados

En base se guarda solo el ciclo de vida: `VIGENTE`, `TERMINADO`, `ANULADO`.  
La API devuelve un `estado_calculado` con los cinco estados del negocio, sin depender del job:

| Condición (evaluada con `CURRENT_DATE` en America/Bogota) | Estado mostrado |
|---|---|
| `estado = 'ANULADO'` | `ANULADO` |
| `estado = 'TERMINADO'` o `fecha_fin < CURRENT_DATE` | `TERMINADO` |
| `fecha_proximo_ajuste < CURRENT_DATE` | `VENCIDO` |
| `fecha_proximo_ajuste <= CURRENT_DATE + 60` | `POR_AJUSTAR` |
| resto | `VIGENTE` |

Así se evita que un job caído deje estados obsoletos. El filtro por estado en SQL usa la misma expresión `CASE`.

---

## 4. Reglas de negocio

### 4.1 Fechas

- `fecha_proximo_ajuste` se calcula con SQL, nunca con `Date` de JavaScript:
  `fecha_inicio + (periodicidad_ajuste_meses || ' months')::interval`.
- Al aplicar un ajuste, la nueva fecha se calcula desde el ciclo anterior, no desde el día de aplicación:
  ```
  nueva = fecha_proximo_ajuste + periodicidad
  mientras nueva <= fecha_efectiva: nueva += periodicidad
  ```
  Esto evita corrimientos por ajustes tardíos y respeta el aniversario.
- PostgreSQL trunca el día en meses sin ese día (31 ene + 1 mes = 28/29 feb; 29 feb + 12 meses = 28 feb). Se prueba explícitamente.
- `DATE` se maneja como texto `YYYY-MM-DD` en la API y en el job (`TO_CHAR`), para evitar el desfase de `toISOString()` (la base está en `America/Bogota`).
- Toda comparación “hoy” usa `CURRENT_DATE` de PostgreSQL, cuya zona es `America/Bogota`; el cron usa `timezone: 'America/Bogota'`.

### 4.2 Tarifa y ajuste

- `tarifa_vigente` es el valor actual; el historial guarda el anterior y el nuevo.
- El porcentaje se calcula en backend si no viene: `((nueva - anterior) / anterior) * 100`, redondeado a 2 decimales. Si `anterior = 0`, se guarda `NULL` y se exige nota.
- `fecha_efectiva` no puede ser anterior a la última registrada para el contrato.
- La aplicación de ajuste es transaccional y bloquea la fila (`SELECT ... FOR UPDATE`).
- El request incluye `fecha_proximo_ajuste_actual` como control optimista: si no coincide con la base, responde `409 CONFLICTO_CICLO` (evita doble aplicación desde dos pestañas).

### 4.3 Responsables

- Mínimo un `PRINCIPAL` activo con correo para poder programar alertas.
- Máximo 20 responsables; un usuario no puede repetirse (UNIQUE).
- Al cambiar responsables se reprograman alertas: se cancelan las pendientes de usuarios retirados y se crean las de los nuevos.
- Los roles globales de `contratos_config.roles_destinatarios` se expanden a usuarios activos en el momento de programar.
- Un usuario sin correo puede guardarse como responsable, pero la API devuelve una advertencia y no genera filas de alerta para él.

### 4.4 Anulación

- Requiere `motivo_anulacion` (10–500 caracteres).
- Pasa `estado = 'ANULADO'`, registra `anulado_por`/`anulado_at`, cancela alertas pendientes y elimina eventos de calendario.
- No se permite editar ni aplicar ajustes sobre un contrato anulado.
- No hay borrado físico.

---

## 5. API REST

Base: `/api/v1/contratos`. Todas las rutas requieren `authenticate` + `verificarPermiso`. Las rutas nominales van antes de `/:id`.

| Método | Ruta | Permiso | Descripción |
|---|---|---|---|
| GET | `/` | `ver` | Listado paginado con filtros y `estado_calculado` |
| GET | `/kpis` | `ver` | Contratos por ajustar 30/60/90, vencidos, activos |
| GET | `/proximos` | `ver` | Próximos ajustes (`?dias=90`) |
| GET | `/notificaciones` | `ver` | Alertas pendientes del usuario para la campana (máx. 10) |
| GET | `/export` | `exportar` | Excel con los filtros del listado (ExcelJS) |
| GET | `/import/plantilla` | `crear` | Plantilla `.xlsx` |
| POST | `/import/validar` | `crear` | Valida archivo (5 MB, 500 filas), no persiste |
| POST | `/import/confirmar` | `crear` | Revalida y confirma en transacción |
| GET | `/configuracion` | `ver` | Configuración vigente |
| PUT | `/configuracion` | `editar` + `soloAdmin` | Días de alerta, roles, recordatorio |
| POST | `/alertas/ejecutar` | `editar` + `soloAdmin` | Ejecuta el job manualmente (`{ dryRun }`) |
| GET | `/:id` | `ver` | Detalle + responsables + historial + alertas |
| POST | `/` | `crear` | Crea contrato y programa alertas |
| PUT | `/:id` | `editar` | Edita y reprograma si cambian fechas/responsables |
| POST | `/:id/aplicar-ajuste` | `aprobar` | Historial + nueva tarifa + nuevo ciclo |
| POST | `/:id/anular` | `aprobar` | Anula y cancela alertas/eventos |
| GET | `/:id/alertas` | `ver` | Historial de alertas |
| POST | `/:id/alertas/:alertaId/reenviar` | `editar` | Reintento manual de una alerta en `ERROR` |

### 5.1 Validaciones (Zod + reglas de servicio)

- `codigo`: 1–50, `trim`, mayúsculas, solo `[A-Z0-9._-]`; único por empresa.
- `empresa_id`: UUID existente y `deleted_at IS NULL`.
- `fecha_inicio`: fecha válida; no futura por defecto (configurable en UI).
- `fecha_fin`: opcional, `>= fecha_inicio`.
- `periodicidad_ajuste_meses`: entero 1–60.
- `fecha_proximo_ajuste`: fecha válida; si no viene, se calcula.
- `tarifa_vigente`: número >= 0, <= 9 999 999 999 999.99.
- `moneda`: 3 letras; por defecto `COP`.
- `documento_url`: solo `http://` o `https://`; máximo 1000 caracteres.
- `observaciones`, `objeto`, `nota`: máximo 2000; se escapan al renderizar.
- `responsables`: array 1–20, UUIDs existentes y activos, sin duplicados.
- `motivo_anulacion`: 10–500.

Errores: `400` validación de negocio, `422` Zod, `404` no encontrado, `409` duplicado/ciclo, `403` permisos.

### 5.2 Ejemplo de creación

```http
POST /api/v1/contratos
{
  "empresa_id": "uuid",
  "codigo": "CT-2026-001",
  "objeto": "Mantenimiento preventivo de montacargas",
  "fecha_inicio": "2026-01-15",
  "fecha_fin": null,
  "periodicidad_ajuste_meses": 12,
  "fecha_proximo_ajuste": "2027-01-15",
  "tarifa_vigente": 2500000,
  "moneda": "COP",
  "unidad_tarifa": "mensual",
  "documento_url": "https://...",
  "observaciones": "",
  "responsables": [
    { "usuario_id": "uuid", "tipo": "PRINCIPAL" },
    { "usuario_id": "uuid", "tipo": "COPIA" }
  ]
}
```

Respuesta `201` con el contrato, responsables y conteo de alertas programadas.

### 5.3 Aplicar ajuste

```http
POST /api/v1/contratos/:id/aplicar-ajuste
{
  "fecha_efectiva": "2027-01-15",
  "tarifa_nueva": 2875000,
  "porcentaje": 15,
  "nota": "Ajuste IPC 2026",
  "fecha_proximo_ajuste_actual": "2027-01-15"
}
```

Transacción:
1. `SELECT ... FOR UPDATE` del contrato; validar estado y ciclo esperado.
2. Insertar en `contrato_ajustes` (UNIQUE evita duplicado).
3. Actualizar `tarifa_vigente`, `fecha_proximo_ajuste` y `updated_by`.
4. Cancelar alertas `PENDIENTE` del ciclo anterior y marcar eventos para borrado.
5. Programar alertas del nuevo ciclo.
6. Registrar auditoría `APLICAR_AJUSTE` con tarifas y fechas.
7. `COMMIT`.

Respuesta `200` con contrato actualizado, ajuste e IDs de alertas nuevas. Si el ciclo no coincide: `409`.

---

## 6. Job diario de alertas

### 6.1 Arranque y concurrencia

- Archivo: `backend/src/jobs/contratosAlertas.job.js`.
- Cron: `0 6 * * *`, `timezone: 'America/Bogota'`.
- Arranque desde `app.js` junto a SOAT, condicionado a `CONTRATOS_JOB_ENABLED !== 'false'`.
- Lock: `pg_try_advisory_lock(987654321)` sobre un cliente dedicado del pool. Si no lo obtiene, termina sin error ni escritura. Se libera en `finally` con `pg_advisory_unlock`.
- Idempotencia adicional: UNIQUE de `contrato_alertas` + `ON CONFLICT DO NOTHING`.
- El job no procesa dos veces una fila `ENVIADA`; sí reintenta `ERROR` con `reintentable = true` e `intentos < 3`.

### 6.2 Algoritmo

```
hoy = SELECT CURRENT_DATE  (America/Bogota)
lock = pg_try_advisory_lock(987654321)
if (!lock) return { skipped: true }

contratos = SELECT ... FROM contratos
            WHERE estado = 'VIGENTE'
              AND fecha_proximo_ajuste IS NOT NULL

for contrato of contratos:
    asegurarAlertas(contrato)      // crea filas faltantes (ON CONFLICT)
    filas = SELECT alertas
            WHERE contrato_id = ...
              AND fecha_programada <= hoy
              AND estado IN ('PENDIENTE','ERROR reintentable')
              AND (tipo_alerta IN ('T-60','T-30','T-15','T-7')
                   ? hoy <= fecha_proximo_ajuste
                   : true)
    for fila of filas:
        if (!usuarioSigueSiendoDestinatario(fila)): CANCELADA; continue
        if (canal == 'EMAIL'): enviarCorreo(fila)
        else: crearEventoCalendario(fila)
```

- `asegurarAlertas` calcula el conjunto esperado (tipos configurados × canales × usuarios) y:
  - inserta las faltantes con `ON CONFLICT DO NOTHING`;
  - marca `CANCELADA` las `PENDIENTE` que ya no correspondan (usuario retirado, tipo removido, ciclo viejo);
  - para las de calendario canceladas con `graph_event_id`, deja el borrado al reconciliador del job.
- `fecha_programada`:
  - `T-N` → `fecha_proximo_ajuste - N`;
  - `DIA_AJUSTE` → `fecha_proximo_ajuste`;
  - `VENCIDO` → `fecha_proximo_ajuste + 1`.
- Se usa `>=` en la comparación para recuperar días perdidos por caída/despliegue.
- Pre-alertas (`T-*`) no se envían después de la fecha de ajuste; si el contrato ya venció, solo `VENCIDO`.
- `VENCIDO` se envía una vez por ciclo.
- `DIA_AJUSTE` genera correo y evento de calendario: el correo del día del ajuste se conserva (decisión de producto del 2026-12-10) y ambos canales comparten los mismos buzones destinatarios.

### 6.3 DRY_RUN

- `CONTRATOS_ALERTAS_DRY_RUN=true` (default en el primer despliegue).
- No llama a Graph ni cambia estados; escribe en log estructurado:
  `[Contratos][DRY_RUN] contrato=... ciclo=... tipo=T-30 canal=EMAIL usuario=... email=enmascarado`.
- El endpoint admin `POST /alertas/ejecutar` permite forzar `dryRun` en runtime para validación.

### 6.4 Reintentos y errores

- Correo: `sendMailWithRetry` (3 intentos, 2/4/8 s). Resultado `success=false` → `ERROR`; `intentos++`; `reintentable` según código (429/5xx sí; 403/404 no).
- Calendario: 429/503 respetan `Retry-After` (máximo 3 intentos); 403 → `ERROR` reintentable en cada ejecución mientras el contrato siga vigente, con mensaje legible “Calendario no habilitado para este buzón; incluirlo en la política de acceso de Graph”.
- El detalle del contrato muestra un aviso al responsable cuando su última alerta de calendario del ciclo actual sigue en `ERROR 403`.
- Se guarda `ultimo_error_codigo` y `ultimo_error`; nunca tokens ni cuerpos completos de Graph.
- El job continúa con las demás filas ante un error individual.

### 6.5 Reprogramación y borrado de eventos

- Al editar fechas, cambiar responsables o aplicar ajuste: se marcan `CANCELADA` las alertas pendientes del ciclo anterior.
- El job reconcilia eventos: para cada alerta `CANCELADA` con `graph_event_id` y `evento_borrado_at IS NULL`, llama a `DELETE`; si responde 404 se considera borrado; si falla, se reintenta en la siguiente corrida.
- Si el contrato se anula, se cancela todo y se borran los eventos.
- Si el usuario borra o mueve el evento en Outlook, el CRM no lo detecta; el correo sigue siendo el canal principal.

---

## 7. Integración Microsoft Graph

### 7.1 Servicio de calendario (nuevo)

Archivo: `backend/src/services/graphCalendarService.js`.

Reutiliza `getGraphAccessToken()` y `getGraphClient()` de `backend/src/services/email/graphMailClient.js`; no crea otra app ni otro flujo de token.

```js
crearEvento({
  email, subject, htmlBody, fecha, // 'YYYY-MM-DD'
  transactionId, categories, reminderMinutes, timezone = 'America/Bogota'
})
actualizarEvento({ email, eventId, ...mismos campos })
eliminarEvento({ email, eventId }) // 404 => ok
```

Payload de creación:

```json
{
  "subject": "Ajuste de tarifa en 30 días — Cliente — Contrato CT-2026-001",
  "body": { "contentType": "HTML", "content": "<p>...</p>" },
  "start": { "dateTime": "2027-01-15T00:00:00", "timeZone": "America/Bogota" },
  "end":   { "dateTime": "2027-01-16T00:00:00", "timeZone": "America/Bogota" },
  "isAllDay": true,
  "isReminderOn": true,
  "reminderMinutesBeforeStart": 1440,
  "showAs": "free",
  "categories": ["Contratos CRM"],
  "transactionId": "<uuid determinístico>"
}
```

- `transactionId`: UUID v5 derivado de `(contrato_id, ciclo_ajuste, tipo_alerta, usuario_id)`. Graph evita POST duplicados con el mismo `transactionId`; además queda la UNIQUE local.
- Endpoint: `POST /users/{email}/events`; actualización `PATCH /users/{email}/events/{id}`; borrado `DELETE`.
- `isAllDay` exige `start` y `end` a medianoche en la misma zona; `end` es el día siguiente.
- Errores estructurados: `{ ok, status, retryable, retryAfter, errorCode, errorMessage }`.
- Se enmascara el correo en logs (`j***@dominio`).

### 7.2 Correo

- Plantilla nueva: `backend/src/templates/contrato_alerta.hbs`, estilo corporativo similar a SOAT.
- Variables: cliente, NIT, código, objeto, fecha de ajuste, días restantes, tarifa vigente, moneda, unidad, responsables, enlace al contrato.
- Asunto: `Ajuste de tarifa en {N} días — {Cliente} — Contrato {código}`.
- Un correo por contrato y usuario para mantener trazabilidad por alerta; se envía con `sendMailWithRetry`.
- Enlace: `${FRONTEND_URL}/contratos/{id}`.

### 7.3 Pasos que debe ejecutar el usuario en Entra ID / Exchange

1. **Entra admin center → App registrations → (app del CRM) → API permissions → Add a permission → Microsoft Graph → Application permissions → `Calendars.ReadWrite` → Add permissions.**
2. **Grant admin consent** para el tenant.
3. Verificar el `GRAPH_CLIENT_ID` que usa el backend.
4. En Exchange Online PowerShell:

```powershell
Connect-ExchangeOnline

# Ver políticas existentes de la app
Get-ApplicationAccessPolicy | Where-Object { $_.AppId -eq '<GRAPH_CLIENT_ID>' }

# Si no existe, crearla (grupo mail-enabled de seguridad con los usuarios que recibirán eventos)
New-ApplicationAccessPolicy `
  -AppId '<GRAPH_CLIENT_ID>' `
  -PolicyScopeGroupId '<grupo-contratos@cargar.com.co>' `
  -AccessRight RestrictAccess `
  -Description 'CRM CARGAR - calendario de contratos'

# Si ya existe, agregar los usuarios al grupo (no se crea otra política)
```

5. Probar acceso permitido y denegado:

```powershell
Test-ApplicationAccessPolicy -Identity 'usuario.permitido@cargar.com.co' -AppId '<GRAPH_CLIENT_ID>'
Test-ApplicationAccessPolicy -Identity 'usuario.fuera@cargar.com.co'    -AppId '<GRAPH_CLIENT_ID>'
# Granted / Denied
```

6. Esperar propagación (Microsoft indica hasta 1–2 horas; `Test-ApplicationAccessPolicy` puede dar Granted antes de que Graph lo aplique).
7. Prueba controlada: `CONTRATOS_ALERTAS_DRY_RUN=false` con un contrato de prueba y un usuario de prueba; verificar evento visible en Outlook, recordatorio activo, actualización y borrado.

> `Calendars.ReadWrite` de aplicación permite leer/escribir calendarios de **todos** los buzones del tenant salvo que la ApplicationAccessPolicy lo restrinja. La política es obligatoria para limitar el alcance.

### 7.4 Limitaciones conocidas

- Solo usuarios con buzón Microsoft 365 y dentro del grupo de la política reciben eventos.
- Cambios en Outlook no se sincronizan de vuelta.
- El correo no depende de la política de calendario, pero sí de que la dirección sea válida.
- La app no puede crear eventos en calendarios de grupo (solo buzones de usuario).

---

## 8. Seguridad, auditoría y RBAC

- Todas las consultas parametrizadas; filtros de listado con `$n`, sin concatenar valores.
- Validación Zod en body/query/params; validaciones de negocio en servicio.
- `verificarPermiso('contratos', accion)` en cada endpoint; `soloAdmin` en configuración y ejecución manual del job.
- IDOR: el detalle y las mutaciones validan existencia y permisos; no se confía en IDs del cliente para empresa/usuario.
- XSS: React escapa por defecto; Handlebars escapa `{{ }}`; los enlaces se validan `http(s)`.
- SQLi: probar `search`, `codigo`, `estado`, `empresa_id` con payloads; todo parametrizado.
- Excel: límite 5 MB, 500 filas, magic bytes, neutralización de fórmulas (`= + - @`) y rechazo de celdas fórmula en columnas críticas; el archivo no se persiste.
- Auditoría explícita con `AuditLogRepository.insertar`:
  - `CREAR_CONTRATO`, `EDITAR_CONTRATO`, `APLICAR_AJUSTE`, `ANULAR_CONTRATO`, `CAMBIAR_RESPONSABLES`, `REENVIAR_ALERTA`, `ACTUALIZAR_CONFIG_ALERTAS`, `IMPORTAR_CONTRATOS`.
  - `datos_antes`/`datos_despues` con tarifas, fechas y estados; nunca tokens.
- El middleware global seguirá registrando el POST/PUT; se agrega `'/api/v1/contratos': 'contratos'` a `MODULE_MAP` para que el log automático no quede en `otros`.
- Logs del job: IDs, tipo, canal y correo enmascarado; sin cuerpos de Graph ni secretos.
- Rate limit existente (`generalLimiter`) cubre la API; la importación usa `uploadLimiter` si se decide aplicarlo.

### Mapa de permisos

| Acción funcional | Permiso RBAC |
|---|---|
| Ver listado/detalle/KPIs/notificaciones | `ver` |
| Crear, importar | `crear` |
| Editar, reprogramar, reenviar alerta | `editar` |
| Aplicar ajuste, anular | `aprobar` |
| Exportar Excel | `exportar` |
| Configurar alertas / ejecutar job manual | `editar` + `soloAdmin` |

---

## 9. Frontend

### 9.1 Rutas

| Ruta | Página | Protección |
|---|---|---|
| `/contratos` | `ContratosPage` | `contratos.ver` |
| `/contratos/nuevo` | `ContratoFormPage` | `contratos.crear` |
| `/contratos/:id` | `ContratoDetailPage` | `contratos.ver` |
| `/contratos/:id/editar` | `ContratoFormPage` | `contratos.editar` |
| `/contratos/configuracion` | `ContratosConfigPage` | admin |

El item del sidebar “Contratos” usa `modulo: 'contratos'`, icono `FileSignature`, sección Comercial.

### 9.2 Listado

- Tarjetas KPI: por ajustar en 30/60/90 días, vencidos sin ajuste, contratos activos.
- Filtros: búsqueda (cliente, NIT, código, objeto), estado calculado, empresa, rango de fecha de ajuste.
- Tabla: Cliente/NIT, Código, Fecha próximo ajuste, Días restantes, Tarifa, Responsable principal, Estado (badge semáforo), Acciones.
- Semáforo: rojo `<= 0` o vencido; naranja `1–30`; amarillo `31–60`; verde `> 60`.
- Paginación de servidor (patrón `MantenimientoPage`), estado vacío, carga y error.
- Acciones: ver, editar, aplicar ajuste, anular (según permisos).
- Botones: Nuevo contrato, Importar Excel, Exportar.

### 9.3 Formulario

Secciones:
1. **Datos del contrato:** empresa (`SearchableSelect`), código, objeto, fechas, periodicidad, fecha próximo ajuste (con botón “calcular desde inicio”), tarifa, moneda, unidad, documento URL, observaciones.
2. **Responsables:** selector de usuarios activos, tipo principal/copia, agregar/quitar; validación de al menos un principal con correo.
3. **Resumen de alertas:** muestra las fechas que se programarían (T-60, T-30, T-15, T-7, vencimiento, día de ajuste) antes de guardar.

- Fechas con `input type="date"` y envío como `YYYY-MM-DD`.
- Errores por campo; el backend es la fuente de verdad.
- Al editar, si cambian fechas o responsables, aviso de reprogramación.

### 9.4 Detalle

Tabs:
- **General:** datos, tarifa, estado, documento, observaciones.
- **Responsables:** usuarios y tipo.
- **Historial de ajustes:** fecha efectiva, anterior, nueva, %, quién, nota.
- **Alertas:** tipo, canal, usuario, fecha programada, estado, intentos, último error, botón reenviar.
- Botones: Editar, Aplicar ajuste, Anular (con modal de motivo).

Modal “Aplicar ajuste”: tarifa actual, nueva, % calculado en vivo, fecha efectiva, fecha próximo ajuste resultante, nota; confirmación explícita.

### 9.5 Configuración (admin)

- Días de alerta (30 fijo; 60/15/7 configurables), roles globales destinatarios, minutos de recordatorio, evento en día de ajuste.
- Botón “Ejecutar ahora en modo simulación” usando `POST /alertas/ejecutar`.

### 9.6 Campana

- Nuevo query `GET /contratos/notificaciones` cada 60 s.
- En `Topbar.jsx`, sección “Contratos” con las alertas del usuario; clic navega a `/contratos/:id`.
- El badge se activa si hay tareas por vencer **o** alertas de contratos.
- Se conserva el comportamiento actual de tareas.

### 9.7 Importación Excel

Plantilla:

| Columna | Obligatoria | Validación |
|---|---|---|
| NIT Empresa | Sí | Empresa existente y activa |
| Código Contrato | Sí | Único por empresa |
| Objeto | No | ≤ 2000 |
| Fecha Inicio | Sí | `YYYY-MM-DD` o fecha Excel |
| Fecha Fin | No | ≥ inicio |
| Periodicidad (meses) | No | 1–60, default 12 |
| Fecha Próximo Ajuste | No | Si falta, se calcula |
| Tarifa Vigente | Sí | >= 0 |
| Moneda | No | 3 letras, default COP |
| Unidad Tarifa | No | ≤ 50 |
| Documento URL | No | http(s) |
| Correo Responsable Principal | Sí | Usuario activo existente |
| Correos Responsables Copia | No | Separados por `;`, usuarios activos |
| Observaciones | No | ≤ 2000 |

- Flujo en 3 pasos (patrón `EquipoImportModal`): descargar plantilla → validar y previsualizar errores por fila → confirmar.
- Confirmación atómica: si una fila falla, no se inserta ninguna.
- Contratos existentes: error “ya existe para esta empresa”, sin actualizar.
- Se programan alertas de los contratos creados dentro de la misma transacción.

### 9.8 Exportación

- `GET /contratos/export` con los filtros actuales; ExcelJS en backend, `Content-Disposition`.
- Columnas: cliente, NIT, código, objeto, fechas, periodicidad, tarifa, moneda, unidad, estado calculado, responsables, documento.

---

## 10. Plan de pruebas

### 10.1 Unitarias

- Cálculo de fecha de próximo ajuste: 31 ene + 1 mes, 29 feb + 12 meses, 15 ene + 12 meses.
- Nuevo ciclo tras ajuste tardío (no salta inmediatamente al siguiente año).
- Estado calculado para cada rango (vencido, 30, 60, 90).
- Programación de alertas: tipos, canales, usuarios, roles globales, duplicados.
- `porcentaje` calculado y caso tarifa anterior 0.
- Payload de evento (all-day, medianoche, timezone, transactionId determinístico).
- Plantilla Handlebars (escape, enlace, días).

### 10.2 Integración (repositorio/servicio con mocks)

- Crear contrato → filas de alerta esperadas.
- Editar fecha → alertas viejas canceladas y nuevas creadas.
- Cambiar responsable → se cancelan/crean filas del usuario.
- Aplicar ajuste → historial, tarifa, nueva fecha, alertas del nuevo ciclo.
- Anular → `ANULADO`, alertas canceladas, eventos marcados para borrar.
- Importación: archivo válido, fila inválida, duplicado, fórmula, 501 filas.
- Graph: 429 reintenta, 403 reintenta en cada ejecución mientras la alerta siga vigente, 404 en DELETE se considera éxito.

### 10.3 Concurrencia

- Ejecutar el job dos veces seguidas: sin correos/eventos duplicados.
- Simular dos procesos: solo uno obtiene el advisory lock.
- Dos `aplicar-ajuste` concurrentes: uno gana, el otro recibe `409`.

### 10.4 Seguridad

- Sin permiso → 403 en cada endpoint.
- IDOR: IDs de otro contrato/empresa.
- SQLi en búsqueda/filtros.
- XSS en objeto/observaciones/nota (React/Handlebars).
- Fórmulas en Excel (`=HYPERLINK`, `+`, `-`, `@`).
- Archivo > 5 MB y > 500 filas.
- Logs sin tokens, secretos ni cuerpos de Graph.

### 10.5 Regresión

- Ejecutar la suite con la línea base del reconocimiento:
  - 7 suites pasan, 1 omitida, 2 fallan por causas ajenas (`horasExtras`, `remisionSustitucion`).
  - Confirmar que SOAT y los demás jobs siguen arrancando.
- `npm run build` en frontend y ESLint de los archivos tocados.

---

## 11. Despliegue y rollback

### 11.1 Variables de entorno nuevas

| Variable | Default | Uso |
|---|---|---|
| `CONTRATOS_JOB_ENABLED` | `true` | Permite apagar el cron sin redeploy |
| `CONTRATOS_ALERTAS_DRY_RUN` | `true` en el primer despliegue | Simulación sin Graph |
| `CONTRATOS_GRAPH_TIMEZONE` | `America/Bogota` | Zona de eventos |

No se agregan secretos nuevos: se reutilizan `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_SENDER_MAILBOX` y `FRONTEND_URL`.

### 11.2 Orden de despliegue

1. `pg_dump -Fc --no-owner crm_cargar_db > respaldo_contratos_$(date +%F).dump` y verificar hash/tamaño.
2. Entra ID: permiso `Calendars.ReadWrite`, consentimiento y ApplicationAccessPolicy (usuario).
3. Merge de `feat/contratos-alertas` a `main` (autorizado en Gate 4/5).
4. Redespliegue manual en Dokploy de backend y frontend; autodeploy está apagado.
5. Verificar logs de arranque, `_migrations` con 150 y 151, y “Job contratos programado”.
6. Si hay varias réplicas Swarm, `docker service update --force` y confirmar que todas tomaron el código.
7. Ejecutar `POST /contratos/alertas/ejecutar` con `dryRun=true`; revisar qué habría enviado/creado.
8. Solo entonces `CONTRATOS_ALERTAS_DRY_RUN=false` y reiniciar.
9. Prueba real con usuario y contrato de prueba: evento creado, visible, actualizado y eliminado.
10. Documentar y actualizar manual.

### 11.3 Rollback

- Apagar el job con `CONTRATOS_JOB_ENABLED=false` (sin tocar datos).
- Revertir el código al commit anterior y redesplegar.
- Las tablas nuevas son aditivas; se pueden dejar sin uso. No borrar datos sin respaldo.
- Si se revierte el frontend, las rutas nuevas dejan de mostrarse; la API puede quedar montada sin efecto.
- Restaurar respaldo solo si hay corrupción; el `pg_dump` es la última línea.

---

## 12. Archivos

### 12.1 Nuevos

```
backend/migrations/150_fix_users_rol_id.sql
backend/migrations/151_contratos_module.sql

backend/src/modules/contratos/
  contratos.constants.js
  contratos.schema.js
  contratos.repository.js
  contratos.service.js
  contratos.controller.js
  contratos.routes.js
  contratos.ajuste.service.js
  contratos.alertas.service.js
  contratos.import.service.js
  contratos.export.service.js

backend/src/services/graphCalendarService.js
backend/src/jobs/contratosAlertas.job.js
backend/src/templates/contrato_alerta.hbs
backend/src/modules/contratos/__tests__/*.test.js

frontend/src/pages/Contratos/ContratosPage.jsx
frontend/src/pages/Contratos/ContratoFormPage.jsx
frontend/src/pages/Contratos/ContratoDetailPage.jsx
frontend/src/pages/Contratos/ContratosConfigPage.jsx
frontend/src/components/Contratos/ContratoImportModal.jsx
frontend/src/components/Contratos/AplicarAjusteModal.jsx
frontend/src/components/Contratos/EstadoContratoBadge.jsx
frontend/src/services/contratosService.js

docs/contratos/diseno-contratos.md          (este archivo)
docs/contratos/validacion-contratos.md      (Fase 4)
```

### 12.2 Existentes a modificar (autorización requerida en Gate 1)

| Archivo | Cambio exacto | Impacto |
|---|---|---|
| `backend/migrations/runner.js` | Agregar `150_fix_users_rol_id.sql` y `151_contratos_module.sql` a `MIGRATION_FILES` | Sin esto, las migraciones se saltan. Cambio de 2 líneas |
| `backend/src/app.js` | Importar router y job; `app.use(`${API}/contratos`, contratosRoutes)`; `iniciarJobContratosAlertas()` en bootstrap | Expone el módulo y arranca el cron. Mismo patrón que SOAT |
| `backend/src/config/env.js` | Agregar `CONTRATOS_JOB_ENABLED`, `CONTRATOS_ALERTAS_DRY_RUN`, `CONTRATOS_GRAPH_TIMEZONE` opcionales | Control operativo; no rompe variables existentes |
| `backend/src/middleware/audit.middleware.js` | Agregar `'/api/v1/contratos': 'contratos'` a `MODULE_MAP` | Evita que la auditoría quede en `otros` |
| `frontend/src/App.jsx` | 4 imports lazy + 5 rutas de contratos | Navegación |
| `frontend/src/components/layout/Sidebar.jsx` | Item “Contratos” (`FileSignature`, `/contratos`, `modulo: 'contratos'`) | Acceso en el menú |
| `frontend/src/components/layout/Topbar.jsx` | Query de `/contratos/notificaciones`, sección y navegación; badge combinado | Requisito de campana; no altera tareas |
| `.env.example` (raíz) | Documentar variables Graph y de contratos | Despliegue reproducible |

**No se modificarán:** `auth.js`, `roles/*`, `tasks/*`, `emailService.js`, `graphMailClient.js`, `documentos/*`, `companies/*`, `contacts/*`, `equipos/*`, `mantenimiento/*`, `pdfGenerator.js`.

**Migración 150** toca `users` (solo agrega `rol_id` si falta y su FK/índice). Es imprescindible para entornos nuevos; se puede omitir si el usuario prefiere resolverlo aparte, pero entonces una instalación limpia seguirá rota.

---

## 13. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Graph 403 por política/buzón | DRY_RUN, aviso visible en el detalle, reintento diario mientras la alerta siga vigente, correo independiente y documentación de ApplicationAccessPolicy |
| Duplicados por PM2/Swarm | Advisory lock + UNIQUE + transactionId |
| Fechas desfasadas por UTC | SQL `CURRENT_DATE`, `TO_CHAR`, sin `Date` JS para DATE |
| Job caído un día | Comparación `>=` y recuperación al día siguiente |
| Ajuste aplicado dos veces | `FOR UPDATE` + UNIQUE + control de ciclo `409` |
| Migraciones automáticas al arrancar | Respaldo previo, despliegue controlado, verificación de `_migrations` |
| `users.rol_id` ausente en entorno nuevo | Migración 150 idempotente |
| Dependencia de tablas `notificaciones` perdidas | No se usan; se crea `contrato_alertas` propia |
| Muchos correos por contrato | Un correo por usuario/contrato; se puede consolidar luego si molesta |
| Evento creado el mismo día de la alerta | Se documenta; alternativa: crearlo al guardar el contrato (se decide en Gate 1) |

---

## 14. Decisiones que necesito confirmar en el Gate 1

1. **Autorización de archivos existentes** de §12.2, en especial `users` (migración 150) y `Topbar.jsx`.
2. **Evento de calendario:** ¿en la fecha de la alerta T-30 (como está diseñado) o directamente en la fecha del ajuste? Hoy se crean ambos.
3. **Correos:** ¿uno por contrato/usuario (diseño actual) o un consolidado diario por usuario?
4. **Escalamiento D9:** ¿se implementa en v1 (T-7 + aviso a gerencia) o se deja para v1.1?
5. **Documento:** ¿`documento_url` es suficiente o se requiere subir el PDF al CRM en esta fase? (subirlo implica ampliar `documentos`).
6. **Importación:** ¿confirmación atómica total (diseño actual) o parcial con filas válidas?
7. **Código de contrato:** ¿único por empresa (diseño actual) o global?
8. **Responsables:** ¿solo usuarios del CRM o también se permite un correo externo como copia? (hoy solo usuarios).

---

## 15. Cierre de Fase 1

- No se implementó código ni se ejecutaron migraciones.
- Se creó la rama local `feat/contratos-alertas` desde `main`; no se hizo commit ni push.
- Este documento es el entregable de diseño y la solicitud de autorización de archivos existentes.

**Esperando APROBADO GATE 1** (con la autorización explícita de los archivos de §12.2 y las respuestas de §14) para iniciar la Fase 2: migraciones, backend, job y calendario.
