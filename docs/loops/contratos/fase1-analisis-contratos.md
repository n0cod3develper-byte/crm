# FASE 1 — Análisis por agente: módulo de Contratos

> Documento de solo lectura. Ejecutado el 2026-12-09 sobre la rama `feat/contratos-alertas`.
> Base inspeccionada: `crm_cargar_db_respaldo` (zona horaria `America/Bogota`).
> No se modificó código, esquema ni configuración. Este documento es el único artefacto nuevo.
> Referencias F0: `docs/loops/contratos/fase0-reconocimiento-contratos.md`.

---

## 0. Línea base de pruebas (A5)

Comando del encargo, tal cual:

```text
cd backend && node --experimental-vm-modules ../node_modules/jest/bin/jest.js --passWithNoTests --ci
→ Test Suites: 4 failed, 1 skipped, 6 passed, 10 of 11 total
→ Tests:       25 failed, 51 skipped, 123 passed, 199 total
```

Ese resultado **no es representativo**: 4 suites fallan al arrancar porque `src/config/env.js`
llama a `process.exit(1)` cuando los workers de Jest no tienen `dotenv` cargado:

```text
DATABASE_URL: [ 'Required' ], JWT_SECRET: [ 'Required' ], ...
at src/config/env.js:71:11
```

Repetición con `dotenv` precargado y `--runInBand` (mismo Jest, misma base):

```text
cd backend && node -r dotenv/config --experimental-vm-modules ../node_modules/jest/bin/jest.js \
  --passWithNoTests --ci --runInBand

PASS src/modules/contratos/__tests__/contratos.integration.test.js
PASS src/modules/leads/__tests__/leads.asignacion.test.js
PASS src/modules/servicios/__tests__/servicios.test.js
PASS src/modules/leads/__tests__/leadsEstado.test.js
PASS src/modules/inventory/catalogUbicacion.test.js
PASS src/middleware/__tests__/audit.middleware.test.js
PASS src/modules/reports/__tests__/reports.repository.test.js
PASS src/modules/email-marketing/emailMarketing.service.test.js
FAIL src/modules/horas_extras/__tests__/horasExtras.service.test.js   (24 tests)
FAIL src/modules/servicios/__tests__/remisionSustitucion.test.js      (1 test)
Test Suites: 2 failed, 1 skipped, 8 passed, 10 of 11 total
Tests:       25 failed, 51 skipped, 131 passed, 207 total
```

**Módulo de contratos: 9/9 pruebas en verde.**

```text
Contratos: reintento de calendario 403
  √ un ERROR 403 se reintenta aunque haya superado 5 intentos
  √ un 403 fuera de la ventana de 30 días no se procesa
  √ el detalle expone updated_at en las alertas
Contratos: ciclo de alertas
  √ cambiar la fecha del próximo ajuste cancela las alertas del ciclo anterior
  √ aplicar un ajuste registra historial y cancela las alertas del ciclo
  √ anular el contrato cancela todas sus alertas pendientes
  √ dos ajustes concurrentes: uno gana y el otro recibe 409
Contratos: importación parcial
  √ inserta las filas válidas y reporta las inválidas sin abortar todo
  √ la plantilla se genera con las columnas obligatorias
```

**Fallos preexistentes ajenos al módulo:** `horasExtras.service.test.js` (24) y
`remisionSustitucion.test.js` (1). Nota: el encargo menciona `emailMarketing.service.test.js`,
pero esa suite **pasa** cuando `dotenv` está cargado; el segundo fallo real es
`remisionSustitucion.test.js`. No se investigaron sus causas (fuera del alcance).

---

## 1. Matriz A1 — Datos y backend

| # | Ítem | Estado | Evidencia | Riesgo |
|---|---|---|---|---|
| A1-01 | Cobertura del modelo vs requerimiento | **Parcial** | `151_contratos_module.sql:10-43` cubre cliente, código, objeto, inicio/fin, fecha de ajuste, tarifa, moneda, unidad, estado, responsables y documento. **No existe un atributo "criterio/porcentaje de ajuste"** en `contratos`; solo se registra el porcentaje al aplicar cada ajuste (`contrato_ajustes.porcentaje`, `151:65`). | Medio |
| A1-02 | Integridad: FKs, ON DELETE, constraints | **Completo** | `empresa_id … ON DELETE RESTRICT` (`151:12`); responsables/ajustes/alertas `CASCADE` (`151:47,62,81`); usuarios y documento `SET NULL` (`151:26-31`); `CHECK` de fechas (`151:41`), tarifas ≥ 0 (`151:19,64`), estados y canales (`151:25,85,88`). | Bajo |
| A1-03 | Índices y unicidad | **Completo** | `contratos_codigo_empresa_unique` (`151:40`), `contrato_ajustes_ciclo_unique` (`151:73`), índices únicos parciales EMAIL/CALENDARIO (`151:102-111`), índices por empresa/fecha/estado (`151:37-39`). | Bajo |
| A1-04 | Cálculo "30 días antes" | **Completo** | `contratos.alertas.service.js:325` (`sumarDias(ciclo, -30)`), evento T-30 por responsable (`:327-336`). | Bajo |
| A1-05 | Fin de mes y años bisiestos | **Completo** en SQL | Verificado contra PostgreSQL: `2026-01-31 + 12m = 2027-01-31`; `2024-02-29 + 12m = 2025-02-28`; `2026-03-31 + 1m = 2026-04-30`. El cálculo usa `($1::date + ($2::text || ' months')::interval)::date` (`contratos.repository.js:calcularSiguienteCiclo`). | Bajo |
| A1-06 | Deriva del día ancla | **Parcial** | `2026-08-31 + 6m = 2027-02-28` y el siguiente ciclo parte de esa fecha → `2027-08-28`. El contrato semestral pierde el día 31 para siempre. | Medio |
| A1-07 | Contratos renovados | **Parcial** | El ciclo avanza al aplicar ajuste (`contratos.service.js:aplicarAjuste`), pero `fecha_fin` no se extiende ni existe acción "renovar". El estado `TERMINADO` solo se calcula, no se persiste. | Medio |
| A1-08 | Contratos ya vencidos | **Completo** para alerta | `tipoParaDiferencia(dias < 0) → 'VENCIDO'` (`contratos.alertas.service.js:91-96`); estado calculado `VENCIDO` (`contratos.constants.js:44-48`). | Bajo |
| A1-09 | Contrato sin fecha de ajuste | **Completo** | `fecha_proximo_ajuste DATE NOT NULL` (`151:18`); si se omite al crear, `COALESCE($7::date, fecha_inicio + periodicidad)` (`contratos.repository.js:crear`). | Bajo |
| A1-10 | CRUD, paginación y filtros | **Completo** | 17 rutas (`contratos.routes.js:32-67`); paginación y filtros con Zod (`contratos.schema.js:listarContratosSchema`); conteo + `LIMIT/OFFSET` (`contratos.repository.js:listar`). | Bajo |
| A1-11 | Coherencia de respuestas de error | **Parcial** | Errores de negocio usan `AppError` y el `errorHandler` común; el middleware de permisos responde `{ error: '…' }` sin `success` (`middleware/auth.js:160,166`), formato distinto al resto del módulo. | Bajo |
| A1-12 | Trazabilidad de cambios | **Completo** | `audit.middleware.js:39` mapea el módulo; auditoría explícita en crear/editar/ajustar/anular/reenviar/importar (`contratos.service.js:auditar`) con `datosAntes`/`datosDespues`. | Bajo |
| A1-13 | Histórico de tarifas por año | **Completo** | Tabla `contrato_ajustes` con tarifa anterior/nueva, porcentaje, fecha efectiva y autor (`151:60-76`); listado en el detalle (`contratos.repository.js:listarAjustes`). | Bajo |
| A1-14 | Reprogramación al cambiar responsables | **Falta** | El diseño lo exige (`docs/contratos/diseno-contratos.md:272`), pero `actualizar` solo cancela alertas si cambia fecha o periodicidad (`contratos.service.js`, bloque `cambioCiclo`). Cambiar responsables no cancela ni recrea alertas. | **Alto** |
| A1-15 | Contrato con `fecha_fin` pasada sigue alertando | **Falta** | `contratosParaAlertas` filtra `WHERE c.estado = 'VIGENTE'` (`contratos.repository.js:contratosParaAlertas`) y nada actualiza `estado` a `TERMINADO`; `grep TERMINADO` en el módulo solo aparece en constantes y en el `CASE` calculado. | **Alto** |

---

## 2. Matriz A2 — Integración Microsoft Graph

| # | Ítem | Estado | Evidencia | Riesgo |
|---|---|---|---|---|
| A2-01 | Buzón remitente centralizado | **Completo** | `emailService.js:sendMail` usa `/users/${env.GRAPH_SENDER_MAILBOX}/sendMail`; `saveToSentItems: false`. | Bajo |
| A2-02 | Reply-To | **Falta** | `sendMail` no envía `replyTo` (`emailService.js:27-37`); `grep -i reply-to` en código y en el diseño: sin resultados. P3 de Fase 2 no tiene configuración que validar. | Medio |
| A2-03 | Plantilla corporativa | **Parcial** | `templates/contrato_alerta.hbs` existe y Handlebars escapa por defecto (no hay `{{{ }}}`); **no incluye logo** (`grep logo/img/cid` sin resultados). | Bajo |
| A2-04 | Errores 401/403/429/5xx y reintentos | **Parcial** | `sendMailWithRetry` reintenta 429/5xx con backoff 2/4/8 s (`emailService.js:73-108`); 401 y 403 se tratan como permanentes y dejan la alerta en `ERROR` con `reintentable=false` (`contratos.alertas.service.js:196-206`). Un 401 transitorio de credenciales mata la alerta sin reintento posterior. | **Alto** |
| A2-05 | Buzón del evento = responsable | **Completo** | `crearEvento` publica en `/users/${buzon}/events` con `buzon = alerta.usuario_email` (`graphCalendarService.js:81-87`); el pendiente se obtiene con `JOIN users u ON u.id = a.usuario_id` (`contratos.repository.js:alertasCalendarioPendientes`). | Bajo |
| A2-06 | Guardar `eventId` | **Completo** | `graph_event_id` se persiste al crear (`contratos.alertas.service.js:263`), columna en `151:85`. | Bajo |
| A2-07 | Actualizar evento si cambia la fecha | **Falta** | `graphCalendarService` solo expone `crearEvento` y `eliminarEvento`; no hay `PATCH`. P6 de Fase 2 fallará por diseño. | **Alto** |
| A2-08 | Cancelar/eliminar eventos obsoletos | **Parcial** | `cancelarAlertasPendientes` solo toca `estado = 'PENDIENTE'` (`contratos.repository.js:364-370`); las alertas ya `ENVIADA` con `graph_event_id` **no se cancelan** al cambiar la fecha o anular. `eliminarEventosCancelados` solo procesa `CANCELADA` (`:748-758`). | **Alto** |
| A2-09 | DRY_RUN: dónde se evalúa y qué hace | **Parcial** | Flag en `env.js:28` (default `true`), consumido en el job (`contratosAlertas.job.js:12`). Omite correo (`alertas.service.js:177`) y evento (`:239`), **pero `generarAlertas` inserta filas en `contrato_alertas` antes de mirar el flag** (`:310,328,342` vs `:355`). Un DRY_RUN deja datos reales de alerta. | **Alto** |
| A2-10 | Configuración por entorno, sin hardcode | **Completo** | Todo por env (`env.js:17-29`); no hay IDs de grupo ni correos hardcodeados en el módulo. | Bajo |
| A2-11 | Reutilización del servicio Graph existente | **Completo** | Reutiliza `services/email/graphMailClient.js` y `sendMailWithRetry`; no duplica cliente MSAL. | Bajo |
| A2-12 | Independencia del job de rebotes | **Completo** | Contratos solo usa `Mail.Send`/`Calendars.ReadWrite`; no referencia `emailRebotesJob` ni `MailboxSettings`/`Mail.Read`. | Bajo |
| A2-13 | Fallback de buzón en calendario | **Parcial** | `const buzon = alerta.usuario_email \|\| env.GRAPH_SENDER_MAILBOX` (`graphCalendarService.js:82`): si el usuario no tuviera email, el evento caería en el buzón centralizado en lugar de fallar. Hoy el `JOIN users` lo evita, pero es un fallback silencioso. | Medio |
| A2-14 | 403 de calendario: reintento | **Parcial** | Se reintenta siempre, sin límite de intentos ni backoff (`contratos.repository.js:721-728`), con aviso en UI (buena UX) pero riesgo de golpear Graph a diario por cada responsable no habilitado. | Medio |

---

## 3. Matriz A3 — Jobs y operación

| # | Ítem | Estado | Evidencia | Riesgo |
|---|---|---|---|---|
| A3-01 | Horario y zona horaria | **Completo** | `cron.schedule('0 7 * * *', …, { timezone: 'America/Bogota' })` (`contratosAlertas.job.js:78-86`). | Bajo |
| A3-02 | Bloqueo entre instancias | **Completo** | `pg_try_advisory_lock(987654321)` sobre conexión dedicada, liberado en `finally` (`contratosAlertas.job.js:17-24,60-69`). Aplica a PM2 cluster y réplicas que compartan la BD. | Bajo |
| A3-03 | Idempotencia de correo | **Parcial** | Índice único `(contrato_id, ciclo_ajuste, tipo_alerta, canal) WHERE canal='EMAIL'` (`151:102-105`) + `ON CONFLICT DO NOTHING` (`:774`). Si el proceso muere entre el envío Graph y el `UPDATE`, la alerta sigue `PENDIENTE` y se reenvía. No hay clave de idempotencia en el correo. | Medio |
| A3-04 | Idempotencia de calendario | **Parcial** | Índice único por usuario (`151:106-111`) y `transactionId` en el evento (`graphCalendarService.js:50`), pero si el proceso muere tras crear el evento y antes de guardar `graph_event_id`, el reintento crea un segundo evento huérfano. | **Alto** |
| A3-05 | Registro de cada alerta enviada | **Completo** | `contrato_alertas` guarda contrato, ciclo, tipo, canal, destinatarios, `enviada_at`, `intentos`, error y `graph_event_id` (`151:79-99`). | Bajo |
| A3-06 | Fallo a mitad del job | **Parcial** | `enviarPendientes` y `sincronizarCalendario` procesan alerta por alerta; pero `generarAlertas` no tiene `try/catch` por contrato: un error en uno aborta la generación del resto. Las alertas ya enviadas quedan registradas. | Medio |
| A3-07 | Migraciones al arrancar | **Parcial** | `app.js:268-283` ejecuta `node migrations/runner.js` con `execSync`; el runner usa advisory lock (`runner.js:245`). Pero si falla, **solo registra un warning y el servidor continúa** (`app.js:281`), pudiendo correr código nuevo sobre esquema viejo. | **Alto** |
| A3-08 | Orden y numeración de migraciones | **Parcial** | 150/151 al final y en orden (`runner.js:197-199`); persisten huérfana 143 y duplicados 076/129/138–142 (F0-04/F0-05). | Medio |
| A3-09 | Verificación de que las réplicas tomaron el código | **Falta** | No hay endpoint de versión/health específico del módulo; el health existente solo valida BD. | Medio |
| A3-10 | Plan de despliegue | **Falta** | No existe runbook en el repo; se entregará en Fase 5. Nixpacks ejecuta `node src/app.js` (`nixpacks.toml`), que a su vez corre migraciones. | Medio |
| A3-11 | Zona horaria de la BD | **Parcial / No verificado en producción** | Local: `SHOW timezone → America/Bogota`. El código mezcla `hoyBogota()` en JS con `CURRENT_DATE` en SQL (`contratos.repository.js:690,721`); si producción usa UTC, habrá desfase de un día entre 19:00 y 24:00 Bogotá. | **Alto** |

---

## 4. Matriz A4 — Frontend, RBAC y UX

| # | Ítem | Estado | Evidencia | Riesgo |
|---|---|---|---|---|
| A4-01 | Pantallas necesarias | **Completo** | Listado (`ContratosPage.jsx`), detalle con 5 pestañas, alta/edición (`ContratoForm.jsx`), configuración (`ContratoConfigModal.jsx`), importación (`ContratoImportModal.jsx`), exportación. | Bajo |
| A4-02 | Permisos por rol en backend | **Completo** | `verificarPermiso('contratos', …)` en cada ruta (`contratos.routes.js:11-19,32-67`); `admin` con bypass y configuración/job restringidos con `soloAdmin` (`:36-37`). | Bajo |
| A4-03 | Registro en RBAC dinámico y menú | **Completo** | Semilla de módulo y permisos (`151:134-190`); `Sidebar.jsx:43`; `App.jsx:251` con `ProtectedRoute modulo="contratos"`. | Bajo |
| A4-04 | Estado de carga / vacío / error | **Parcial** | Hay "Cargando…" y vacío (`ContratosPage.jsx:262-274`); no hay vista de error de carga, solo `toast` en acciones (`:79,99`). | Bajo |
| A4-05 | Validación de formularios | **Completo** | Validación cliente (`ContratoForm.jsx:handleSubmit`) + Zod servidor (`contratos.schema.js`); doble validación coherente. | Bajo |
| A4-06 | Español, moneda y fechas colombianas | **Completo** | `Intl.NumberFormat('es-CO')` y `formatoFecha` (`frontend/src/constants/contratos.js`). | Bajo |
| A4-07 | Tabla vs tarjeta | **Completo** | Listado en tabla con badges de estado (`EstadoContratoBadge.jsx`). | Bajo |
| A4-08 | Búsqueda global | **Falta** (recomendación) | `busqueda-global` consulta companies, remisiones, OT, inventario, contacts, employees y proveedores; no contratos. | Bajo |
| A4-09 | Notificaciones de la barra superior | **Parcial** | Existe `GET /contratos/notificaciones` (`contratos.routes.js:33`) y servicio (`contratos.service.js:notificaciones`), pero el `Topbar` no lo consume (`grep notificaciones` solo muestra manejo de cierre). | Medio |
| A4-10 | Accesibilidad básica | **Parcial** | Modales usan el componente común; tablas sin `scope` en encabezados y sin gestión de foco verificada (`ContratoDetalle.jsx`). No se probó con lector de pantalla. | Bajo |
| A4-11 | Aviso de calendario no habilitado | **Completo** (fortaleza) | Aviso `role="alert"` con nombre del responsable y explicación (`ContratoDetalle.jsx`, bloque `avisosCalendario`); lógica en `constants/contratos.js:obtenerAvisosCalendario`. | — |

---

## 5. Matriz A5 — Seguridad y QA

| # | Ítem | Estado | Evidencia | Riesgo |
|---|---|---|---|---|
| A5-01 | Autorización por endpoint | **Completo** | `router.use(authenticate)` (`contratos.routes.js:22`) + permiso específico por ruta; no depende de ocultar botones. | Bajo |
| A5-02 | IDOR entre contratos | **Completo** por diseño | Los contratos son globales del CRM; `reenviarAlerta` valida que la alerta pertenezca al contrato (`contratos.alertas.service.js:reenviarAlerta`). Sin embargo, no hay scoping por usuario/empresa: cualquier rol `consulta` ve todos los contratos y tarifas. Confirmar si es el modelo deseado. | Medio |
| A5-03 | Validación y saneamiento de entradas | **Completo** | Zod en body/query (`contratos.schema.js`), Excel saneado con `MAX_FILAS=1000` y reporte parcial (`contratos.import.service.js`). | Bajo |
| A5-04 | SQL parametrizado | **Completo** | Todas las consultas usan `$n` (`contratos.repository.js`); en `actualizarAlerta` las columnas salen de una allowlist (`:permitidos`). Sin concatenación de valores. | Bajo |
| A5-05 | Exposición de datos sensibles | **Parcial** | Tarifas solo tras `ver` (correcto). Pero se registran correos completos en logs: `procesarEmail` en DRY_RUN (`alertas.service.js:177-183`) y `sendMailWithRetry` loguea `to` (`emailService.js:95,103`). `enmascararEmail` se usa solo en errores de calendario. | Medio |
| A5-06 | Pruebas del módulo | **Parcial** | 9 pruebas de integración, todas en verde. No hay pruebas unitarias de `tipoParaDiferencia`, `sumarDias`, plantilla ni del job; la suite se **omite** si la BD no se llama como de prueba (`contratos.integration.test.js:18-27`). | Medio |
| A5-07 | Caso: contrato sin responsables | **Completo** | Zod exige ≥1 responsable (`contratos.schema.js:crearContratoSchema`) y `validarUsuarios` valida existencia/actividad. En importación se asigna el usuario importador (`contratos.import.service.js`). | Bajo |
| A5-08 | Caso: responsable fuera del grupo del calendario | **Completo** | Se maneja 403 con mensaje accionable y reintento; prueba dedicada (`contratos.integration.test.js`, bloque 403). | Bajo |
| A5-09 | Caso: correo rebotado | **Falta** | No hay manejo de rebotes en el módulo; `sendMail` considera éxito la aceptación de Graph. | Medio |
| A5-10 | Caso: cambio de fecha tras crear el evento | **Falta** | Ya cubierto por A2-07/A2-08; no hay prueba ni implementación. | **Alto** |
| A5-11 | Caso: contrato anulado | **Completo** | Prueba "anular el contrato cancela todas sus alertas pendientes"; `anular` persiste motivo/autor/fecha. | Bajo |
| A5-12 | Caso: dos contratos el mismo día | **No verificado** | El modelo lo permite (no hay unicidad por fecha) y el job itera todos; no hay prueba específica. | Bajo |
| A5-13 | Suite general | **Parcial** | 2 suites ajenas en rojo (`horasExtras`, `remisionSustitucion`) y 51 tests omitidos. | Bajo (ajeno) |

---

## 6. Hallazgos priorizados

### P0 — Bloquean paso a producción

| ID | Hallazgo | Evidencia | Impacto | Esfuerzo |
|---|---|---|---|---|
| H-01 | Eventos de calendario obsoletos: cambiar fecha o anular no cancela alertas ya `ENVIADA`, por lo que el evento antiguo permanece en Outlook | `contratos.repository.js:364-370`; `:748-758` | Recordatorios en fechas equivocadas para responsables | M |
| H-02 | No existe actualización de evento; solo crear/eliminar | `graphCalendarService.js` (sin `PATCH`) | P6 de Fase 2 falla; cambios de fecha generan borrar+crear manual | M |
| H-03 | Migraciones 143/144 aplicadas en BD pero sin archivo en el repo | F0 §4.4 | Instalación limpia no reproduce el esquema | S/M |
| H-04 | Falla de migraciones en bootstrap no detiene el arranque | `app.js:268-283` | Código nuevo sobre esquema viejo en producción | S |

### P1 — Alto impacto funcional o de datos

| ID | Hallazgo | Evidencia | Impacto | Esfuerzo |
|---|---|---|---|---|
| H-05 | Contratos con `fecha_fin` vencida siguen generando alertas (estado nunca pasa a `TERMINADO`) | `contratos.repository.js:contratosParaAlertas`; `grep TERMINADO` | Correos y eventos de contratos terminados | S/M |
| H-06 | Cambio de responsables no reprograma alertas (contradice el diseño §4.3) | `contratos.service.js`, bloque `cambioCiclo`; `diseno-contratos.md:272` | Responsable nuevo no recibe; retirado sigue recibiendo | M |
| H-07 | DRY_RUN escribe alertas en la BD | `contratos.alertas.service.js:310,328,342` vs `:355` | Datos sucios al probar; difícil distinguir alertas reales | S |
| H-08 | Un 401 de Graph deja la alerta no reintentable | `contratos.alertas.service.js:196-206` | Pérdida silenciosa de alertas ante fallo transitorio | S |
| H-09 | Duplicado posible si el proceso cae entre el envío/creación y el `UPDATE` | `contratos.alertas.service.js:185-192,255-270` | Correo o evento duplicado | M |
| H-10 | Zona horaria de BD no fijada en el código; se mezcla `hoyBogota()` con `CURRENT_DATE` | `contratos.repository.js:690,721`; BD local `America/Bogota` | Alertas un día antes/tarde si producción usa UTC | S |
| H-11 | Deriva de día ancla en ajustes que caen en mes corto | `2026-08-31 + 6m → 2027-02-28 → 2027-08-28` | Fecha de ajuste se corre permanentemente | M |
| H-12 | 403 de calendario se reintenta indefinidamente sin backoff | `contratos.repository.js:721-728` | Ruido y consumo de Graph a diario | S |
| H-13 | El correo del día del ajuste se etiqueta "en 7 días" | `tipoParaDiferencia(0) → 'T-7'` (`alertas.service.js:91-96`); `ETIQUETAS['T-7']` (`:31`) | Comunicación incorrecta al cliente | S |
| H-14 | Sin `Reply-To` en el correo | `emailService.js:27-37` | Respuestas van a `notificaciones@` en vez del responsable | S |
| H-15 | Búsqueda global y notificaciones de topbar no integran contratos | `busqueda-global`; `Topbar.jsx` | Descubrimiento deficiente (recomendación, no bloqueante) | S/M |

### P2 — Menores / deuda

| ID | Hallazgo | Evidencia | Esfuerzo |
|---|---|---|---|
| H-16 | Plantilla sin logo corporativo | `contrato_alerta.hbs` (sin `img`/`cid`) | S |
| H-17 | Correos completos en logs (DRY_RUN y reintentos) | `alertas.service.js:177-183`; `emailService.js:95,103` | S |
| H-18 | Middleware de permisos responde con formato distinto (`{error}` sin `success`) | `middleware/auth.js:160,166` | S |
| H-19 | `generarAlertas` sin `try/catch` por contrato | `alertas.service.js:generarAlertas` | S |
| H-20 | No hay `.env.example` con `CONTRATOS_*` | F0-09 | S |
| H-21 | Tablas sin `scope`, sin estado de error de carga | `ContratoDetalle.jsx`; `ContratosPage.jsx` | S |
| H-22 | `exportar` no acota volumen (sin paginación real) | `contratos.service.js:exportar` | S |
| H-23 | Sin prueba de dos contratos con la misma fecha ni de rebotes | Matriz A5-09/A5-12 | S |

---

## 7. Contradicciones resueltas entre agentes

1. **A2 decía "cancelación implementada"; A3 detectó que solo aplica a `PENDIENTE`.** Se resuelve con H-01: la cancelación existe, pero su alcance es insuficiente.
2. **El encargo esperaba que el segundo fallo preexistente fuera `emailMarketing`.** La ejecución muestra que pasa con `dotenv`; el fallo real es `remisionSustitucion`. Se reporta la discrepancia.
3. **F0-14 ("DRY_RUN escribe")** se confirma en A2-09 con líneas exactas: la escritura ocurre en la generación, no en el envío.
4. **A1 consideraba "renovados" cubierto por el recálculo del ciclo**; A4/A2 muestran que ni `fecha_fin` ni las alertas de responsables acompañan la renovación (A1-07, H-06).

---

## 8. Preguntas abiertas para el Gate 1

1. ¿El contrato debe guardar un **criterio de ajuste** (porcentaje fijo, IPC, otro) o basta con registrarlo al aplicar cada ajuste? (Recomiendo agregarlo: es un campo del requerimiento y hoy no existe.)
2. ¿Cambiar de responsables debe **reprogramar** correos y eventos del ciclo en curso? (Recomiendo sí, como dice el diseño.)
3. ¿Un contrato con `fecha_fin` vencida debe dejar de alertar automáticamente? (Recomiendo sí, y persistir `TERMINADO`.)
4. ¿Los eventos de calendario deben **actualizarse** (`PATCH`) o se acepta cancelar y recrear? (Recomiendo `PATCH` para conservar el evento y su recordatorio.)
5. ¿Se requiere `Reply-To`? ¿A qué buzón? (Recomiendo el correo del responsable principal.)
6. ¿La zona horaria de la BD de producción es `America/Bogota`? (Bloqueante para H-10.)
7. ¿Un 403 de calendario debe reintentarse todos los días o con backoff/límite? (Recomiendo backoff y aviso en UI, que ya existe.)
