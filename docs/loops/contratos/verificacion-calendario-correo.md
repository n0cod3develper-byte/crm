# Verificación — Eventos de calendario junto al correo de contratos por vencer

Fecha: 2026-12-10 · Rama: `feat/contratos-alertas` · Commit de código: `82fcbc7`

Objetivo: comprobar que, en la misma corrida del job, un contrato por vencer genera el correo de
preaviso y **registra los eventos de calendario** de sus responsables, con `graph_event_id`
persistido y el evento realmente existente en el buzón.

## Escenario

- Contrato sintético `TST-L5-CAL-<timestamp>`, `fecha_proximo_ajuste = hoy + 30 días`
  (`2027-01-09`), responsable `sistemas@cargar.com.co` (buzón de la lista blanca de F2).
- Se vaciaron temporalmente `roles_destinatarios`/`roles_escalamiento` y se desactivaron los
  responsables del contrato real `CT-0982` para que el job no enviara correos a buzones reales.
- `ejecutarJobContratosAlertas({ dryRun: false })` (correo y Graph reales, solo BD local).
- Script: `docs/loops/contratos/scripts/verificar-calendario-correo.mjs`.

## Resultado: 4/4 OK

Salida del job:

```
generacion  {"contratos":1,"emails":1,"calendarios":2,"sin_destinatarios":0}
envio       {"procesadas":1,"enviadas":1,"errores":0}
calendario  {"procesadas":2,"creadas":2,"errores":0}
```

| Comprobación | Resultado |
| --- | --- |
| `CORREO_T30` | `T-30 / EMAIL / ENVIADA` (1 correo enviado a `sistemas@`) |
| `CALENDARIO_REGISTRADO` | 2 filas: `T-30` y `DIA_AJUSTE`, ambas `ENVIADA` y con `graph_event_id` |
| `GRAPH_T-30` | Evento existente en Graph: `Ajuste de tarifa próximo: TST-L5-CAL-…`, inicio `2026-12-10`, `isAllDay=true` |
| `GRAPH_DIA_AJUSTE` | Evento existente en Graph: `Ajuste de tarifa hoy: TST-L5-CAL-…`, inicio `2027-01-09`, `isAllDay=true` |

Conclusión: el correo T-30 y los dos eventos de calendario se generan, procesan y registran en la
misma ejecución; el `graph_event_id` guardado en `contrato_alertas` corresponde a un evento real del
buzón del responsable y en la fecha esperada (T-30 = hoy; DIA_AJUSTE = fecha del ciclo).

## Limpieza

`eventos_borrados=2/2`, contrato sintético eliminado, 3 responsables de `CT-0982` reactivados,
estado del contrato real restaurado a `VIGENTE`, `roles_escalamiento=['gerencia']` restaurado,
0 alertas en `contrato_alertas`. Sin residuos en la BD local ni en el calendario.

## Hallazgo de diseño detectado al verificar

El diseño (D5 y `diseno-contratos.md:427`) dice: **«`DIA_AJUSTE` solo genera canal calendario (no
correo)»**. El cambio de L5 (`82fcbc7`) hace que el día 0 se cree una alerta `DIA_AJUSTE` de canal
`EMAIL` con la etiqueta «Ajuste de tarifa hoy». Es decir:

- Se corrigió el etiquetado y la colisión con el `T-7` (H-13), pero se introdujo un correo el día
  del ajuste que el diseño no contempla. En este escenario (+30 días) no se manifiesta.
- Alternativa alineada con D5: no generar correo cuando `diferencia === 0` y dejar el día del
  ajuste solo en calendario (el correo `T-7` ya avisó antes). Esto elimina también el riesgo de
  que un contrato creado el mismo día del ajuste reciba un «T-7» tardío.

Decisión pendiente del usuario: mantener el correo «hoy» (útil si se quiere aviso por correo el día
del ajuste) o alinear con D5 y dejar solo el evento de calendario. No se modificó nada más.

## Límites

- Se verificó un contrato a 30 días. `T-60`, `T-15` y `T-7` no tienen evento de calendario por
  diseño (D5: solo evento a 30 días y el día del ajuste).
- La recepción del correo se validó por el estado `ENVIADA` del job, no abriendo el buzón.
- Los eventos se consultaron y borraron vía Graph con el buzón de pruebas; no se probó otro buzón
  fuera de la política (`App-Mail-Senders`, `crm-contratos-cal@`).
