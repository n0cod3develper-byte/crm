/**
 * Fase 2 — Contraprueba P4/P8 con buzones válidos.
 * Dentro: sistemas@cargar.com.co
 * Tenant fuera de grupos (a probar): servicioalcliente@cargar.com.co
 * Externo: ralvarezloud@gmail.com
 */
import fs from 'fs';
import { createRequire } from 'module';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';
import { sendMailWithRetry } from '../../../../backend/src/services/email/emailService.js';
import { env } from '../../../../backend/src/config/env.js';

const require = createRequire(new URL('../../../../backend/package.json', import.meta.url));
const Handlebars = require('handlebars');

const DENTRO = 'sistemas@cargar.com.co';
const TENANT_FUERA = 'servicioalcliente@cargar.com.co';
const EXTERNO = 'ralvarezloud@gmail.com';
const TZ = env.CONTRATOS_GRAPH_TIMEZONE || 'America/Bogota';
const res = [];
const log = (id, esperado, obtenido, http, ok) => {
  res.push({ id, esperado, obtenido, http, ok });
  console.log(`${ok ? 'OK ' : 'X  '} ${id} | HTTP ${http} | ${obtenido}`);
};
const hoy = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};

const plantilla = Handlebars.compile(
  fs.readFileSync(new URL('../../../../backend/src/templates/contrato_alerta.hbs', import.meta.url), 'utf-8')
);
const contrato = {
  id: '00000000-0000-4000-8000-000000000000', codigo: 'CT-PRUEBA-F2',
  objeto: 'Contrato sintético de prueba', empresa_nombre: 'EMPRESA SINTÉTICA SAS',
  empresa_nit: '900000000-1', fecha_inicio: '2026-01-01', fecha_fin: null,
  fecha_proximo_ajuste: hoy(), tarifa_vigente: 1234567.89, moneda: 'COP', unidad_tarifa: 'MENSUAL',
};
const htmlBody = plantilla({
  contrato, responsables: [{ nombre: 'Buzón de pruebas', email: DENTRO }],
  etiqueta_alerta: 'Ajuste de tarifa en 30 días', tipo_alerta: 'T-30', dias_para_ajuste: 30,
  es_vencido: false, es_escalamiento: false, moneda: 'COP', tarifa_formateada: '1.234.567,89',
  url_contrato: `${env.FRONTEND_URL}/contratos/${contrato.id}`, anio: new Date().getFullYear(),
});

const client = getGraphClient(await getGraphAccessToken());

// P4 — remitente del tenant fuera del grupo de correo
try {
  await client.api(`/users/${encodeURIComponent(TENANT_FUERA)}/sendMail`).post({
    message: {
      subject: '[PRUEBA] remitente fuera del grupo de correo',
      body: { contentType: 'Text', content: 'Prueba negativa de ApplicationAccessPolicy (correo)' },
      toRecipients: [{ emailAddress: { address: DENTRO } }],
    },
    saveToSentItems: false,
  });
  log('P4', '403', `ENVIADO desde ${TENANT_FUERA} (buzón dentro del grupo o sin política)`, 202, false);
} catch (e) {
  const code = e.statusCode || e.response?.status || 0;
  log('P4', '403', `${e.code}: ${e.message}`, code, code === 403);
}

// P8 — evento en buzón del tenant fuera del grupo de calendario
let evento = null;
try {
  evento = await client.api(`/users/${encodeURIComponent(TENANT_FUERA)}/events`).post({
    subject: '[PRUEBA] evento en buzón fuera del grupo de calendario',
    body: { contentType: 'Text', content: 'Prueba negativa de ApplicationAccessPolicy (calendario)' },
    start: { dateTime: `${hoy()}T00:00:00`, timeZone: TZ },
    end: { dateTime: `${hoy()}T00:00:00`, timeZone: TZ },
    isAllDay: true,
  });
  log('P8', '403', `creado id=${evento.id} (NO bloqueado)`, 201, false);
} catch (e) {
  const code = e.statusCode || e.response?.status || 0;
  log('P8', '403', `${e.code}: ${e.message}`, code, code === 403);
} finally {
  if (evento?.id) {
    try {
      await client.api(`/users/${encodeURIComponent(TENANT_FUERA)}/events/${encodeURIComponent(evento.id)}`).delete();
      console.log('  Evento de P8 eliminado inmediatamente.');
    } catch (e) {
      console.log(`  ATENCIÓN: no se pudo borrar el evento de P8 (${e.statusCode} ${e.code})`);
    }
  }
}

// P2-ext — entrega a buzón interno adicional y a externo
for (const destino of [TENANT_FUERA, EXTERNO]) {
  try {
    const r = await sendMailWithRetry({
      to: [destino],
      subject: `[PRUEBA] Verificación de entrega - ${destino}`,
      htmlBody,
    });
    log(`P2-ext ${destino}`, 'Aceptado', r.success ? 'success=true' : `${r.errorCode}: ${r.errorMessage}`, r.success ? 202 : Number(r.errorCode) || 0, r.success);
  } catch (e) {
    log(`P2-ext ${destino}`, 'Aceptado', `excepción: ${e.message}`, 0, false);
  }
}

fs.writeFileSync(new URL('../fase2-resultados-p4-p8.json', import.meta.url), JSON.stringify({ fecha: new Date().toISOString(), res }, null, 2));
console.log('\nRESUMEN:', res.map((r) => `${r.id}:${r.ok ? 'OK' : 'FALLA'}`).join(' '));
process.exit(0);
