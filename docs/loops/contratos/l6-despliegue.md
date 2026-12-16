# L6 — Runbook de despliegue del módulo de contratos

Fecha: 2026-12-10 · Rama: `feat/contratos-alertas` · Commit base: `82fcbc7` (L5)

Este runbook despliega el módulo de contratos y los arreglos de migraciones de L2. **No** se ha
hecho merge ni push: la rama debe integrarse por PR antes de ejecutar nada en producción.

## 0. Estado de partida y riesgos conocidos

| Tema | Estado | Impacto en el despliegue |
| --- | --- | --- |
| Migraciones 141, 142, 143, 144, 145, 152, 153 | En `MIGRATION_FILES` (`backend/migrations/runner.js:179-202`) y aplicadas en la BD local | El arranque las aplica solo; son idempotentes |
| Fallo de migración | Fatal: `process.exit(1)` en `backend/src/app.js:300-307` | El servidor no arranca con el esquema a medio migrar |
| Endpoint `GET /version` | `backend/src/app.js:177-192` | Sirve para confirmar la última migración aplicada |
| Job de alertas | Diario 07:00 America/Bogota (`backend/src/jobs/contratosAlertas.job.js:67-75`), con advisory lock (`:17-25`) | Una sola instancia ejecuta; las demás omiten |
| `DRY_RUN` | Por defecto `true` en `.env.example:31`; con `true` no escribe ni envía (L4) | Permite desplegar sin efectos externos |
| Deriva `budget_*` / `ot_puede_liquidar` | **Sin migración en el repo** (L2) | **Bloqueante para instalaciones nuevas**, ver §1 |
| `_migrations` con `068_servicio_fijo.sql` | Registro sin archivo en git | No afecta a la BD actual; una instalación nueva no lo reproduce |

## 1. Verificación previa (bloqueante)

### 1.1 Deriva de esquema

La base real tiene objetos que ninguna migración del repositorio crea. Antes de desplegar, ejecutar
contra la base destino:

```sql
SELECT to_regclass('public.budget_annual')          AS budget_annual,
       to_regclass('public.budget_areas')           AS budget_areas,
       to_regclass('public.budget_equipment')       AS budget_equipment,
       to_regclass('public.budget_monthly_detail')  AS budget_monthly_detail,
       to_regclass('public.ot_puede_liquidar')      AS ot_puede_liquidar;
```

- **Base destino = producción actual**: las cinco columnas devuelven un nombre de objeto. El runner
  no elimina nada, así que el despliegue de contratos es seguro.
- **Base destino nueva o restaurada sin esos objetos**: alguna columna devuelve `NULL`.
  **No continuar**: el módulo de Presupuestos y la liquidación de OTs quedarían rotos. Antes hay que
  versionar esas tablas/vista (migración nueva) o restaurar un dump que las incluya.

Comando de apoyo para detectar cualquier otro objeto huérfano:

```bash
cd backend
node -e "console.log(require('fs').readdirSync('migrations').length)"
```

y comparar el esquema con una base migrada desde cero (procedimiento usado en L2, reproducido en
`docs/loops/contratos/l2-migraciones.md` §Verificación).

### 1.2 Migración fantasma

```sql
SELECT filename, applied_at FROM _migrations WHERE filename LIKE '068%';
```

Si aparece `068_servicio_fijo.sql`, es histórico: dejar el registro. No renombrar ni borrar
migraciones ya aplicadas; el runner solo avisa por numeración duplicada (076, 129, 141, 142).

### 1.3 Respaldo

```bash
pg_dump --format=custom --file=respaldo_pre_contratos_$(date +%Y%m%d_%H%M).dump "$DATABASE_URL"
```

Verificar que el archivo exista y tenga tamaño > 0 antes de seguir.

## 2. Variables de entorno

Agregar/confirmar en el entorno de destino (valores reales fuera del repositorio):

```env
GRAPH_TENANT_ID=...
GRAPH_CLIENT_ID=...
GRAPH_CLIENT_SECRET=...
GRAPH_SENDER_MAILBOX=notificaciones@cargar.com.co

CONTRATOS_JOB_ENABLED=true
CONTRATOS_ALERTAS_DRY_RUN=true
CONTRATOS_GRAPH_TIMEZONE=America/Bogota
```

Notas:

- El buzón que crea eventos y envía correos debe estar incluido en la política de acceso de Graph.
  En las pruebas de F2 solo respondieron `App-Mail-Senders` y `crm-contratos-cal@`; P4/P8 siguen
  **no verificados** con otro buzón del tenant.
- `GRAPH_SENDER_MAILBOX` debe ser un buzón válido: `admin@gmail.com` devolvió 404 `ErrorInvalidUser`.
- No se imprimen secretos en logs. `Reply-To` se toma del responsable `PRINCIPAL` y se omite si no
  hay correo, para no alterar a los demás emisores (L4).

## 3. Despliegue

1. Merge del PR de `feat/contratos-alertas` a la rama de despliegue.
2. Detener la instancia de la API (o poner el balanceador en mantenimiento).
3. Ejecutar migraciones de forma explícita, además del arranque automático:

   ```bash
   cd backend
   DOTENV_CONFIG_QUIET=true node migrations/runner.js
   ```

   Esperado: sin errores y con `153_contratos_criterio_ajuste.sql` como última aplicada. Si falla,
   **no arrancar**: corregir y restaurar desde el respaldo si el esquema quedó indeterminado.

4. Arrancar la API y comprobar:

   ```bash
   curl -sS "$API_URL/version"
   ```

   Esperado: HTTP 200 con `"ultima_migracion": {"filename": "153_contratos_criterio_ajuste.sql", ...}`.

5. Prueba de humo con `CONTRATOS_ALERTAS_DRY_RUN=true`:
   - Crear un contrato sintético (`TST-...`) con `fecha_proximo_ajuste` a 3 días y un responsable con
     correo de prueba.
   - Como admin, `POST /api/v1/contratos/jobs/ejecutar` con `{"dryRun": true}`
     (`contratos.controller.js:163-171`).
   - Revisar el log `[Contratos] Job finalizado`: `emails` ≥ 1, `calendarios` ≥ 2 si
     `evento_dia_ajuste` está activo.
   - Confirmar que **no** se creó evento en Graph ni se envió correo (L4: en DRY RUN no hay escrituras).
   - Borrar el contrato sintético.

6. Validar búsqueda global y campana: buscar el código del contrato en el topbar y abrir el resultado;
   debe navegar a `/contratos?search=<codigo>`. El badge debe reflejar contratos por ajustar.
   **No verificado en navegador** (L5 solo se validó con lint y consulta SQL): revisar visualmente.

7. Activación gradual de envíos:
   - Cambiar `CONTRATOS_ALERTAS_DRY_RUN=false` en una ventana controlada.
   - Ejecutar el job una vez y verificar un correo y un evento reales con el buzón de contratos.
   - Si Graph responde 401, revisar credenciales (la alerta se marca reintentable). Si responde 403,
     el buzón no está en la política de acceso: **no** reintentar en bucle, corregir en Entra.
   - Revisar `Reply-To` del correo recibido: debe ser el responsable principal.

## 4. Verificación posterior

```sql
-- Alertas con error, por código
SELECT ultimo_error_codigo, COUNT(*) AS total
FROM contrato_alertas
WHERE estado = 'ERROR'
GROUP BY ultimo_error_codigo;

-- Correos pendientes atascados (> 1 día)
SELECT COUNT(*) FROM contrato_alertas
WHERE canal = 'EMAIL' AND estado = 'PENDIENTE' AND fecha_programada < CURRENT_DATE;
```

- `GET /version` debe seguir devolviendo 200.
- Log del job diario a las 07:00: `[Contratos] Job finalizado`.
- Confirmar que el job de SOAT, turnos y email marketing siguen ejecutándose (no se modificaron).

## 5. Rollback

1. `CONTRATOS_JOB_ENABLED=false` para detener alertas sin desplegar código.
2. `CONTRATOS_ALERTAS_DRY_RUN=true` como contención inmediata.
3. Redeploy del commit anterior a la rama.
4. Esquema: la migración 153 solo agrega dos columnas nullable a `contratos`; dejarlas no rompe el
   código anterior. Las migraciones 141-145/152 ya estaban aplicadas en producción. **No** revertir
   migraciones con `DROP` en caliente.
5. Los registros creados por el job (`contrato_alertas`, `contrato_ajustes`) se conservan; si el
   rollback es definitivo, exportarlos antes de limpiar.

## 6. Pendientes que este runbook no resuelve

| Pendiente | Detalle |
| --- | --- |
| Deriva `budget_*` / `ot_puede_liquidar` | Requiere migraciones nuevas o dump; bloquea solo instalaciones nuevas (§1.1). |
| P4/P8 | Sin buzón adicional verificado fuera de `App-Mail-Senders` y `crm-contratos-cal@`. |
| H-09 | Duplicado si el proceso cae entre el envío/creación y el `UPDATE` de la alerta. |
| UI del topbar | Validada por lint y consulta SQL, no visualmente. |
| Migración fantasma `068_servicio_fijo.sql` | Documentada, no reproducida en git. |
