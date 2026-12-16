/**
 * Fase 2 — Pruebas controladas contra Microsoft Graph (correo y calendario).
 * Lista blanca: sistemas@cargar.com.co (dentro), admin@gmail.com (fuera).
 * Fuera del código de producción. No imprime tokens ni secretos.
 */
import fs from 'fs';
import { createRequire } from 'module';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';
import { sendMailWithRetry } from '../../../../backend/src/services/email/emailService.js';
import { env } from '../../../../backend/src/config/env.js';

const require = createRequire(new URL('../../../../backend/package.json', import.meta.url));
const Handlebars = require('handlebars');

const DENTRO = 'sistemas@cargar.com.co';
const FUERA = 'admin@gmail.com';
const TZ = env.CONTRATOS_GRAPH_TIMEZONE || 'America/Bogota';
const resultados = [];
const creados = [];

function registrar(id, prueba, esperado, obtenido, estadoCode, ok) {
  resultados.push({ id, prueba, esperado, obtenido, http: estadoCode, ok });
  console.log(`${ok ? 'OK ' : 'X  '} ${id} | HTTP ${estadoCode} | ${obtenido}`);
}

function hoy() {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

import path from 'path';
const plantilla = Handlebars.compile(
  fs.readFileSync(
    new URL('../../../../backend/src/templates/contrato_alerta.hbs', import.meta.url),
    'utf-8'
  )
);

const contrato = {
  id: '00000000-0000-4000-8000-000000000000',
  codigo: 'CT-PRUEBA-F2',
  objeto: 'Contrato sintético de prueba de entrega de correo',
  empresa_nombre: 'EMPRESA SINTÉTICA SAS',
  empresa_nit: '900000000-1',
  fecha_inicio: '2026-01-01',
  fecha_fin: null,
  fecha_proximo_ajuste: hoy(),
  tarifa_vigente: 1234567.89,
  moneda: 'COP',
  unidad_tarifa: 'MENSUAL',
};
const responsables = [{ nombre: 'Buzón de pruebas', email: DENTRO }];

const htmlBody = plantilla({
  contrato,
  responsables,
  etiqueta_alerta: 'Ajuste de tarifa en 30 días',
  tipo_alerta: 'T-30',
  dias_para_ajuste: 30,
  es_vencido: false,
  es_escalamiento: false,
  moneda: 'COP',
  tarifa_formateada: '1.234.567,89',
  url_contrato: `${env.FRONTEND_URL}/contratos/${contrato.id}`,
  anio: new Date().getFullYear(),
});
const asunto = `Ajuste de tarifa en 30 días - ${contrato.codigo} - ${contrato.empresa_nombre}`;

const token = await getGraphAccessToken();
console.log(`OK  P1 | token obtenido (longitud ${token.length}, sin imprimir valor)`);
resultados.push({ id: 'P1', prueba: 'Autenticación app registration', esperado: 'Token', obtenido: `token longitud ${token.length}`, http: 200, ok: true });

const client = getGraphClient(token);

// ── P2 / P3 ────────────────────────────────────────────────
try {
  const envio = await sendMailWithRetry({ to: [DENTRO], subject: asunto, htmlBody });
  registrar('P2', 'Envío desde buzón centralizado con plantilla', 'Entregado', envio.success ? `success=true, to=${DENTRO}` : `error ${envio.errorCode}: ${envio.errorMessage}`, envio.success ? 202 : Number(envio.errorCode) || 0, envio.success);
} catch (e) {
  registrar('P2', 'Envío desde buzón centralizado', 'Entregado', `excepción: ${e.message}`, 0, false);
}

resultados.push({ id: 'P3', prueba: 'Reply-To y asunto', esperado: 'Según diseño', obtenido: `asunto="${asunto}"; Reply-To ausente en emailService.js:sendMail`, http: 'n/a', ok: false });
console.log(`X   P3 | asunto="${asunto}" | Reply-To NO configurado (hallazgo H-14)`);

// ── P4 ─────────────────────────────────────────────────────
try {
  await client.api(`/users/${encodeURIComponent(FUERA)}/sendMail`).post({
    message: {
      subject: '[PRUEBA] remitente fuera del grupo',
      body: { contentType: 'Text', content: 'Prueba negativa de política de acceso' },
      toRecipients: [{ emailAddress: { address: DENTRO } }],
    },
    saveToSentItems: false,
  });
  registrar('P4', 'Remitente fuera del grupo de correo', '403', 'ENVIADO (no bloqueado)', 202, false);
} catch (e) {
  const code = e.statusCode || e.response?.status || 0;
  registrar('P4', 'Remitente fuera del grupo de correo', '403', `${e.code || 'error'}: ${e.message}`, code, code === 403);
}

// ── P5 / P12 ───────────────────────────────────────────────
let evento = null;
try {
  evento = await client.api(`/users/${encodeURIComponent(DENTRO)}/events`).post({
    subject: `[PRUEBA] Ajuste de tarifa - ${contrato.codigo}`,
    body: { contentType: 'HTML', content: '<p>Evento de prueba Fase 2.</p>' },
    start: { dateTime: `${hoy()}T00:00:00`, timeZone: TZ },
    end: { dateTime: `${hoy()}T00:00:00`, timeZone: TZ },
    isAllDay: true,
    reminderMinutesBeforeStart: 1440,
    categories: ['Contratos', 'PRUEBA'],
  });
  creados.push(evento.id);
  registrar('P5', 'Evento [PRUEBA] en buzón dentro del grupo', 'Creado', `id=${evento.id}`, 201, Boolean(evento.id));

  const leido = await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).get();
  const okTz = leido.start?.timeZone === TZ && leido.isAllDay === true;
  registrar('P12', 'Zona horaria y evento de día completo', `${TZ} all-day`, `start=${leido.start?.dateTime} tz=${leido.start?.timeZone} allDay=${leido.isAllDay}`, 200, okTz);
} catch (e) {
  const code = e.statusCode || 0;
  registrar('P5', 'Evento [PRUEBA] en buzón dentro del grupo', 'Creado', `${e.code}: ${e.message}`, code, false);
  registrar('P12', 'Zona horaria', TZ, 'no verificado (P5 falló)', code, false);
}

// ── P6 ─────────────────────────────────────────────────────
if (evento) {
  try {
    const manana = (() => {
      const d = new Date(`${hoy()}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    })();
    await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).patch({
      start: { dateTime: `${manana}T00:00:00`, timeZone: TZ },
      end: { dateTime: `${manana}T00:00:00`, timeZone: TZ },
    });
    const leido = await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).get();
    const ok = String(leido.start?.dateTime).startsWith(manana);
    registrar('P6', 'Actualizar fecha del evento', `start=${manana}`, `start=${leido.start?.dateTime}`, 200, ok);
  } catch (e) {
    registrar('P6', 'Actualizar fecha del evento', 'Actualizado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

// ── P7 ─────────────────────────────────────────────────────
if (evento) {
  try {
    await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).delete();
    creados.length = 0;
    let estado = 0;
    try {
      await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).get();
    } catch (e) {
      estado = e.statusCode || 0;
    }
    registrar('P7', 'Eliminar evento', '404 tras borrar', `GET posterior → ${estado}`, estado, estado === 404);
  } catch (e) {
    registrar('P7', 'Eliminar evento', 'Eliminado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

// ── P8 ─────────────────────────────────────────────────────
try {
  const e = await client.api(`/users/${encodeURIComponent(FUERA)}/events`).post({
    subject: '[PRUEBA] evento en buzón fuera del grupo',
    start: { dateTime: `${hoy()}T00:00:00`, timeZone: TZ },
    end: { dateTime: `${hoy()}T00:00:00`, timeZone: TZ },
    isAllDay: true,
  });
  creados.push(e.id);
  registrar('P8', 'Evento en buzón fuera del grupo', '403', `creado id=${e.id} (NO bloqueado)`, 201, false);
} catch (e) {
  const code = e.statusCode || 0;
  registrar('P8', 'Evento en buzón fuera del grupo', '403', `${e.code}: ${e.message}`, code, code === 403);
}

fs.writeFileSync(
  new URL('../fase2-resultados-graph.json', import.meta.url),
  JSON.stringify({ fecha: new Date().toISOString(), tz: TZ, resultados }, null, 2)
);

console.log('\nRESUMEN:', resultados.map((r) => `${r.id}:${r.ok ? 'OK' : 'FALLA'}`).join(' '));
process.exit(0);
