# FASE 2 — Pruebas controladas en Office 365 (correo y calendario)

> Ejecutada el 2026-12-09. Entorno local (`NODE_ENV=development`), BD `crm_cargar_db_respaldo`, datos sintéticos.
> Lista blanca confirmada por el usuario: **`sistemas@cargar.com.co`** (dentro), **`servicioalcliente@cargar.com.co`** (tenant, contraprueba) y **`ralvarezloud@gmail.com`** (externo). `admin@gmail.com` se descartó: no es una cuenta válida.
> No se desactivó `CONTRATOS_ALERTAS_DRY_RUN` global. Los envíos se hicieron desde un script ad-hoc fuera del código de producción y del job real con `{ dryRun: false }` explícito.
> No se imprimieron ni guardaron tokens ni secretos.

## 0. Mecanismo y salvaguardas

- **No existe modo de prueba con lista blanca en el módulo** (hallazgo F0-08). Se usó un script ad-hoc en `docs/loops/contratos/scripts/`, fuera del código de producción.
- Para que el job no escribiera a `gerencia@` ni `auxsistemas@`:
  - se vaciaron temporalmente `roles_destinatarios` y `roles_escalamiento` en `contratos_config`;
  - se desactivaron temporalmente los responsables del contrato preexistente `CT-0982`.
  - **Ambos cambios se restauraron** y se verificaron al final.
- Se eliminó la alerta `id=3` (residuo `ENVIADA` de la prueba anterior), según instrucción.
- Todos los eventos se marcaron `[PRUEBA]` antes de borrarlos.

---

## 1. Matriz de resultados

| # | Prueba | Esperado | Resultado | HTTP | Evidencia / observación |
|---|---|---|---|---|---|
| **P1** | Token con el app registration | Token obtenido | **OK** | 200 | `getGraphAccessToken()` devolvió token de longitud 2178; valor no impreso. |
| **P2** | Correo desde buzón centralizado con la plantilla de alerta | Entregado, formato correcto | **OK (aceptado)** | 202 | `sendMailWithRetry` → `success=true`, `to=sistemas@cargar.com.co`. Plantilla `contrato_alerta.hbs` compilada con datos sintéticos (`CT-PRUEBA-F2`, empresa sintética, tarifa `1.234.567,89`). **Entrega en bandeja no verificable** sin `Mail.Read`. |
| **P3** | Reply-To y asunto | Según diseño | **FALLA** | n/a | Asunto correcto: `Ajuste de tarifa en 30 días - CT-PRUEBA-F2 - EMPRESA SINTÉTICA SAS`. **No se envía `Reply-To`**: `sendMail` no incluye `replyTo` (`emailService.js:27-37`). Confirmado H-14. |
| **P4** | Remitente fuera del grupo de correo | 403 | **NO CONCLUYENTE** | 202 | Con `admin@gmail.com`: 404 `ErrorInvalidUser` (no es buzón del tenant). Contraprueba con `servicioalcliente@cargar.com.co`: **202, el envío se aceptó**. Ese buzón está dentro de `App-Mail-Senders` o la política no lo restringe; no sirve como control negativo. |
| **P5** | Evento `[PRUEBA]` en buzón dentro del grupo | Creado, guardar `eventId` | **OK** | 201 | `graphCalendarService.crearEvento` creó en `sistemas@`. `eventId` devuelto y guardado en `contrato_alertas.graph_event_id` en P9. |
| **P6** | Actualizar la fecha del evento | Actualizado, sin duplicar | **OK en Graph / FALLA en el módulo** | 200 | `PATCH` directo movió `start` a `2026-12-10T00:00:00` y no creó un segundo evento. **El módulo no expone actualización**: `graphCalendarService` solo tiene `crearEvento` y `eliminarEvento`. Confirmado H-02. |
| **P7** | Cancelar/eliminar el evento | Eliminado, sin residuos | **OK** | 204 / 404 | `eliminarEvento` borró el evento; `GET` posterior devolvió 404. Al final se borraron **4/4** eventos creados por el flujo. |
| **P8** | Evento en buzón fuera del grupo | 403 | **NO CONCLUYENTE** | 201 | Con `admin@gmail.com`: 404 `ErrorInvalidUser`. Contraprueba con `servicioalcliente@cargar.com.co`: **201, evento creado** (y eliminado de inmediato). Ese buzón está dentro de `crm-contratos-cal@` o la política no lo cubre. |
| **P9** | Flujo completo con contrato sintético, alerta "hoy" | Correo y evento una sola vez | **OK** | 202/201 | Job real: `generacion={contratos:2, emails:1, calendarios:2}`, `envio={procesadas:1, enviadas:1, errores:0}`, `calendario={procesadas:2, creadas:2, errores:0}`. Alertas: `T-30/EMAIL/ENVIADA`, `T-30/CALENDARIO/ENVIADA`, `DIA_AJUSTE/CALENDARIO/ENVIADA`, cada una una sola vez. |
| **P10a** | Job dos veces seguidas | Sin duplicados | **OK** | — | Segunda ejecución: `envio={procesadas:0, enviadas:0}`, `calendario={procesadas:0, creadas:0}`, alertas totales sin cambio (3). |
| **P10b** | Segunda instancia con lock ocupado | Omitida | **OK** | — | Con `pg_advisory_lock(987654321)` tomado desde otra conexión, el job devolvió `{omitido:true, motivo:"lock_no_disponible"}`. |
| **P10c** | Dos instancias simultáneas | Una trabaja, la otra se omite | **OK** | 202/201 | Dos procesos concurrentes: `omitidos=1`, `correos=1`, `eventos=2`, correo `ENVIADA`. Sin duplicados. |
| **P11** | Contrato sin responsables o correo inválido | Falla controlada y registrada; el job continúa | **PARCIAL** | — | Contrato sin responsables: el job **no falla** (`jobSinError=true`, `alertasC=0`) y continúa con los demás, pero **no registra nada** (ni log de advertencia ni fila `ERROR`). El caso "correo inválido" no se ejecutó (requeriría un usuario con correo inválido). |
| **P12** | Zona horaria del evento | Hora correcta en Outlook | **OK** | 200 | Con `Prefer: outlook.timezone="America/Bogota"` el evento renderiza `start=2026-12-09T00:00:00`, `end=2026-12-10T00:00:00`, `timeZone=America/Bogota`, `isAllDay=true`. Sin el header, Graph devuelve el mismo evento normalizado a `UTC`; Outlook lo muestra por fecha, no por instante. |
| **P2-ext** | Entrega a buzón interno adicional y a externo | Aceptado | **OK (aceptado)** | 202 | `servicioalcliente@cargar.com.co` y `ralvarezloud@gmail.com` recibieron `success=true`. Prueba de que el envío externo funciona. Entrega en bandeja no verificable sin `Mail.Read`. |

---

## 2. Limpieza obligatoria (ejecutada)

| Acción | Resultado |
|---|---|
| Eventos de prueba eliminados | **5/5** (2 del flujo P9 + 2 del flujo P10c + 1 de la contraprueba P8) |
| Verificación posterior en el calendario de `sistemas@` desde 2026-12-01 | **0 eventos** con `[PRUEBA]`, `CT-PRUEBA`, `TST-F2` o "Ajuste de tarifa" |
| Evento de P8 en `servicioalcliente@` | Eliminado inmediatamente tras crearse (201) |
| Contratos sintéticos `TST-F2-A/B/C` | Eliminados (CASCADE borra responsables y alertas) |
| Configuración de roles | Restaurada a `roles_destinatarios=[]`, `roles_escalamiento=['gerencia']` |
| Responsables de `CT-0982` | Reactivados (3/3) |
| Alertas en BD | **0** (`id=3` eliminada por instrucción) |

Estado final de la BD local: 1 contrato (`CT-0982`), 0 alertas, 3 responsables activos, configuración original.

---

## 3. Hallazgos de Fase 2

| ID | Hallazgo | Evidencia | Severidad |
|---|---|---|---|
| H-14 (confirmado) | El correo no lleva `Reply-To` | P3; `emailService.js:sendMail` | Medio |
| H-02 (confirmado) | Graph soporta `PATCH` de eventos, pero el módulo solo crea y elimina | P6: `PATCH` → 200; `graphCalendarService.js` sin método de actualización | **Alto** |
| H-24 | P4 y P8 **no concluyentes**: `servicioalcliente@` pudo enviar (202) y crear eventos (201), así que está dentro de los grupos o las políticas no lo restringen | Contraprueba P4/P8 | **No verificado** — requiere un buzón del tenant confirmado fuera de ambos grupos, o revisar la política en Exchange |
| H-25 | Contrato sin responsables se omite en silencio: no hay log ni alerta `ERROR` | P11; `generarAlertas` solo inserta si `emails.length` | Medio |
| H-26 | La entrega efectiva del correo no es verificable con los permisos actuales | P2/P9 solo obtienen 202 de Graph | Bajo (limitación) |
| H-27 | Graph normaliza los eventos all-day a UTC si no se pide `Prefer`; el render en Bogotá es correcto | P12 | Bajo |

---

## 4. Pasos manuales pendientes

1. Confirmar en la bandeja de `sistemas@cargar.com.co` la recepción de **2 correos** de prueba (P2 y P9) y revisar formato, logo y datos. No puedo leer el buzón sin `Mail.Read`.
2. Para cerrar P4 y P8: verificar en Exchange si `servicioalcliente@` pertenece a `App-Mail-Senders` y a `crm-contratos-cal@` (`Get-ApplicationAccessPolicy`, `Get-DistributionGroupMember`). Si pertenece, indicar un buzón del tenant **confirmado fuera** de ambos grupos. Sin eso, la política de acceso queda sin prueba negativa.
3. Agregar a los responsables reales al grupo `crm-contratos-cal@cargar.com.co` (pendiente ya conocido).

---

## 5. Artefactos

- Scripts ad-hoc (fuera de producción): `docs/loops/contratos/scripts/`
  - `pruebas-o365.mjs` (P1–P4), `pruebas-calendario.mjs` / `pruebas-calendario2.mjs` (P5–P8, P12)
  - `pruebas-flujo.mjs` + `_job-runner.mjs` (P9–P11), `_prep.mjs` (preparación/restauración), `verificar-limpieza.mjs`
- Resultados crudos: `fase2-resultados-graph.json`, `fase2-resultados-calendario.json`, `fase2-resultados-calendario2.json`, `fase2-resultados-flujo.json`.
