# L4 — Graph: correo, autenticación y DRY RUN

Fecha: 2026-12-10
Rama: `feat/contratos-alertas`
Alcance: `Reply-To` en los correos de alerta (H-14), distinción de errores
401/403 de Graph (H-08) y `DRY_RUN` sin escrituras ni cambios de estado (H-07).

## Cambios

| Archivo | Cambio |
|---|---|
| `backend/src/services/email/emailService.js` | `sendMail` acepta `replyTo` (string o lista) y lo envía en `message.replyTo`; se omite si no se indica, de modo que los demás emisores del sistema no cambian. |
| `backend/src/modules/contratos/contratos.alertas.service.js` | `procesarEmail` envía como `replyTo` el correo del responsable `PRINCIPAL` (o el primer responsable con correo). `normalizarErrorCalendario` ahora exporta y distingue **401** (autenticación) de **403** (permisos de buzón). `procesarEmail` marca reintentable un 401 de Graph. `procesarCalendario` y `procesarEmail` no escriben estado alguno en `DRY_RUN`; `generarAlertas` no inserta alertas ni marca `TERMINADO` en `DRY_RUN`. |
| `backend/src/modules/contratos/contratos.repository.js` | `contratosVencidosParaTerminar()`: consulta de solo lectura usada por el modo `DRY_RUN`. |
| `backend/src/modules/contratos/__tests__/contratos.integration.test.js` | 3 pruebas nuevas (DRY RUN de generación, DRY RUN de envío y normalización 401/403). |
| `backend/src/services/email/__tests__/emailService.replyTo.test.js` | 2 pruebas unitarias del payload de Graph con y sin `replyTo`. |

## Comportamiento

- **Reply-To**: las respuestas a la alerta llegan al responsable del contrato, no al
  buzón compartido `notificaciones@`.
- **401 vs 403**:
  - 401 (token/credenciales inválidas) → la alerta queda `ERROR` con `reintentable = true`
    y mensaje que pide revisar tenant/client id/secreto. Aplica a correo y calendario.
  - 403 (buzón fuera de la política de acceso) → mensaje accionable para el administrador;
    el comportamiento previo de reintento se conserva (ya cubierto por la suite).
- **DRY RUN**: el job ya no deja rastro en `contrato_alertas` ni cambia el estado de los
  contratos. Los resúmenes siguen contando lo que *se habría* hecho (`emails`,
  `calendarios`, `terminados`), y los logs indican `cancelaria: true/false` cuando un
  evento de calendario quedaría cancelado.

## Verificación

- Suite del módulo: **17/17** pruebas.
- Pruebas unitarias de `Reply-To`: **2/2**.
- Sin errores de ESLint: `backend/` no tiene configuración de ESLint (v9 no encuentra
  `eslint.config.js`), por lo que no se pudo ejecutar allí. El frontend no se modificó.

## Pendiente / notas

- H-09 (duplicado si el proceso cae entre el envío y el `UPDATE`) sigue abierto.
- H-12 (403 reintentado indefinidamente) se mantiene por decisión de negocio; ahora el
  mensaje de error es explícito.
- H-13 (etiqueta `T-7` en el día del ajuste) sigue abierto.
