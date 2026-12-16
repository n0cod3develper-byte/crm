# Lote L5 — UX P2: alerta del día del ajuste e integración en el CRM

Fecha: 2026-12-10 · Rama: `feat/contratos-alertas`

Alcance aprobado en Gate 4: H-13 (etiqueta/supresión del correo del día del ajuste) y H-15
(contratos en la búsqueda global y en la campana del topbar). No se modificó ningún otro módulo.

## H-13 — El correo del día del ajuste decía «en 7 días» y podía no enviarse

### Causa

`tipoParaDiferencia(0, configurados)` devolvía `T-7` (el menor umbral configurado ≥ 0). Eso producía
dos efectos:

1. La etiqueta del correo era «Ajuste de tarifa en 7 días» el mismo día del ajuste
   (`ETIQUETAS['T-7']`, `contratos.alertas.service.js:31`).
2. El índice único de correos es `(contrato_id, ciclo_ajuste, tipo_alerta, canal)` para
   `canal = 'EMAIL'` (`backend/migrations/151_contratos_module.sql:102-104`) y `registrarAlerta`
   usa `ON CONFLICT DO NOTHING` (`contratos.repository.js:917-937`). Si el `T-7` del ciclo ya se
   había enviado, la inserción del día 0 chocaba y **no se generaba ningún correo ese día**.

### Cambio

| Archivo | Cambio |
| --- | --- |
| `backend/src/modules/contratos/contratos.constants.js:61-71` | `tipoParaDiferencia` movida a constantes; devuelve `DIA_AJUSTE` cuando `dias === 0`. |
| `backend/src/modules/contratos/contratos.alertas.service.js:12` | Importa el helper desde constantes (se eliminó la copia local). |
| `backend/src/modules/contratos/contratos.alertas.service.js:180` | Pasa `es_dia_ajuste` a la plantilla. |
| `backend/src/templates/contrato_alerta.hbs:28` | Cuerpo del correo: «(hoy)» en lugar de «(0 días)». |

El asunto y la etiqueta pasan a «Ajuste de tarifa hoy» (`ETIQUETAS.DIA_AJUSTE`). Los destinatarios
del correo del día son los mismos responsables + `roles_destinatarios`; el escalamiento a Gerencia
sigue ocurriendo en el preaviso `T-7`, no el día del ajuste.

### Verificación

- `backend/src/modules/contratos/__tests__/contratos.constants.test.js` (nuevo, 3 pruebas):
  `0 → DIA_AJUSTE`, `45 → T-60`, `5 → T-7`, `30 → T-30`, `-1 → VENCIDO`, `61 → null`.
- Render de la plantilla con `es_dia_ajuste: true`:
  `tiene el ajuste anual de tarifa programado para el 2026-12-10 (hoy).`
- Suite del módulo: 20/20 (17 de integración + 3 nuevas).

## H-15 — Contratos en búsqueda global y campana del topbar

### Backend

| Archivo | Cambio |
| --- | --- |
| `backend/src/modules/busqueda-global/busquedaGlobal.repository.js:155-172` | `buscarContratos`: código, empresa u objeto, excluye `ANULADO`, máximo 5. |
| `backend/src/modules/busqueda-global/busquedaGlobal.controller.js:10,15-17,59,70,81-87` | Módulo `contratos` condicionado a `permisos.contratos.ver`; se agrega a `EMPTY_RESULT`, al `Promise.all`, al total y a la respuesta. |

### Frontend

| Archivo | Cambio |
| --- | --- |
| `frontend/src/components/layout/Topbar.jsx:31,42` | Icono, etiqueta y ruta `/contratos?search=<codigo>`. |
| `frontend/src/components/layout/Topbar.jsx:319-330` | Sección «Contratos» en el dropdown de búsqueda. |
| `frontend/src/components/layout/Topbar.jsx:94-105` | Query `['contratos-notificaciones']` a `/contratos/notificaciones`, cada 60 s, solo con permiso `contratos.ver`. Se suma al badge de la campana (clave ya invalidada por `ContratoConfigModal.jsx:39`). |
| `frontend/src/components/layout/Topbar.jsx:416-439` | Entradas de contrato en la campana: código, empresa y «Ajuste hoy / en N días / vencido»; click abre el listado filtrado. |
| `frontend/src/pages/Contratos/ContratosPage.jsx:32,43-49` | El listado acepta `?search=` (búsqueda global y campana) y reinicia la página. |

### Verificación

- `buscarContratos('CT')` contra la BD local devolvió 1 fila:
  `{"codigo":"CT-0982","estado":"VIGENTE","empresa":"CARGAR S.A.S","fecha_proximo_ajuste":"2026-01-01"}`.
- Import de `busquedaGlobal.controller.js` y `contratos.alertas.service.js`: correcto.
- ESLint frontend sobre `Topbar.jsx` y `ContratosPage.jsx`: sin errores (exit 0).

## Limitaciones

- **UI no revisada visualmente**: no se abrió el navegador; la verificación del topbar y del listado
  es lint + lectura de código. Queda pendiente validar en ejecución que el dropdown y la campana
  muestran las secciones y navegan bien.
- No hay prueba automatizada de `buscarContratos` ni del endpoint de notificaciones (la suite del
  módulo no cubre `busqueda-global`). La consulta se verificó una vez contra la BD local.
- La consulta con `ILIKE` sobre `c.objeto` registró 161 ms con el log de «Query lenta» del pool en
  una búsqueda de 2 caracteres. Es aceptable para 5 resultados, pero es el punto a vigilar si la
  tabla crece.
- Sigue vigente lo reportado en L4: H-09 (duplicado si el proceso cae entre envío y `UPDATE`) y
  P4/P8 sin verificar.
