# L3 — Datos y ciclo contractual

Fecha: 2026-12-10
Rama: `feat/contratos-alertas`
Alcance: persistir `TERMINADO`, reprogramar alertas al cambiar responsables,
criterio de ajuste por contrato y política de día ancla.

## Cambios

| Área | Cambio |
|---|---|
| Migración `153_contratos_criterio_ajuste.sql` | Agrega `criterio_ajuste` (`PORCENTAJE`/`IPC`/`FIJO`/`OTRO`) y `valor_criterio` a `contratos`. Registrada en `runner.js`. |
| `contratos.repository.js` | `marcarTerminados()`; `contratosParaAlertas` y `pendientesParaUsuario` excluyen `fecha_fin < CURRENT_DATE`; `calcularSiguienteCiclo` conserva el día ancla; helpers `cancelarAlertasPendientesDeContratos`, `cancelarCalendarioDeUsuarios`, `alertasEmailPendientesCiclo`; `crear`/`actualizar`/`obtenerBasicoParaActualizar` con los campos de criterio. |
| `contratos.alertas.service.js` | `generarAlertas` marca `TERMINADO` y cancela alertas pendientes antes de generar; cuenta y registra en log los contratos sin destinatarios (antes se omitían en silencio). Nuevo `reprogramarPorResponsables`. |
| `contratos.service.js` | `actualizar` captura los responsables previos y llama a `reprogramarPorResponsables`; `aplicarAjuste` rechaza contratos terminados (409); las llamadas a `calcularSiguienteCiclo` pasan el día ancla de `fecha_inicio`. |
| `contratos.schema.js` | Valida `criterio_ajuste` y `valor_criterio` opcionales. |
| Frontend | `ContratoForm` captura criterio y valor; `ContratoDetalle` los muestra; `CRITERIOS_AJUSTE` en constantes. |

## Comportamiento nuevo

1. **TERMINADO**: al ejecutarse el job, los contratos `VIGENTE` con `fecha_fin` pasada
   pasan a `TERMINADO` y sus alertas `PENDIENTE` se cancelan. El listado, el resumen y
   las notificaciones los excluyen; `aplicarAjuste` devuelve 409.
2. **Responsables**: al cambiar la lista, se cancelan los eventos de calendario de los
   retirados (y se borran de Outlook), se actualizan los destinatarios de los correos
   aún pendientes y se crean los eventos de los nuevos responsables.
3. **Criterio de ajuste**: se guarda en el contrato y se muestra en el detalle; el
   porcentaje efectivo sigue registrándose en `contrato_ajustes`.
4. **Día ancla**: `31-ago + 6m → 28-feb → 31-ago` en lugar de derivar a `28-ago`.

## Verificación

- Migración 153 aplicada en la base local (`_migrations`).
- Suite del módulo: **14/14** pruebas, incluidas 4 nuevas:
  - contrato con `fecha_fin` vencida se marca `TERMINADO` y deja de alertar;
  - cambio de responsables retira al anterior y programa al nuevo;
  - criterio de ajuste se guarda y actualiza;
  - día ancla conservado en meses cortos.
- ESLint sin errores en los archivos de frontend modificados.

## Pendiente / notas

- El test de `TERMINADO` restaura el estado de contratos ajenos que la marca pudo
  tocar, para no mutar datos de la base local fuera del contrato de prueba.
- No se tocó el etiquetado `T-7` del día del ajuste (H-13) ni el `Reply-To` (H-14):
  quedan para L4.
