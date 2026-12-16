# Estado del módulo de Contratos — Informe consolidado (Fase 3)

> Fecha: 2026-12-09. Base: F0 (`fase0-reconocimiento-contratos.md`), F1 (`fase1-analisis-contratos.md`) y F2 (`fase2-pruebas-o365-contratos.md`).
> Documento de solo lectura. No se modificó código, esquema ni configuración.

---

## 1. Resumen ejecutivo

1. El módulo está **funcionalmente completo en un ~75 %**: CRUD, ajuste anual, historial, importación, exportación, RBAC, job diario y envío real por Graph ya operan.
2. **No está listo para producción.** Lo bloquean dos defectos de calendario (no se actualizan ni se cancelan eventos ya creados), migraciones faltantes en el repo y un arranque que ignora fallos de migración.
3. La integración con Office 365 **funciona**: token, correo interno y externo, creación/borrado de eventos y zona horaria de Bogotá quedaron probados.
4. La **idempotencia del job está probada**: lock entre instancias, doble ejecución y dos procesos simultáneos no duplicaron correos ni eventos.
5. La **prueba negativa de las políticas de acceso (P4/P8) no es concluyente**: el buzón disponible pudo enviar y crear eventos, así que no sirve como control negativo.
6. El trabajo **no tiene ningún commit**: todo vive en el working tree de `feat/contratos-alertas`, 2 commits atrás de `origin/main`.
7. Con los lotes 0–2 del plan se podría habilitar un piloto controlado; el resto puede ir después sin bloquear.

---

## 2. Semáforo por área

| Área | Estado | Motivo |
|---|---|---|
| Datos y modelo | 🟡 Ámbar | Esquema íntegro y probado; faltan criterio de ajuste, persistencia de `TERMINADO` y política de día ancla. |
| Graph — correo | 🟡 Ámbar | Envía interno y externo (202); sin `Reply-To`, 401 no reintentable y entrega no verificable sin `Mail.Read`. |
| Graph — calendario | 🔴 Rojo | Crea y borra bien, pero **no actualiza** y **no cancela eventos ya enviados** al cambiar fecha o anular. P4/P8 no concluyentes. |
| Jobs y concurrencia | 🟢 Verde | Cron 07:00 Bogotá, advisory lock, doble ejecución y concurrencia probados sin duplicados. |
| Frontend y RBAC | 🟢 Verde | Pantallas completas, permisos en servidor y menú, formatos `es-CO`. Faltan notificaciones de topbar y búsqueda global. |
| Seguridad | 🟡 Ámbar | Autorización por endpoint, SQL parametrizado y Zod; PII en logs y sin scoping por usuario. |
| Pruebas | 🟡 Ámbar | 9/9 del módulo en verde; faltan unitarias de fechas/plantilla y casos borde; 2 suites ajenas en rojo. |
| Despliegue | 🔴 Rojo | Sin runbook, migraciones 143/144 ausentes, migración no fatal y sin verificación de versión en réplicas. |

---

## 3. Hallazgos consolidados (ordenados por severidad)

| ID | Descripción | Evidencia | Impacto | Esfuerzo | Archivos |
|---|---|---|---|---|---|
| H-01 | Cambiar fecha o anular no cancela alertas ya `ENVIADA`; el evento viejo queda en Outlook | `contratos.repository.js:364-370`; `:748-758` | Recordatorios en fechas equivocadas | M | `contratos.repository.js`, `contratos.service.js`, `contratos.alertas.service.js` |
| H-02 | No existe actualización de evento; Graph sí lo soporta (PATCH 200) | `graphCalendarService.js`; F2 P6 | Cambios de fecha exigen borrar/crear; P6 del módulo falla | M | `graphCalendarService.js`, `contratos.alertas.service.js` |
| H-03 | Migraciones 143/144 aplicadas en BD sin archivo en el repo | F0 §4.4 | Instalación limpia no reproduce el esquema | S/M | `backend/migrations/` |
| H-04 | Falla de migraciones en bootstrap solo advierte y el servidor sigue | `app.js:268-283` | Código nuevo sobre esquema viejo | S | `app.js` |
| H-05 | Contratos con `fecha_fin` vencida siguen alertando; `TERMINADO` nunca se persiste | `contratos.repository.js:contratosParaAlertas`; `grep TERMINADO` | Correos/eventos de contratos terminados | S/M | `contratos.repository.js`, `contratos.service.js` |
| H-06 | Cambiar responsables no reprograma alertas (contradice el diseño §4.3) | `contratos.service.js` bloque `cambioCiclo`; `diseno-contratos.md:272` | Nuevo responsable no recibe; retirado sigue recibiendo | M | `contratos.service.js` |
| H-07 | `DRY_RUN` inserta filas en `contrato_alertas` | `contratos.alertas.service.js:310,328,342` vs `:355` | Datos sucios al probar | S | `contratos.alertas.service.js` |
| H-08 | Un 401 de Graph deja la alerta no reintentable | `contratos.alertas.service.js:196-206` | Pérdida silenciosa de alertas | S | `contratos.alertas.service.js` |
| H-09 | Duplicado posible si el proceso cae entre envío/creación y `UPDATE` | `contratos.alertas.service.js:185-192,255-270` | Correo o evento duplicado | M | `contratos.alertas.service.js`, `contratos.repository.js` |
| H-10 | Se mezcla `hoyBogota()` con `CURRENT_DATE`; TZ de producción no verificada | `contratos.repository.js:690,721` | Alertas un día antes/tarde | S | `contratos.repository.js`, `app.js` |
| H-11 | Deriva de día ancla en meses cortos (`31-ago +6m → 28-feb → 28-ago`) | Verificado en PostgreSQL | Fecha de ajuste se corre | M | `contratos.repository.js` |
| H-12 | 403 de calendario se reintenta a diario sin backoff | `contratos.repository.js:721-728` | Ruido y consumo de Graph | S | `contratos.repository.js` |
| H-13 | El correo del día del ajuste se etiqueta "en 7 días" | `tipoParaDiferencia(0) → 'T-7'`; `ETIQUETAS` | Comunicación incorrecta | S | `contratos.alertas.service.js` |
| H-14 | Sin `Reply-To` | F2 P3; `emailService.js:27-37` | Respuestas al buzón central | S | `emailService.js` (compartido) |
| H-15 | Contratos fuera de búsqueda global y de notificaciones del topbar | `busqueda-global`; `Topbar.jsx` | Descubrimiento deficiente | S/M | `busqueda-global`, `Topbar.jsx` (compartidos) |
| H-16 | Plantilla sin logo | `contrato_alerta.hbs` | Imagen corporativa | S | `contrato_alerta.hbs` |
| H-17 | Correos completos en logs | `alertas.service.js:177-183`; `emailService.js:95,103` | PII / Ley 1581 | S | ambos |
| H-18 | Formato de error distinto en middleware de permisos | `middleware/auth.js:160,166` | Inconsistencia de API | S | `auth.js` (compartido) |
| H-19 | `generarAlertas` sin `try/catch` por contrato | `contratos.alertas.service.js` | Un contrato malo aborta el lote | S | `contratos.alertas.service.js` |
| H-20 | Sin `.env.example` con `CONTRATOS_*` | F0-09 | Configuración manual propensa a error | S | `backend/.env.example` (nuevo) |
| H-21 | Tablas sin `scope`, sin estado de error de carga | `ContratoDetalle.jsx`; `ContratosPage.jsx` | Accesibilidad/UX | S | frontend |
| H-22 | Exportación sin límite de volumen | `contratos.service.js:exportar` | Memoria en exportaciones grandes | S | `contratos.service.js` |
| H-23 | Faltan pruebas de rebotes y de dos contratos el mismo día | Matriz A5 | Cobertura | S | tests |
| H-24 | P4/P8 no concluyentes: el buzón probado pudo enviar (202) y crear eventos (201) | F2 contraprueba | Política de acceso sin prueba negativa | S (manual) | Exchange |
| H-25 | Contrato sin responsables se omite en silencio (sin log ni `ERROR`) | F2 P11 | Fallo invisible | S | `contratos.alertas.service.js` |
| H-26 | Entrega efectiva del correo no verificable sin `Mail.Read` | F2 P2/P9 | Confirmación manual | — | permisos |
| H-27 | Graph normaliza all-day a UTC sin `Prefer`; render en Bogotá correcto | F2 P12 | Bajo | — | — |

---

## 4. Módulos existentes que habría que tocar (requieren tu autorización)

| Módulo | Cambio propuesto | Motivo |
|---|---|---|
| `services/email/emailService.js` | `replyTo` opcional y enmascarar destinatarios en logs | H-14, H-17. Compartido con SOAT y Email Marketing. |
| `middleware/auth.js` | Unificar el formato de error (`{ success:false, error:{...} }`) | H-18. Afecta a todos los módulos. |
| `app.js` | Migración fatal, endpoint de versión y TZ de sesión | H-04, H-10. Afecta el arranque global. |
| `migrations/runner.js` | Reconstruir 143/144 y corregir numeración | H-03. Afecta a todo el proyecto. |
| `modules/busqueda-global` | Agregar contratos | H-15. |
| `components/layout/Topbar.jsx` | Consumir `/contratos/notificaciones` | H-15. |
| `config/env.js` | Documentar `CONTRATOS_*` | H-20. |

Ninguno se tocará sin tu OK explícito en el lote correspondiente.

---

## 5. Riesgos de despliegue

1. **Orden de migraciones**: 150 y 151 deben ejecutarse antes del código nuevo. Hoy `app.js` las corre al arrancar, pero si fallan el servidor continúa (H-04).
2. **Migraciones ausentes**: 143/144 no existen como archivo; una instalación limpia o un entorno nuevo quedaría inconsistente (H-03).
3. **PM2 cluster**: cada instancia ejecuta el runner al arrancar; el advisory lock lo serializa, pero el arranque se alarga y hay que vigilar los logs de cada réplica.
4. **DRY_RUN por defecto `true`**: tras desplegar no saldrá ningún correo hasta poner `CONTRATOS_ALERTAS_DRY_RUN=false`. Es lo deseado para activación gradual, pero debe quedar en el runbook.
5. **Duplicados**: ventana entre el envío/creación en Graph y el `UPDATE` (H-09). En un reinicio a mitad del job puede duplicarse un correo o quedar un evento huérfano.
6. **Réplicas**: no hay endpoint de versión; la verificación de que todas tomaron el código es manual (logs/health).
7. **Reversa**: 150/151 son aditivas; revertir el código sin borrar tablas es seguro. No hay `DOWN` de migraciones.
8. **Zona horaria**: si la BD de producción no está en `America/Bogota`, los cortes de día se desfasan (H-10).

---

## 6. Pasos manuales pendientes fuera del código

1. Confirmar recepción de los correos de prueba en `sistemas@`, `servicioalcliente@` y `ralvarezloud@gmail.com` (no puedo leer buzones).
2. Verificar en Exchange si `servicioalcliente@` está en `App-Mail-Senders` y en `crm-contratos-cal@`; si está, elegir un buzón confirmado fuera para cerrar P4/P8.
3. Agregar a los responsables reales al grupo `crm-contratos-cal@cargar.com.co`.
4. Definir las variables `CONTRATOS_*` en Dokploy.
5. Confirmar la zona horaria de la BD de producción.

---

## 7. Plan de cierre propuesto (lotes pequeños y reversibles)

| Lote | Contenido | Criterio de aceptación |
|---|---|---|
| **L0 — Respaldo** | Commit del estado actual en `feat/contratos-alertas`; mover `reconocimiento-contratos.md` a `docs/loops/`; `.env.example` | `git status` limpio; la rama tiene commits; el repo no pierde trabajo |
| **L1 — Calendario P0** | Cancelar alertas `ENVIADA` al cambiar fecha/anular; método `actualizarEvento` (PATCH); pruebas de P6/P9/P10 | Evento actualizado sin duplicar; al anular no queda evento; suite del módulo en verde |
| **L2 — Migraciones P0** | Reconstruir 143/144 desde la BD; entradas en `runner.js`; migración fatal en bootstrap; endpoint de versión | Base limpia migra desde cero; chequeo de huérfanas sin faltantes; `/health` reporta versión |
| **L3 — Datos P1** | Persistir `TERMINADO` y dejar de alertar; reprogramar al cambiar responsables; criterio de ajuste (si se aprueba); política de día ancla | Contrato vencido no genera alertas; nuevo responsable recibe; pruebas nuevas |
| **L4 — Graph P1** | `Reply-To`; reintento/backoff de 401 y 403; guardia de idempotencia antes de enviar; DRY_RUN sin escrituras | P3 en verde; doble ejecución sin duplicados; DRY_RUN deja 0 filas |
| **L5 — UX P2** | Notificaciones en topbar; contratos en búsqueda global; enmascarar PII; estados de error; accesibilidad | Avisos visibles; búsqueda encuentra contratos; logs sin correos completos |
| **L6 — Despliegue** | Runbook Dokploy, variables, activación gradual (1 contrato / 1 responsable) y plan de reversa | Checklist ejecutado; una sola alerta real verificada; reversa documentada |

Cada lote va en **commit separado**; si incluye migración, se agrega a `MIGRATION_FILES` en el mismo commit.

---

## 8. Preguntas abiertas de negocio (con recomendación)

| # | Pregunta | Recomendación |
|---|---|---|
| 1 | ¿Se guarda un criterio de ajuste (porcentaje fijo, IPC, otro) en el contrato? | Sí, agregar `criterio_ajuste` y `valor_criterio`; hoy solo se registra al aplicar. |
| 2 | ¿Cambiar responsables debe reprogramar el ciclo en curso? | Sí, cancelar pendientes de retirados y crear las de los nuevos. |
| 3 | ¿Un contrato con `fecha_fin` vencida deja de alertar? | Sí, persistir `TERMINADO` y excluirlo del job. |
| 4 | ¿Actualizar el evento o cancelar y recrear? | `PATCH`, para conservar el evento y su recordatorio. |
| 5 | ¿`Reply-To`? | El correo del responsable principal. |
| 6 | ¿Zona horaria de la BD de producción? | Fijar `America/Bogota` a nivel de sesión o confirmar la del servidor. |
| 7 | ¿Qué pasa con el día ancla en meses cortos? | Mantener el último día del mes y documentarlo; no volver al 31 automáticamente. |
| 8 | ¿Quién recibe el escalamiento? | `gerencia`, como está hoy; confirmar si debe incluir al creador. |
| 9 | ¿Se mantienen T-60/T-15/T-7? | Sí; son configurables y ya están probados. |
| 10 | ¿Un contrato sin responsables debe impedir la creación? | Sí (hoy Zod lo exige); en el job, registrar `ERROR` en lugar de omitir en silencio. |
