# Eventos de calendario en cada buzón destinatario

Fecha: 2026-12-10 · Rama: `feat/contratos-alertas`

Objetivo: que el evento de vencimiento/ajuste quede registrado en **cada buzón
seleccionado** para recibir las notificaciones del contrato, no solo en el
responsable principal.

## Qué cambió

| Archivo | Cambio |
| --- | --- |
| `backend/src/modules/contratos/contratos.alertas.service.js` | `destinatariosDeAlerta()` ahora devuelve los usuarios con `id` (responsables + usuarios de `roles_destinatarios`, y escalamiento cuando aplica) y se deduplica por usuario. La generación de alertas de calendario recorre **todos** esos usuarios. Nuevo `reconciliarCalendario()` / `reconciliarCalendarioContrato()`: crea los eventos faltantes, reactiva los cancelados que vuelven a ser necesarios y cancela los de usuarios que dejaron de ser destinatarios. Al cambiar responsables ya no se limita a los nuevos: reconcilia el ciclo completo. Un 404 de Graph (`ErrorInvalidUser`) queda `ERROR` no reintentable. |
| `backend/src/modules/contratos/contratos.repository.js` | `alertasCalendarioDelCiclo()`: estado y `graph_event_id` de los eventos del ciclo por contrato. |
| `backend/src/modules/contratos/contratos.service.js` | Al guardar la configuración de alertas se reconcilia el calendario de los contratos vigentes, para que un rol recién seleccionado reciba el evento sin esperar al job. |
| `backend/src/modules/contratos/__tests__/contratos.integration.test.js` | Prueba: los eventos cubren responsables y usuarios de roles seleccionados; 404 no reintentable. |

Los eventos por defecto siguen siendo **T-30** y **DIA_AJUSTE** (D5); el cambio
es *quiénes* los reciben.

Regla de equivalencia: **cada evento usa exactamente los mismos buzones que el
correo de su mismo tipo**. Por eso la generación y la reconciliación calculan
los destinatarios con el tipo del evento (`T-30` o `DIA_AJUSTE`) y no una sola
lista compartida: si `30` está en `dias_escalamiento`, el escalamiento aparece
en el correo y el evento T-30, pero no en el correo ni el evento del día del
ajuste. Prueba: «cada evento de calendario usa los mismos buzones que el correo
de su tipo».

## Decisión sobre el correo del día del ajuste

El 2026-12-10 se decidió **conservar** el correo `DIA_AJUSTE` (los usuarios lo
reciben correctamente) y corregir la nota del diseño que decía que ese tipo solo
generaba calendario. Correo y evento del día del ajuste comparten destinatarios.

## Verificación real (Graph)

Script: `docs/loops/contratos/scripts/verificar-buzones-calendario.mjs`.

Escenario: contrato sintético a 30 días con responsables `sistemas@` y
`gerencia@`, y `roles_destinatarios = ['contabilidad']` (`dhenao@`). Job real
(correo + Graph), contrato real `CT-0982` aislado y restaurado al final.

```
JOB_RESULT generacion {"contratos":1,"emails":1,"calendarios":6,...}
           envio      {"procesadas":1,"enviadas":1,"errores":0}
           calendario {"procesadas":6,"creadas":6,"errores":0}
OK  CORREO_A_TODOS | destinatarios sistemas@, gerencia@, dhenao@
OK  CALENDARIO_POR_BUZON | 6 filas = 3 buzones x (T-30 + DIA_AJUSTE), ENVIADA
OK  GRAPH_T-30_{sistemas,gerencia,dhenao} | start=2026-12-10, allDay=true
OK  GRAPH_DIA_AJUSTE_{sistemas,gerencia,dhenao} | start=2027-01-09, allDay=true
LIMPIEZA eventos_borrados=6/6
RESUMEN 8/8 OK
```

Re-ejecución tras alinear destinatarios por tipo (2026-12-10, 13:25):

```
OK  CORREO_A_TODOS | destinatarios sistemas@, gerencia@, dhenao@
OK  CALENDARIO_POR_BUZON | 6 filas = 3 buzones x (T-30 + DIA_AJUSTE), ENVIADA
OK  GRAPH_T-30_{sistemas,gerencia,dhenao} | start=2026-12-10, allDay=true
OK  GRAPH_DIA_AJUSTE_{sistemas,gerencia,dhenao} | start=2027-01-09, allDay=true
LIMPIEZA eventos_borrados=6/6 contrato_eliminado=true config_restaurada=true
RESUMEN 8/8 OK
```

Base local después de la verificación: `CT-0982` en `VIGENTE`, 0 alertas, 0
contratos `TST-%`, configuración original restaurada.

## Buzones bloqueados por Exchange (pendiente de administrador)

La app tiene únicamente `Calendars.ReadWrite` y `Mail.Send` (Application); no
puede modificar la política de acceso. Barrido de creación/borrado de un evento
de prueba en cada usuario activo con correo:

| Buzón | Rol CRM | Graph |
| --- | --- | --- |
| `sistemas@cargar.com.co` | admin | Permitido |
| `gerencia@cargar.com.co` | admin | Permitido |
| `dhenao@cargar.com.co` | contabilidad | Permitido |
| `servicioalcliente@cargar.com.co` | aprobador_1 | Permitido |
| `tesoreria@cargar.com.co` | facturador | Permitido |
| `ggamarra@cargar.com.co` | mantenimiento | Permitido |
| `auxsistemas@cargar.com.co` | admin | **403** `ErrorAccessDenied` (política `AppOnly`) |
| `gestionhumana@cargar.com.co` | gestion_humana | **403** |
| `mantenimiento@cargar.com.co` | mantenimiento | **403** |
| `mercadeo@cargar.com.co` | aprobador_1 | **403** |
| `mercadeos@cargar.com.co` | aprobador_1 | **404** `ErrorInvalidUser` |
| `admin@gmail.com` | gerencia | **404** `ErrorInvalidUser` (no es buzón del tenant) |

Con el cambio, cada uno de esos buzones recibe su fila de calendario; los 403
quedan `ERROR` reintentable (se crean en cuanto se habilite el buzón) y los 404
quedan `ERROR` no reintentable.

### Acción requerida en Exchange

Ejecutar como administrador (módulo `ExchangeOnlineManagement`), agregando los
buzones reales al grupo de alcance de la política:

```powershell
Connect-ExchangeOnline -UserPrincipalName admin@cargar.com.co
Get-ApplicationAccessPolicy | Where-Object { $_.AppId -eq '<GRAPH_CLIENT_ID>' } |
  Format-List AppId, ScopeIdentity, AccessRight, Description

# Agregar los buzones que deben recibir eventos (repetir por cada uno)
Add-DistributionGroupMember -Identity '<ScopeIdentity de la política>' `
  -Member 'auxsistemas@cargar.com.co'

# Verificar concesión (puede tardar 1-2 h en propagar a Graph)
Test-ApplicationAccessPolicy -Identity 'auxsistemas@cargar.com.co' -AppId '<GRAPH_CLIENT_ID>'
```

Atajo: `docs/loops/contratos/scripts/politica-buzones-calendario.ps1` hace el
listado, la verificación y la adición a partir de una lista de correos (pide la
sesión interactiva de Exchange).

Además, corregir el correo del usuario del rol **gerencia** (`admin@gmail.com`
no existe en el tenant) para que ese rol reciba sus eventos.

## Reproducir

```
DOTENV_CONFIG_QUIET=true DOTENV_CONFIG_PATH=backend/.env \
  node docs/loops/contratos/scripts/verificar-buzones-calendario.mjs
```

El script restaura la configuración, los responsables y el estado de `CT-0982`,
y borra contrato, alertas y eventos. No usar en producción.

## Límites

- La habilitación de los buzones 403 depende de un administrador de Exchange;
  desde el repositorio no se puede modificar la `ApplicationAccessPolicy`.
- `DRY_RUN` global sigue activo; la verificación lo desactivó solo dentro del
  script, igual que en las fases anteriores.
