# FASE 0 — Reconocimiento: módulo de Contratos (CARGAR S.A.S.)

> Documento de solo lectura. Fecha de ejecución: 2026-12-09.
> Entorno inspeccionado: copia local, rama `feat/contratos-alertas`, BD local `crm_cargar_db_respaldo`.
> No se modificó código, esquema ni configuración. Este documento es el único artefacto nuevo.

---

## 1. Resumen ejecutivo

1. **No existe ningún commit propio en la rama.** `git log --oneline main..feat/contratos-alertas` devuelve vacío y `git diff --stat main...feat/contratos-alertas` también. Todo el módulo está en el *working tree* (7 archivos modificados + 11 entradas sin seguimiento). Riesgo alto de pérdida: no hay red de seguridad en git.
2. **La base local está 2 commits por detrás de `origin/main`** (`bcbdecd` local vs `ff335ac` remoto). Los 2 commits nuevos (Equipos/horómetros y Facturación) **no tocan ninguno** de los archivos que modifica el módulo de contratos, por lo que el merge se anticipa sin conflictos.
3. **Migraciones 150 y 151 existen, están en `MIGRATION_FILES` y están aplicadas** en la BD local. El esquema real coincide con lo que crea 151.
4. **Se confirma la deuda recurrente de migraciones**: `143_gerencia_editar_cotizaciones_servicios.sql` existe pero **no está en `runner.js`**, y hay **numeración duplicada** en 076, 129, 138, 139, 140, 141 y 142.
5. **Hay dos migraciones aplicadas en la BD cuyos archivos no existen en el repo** (`143_cotizaciones_historial_trazabilidad.sql`, `144_notificaciones_genericas.sql`): una instalación limpia no reproduciría el esquema actual.
6. **El módulo no tiene modo de prueba con lista blanca.** Solo existe el flag global `CONTRATOS_ALERTAS_DRY_RUN` (por defecto `true`). Esto condiciona la Fase 2 tal como advierte el propio encargo.

---

## 2. Estado de git

### 2.1 Comandos y salida

```text
$ git status --short --branch
## feat/contratos-alertas
 M backend/migrations/runner.js
 M backend/src/app.js
 M backend/src/config/env.js
 M backend/src/config/storage.js
 M backend/src/middleware/audit.middleware.js
 M frontend/src/App.jsx
 M frontend/src/components/layout/Sidebar.jsx
?? backend/migrations/150_fix_users_rol_id.sql
?? backend/migrations/151_contratos_module.sql
?? backend/src/jobs/contratosAlertas.job.js
?? backend/src/modules/contratos/
?? backend/src/services/graphCalendarService.js
?? backend/src/templates/contrato_alerta.hbs
?? docs/contratos/
?? frontend/src/components/Contratos/
?? frontend/src/constants/contratos.js
?? frontend/src/pages/Contratos/
?? reconocimiento-contratos.md
```

```text
$ git log --oneline main..feat/contratos-alertas      → (sin salida)
$ git diff --stat main...feat/contratos-alertas       → (sin salida)
$ git rev-list --left-right --count origin/main...HEAD → 0   0
```

**Lectura:** la rama apunta al mismo commit que `main` (`bcbdecd`) y **no tiene commits propios**; el trabajo del módulo está íntegramente sin commitear.

### 2.2 Cambios en archivos ya versionados

```text
$ git diff --stat
 backend/migrations/runner.js               |  3 +++
 backend/src/app.js                         | 10 ++++++++++
 backend/src/config/env.js                  |  4 ++++
 backend/src/config/storage.js              |  1 +
 backend/src/middleware/audit.middleware.js |  3 ++-
 frontend/src/App.jsx                       |  2 ++
 frontend/src/components/layout/Sidebar.jsx |  3 ++-
 7 files changed, 24 insertions(+), 2 deletions(-)
```

### 2.3 Trabajo sin seguimiento

11 entradas sin trackear (detalle en §2.1), incluyendo **`reconocimiento-contratos.md` en la raíz del repo**. Ese archivo (37 KB, 2026-12-01) es un entregable de un ciclo anterior colocado en la ubicación equivocada. **No lo moví ni lo edité** (Fase 0 es solo lectura); se recomienda reubicarlo o eliminarlo en la Fase 4.

### 2.4 Sincronización con `origin/main`

```text
$ git fetch origin main
 * branch            main       -> FETCH_HEAD
   bcbdecd..ff335ac  main       -> origin/main

$ git rev-list --left-right --count origin/main...main   → 2   0
$ git rev-parse main                                    → bcbdecdf2dd2bfb7a7cda1d124b146ed04bee42f
$ git ls-remote origin refs/heads/main                  → ff335ac2564746538dc1e7bb64c7384bf378c0a6
```

Commits remotos que no están en local:

```text
ff335ac feat(Equipos): Seguridad y concurrencia del horometro en Equipos y Mantener la coherencia en los horometros al cambio de un equipo
c1bb173 feat(Facturacion): Actualizacion de acciones (anular) y mejora del buscador del apartado Facturas por remisiones y fechas
```

Archivos que tocan esos commits: `backend/migrations/141_factura_relaciones_trazabilidad.sql`, `142_fix_vistas_liberada_anulacion.sql`, módulos `equipos`, `facturacion`, `mantenimiento`, tests de `servicios`, páginas de `Facturacion`.

**Intersección con el trabajo de contratos: vacía.**

```text
$ comm -12 <(git diff --name-only main..origin/main | sort) \
           <(git status --porcelain | awk '{print $2}' | sort)
(vacío)
```

**Conclusión:** la rama está 2 commits atrás pero el merge de `origin/main` hacia `feat/contratos-alertas` **no debería presentar conflictos** por archivos. Queda pendiente confirmarlo con un merge real en Fase 4/5 (no se ejecutó ningún merge en Fase 0).

---

## 3. Inventario del módulo

### 3.1 Backend — archivos nuevos

| Archivo | Rol |
|---|---|
| `backend/migrations/150_fix_users_rol_id.sql` | Repara `users.rol_id` (columna usada por RBAC, nunca migrada) |
| `backend/migrations/151_contratos_module.sql` | Crea `contratos`, `contrato_responsables`, `contrato_ajustes`, `contrato_alertas`, `contratos_config`; amplía `documentos.entidad_tipo` con `CONTRATO`; siembra RBAC |
| `backend/src/modules/contratos/contratos.repository.js` | Acceso a datos (790 líneas) |
| `backend/src/modules/contratos/contratos.service.js` | Reglas de negocio: alta, edición, ajuste, anulación, exportación (ExcelJS) |
| `backend/src/modules/contratos/contratos.alertas.service.js` | Generación y envío de alertas, sincronización de calendario |
| `backend/src/modules/contratos/contratos.import.service.js` | Importación masiva desde Excel con reporte parcial |
| `backend/src/modules/contratos/contratos.controller.js` | Handlers HTTP |
| `backend/src/modules/contratos/contratos.routes.js` | Rutas + permisos |
| `backend/src/modules/contratos/contratos.schema.js` | Validación Zod |
| `backend/src/modules/contratos/contratos.constants.js` | Estados, tipos de alerta, SQL de estado calculado, lock key |
| `backend/src/modules/contratos/__tests__/contratos.integration.test.js` | 10 pruebas de integración (362 líneas) |
| `backend/src/jobs/contratosAlertas.job.js` | Cron 07:00 America/Bogota + advisory lock |
| `backend/src/services/graphCalendarService.js` | Crear/eliminar eventos vía Graph |
| `backend/src/templates/contrato_alerta.hbs` | Plantilla de correo |

### 3.2 Endpoints registrados

`backend/src/app.js:214` → `app.use(\`${API}/contratos\`, contratosRoutes)`.

| Método | Ruta | Permiso (`contratos.*`) | Evidencia |
|---|---|---|---|
| GET | `/resumen` | ver | `contratos.routes.js:32` |
| GET | `/notificaciones` | ver | `:33` |
| GET | `/config` | ver | `:34` |
| GET | `/usuarios` | ver | `:35` |
| PUT | `/config` | editar + `soloAdmin` | `:36` |
| POST | `/jobs/ejecutar` | editar + `soloAdmin` | `:37` |
| GET | `/plantilla` | crear | `:38` |
| GET | `/exportar` | exportar | `:39` |
| POST | `/importar` | crear + `uploadLimiter` | `:41-48` |
| GET | `/` | ver | `:49` |
| POST | `/` | crear | `:50` |
| GET | `/:id` | ver | `:51` |
| PUT | `/:id` | editar | `:52` |
| POST | `/:id/ajuste` | aprobar | `:53` |
| POST | `/:id/alertas/:alertaId/reenviar` | editar | `:54-58` |
| POST | `/:id/anular` | aprobar | `:59` |
| POST | `/:id/documento` | editar + `uploadLimiter` | `:61-67` |

Todas las rutas pasan por `authenticate` (`contratos.routes.js:22`), es decir, hay autorización en servidor y no solo ocultamiento de UI — pendiente de validar caso por caso en Fase 1 (A5).

### 3.3 Frontend

| Archivo | Rol |
|---|---|
| `frontend/src/pages/Contratos/ContratosPage.jsx` | Listado, filtros, resumen, exportación, acciones |
| `frontend/src/components/Contratos/ContratoForm.jsx` | Alta/edición |
| `frontend/src/components/Contratos/ContratoDetalle.jsx` | Detalle, responsables, ajustes, alertas |
| `frontend/src/components/Contratos/ContratoConfigModal.jsx` | Configuración de alertas (admin) |
| `frontend/src/components/Contratos/ContratoImportModal.jsx` | Importación Excel |
| `frontend/src/components/Contratos/EstadoContratoBadge.jsx` | Badge de estado |
| `frontend/src/constants/contratos.js` | Estados, etiquetas, formatos `es-CO` |

Ruta y menú:

```text
frontend/src/App.jsx:38    lazy(() => import('./pages/Contratos/ContratosPage')...)
frontend/src/App.jsx:251   <Route path="/contratos" element={<ProtectedRoute modulo="contratos" accion="ver">...}
frontend/src/components/layout/Sidebar.jsx:43  { label: 'Contratos', icon: FileSignature, to: '/contratos', modulo: 'contratos' }
```

### 3.4 RBAC

Siembra en `backend/migrations/151_contratos_module.sql:134-190`:

| Rol | ver | crear | editar | eliminar | exportar | aprobar |
|---|---|---|---|---|---|---|
| `admin` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `gerencia` | ✔ | ✔ | ✔ | ✘ | ✔ | ✔ |
| `consulta` | ✔ | ✘ | ✘ | ✘ | ✔ | ✘ |

Módulo registrado en `modulos_sistema` con slug `contratos`, icono `FileSignature`, ruta `/contratos`, orden 6 (`151:134-141`).

### 3.5 Integraciones con otros módulos

| Módulo existente | Punto de contacto | Evidencia |
|---|---|---|
| **Empresas/Clientes** | `contratos.empresa_id → companies(id) ON DELETE RESTRICT`; lookup por NIT en importación | `151:12`; `contratos.repository.js:empresaPorId/empresaPorNit` |
| **Usuarios/RBAC** | `contrato_responsables.usuario_id → users(id)`, `users.rol_id`; permisos dinámicos | `151:48`; `contratos.routes.js:11-19` |
| **Documentos** | `contratos.documento_id → documentos(id)`; `entidad_tipo = 'CONTRATO'`; storage `CONTRATO: 'contratos'` | `151:26`, `151:130-132`; `config/storage.js:41` |
| **Audit Log** | Módulo `contratos` mapeado y auditoría explícita en el servicio | `middleware/audit.middleware.js:39`; `contratos.service.js:auditar()` |
| **Notificaciones (barra superior)** | Existe endpoint `GET /contratos/notificaciones`, pero **el Topbar no lo consume** | `contratos.routes.js:33`; `grep notificaciones` en `Topbar.jsx` no encuentra llamada a contratos |
| **Búsqueda global** | **No incluye contratos** (solo companies, remisiones, OT, inventario, contacts, employees, proveedores) | `backend/src/modules/busqueda-global/*.repository.js` |
| **Email Marketing / SOAT** | Reutiliza `sendMailWithRetry` de `services/email/emailService.js` | `contratos.alertas.service.js:6` |

### 3.6 Job

`backend/src/jobs/contratosAlertas.job.js`:

- Cron: `'0 7 * * *'` con `timezone: 'America/Bogota'` (`:78-86`).
- Bloqueo: `pg_try_advisory_lock(ALERT_LOCK_KEY)` sobre una conexión dedicada del pool; liberación en `finally` (`:18-24`, `:60-69`).
- Registro en `app.js:292-296`, condicionado a `env.CONTRATOS_JOB_ENABLED`.

### 3.7 Variables de entorno

Definidas en `backend/src/config/env.js:27-29`:

| Variable | Default | Observación |
|---|---|---|
| `CONTRATOS_JOB_ENABLED` | `'true'` | Job activo por defecto |
| `CONTRATOS_ALERTAS_DRY_RUN` | `'true'` | **DRY_RUN activo por defecto** |
| `CONTRATOS_GRAPH_TIMEZONE` | `'America/Bogota'` | Zona de eventos |

Reutiliza `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_SENDER_MAILBOX` (`env.js:17-22`).

Verificación sobre `backend/.env` (solo nombres de claves, sin valores): contiene `NODE_ENV`, `DATABASE_URL`, `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_SENDER_MAILBOX`. **No contiene `CONTRATOS_*`**, por lo que aplican los defaults (job activo, DRY_RUN activo).

No existe `backend/.env.example` (el `ls` devolvió código 2), por lo que las variables nuevas no están documentadas para otros entornos.

---

## 4. Migraciones y esquema

### 4.1 Presencia en `runner.js`

```text
$ grep -n "150_\|151_" backend/migrations/runner.js
198:  '150_fix_users_rol_id.sql',
199:  '151_contratos_module.sql',
```

✔ Ambas están en `MIGRATION_FILES`, en orden y al final de la lista (`runner.js:197-199`).

### 4.2 Chequeo de huérfanas

```text
$ cd backend/migrations && for f in *.sql; do grep -q "'$f'" runner.js || echo "FALTA en runner.js: $f"; done
FALTA en runner.js: 143_gerencia_editar_cotizaciones_servicios.sql
```

Solo esa. **No afecta a contratos**, pero es deuda activa del proyecto.

### 4.3 Numeración duplicada

```text
$ ls *.sql | sed -E 's/^([0-9]+).*/\1/' | sort | uniq -d
076
129
```

Además, la lista de `runner.js` usa los mismos prefijos 138, 139, 140, 141 y 142 para archivos distintos (por ejemplo `138_leads_asignacion_empleado.sql` y `138_horometros_tramos_y_correcciones.sql`, `runner.js:175-189`). El runner se guía por nombre completo en `_migrations`, así que ejecuta sin colisión, pero el orden numérico deja de ser fiable.

### 4.4 Archivos de migración ausentes en el repo pero aplicados en la BD

```text
$ (BD) SELECT filename FROM _migrations WHERE filename LIKE '14%' OR filename LIKE '15%';
140_leads_borrado_logico.sql | 141_lead_gestiones.sql | 142_lead_historial_nota_inmutabilidad.sql |
143_cotizaciones_historial_trazabilidad.sql | 144_notificaciones_genericas.sql |
145_ubicacion_consecutivo_por_familia.sql | 146_employees_nuevos_campos.sql |
147_normalizar_motor_fabricante.sql | 148_contacts_estado.sql | 149_ordenes_trabajo_municipio.sql |
150_fix_users_rol_id.sql | 151_contratos_module.sql

$ git ls-files backend/migrations | grep -E "14[34]_"
143_gerencia_editar_cotizaciones_servicios.sql

$ git ls-tree --name-only origin/main backend/migrations/ | grep -E "14[34]_"
(vacío)
```

**Hallazgo:** `143_cotizaciones_historial_trazabilidad.sql` y `144_notificaciones_genericas.sql` **no existen como archivo** en el working tree, ni en `main`, ni en `origin/main`, pero figuran como aplicadas. Una instalación limpia no reproduciría el esquema. Es un problema previo, ajeno a contratos, pero impacta el runbook de despliegue.

### 4.5 Esquema real vs migración 151

```text
$ (BD) SELECT table_name FROM information_schema.tables
       WHERE table_schema='public'
         AND table_name IN ('contratos','contrato_responsables','contrato_ajustes','contrato_alertas','contratos_config');
contrato_ajustes,contrato_alertas,contrato_responsables,contratos,contratos_config

$ (BD) SELECT column_name FROM information_schema.columns WHERE table_name='contratos' ORDER BY ordinal_position;
id, empresa_id, codigo, objeto, fecha_inicio, fecha_fin, periodicidad_ajuste_meses,
fecha_proximo_ajuste, tarifa_vigente, moneda, unidad_tarifa, estado, documento_id,
documento_url, observaciones, created_by, updated_by, anulado_por, anulado_at,
motivo_anulacion, created_at, updated_at

$ (BD) users.rol_id → 1 columna
$ (BD) SELECT count(*) FROM contratos       → 1
$ (BD) SELECT count(*) FROM contrato_alertas → 1
```

Las 5 tablas y las 22 columnas de `contratos` coinciden exactamente con `151_contratos_module.sql:10-43`. **No se detectaron columnas o tablas creadas a mano** en el esquema del módulo.

### 4.6 Detalles del modelo relevantes para Fase 1

- Integridad: FKs con `ON DELETE RESTRICT` para empresa, `CASCADE` para responsables/ajustes/alertas, `SET NULL` para usuarios y documento (`151:12-86`).
- Unicidad: `contratos_codigo_empresa_unique (empresa_id, codigo)` (`151:40`), `contrato_ajustes_ciclo_unique (contrato_id, fecha_efectiva)` (`151:73`), índices únicos parciales para alertas EMAIL y CALENDARIO (`151:102-111`).
- Estados contractuales: `VIGENTE | TERMINADO | ANULADO` (`151:25`); estados calculados (`POR_AJUSTAR`, `VENCIDO`) se derivan en SQL (`contratos.constants.js:ESTADO_CALCULADO_SQL`).
- Alertas: `tipo_alerta ∈ {T-60,T-30,T-15,T-7,VENCIDO,DIA_AJUSTE}`, `canal ∈ {EMAIL,CALENDARIO}`, `estado ∈ {PENDIENTE,ENVIADA,ERROR,CANCELADA}`, `graph_event_id` para actualizar/cancelar (`151:79-99`).
- Sin `updated_at` automático por trigger (se actualiza desde el repositorio).

---

## 5. Hallazgos de Fase 0

| ID | Hallazgo | Evidencia | Severidad |
|---|---|---|---|
| F0-01 | Todo el módulo está sin commitear; la rama no tiene commits propios | `git log main..HEAD` y `git diff --stat main...HEAD` vacíos; 7 M + 11 ?? | **Alto** |
| F0-02 | Rama 2 commits atrás de `origin/main` | `rev-list --left-right --count origin/main...main → 2 0` | Medio |
| F0-03 | No hay conflictos esperados: los 2 commits remotos no tocan archivos del módulo | `comm -12 ...` vacío | Bajo (favorable) |
| F0-04 | Migración `143_gerencia_editar_cotizaciones_servicios.sql` fuera de `runner.js` | bucle de huérfanas | Medio (preexistente) |
| F0-05 | Numeración duplicada 076/129 y prefijos 138–142 reutilizados | `uniq -d`; `runner.js:175-189` | Medio (preexistente) |
| F0-06 | Migraciones 143 y 144 aplicadas en BD sin archivo en el repo | `_migrations` vs `git ls-files`/`origin/main` | **Alto** (preexistente) |
| F0-07 | Entregable previo en la raíz (`reconocimiento-contratos.md`) fuera de `docs/loops/` | `git status` | Bajo |
| F0-08 | No existe modo de prueba con lista blanca; solo DRY_RUN global | `grep whitelist/allowlist/modo_prueba` sin resultados en el módulo | **Alto** para Fase 2 |
| F0-09 | `CONTRATOS_*` no están en `.env` ni hay `.env.example` | `.env` solo nombres; `ls .env.example` → código 2 | Medio |
| F0-10 | Job habilitado y DRY_RUN activo por defecto | `env.js:27-28`; `app.js:292-296` | Informativo |
| F0-11 | Endpoint de notificaciones de contratos sin consumo en la barra superior | `contratos.routes.js:33` vs `Topbar.jsx` | Medio (UX) |
| F0-12 | Contratos ausente en la búsqueda global | `busqueda-global` solo consulta 7 tablas, ninguna de contratos | Bajo (mejora) |
| F0-13 | El fallback de buzón de calendario usa `GRAPH_SENDER_MAILBOX` si falta el correo del responsable | `graphCalendarService.js:82` | Medio (a validar en Fase 1/A2) |
| F0-14 | `DRY_RUN` sí escribe en BD: `generarAlertas` inserta filas de alerta antes de evaluar el flag | `contratos.alertas.service.js:310,328,342` vs `:355` | Medio (a validar en Fase 2) |

---

## 6. No verificado en esta fase

- Ejecución de la suite de pruebas (corresponde a F1/A5).
- Conectividad real con Microsoft Graph, token, envío y calendario (Fase 2, con aprobación y lista blanca).
- Comportamiento en PM2 cluster / múltiples réplicas (F1/A3; el advisory lock es solo evidencia de código).
- Esquema de producción (aquí solo se inspeccionó `crm_cargar_db_respaldo`).
- Conflictos reales de merge (no se ejecutó merge).

---

## 7. Recomendaciones para el arranque de Fase 1

1. **Commitear el estado actual antes de cualquier otra cosa** (propuesta para aprobación, no ejecutada): un commit en `feat/contratos-alertas` con migraciones + backend + frontend + docs, para no seguir trabajando sobre un árbol sin respaldo.
2. Definir en Fase 1 si el "modo de prueba con lista blanca" se implementa o se resuelve con script ad-hoc (§F0-08).
3. Incluir en el runbook la reconstrucción de las migraciones 143/144 faltantes (§F0-06), aunque sean ajenas al módulo.
