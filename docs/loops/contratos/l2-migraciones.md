# L2 — Integridad de migraciones

Fecha: 2026-12-09
Rama: `feat/contratos-alertas`
Alcance: reconstruir migraciones ausentes, alinear `MIGRATION_FILES`, hacer fatal el
fallo de migración en el arranque y exponer la versión desplegada.

## Cambios

| Archivo | Cambio |
|---|---|
| `backend/migrations/143_cotizaciones_historial_trazabilidad.sql` | Reconstruida desde el esquema real (no estaba versionada). Crea `notificaciones_email_log`, `cotizacion_historial`, índices, función/trigger de inmutabilidad y trigger `updated_at`. Idempotente. |
| `backend/migrations/144_notificaciones_genericas.sql` | Reconstruida desde el esquema real. Crea `notificaciones` e índices. Idempotente. |
| `backend/migrations/141_factura_relaciones_trazabilidad.sql` | Restaurada desde `origin/main` (faltaba en la rama; el runner ya la referenciaba). |
| `backend/migrations/142_fix_vistas_liberada_anulacion.sql` | Restaurada desde `origin/main`. |
| `backend/migrations/143_gerencia_editar_cotizaciones_servicios.sql` | Renumerada a `152_...` (colisionaba con la 143 real; no estaba aplicada). |
| `backend/migrations/runner.js` | Agregadas 143/144; 141/142 reordenadas antes de 143; eliminadas 3 entradas fantasma (`138_horometros_tramos_y_correcciones.sql`, `139_fix_remisiones_estado_pendiente.sql`, `140_remision_tramos_add_updated_at.sql`) que nunca existieron en ningún commit ni estaban aplicadas. |
| `backend/src/app.js` | El fallo de migración en bootstrap ahora es fatal (`process.exit(1)`). Nuevo endpoint `GET /version`. |

## Verificación

1. **BD actual** (`crm_cargar_db_respaldo`): runner aplica 141/142 y 152; 143/144 se
   saltan por estar registradas. Sin errores.
2. **Migración desde cero** (base temporal `crm_cargar_db_migtest`): 156/156 migraciones
   aplicadas, sin avisos de archivo faltante. Base eliminada al terminar.
3. **Comparación de esquema** real vs. desde cero:
   - `cotizacion_historial`, `notificaciones`, `notificaciones_email_log`: columnas
     idénticas.
   - Sin tablas/vistas de más en la base desde cero.
4. **Endpoint**: `GET /version` → `200` con `ultima_migracion`.
5. **Suite contratos**: 10/10 en verde.

## Deriva pendiente detectada (no corregida en L2)

La base real tiene objetos que **ninguna migración del repo crea**, por lo que una
instalación desde cero no los tendría:

- Tablas `budget_annual`, `budget_areas`, `budget_equipment`, `budget_monthly_detail`
  (creadas manualmente; `grep -r budget_annual migrations/` sin resultados).
- Vista `ot_puede_liquidar`.
- Registro `_migrations` de `068_servicio_fijo.sql`, archivo que nunca existió en git.

Esto afecta al módulo de presupuesto en un despliegue limpio y debe resolverse antes de
L6 (runbook de despliegue). No se reconstruyó por estar fuera del alcance de contratos y
requerir confirmar la intención original del esquema.

## Numeración duplicada histórica

Persisten pares con el mismo número (`076`, `129`, `141`, `142`) porque son archivos
distintos ya aplicados en la BD. Renombrarlos provocaría reejecución/fallo; se dejan como
están y el runner solo emite un aviso.
