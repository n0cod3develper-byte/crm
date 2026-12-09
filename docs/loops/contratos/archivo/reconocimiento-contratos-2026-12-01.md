# FASE 0 — Reconocimiento: Control de Contratos con Ajuste Anual de Tarifa

**Proyecto:** CRM CARGAR S.A.S.  
**Fecha:** 2026-12-01  
**Modo:** solo lectura (no se modificó código ni se crearon tablas).  
**Rama actual:** `main` (limpia, sincronizada con `origin/main`). La rama `feat/contratos-alertas` se creará desde `main` al iniciar la Fase 2, previa aprobación del Gate 1.

---

## 1. Resumen ejecutivo

1. **No existe ningún módulo, tabla ni pantalla de contratos.** Las únicas menciones son campos de empleados (`tipo_contrato`), contratos de arrendamiento del módulo locativo y textos de plantillas PDF; nada relacionado con contratos de clientes con ajuste de tarifa.
2. **Microsoft Graph está integrado solo para correo** (`sendMail` sobre `/users/{buzón}/sendMail`). No hay ninguna llamada a calendario, ni permiso `Calendars.*` declarado ni servicio de eventos.
3. **La campana de la barra superior no consume un sistema genérico de notificaciones**: consulta `/tasks/expiring`. Existen en la base las tablas `notificaciones` y `notificaciones_email_log`, pero su migración (`144_notificaciones_genericas.sql`) **desapareció del repositorio** y no hay código que las use.
4. **Hay drift de esquema y migraciones perdidas**: `users.rol_id` existe en la base pero ninguna migración lo crea; cinco entradas del runner apuntan a archivos inexistentes; `143_gerencia_editar_cotizaciones_servicios.sql` existe pero no está registrada y su efecto no está aplicado.
5. **El job SOAT no tiene lock de concurrencia.** Con PM2 cluster (`instances: 'max'`) o varias réplicas, el cron puede ejecutarse en paralelo; la idempotencia depende solo del `UNIQUE` de `soat_email_notifications`.
6. **El RBAC dinámico soporta 7 acciones fijas** (`ver`, `crear`, `editar`, `eliminar`, `exportar`, `aprobar`, `liquidar`); no existe “aplicar ajuste” ni “configurar alertas” como acciones propias. Además, muchos módulos solo usan `authenticate` y no `verificarPermiso`.
7. **El audit log global registra solo método HTTP y ruta**, con acciones `CREATE/UPDATE/DELETE`; no distingue “aplicar ajuste” de un POST cualquiera. Para trazabilidad de negocio habrá que registrar eventos explícitos.
8. **No hay SharePoint/OneDrive integrado** y la tabla `documentos` no admite `entidad_tipo = 'CONTRATO'` (CHECK actual: EMPRESA, PROVEEDOR, OT).
9. **Línea base de tests:** 7 suites pasan, 1 omitida y 2 fallan por causas ajenas (25 tests). `horasExtras.service.test.js` y `remisionSustitucion.test.js` ya fallan antes de este módulo. La suite requiere cargar `backend/.env` (Jest no lo carga solo).
10. **El despliegue actual aplica migraciones automáticamente al arrancar** (`app.js`), lo que hace que un redespliegue ejecute migraciones nuevas sin paso manual; el respaldo previo y el orden de despliegue son obligatorios.

---

## 2. A1 — Base de datos y modelo existente

### 2.1 ¿Existe algo de contratos?

Búsqueda en todo el repositorio (`contrato|contratos`, case-insensitive) y en el esquema real:

- No existe tabla con “contrat” en `information_schema` (`SELECT table_name ... ILIKE '%contrat%'` → `[]`).
- No existe módulo backend `contratos` ni página frontend.
- Coincidencias encontradas y por qué **no** sirven:
  - `employees.tipo_contrato` (`backend/migrations/089_add_employee_missing_columns.sql:12`): contrato laboral del empleado.
  - `locativo_activos.fecha_fin_contrato` (`backend/migrations/048_locativo_module.sql:35`): arrendamiento de inmuebles.
  - `documentos` / `tipos_documento` con “Contrato” (`backend/migrations/088_add_mime_type_documentos.sql:28`): tipo de documento subido, sin relación con tarifas.
  - `catalogo_servicios` (`precio_base`, `unidad`, `tipo_servicio`): tarifas de servicios, no contratos con cliente ni ciclos de ajuste.
  - `ordenes_trabajo`, `remisiones`, `facturas`: operación, no relación contractual.

**Conclusión:** se construye desde cero; no hay datos históricos de contratos que migrar.

### 2.2 Convenciones del esquema

| Convención | Evidencia |
|---|---|
| PK `UUID DEFAULT gen_random_uuid()` | `backend/migrations/001_initial_schema.sql:12-31` (users), `:35-52` (companies), `:54-70` (contacts) |
| `created_at` / `updated_at TIMESTAMPTZ DEFAULT NOW()` | mismas tablas |
| Soft delete con `deleted_at TIMESTAMPTZ` | `companies`, `contacts`, `opportunities`, `ordenes_trabajo` |
| FK a empresa | `company_id UUID REFERENCES companies(id) ON DELETE SET NULL` (`001:41`) |
| FK a usuario | `assigned_to UUID REFERENCES users(id) ON DELETE SET NULL` (`001:49`) |
| IDs de tablas de log/notificación | `BIGSERIAL` (`audit_logs`, `soat_email_notifications`) |
| Fechas de negocio | `DATE` (`ordenes_trabajo.proxima_fecha_mantenimiento`, `employees.fecha_ingreso`) |

Campos reales relevantes (verificados contra la base local, no solo migraciones):

- `companies`: `id`, `name`, `nit`, `address`, `city`, `phone`, `correo_facturacion`, `correo_rut`, `regimen`, `condicion_pago`, `deleted_at`.
- `users`: `id`, `email`, `full_name`, `nombre`, `apellido`, `rol_id`, `estado`, `password_hash`.
- `contacts`: `id`, `company_id`, `first_name`, `last_name`, `email`, `phone`, `estado`, `deleted_at`.

⚠️ **Drift:** `users.rol_id` se usa en `backend/src/middleware/auth.js:38,102`, pero **ninguna migración del repositorio lo agrega**. En una base nueva creada solo con `runner.js`, el login/RBAC fallaría. La base local sí lo tiene (agregado fuera de migración).

### 2.3 Migraciones: estado real

- Última migración de archivo: `149_ordenes_trabajo_municipio.sql`.
- **Siguiente número libre: `150`.**
- `_migrations` local tiene aplicadas hasta `149`.
- Registro en runner: `backend/migrations/runner.js`, arreglo `MIGRATION_FILES` (inicia en línea 36, entradas nuevas al final, ~línea 190).
- El runner usa `pg_advisory_lock(123456789)` para migraciones (`runner.js:243`), salta archivos inexistentes con warning (`runner.js:252-255`) y registra cada archivo aplicado.

Problemas detectados (no corregidos en Fase 0):

| Problema | Evidencia | Impacto |
|---|---|---|
| `143_gerencia_editar_cotizaciones_servicios.sql` existe pero no está en `MIGRATION_FILES` | chequeo de huérfanas | No se aplica nunca; el permiso de gerencia sigue en `false` (verificado en BD) |
| `_migrations` registra `143_cotizaciones_historial_trazabilidad.sql` y `144_notificaciones_genericas.sql`, archivos que **no existen** en el repo | consulta a `_migrations` | Entornos nuevos no tendrán esas estructuras; el historial de por qué existe `notificaciones` se perdió |
| Entradas del runner sin archivo: `138_horometros...`, `139_fix_remisiones...`, `140_remision_tramos...`, `141_factura...`, `142_fix_vistas...` | runner vs `ls migrations` | Se saltan en silencio; numeración duplicada 138–142 con las de leads |
| Hueco 144 | no hay archivo 144 | Se usará 150 para evitar colisión |
| Migraciones automáticas al arrancar | `backend/src/app.js:275` (`execSync(runner)`) | En producción las migraciones se aplican solas en el redeploy; el respaldo previo es imprescindible |

---

## 3. A2 — Backend, jobs, RBAC y auditoría

### 3.1 Estructura de un módulo

Patrón dominante: `routes → controller → service → repository`, con `express.Router()` y montaje central en `app.js`.

Ejemplos:
- `backend/src/modules/equipos/equipos.routes.js` → `equipos.controller.js` → `equipos.repository.js` + `equipos.validation.js` / `equipos.import.service.js`.
- `backend/src/modules/leads/leads.routes.js` → controller → service → repository, con Zod (`leads.schema.js`) y `validate/validateQuery`.
- `backend/src/modules/contacts/contacts.routes.js` es el patrón mínimo (solo `authenticate`, sin permisos).

Montaje:
- `backend/src/app.js:53-70` importa routers.
- `backend/src/app.js:199-257` monta `/api/v1/...`.
- Errores centralizados: `backend/src/middleware/errorHandler.js`, clases en `backend/src/utils/errors.js` (`BadRequestError`, `NotFoundError`, `ConflictError`).
- Validación: `backend/src/middleware/validate.js` (Zod, 422 con `details`) o validación manual en controlador (patrón equipos).

**Contratos debe usar `verificarPermiso`** en cada endpoint, como `leads.routes.js` y `equipos.routes.js:38-40`.

### 3.2 Job SOAT (referencia directa)

Archivo: `backend/src/jobs/soatEmailNotifier.js`.

- Cron: `'0 6 * * *'`, `timezone: 'America/Bogota'` (`:186-190`).
- Arranque: `iniciarJobSoatEmail()` desde `app.js:287`.
- Selección: equipos con SOAT entre 0 y 30 días, umbrales 1/5/15/30 (`:75-100`).
- Idempotencia: `dedup_key = soat_email:{equipo}:{fecha}:umbral{n}` + `INSERT ... ON CONFLICT (dedup_key) DO NOTHING` (`:110-130`).
- Envío: un solo correo con todos los equipos; actualiza `status`, `sent_at`, `attempts` (`:148-171`).
- Plantilla: `backend/src/templates/soat_vencimiento.hbs`, compilada una vez con Handlebars.
- **No usa lock de concurrencia** (`pg_try_advisory_lock` no aparece en ningún job; solo en el runner de migraciones). Hallazgo a corregir en el job nuevo.
- **No usa reintentos**; el job de leads sí usa `sendMailWithRetry`.
- No hay DRY_RUN en ningún job actual.

Otros cron: `cierreContableOT.job.js:41`, `emailCampanaJob.js:53`, `emailRebotesJob.js:116`, `turnosCierreAutomatico.job.js:22`, `backupService.js:372`.

### 3.3 RBAC dinámico

- Tablas: `roles`, `modulos_sistema`, `roles_permisos` (`backend/migrations/011_clerk_rbac.sql:48-87`).
- `modulos_sistema`: `nombre`, `slug` UNIQUE, `icono`, `ruta_base`, `orden_menu`, `activo`.
- `roles_permisos`: UNIQUE `(rol_id, modulo_id)` + 7 booleanos: `puede_ver`, `puede_crear`, `puede_editar`, `puede_eliminar`, `puede_exportar`, `puede_aprobar`, `puede_liquidar`.
- Middleware: `verificarPermiso(modulo, accion)` en `backend/src/middleware/auth.js:148-169`; admin siempre pasa; cache 300 s (`node-cache`, `:9-22`).
- Cómo se agrega un módulo: `INSERT INTO modulos_sistema (...)` en migración + otorgar permisos por rol; los módulos nuevos reciben full admin en los seeds existentes (`067_roles_dinamicos.sql:45-69`) y permisos puntuales a gerencia/consulta.
- **Limitación:** las acciones son fijas. Para “aplicar ajuste” y “configurar alertas” hay dos caminos:
  - **Recomendado:** mapear a acciones existentes (`aplicar ajuste` → `aprobar`; `configurar alertas` → `editar`; `importar` → `crear`), sin tocar el esquema RBAC.
  - Alternativa: agregar columnas nuevas a `roles_permisos` (modifica el núcleo RBAC; requiere autorización adicional).
- **Inconsistencia existente:** `contacts`, `mantenimiento`, `companies` y varios módulos usan solo `authenticate`; no exigen permiso. No se corregirá en este módulo salvo autorización.

### 3.4 Audit log

- Middleware global: `backend/src/middleware/audit.middleware.js`, montado en `app.js:144`.
- Registra solo métodos POST/PUT/PATCH/DELETE con respuesta 2xx (`:105-155`).
- Acción derivada del método: `CREATE`/`UPDATE`/`DELETE` (`:121-123`).
- Módulo derivado de `MODULE_MAP` (`:4-36`); si no hay prefijo, queda `'otros'`.
- `datos_antes` = body saneado; `datos_despues` siempre `null`.
- Tabla `audit_logs` (`backend/migrations/097_create_audit_logs.sql:7-20`), `accion VARCHAR(100)` libre.
- **Implicación:** un `POST /contratos/:id/aplicar-ajuste` se registraría como `CREATE`. Para trazabilidad real se debe llamar explícitamente a `AuditLogRepository.insertar` con `accion = 'APLICAR_AJUSTE'` (y `ANULAR`, `REPROGRAMAR`, `REIMPORTAR`), además del registro automático.
- Habrá que agregar `/api/v1/contratos` a `MODULE_MAP` para que el log automático no caiga en `otros` (archivo existente, autorización).

### 3.5 “Notificaciones” de la barra superior

- `frontend/src/components/layout/Topbar.jsx:80-84`: `useQuery(['notifications_expiring'])` contra `GET /tasks/expiring`.
- Backend: `backend/src/modules/tasks/tasks.repository.js:214-233`, tareas con `due_date <= NOW() + 24h`, máximo 10, filtradas por usuario salvo admin.
- El dropdown navega siempre a `/tasks` (`Topbar.jsx:371`) y el placeholder dice “No tienes tareas por vencer pronto” (`:362`).
- Tablas `notificaciones` / `notificaciones_email_log`: existen en la base local, **sin código ni migración en el repo**. No son una infraestructura reutilizable hoy.

**Conclusión:** integrar contratos en la campana exige modificar `Topbar.jsx` (consulta adicional o endpoint combinado) y, si se quiere persistencia, crear una tabla propia o recuperar el diseño perdido de 144. Se propone una tabla `contrato_alertas` como fuente de verdad y una consulta específica para la campana.

---

## 4. A3 — Integración Microsoft Graph

### 4.1 Servicio actual

- Cliente MSAL: `backend/src/services/email/graphMailClient.js`.
  - `ConfidentialClientApplication` con `GRAPH_CLIENT_ID`, `GRAPH_TENANT_ID`, `GRAPH_CLIENT_SECRET` (`:10-17`).
  - Token client-credentials con scope `https://graph.microsoft.com/.default` (`:35-42`).
  - `getGraphClient(accessToken)` (`:45-53`).
- Envío: `backend/src/services/email/emailService.js:14-58`.
  - `POST /users/{GRAPH_SENDER_MAILBOX}/sendMail`, `saveToSentItems: false`.
  - Devuelve `{ success, errorCode, errorMessage }`; **no lanza** por errores de Graph.
- Reintentos: `sendMailWithRetry` (`:77-112`), 3 intentos, backoff 2/4/8 s, solo 429/5xx; 403/404 se tratan como permanentes.
- Variables: `backend/src/config/env.js:21-25` (`GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_SENDER_MAILBOX`, `SOAT_ALERT_RECIPIENTS`).
- El `.env.example` raíz **no documenta** las variables Graph (solo DB, puerto y frontend); hay que actualizarlo.
- No se registran tokens ni cuerpos de respuesta; los logs usan `error.message` y `error.code` (correcto).
- **No hay límites de concurrencia ni cola para Graph**; el job de campañas usa lotes propios.

### 4.2 Permisos de la app

Desde el código solo se puede afirmar que la app usa `Mail.Send` (implícito en `sendMail`) y, para el job de rebotes, lectura de mensajes (`GET /users/{buzón}/messages`, `emailRebotesJob.js:61`), lo que implica `Mail.Read` o superior.  
**No se puede verificar desde el repositorio** si el app registration tiene `Calendars.ReadWrite` (Application), ni si el consentimiento de administrador está otorgado. **Por verificar por el usuario en Entra ID.**

### 4.3 ApplicationAccessPolicy

No hay documentación ni configuración en el repositorio. Según el alcance del proyecto, está configurada por grupo de seguridad; **no se puede confirmar qué buzones/grupos cubre**. Debe verificarse con `Test-ApplicationAccessPolicy` antes de la prueba real.

Consecuencia de diseño: un usuario del CRM sin buzón Exchange/Microsoft 365, o fuera del grupo de la política, recibirá correo (si su dirección es válida) pero el evento de calendario fallará con 403/404. Ese caso debe registrarse como `ERROR` no reintentable y no bloquear el resto del job.

### 4.4 Plantillas

- `backend/src/templates/soat_vencimiento.hbs`: HTML corporativo sencillo, tabla, helpers Handlebars (`colorDias`).
- `backend/src/templates/lead_asignado.hbs`: plantilla de asignación.
- `backend/src/services/leadAsignadoNotifier.js`: ejemplo de compilación única + envío con reintentos.
- **No hay layout/base compartido**; cada plantilla repite estilos. Para contratos se creará `backend/src/templates/contrato_alerta.hbs` siguiendo el estilo SOAT (no se refactorizan las existentes).

### 4.5 Calendario

- No existe ningún uso de `/events`, `Calendars.ReadWrite` ni `calendarioService` de Graph.
- `backend/src/services/calendarioService.js` **no es Graph**: calcula festivos colombianos y días hábiles. Nombre potencialmente confuso; el servicio nuevo debe llamarse `graphCalendarService.js`.
- No hay almacenamiento de `graph_event_id` en ninguna tabla.

---

## 5. A4 — Frontend

### 5.1 Estructura y rutas

- Router: `frontend/src/App.jsx`; páginas con `lazy()` (`:24-120`) y rutas protegidas (`:190-330`).
- Protección: `ProtectedRoute modulo=... accion=...` o `SafeModule`; admin con `adminOnly`.
- Sidebar: `frontend/src/components/layout/Sidebar.jsx:20-90`; items con `modulo` se filtran por `puede(modulo,'ver')` (`:115-121`).
- Cliente API: `frontend/src/lib/api.js` (axios, cookies, refresh automático, normalización de errores).
- Estado servidor: React Query (`@tanstack/react-query`), `queryKey` por módulo, invalidación tras mutaciones.
- Formularios: mezcla de `react-hook-form` + Zod y estado controlado con `handleChange` (patrón OT/Equipos).

### 5.2 Componentes reutilizables

- `frontend/src/components/common/Modal.jsx` (modal base, no cierra con backdrop/Escape).
- `frontend/src/components/ui/SearchableSelect.jsx` (select con búsqueda).
- `frontend/src/components/Equipos/EquipoImportModal.jsx` (importación Excel en 3 pasos: plantilla → validar → confirmar; reutilizable como patrón).
- `frontend/src/components/Inventory/CatalogImportModal.jsx` (importación con `xlsx` en cliente).
- `frontend/src/components/Equipos/EstadoEquipoBadge.jsx` (badge de estado; patrón para semáforo).
- Tablas: HTML/CSS propio con clases `table`, `btn`, `input`, `modal` (no hay DataTable genérica).
- Paginación: `MantenimientoPage.jsx:289-305` (botones + “Página X de Y”); `EquiposPage` usa paginación de servidor con `page/limit`.
- Búsqueda: input con estado y query param; `SearchableSelect` para catálogos.
- Exportación: `exceljs`/`xlsx` en cliente (`CompaniesPage`, informes, horas extras) y `ExcelJS` en backend (`inventory-export.service.js`, `hojaVida.controller.js:506`, `contabilidad.service.js:62`). No hay helper único; se seguirá el patrón de importación de equipos (backend ExcelJS + plantilla).

### 5.3 Notificaciones

Ver §3.5. La campana está acoplada a tareas; para contratos hay que modificarla (archivo existente, autorización).

### 5.4 Diseño

- Variables CSS (`--bg-card`, `--text-primary`, `--border-color`), clases `btn btn--primary/secondary/ghost`, `input-group`, `input-label`.
- Toasts con `react-hot-toast`.
- Iconos `lucide-react`.
- Responsive mediante `useViewportType` y sidebar drawer.
- No hay librería de componentes (MUI/Antd); todo es CSS propio. El módulo debe seguirlo.

---

## 6. A5 — Tests y calidad

### 6.1 Framework

- Jest 29 en la raíz, configurado en `backend/jest.config.mjs` (`roots: src`, ESM con `--experimental-vm-modules`).
- Script: `backend/package.json` → `npm test` (ejecuta Jest con `--passWithNoTests`).
- No hay tests de frontend (sin Vitest/Testing Library).
- Los tests importan `src/config/env.js`, que exige `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`. **Jest no carga `.env`**: hay que exportar las variables antes de correr (`set -a; . ./.env; set +a`). Sin eso, todas las suites fallan con `process.exit(1)`.

### 6.2 Línea base ejecutada (2026-12-01)

Comando: `set -a; . ./.env; set +a; npm test -- --runInBand` en `backend`.

```
Test Suites: 2 failed, 1 skipped, 7 passed, 9 of 10 total
Tests:       25 failed, 51 skipped, 122 passed, 198 total
```

Suites que fallan (ajenas al módulo):

- `backend/src/modules/horas_extras/__tests__/horasExtras.service.test.js` — 24 tests. Error: `TypeError: festivos.has is not a function` en `horasExtras.motor.js:33` (el test pasa un arreglo donde el motor espera un `Set`).
- `backend/src/modules/servicios/__tests__/remisionSustitucion.test.js` — 1 test. Error: `Cannot read properties of undefined (reading 'rows')` en `servicios.repository.js:217` (mock de cliente incompleto).

Suites que pasan: `leads.asignacion`, `servicios.test`, `reports.repository`, `emailMarketing.service`, `leadsEstado`, `audit.middleware`, `catalogUbicacion`.  
Suite omitida: `leadsHistory.integration.test.js`.

**Nota:** el briefing mencionaba `emailMarketing.service.test.js` como fallida; hoy **pasa**. La referencia correcta de fallos previos es horas extras + remisión sustitución.

### 6.3 Consecuencia

Todo test nuevo debe correr con el mismo procedimiento y compararse contra esta línea base. No se atribuirán a contratos los 25 fallos existentes.

---

## 7. Hallazgos y riesgos priorizados

| # | Severidad | Hallazgo | Impacto / mitigación |
|---|---|---|---|
| R1 | Alta | No existe módulo de contratos ni datos históricos | Construcción desde cero; la importación Excel cubre la carga inicial |
| R2 | Alta | `users.rol_id` sin migración (drift) | Una base nueva no arranca RBAC/login. Requiere migración idempotente de reparación antes o junto con contratos |
| R3 | Alta | Migraciones perdidas (`143_cotizaciones_historial`, `144_notificaciones_genericas`) y archivo 143 no registrado | Entornos nuevos divergen de producción. No reutilizar `notificaciones`; documentar y no depender de esas tablas |
| R4 | Alta | Jobs sin advisory lock + PM2 cluster / Swarm | Dos procesos pueden enviar el mismo correo/crear dos eventos. Usar `pg_try_advisory_lock` y UNIQUE por alerta/canal/usuario |
| R5 | Alta | Graph sin calendario y sin `Calendars.ReadWrite` confirmado | La creación de eventos puede fallar 403 hasta que el usuario configure Entra ID y la ApplicationAccessPolicy |
| R6 | Media | La campana no es genérica; `notificaciones` no tiene código | Integrar contratos exige tocar `Topbar.jsx`; sin ello, solo habrá correo/calendario |
| R7 | Media | Audit log no distingue acciones de negocio | Registrar explícitamente `APLICAR_AJUSTE`, `ANULAR`, `REPROGRAMAR`; agregar módulo al `MODULE_MAP` |
| R8 | Media | RBAC con acciones fijas; muchos endpoints sin `verificarPermiso` | Mapear “aplicar ajuste” a `aprobar`; no ampliar columnas sin autorización |
| R9 | Media | `documentos.entidad_tipo` no admite `CONTRATO` y no hay SharePoint | Usar `documento_url TEXT` en v1; adjuntar archivo queda para fase posterior con autorización |
| R10 | Media | Migraciones automáticas al arrancar (`app.js:275`) | El redeploy aplica cambios sin paso manual; respaldo `pg_dump -Fc` obligatorio y ventana controlada |
| R11 | Media | Fechas `DATE` parseadas como `Date` local (DB en `America/Bogota`, `CURRENT_DATE` devuelve 05:00Z) | Evitar aritmética con `Date` JS; usar SQL (`fecha - N`) o `TO_CHAR(...,'YYYY-MM-DD')`; nunca `toISOString()` sobre fechas DATE |
| R12 | Baja | `ecosystem.config.cjs` apunta a `src/server.js`, que no existe | El arranque real es `node src/app.js` (nixpacks); verificar el proceso productivo antes del despliegue |
| R13 | Baja | Sin cola/límite para Graph | El job debe procesar secuencialmente y respetar `Retry-After`; no paralelizar envíos |
| R14 | Baja | No hay tests de frontend | Validación manual + lint/build; no se introducirá un framework nuevo |
| R15 | Baja | `143_gerencia...` no aplicada (permiso gerencia en cotizaciones = false) | Ajeno al módulo; reportarlo para decisión aparte |

---

## 8. Archivos existentes que se tocarían (solicitud de autorización para el Gate 1)

Ninguno se ha modificado en Fase 0. Esta es la lista mínima propuesta:

| Archivo | Cambio | Por qué / impacto |
|---|---|---|
| `backend/migrations/runner.js` | Agregar 1–2 líneas a `MIGRATION_FILES` | Registrar migraciones nuevas; sin esto se saltan en silencio |
| `backend/src/app.js` | 3 imports + 1 `app.use('/api/v1/contratos', ...)` + `iniciarJobContratos()` en bootstrap | Exponer API y arrancar cron. Riesgo bajo, patrón idéntico a SOAT |
| `backend/src/config/env.js` | Nuevas variables opcionales (`CONTRATOS_ALERTAS_DRY_RUN`, `CONTRATOS_JOB_ENABLED`) | Control operativo del job; sin secretos nuevos |
| `backend/src/middleware/audit.middleware.js` | Agregar `'/api/v1/contratos': 'contratos'` a `MODULE_MAP` | Evitar que la auditoría caiga en `otros` |
| `frontend/src/App.jsx` | Imports lazy + rutas `/contratos`, `/contratos/nuevo`, `/contratos/:id`, `/contratos/configuracion` | Navegación del módulo |
| `frontend/src/components/layout/Sidebar.jsx` | Un item “Contratos” con `modulo: 'contratos'` | Acceso desde el menú |
| `frontend/src/components/layout/Topbar.jsx` | Consulta adicional de alertas de contratos y navegación al contrato | Requisito de campana; cambio acotado, sin alterar tareas |
| `.env.example` (raíz) | Documentar variables Graph y de contratos | Despliegue reproducible; hoy ni Graph está documentado |
| `backend/src/modules/companies/companies.routes.js` o `CompanyDetailPage.jsx` | **Opcional, no en v1** | Mostrar contratos dentro de la ficha de empresa. Solo si se autoriza; evita tocar un módulo que funciona |

**No se tocarán:** `auth.js`, `roles/*`, `tasks/*`, `emailService.js`, `graphMailClient.js`, `pdfGenerator.js`, `documentos/*`, `contacts/*`, `equipos/*`, `mantenimiento/*`. El servicio de calendario nuevo consumirá `getGraphAccessToken`/`getGraphClient` sin modificarlos.

### Migraciones de reparación (decisión aparte)

Para que contratos funcione en entornos nuevos hace falta `users.rol_id`. Propongo una migración idempotente separada, **previa** a la de contratos:

- `150_fix_users_rol_id.sql`: `ALTER TABLE users ADD COLUMN IF NOT EXISTS rol_id UUID REFERENCES roles(id);` + índice.
- `151_contratos_module.sql`: tablas, índices, módulo RBAC y permisos.
- `152_contratos_import_config.sql` (si se separa la configuración) o todo en 151.

Esto modifica la tabla `users` existente (solo agrega una columna que el código ya asume). **Requiere autorización explícita.**

---

## 9. Archivos nuevos propuestos (Fase 2/3)

### Backend

```
backend/migrations/150_fix_users_rol_id.sql
backend/migrations/151_contratos_module.sql
backend/src/modules/contratos/
  contratos.routes.js
  contratos.controller.js
  contratos.service.js
  contratos.repository.js
  contratos.schema.js          (Zod)
  contratos.import.service.js  (ExcelJS: plantilla, validar, confirmar)
  contratos.ajuste.service.js  (transacción de aplicar ajuste)
  contratos.alertas.service.js (programación/cancelación de alertas)
  contratos.constants.js       (estados, tipos de alerta, canales)
backend/src/services/graphCalendarService.js
backend/src/jobs/contratosAlertas.job.js
backend/src/templates/contrato_alerta.hbs
backend/src/modules/contratos/__tests__/*.test.js
```

### Frontend

```
frontend/src/pages/Contratos/ContratosPage.jsx
frontend/src/pages/Contratos/ContratoFormPage.jsx
frontend/src/pages/Contratos/ContratoDetailPage.jsx
frontend/src/pages/Contratos/ContratosConfigPage.jsx
frontend/src/components/Contratos/ContratoImportModal.jsx
frontend/src/components/Contratos/AplicarAjusteModal.jsx
frontend/src/components/Contratos/EstadoContratoBadge.jsx
frontend/src/services/contratosService.js
```

### Documentación

```
docs/contratos/diseno-contratos.md (Fase 1)
docs/contratos/validacion-contratos.md (Fase 4)
```

No se requieren dependencias nuevas: `handlebars`, `exceljs`, `node-cron`, `@microsoft/microsoft-graph-client` y `@azure/msal-node` ya están instalados.

---

## 10. Diseño preliminar (para discutir en Fase 1)

### 10.1 Modelo de datos propuesto

**`contratos`**
- `id UUID PK`
- `empresa_id UUID NOT NULL REFERENCES companies(id)`
- `codigo VARCHAR(50) NOT NULL` (único por empresa)
- `objeto TEXT`
- `fecha_inicio DATE NOT NULL`
- `fecha_fin DATE NULL` (indefinido permitido)
- `periodicidad_ajuste_meses SMALLINT NOT NULL DEFAULT 12 CHECK (1..60)`
- `fecha_proximo_ajuste DATE NOT NULL`
- `tarifa_vigente NUMERIC(15,2) NOT NULL DEFAULT 0`
- `moneda VARCHAR(3) DEFAULT 'COP'`
- `unidad_tarifa VARCHAR(50)` (mensual, hora, servicio…)
- `estado VARCHAR(20) CHECK ('VIGENTE','POR_AJUSTAR','VENCIDO','TERMINADO','ANULADO')`
- `documento_url TEXT`
- `observaciones TEXT`
- `created_by UUID`, `anulado_por UUID`, `anulado_at TIMESTAMPTZ`, `motivo_anulacion TEXT`
- `created_at`, `updated_at`
- UNIQUE `(empresa_id, codigo)`; índices por `fecha_proximo_ajuste`, `estado`.

**`contrato_responsables`**
- `id UUID PK`, `contrato_id UUID NOT NULL REFERENCES contratos(id) ON DELETE CASCADE`
- `usuario_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `tipo VARCHAR(10) CHECK ('PRINCIPAL','COPIA')`, `activo BOOLEAN DEFAULT TRUE`
- UNIQUE `(contrato_id, usuario_id)`.

**`contrato_ajustes`**
- `id UUID PK`, `contrato_id`, `fecha_efectiva DATE`, `tarifa_anterior NUMERIC(15,2)`, `tarifa_nueva NUMERIC(15,2)`, `porcentaje NUMERIC(7,2)`, `aplicado_por UUID`, `nota TEXT`, `created_at`
- UNIQUE `(contrato_id, fecha_efectiva)`.

**`contrato_alertas`**
- `id BIGSERIAL PK`, `contrato_id`
- `ciclo_ajuste DATE NOT NULL` (valor de `fecha_proximo_ajuste` al programar)
- `tipo_alerta VARCHAR(10) CHECK ('T-60','T-30','T-15','VENCIDO','DIA_AJUSTE')`
- `canal VARCHAR(10) CHECK ('EMAIL','CALENDARIO')`
- `usuario_id UUID NOT NULL REFERENCES users(id)`, `destinatario_email VARCHAR(255) NOT NULL` (snapshot)
- `fecha_programada DATE NOT NULL`
- `estado VARCHAR(15) CHECK ('PENDIENTE','ENVIADA','ERROR','CANCELADA')`
- `graph_event_id VARCHAR(255)`, `intentos SMALLINT DEFAULT 0`, `ultimo_error TEXT`, `enviada_at TIMESTAMPTZ`, `created_at`, `updated_at`
- **UNIQUE `(contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id)`** para idempotencia.
- Índices `(estado, fecha_programada)` y `(contrato_id, ciclo_ajuste)`.

**`contratos_config`** (singleton, `id SMALLINT PK DEFAULT 1 CHECK (id=1)`)
- `dias_alertas INT[] DEFAULT '{60,30,15}'`
- `roles_destinatarios TEXT[] DEFAULT '{}'` (slugs de rol, p. ej. gerencia/cartera/comercial)
- `recordatorio_minutos INT DEFAULT 1440`
- `evento_dia_ajuste BOOLEAN DEFAULT TRUE`
- `actualizado_por UUID`, `updated_at`

> `30` siempre se incluye; la pantalla solo permite sumar 60/15 u otros valores. El job lee la configuración, no valores hardcodeados.

### 10.2 API propuesta

| Método | Ruta | Permiso | Notas |
|---|---|---|---|
| GET | `/api/v1/contratos` | `contratos.ver` | filtros: estado, empresa, rango de ajuste, texto; paginación |
| POST | `/api/v1/contratos` | `contratos.crear` | valida fechas y calcula `fecha_proximo_ajuste` si no viene |
| GET | `/api/v1/contratos/:id` | `ver` | incluye responsables, historial y alertas |
| PUT | `/api/v1/contratos/:id` | `editar` | reprograma alertas si cambian fechas/responsables |
| POST | `/api/v1/contratos/:id/aplicar-ajuste` | `aprobar` | transacción: historial + tarifa + `+periodicidad` + cancelar/reprogramar alertas |
| POST | `/api/v1/contratos/:id/anular` | `editar`/`aprobar` | estado ANULADO, cancela alertas y eventos |
| GET | `/api/v1/contratos/proximos` | `ver` | semáforo 30/60/90 |
| GET | `/api/v1/contratos/import/plantilla` | `crear` | ExcelJS |
| POST | `/api/v1/contratos/import/validar` | `crear` | 5 MB, 500 filas, sin persistir |
| POST | `/api/v1/contratos/import/confirmar` | `crear` | transaccional, revalida |
| POST | `/api/v1/contratos/:id/alertas/:alertaId/reenviar` | `editar` | reintento manual |
| GET/PUT | `/api/v1/contratos/configuracion` | `editar` (solo admin) | configuración de días/roles |

Las rutas nominales (`proximos`, `import/*`, `configuracion`) deben declararse **antes** de `/:id`.

### 10.3 Job diario

- Cron `0 6 * * *` `America/Bogota`, arranque en `app.js` junto a SOAT.
- `pg_try_advisory_lock(<clave fija nueva>)`; si no obtiene el lock, termina sin error y sin log de error.
- `DRY_RUN` (`CONTRATOS_ALERTAS_DRY_RUN=true`) → calcula y registra en log qué correos/eventos haría, sin llamar a Graph ni escribir estados `ENVIADA`.
- Candidatos: contratos `VIGENTE`/`POR_AJUSTAR` con `fecha_proximo_ajuste` no nula y `empresa.deleted_at IS NULL`.
- Para cada tipo configurado: si `CURRENT_DATE >= fecha_proximo_ajuste - N`, crear/obtener fila por la UNIQUE y procesar canal por canal.
- Correo: un envío por contrato y usuario (o un consolidado por usuario; se decidirá en Fase 1). Registrar `ENVIADA` solo si `sendMail` devuelve `success`.
- Calendario: crear evento idempotente con `transactionId`, guardar `graph_event_id`; 403/404 → `ERROR` no reintentable; 429/5xx → `PENDIENTE` con backoff.
- Reprogramación: al aplicar ajuste o editar fechas, cancelar (`CANCELADA`) las alertas pendientes del ciclo anterior y crear las del nuevo; borrar eventos existentes vía `graph_event_id`.
- Escalamiento y T-15/T-7 (D9) se pueden posponer a una segunda iteración, pero el modelo ya los soporta.

### 10.4 Evento de calendario

- `POST /users/{email}/events` con token de aplicación.
- `subject`: `Ajuste de tarifa en {N} días — {Cliente} — Contrato {código}`.
- `isAllDay: true`; `start`/`end` en `America/Bogota` (fecha DATE → `T00:00:00` con offset `-05:00`).
- `isReminderOn: true`, `reminderMinutesBeforeStart` configurable.
- `body`: resumen + enlace `FRONTEND_URL/contratos/{id}`.
- `categories: ['Contratos CRM']`, `transactionId` determinístico, `showAs: 'free'`.
- `PATCH` para reprogramar, `DELETE` para cancelar; guardar `graph_event_id` por usuario.

### 10.5 RBAC propuesto

- Módulo `contratos` (`modulos_sistema`), icono `FileSignature`, ruta `/contratos`, orden cercano a Cotizaciones.
- Permisos: admin full; gerencia ver/crear/editar/exportar/aprobar; comercial ver/crear/editar; cartera ver/exportar.
- “Aplicar ajuste” → `puede_aprobar`; “configurar alertas” → `puede_editar` (solo admin en la práctica).

---

## 11. Decisiones de negocio (D1–D9) y preguntas abiertas

| # | Pregunta | Recomendación por defecto |
|---|---|---|
| D1 | ¿Fecha de ajuste por aniversario o propia? | `fecha_proximo_ajuste` editable por contrato; por defecto `fecha_inicio + periodicidad` |
| D2 | ¿Fecha de fin/vencimiento? | `fecha_fin` opcional; alerta de vencimiento separada del ajuste |
| D3 | Antelación | 30 días obligatoria; 60/15 configurables en `contratos_config`, no hardcodeadas |
| D4 | Destinatarios | Responsables del contrato + roles globales configurables; solo usuarios con buzón M365 reciben calendario |
| D5 | Evento de calendario | Día completo en la fecha de alerta (ajuste − 30) + evento opcional el día del ajuste |
| D6 | Tarifa e historial | `tarifa_vigente` + `contrato_ajustes` con anterior/nueva/%/fecha/quién/nota |
| D7 | PDF del contrato | `documento_url TEXT` enlazando al documento existente; **no** crear almacenamiento nuevo. Adjuntar archivo propio queda para fase posterior (requiere ampliar `documentos.entidad_tipo`) |
| D8 | Contratos existentes | Importación Excel con vista previa y errores por fila (patrón equipos) |
| D9 | Sin gestión | Recordatorios T-15/T-7 y escalamiento a gerencia; se puede implementar en v1.1 si el Gate 1 lo limita |

Preguntas adicionales que necesito respondidas en el Gate 0:

1. ¿El código de contrato es único global o único por empresa? (recomiendo por empresa).
2. ¿La tarifa se expresa en COP mensual, por hora, por servicio o varias unidades? ¿Lleva IVA?
3. ¿El ajuste se registra como porcentaje, como valor nuevo, o ambos? ¿Redondeo a pesos?
4. ¿Un contrato puede tener varios responsables principales o solo uno?
5. ¿Qué debe pasar si al crear el contrato la fecha de próximo ajuste ya está dentro de la ventana de 30 días? (recomiendo generar la alerta de inmediato y no esperar al día siguiente).
6. ¿Se permite más de un contrato vigente para la misma empresa/servicio? (recomiendo sí, con código distinto).
7. ¿Los correos de alerta van solo a usuarios internos o también al contacto del cliente? (recomiendo solo internos en v1).
8. ¿El evento de calendario debe crearse también para el responsable en copia? (recomiendo solo principales).
9. ¿Se autoriza la migración de reparación `users.rol_id`?
10. ¿Se autoriza tocar `Topbar.jsx` para la campana y `audit.middleware.js` para el módulo?
11. ¿Se confirma que la app de Entra ID puede tener `Calendars.ReadWrite` (Application) y que los responsables están en el grupo de la ApplicationAccessPolicy?

---

## 12. Verificación realizada y limitaciones

**Realizado (solo lectura):**
- Búsqueda de contratos en backend, frontend y migraciones.
- Lectura de esquema real en PostgreSQL local: tablas, columnas, constraints de `documentos`, zona horaria (`America/Bogota`), `_migrations`.
- Revisión del runner y chequeo de migraciones huérfanas/entradas sin archivo.
- Revisión de jobs, Graph, RBAC, audit log, notificaciones, frontend y tests.
- Ejecución de la suite backend con variables de entorno cargadas, para línea base.
- Sin llamadas a Microsoft Graph, Azure ni producción.

**Limitaciones:**
- No puedo verificar permisos de Entra ID ni la ApplicationAccessPolicy desde el repositorio; debe hacerlo el usuario.
- No puedo confirmar qué usuarios tienen buzón Microsoft 365 ni cuáles están en el grupo autorizado.
- No hay acceso a Dokploy/Swarm; el análisis de concurrencia se basa en `ecosystem.config.cjs` y en el patrón de despliegue descrito.
- La base local tiene drift respecto a las migraciones (R2/R3), por lo que el esquema de producción podría diferir; conviene comparar `pg_dump --schema-only` antes de desplegar.
- El informe se guarda como archivo nuevo; no se modificó código existente.

---

## 13. Cierre de Fase 0

Entregable: este documento (`reconocimiento-contratos.md`).  
No se avanzó a diseño ni implementación. No se creó la rama `feat/contratos-alertas` todavía.

**Esperando APROBADO GATE 0 para continuar, junto con las respuestas a D1–D9 y a las preguntas adicionales de §11.**
