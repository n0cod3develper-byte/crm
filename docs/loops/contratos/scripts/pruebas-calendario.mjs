/**
 * Fase 2 — Bloque de calendario usando el servicio real del módulo.
 * Lista blanca: sistemas@cargar.com.co (dentro), admin@gmail.com (fuera).
 */
import fs from 'fs';
import { graphCalendarService } from '../../../../backend/src/services/graphCalendarService.js';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';
import { env } from '../../../../backend/src/config/env.js';

const DENTRO = 'sistemas@cargar.com.co';
const FUERA = 'admin@gmail.com';
const TZ = env.CONTRATOS_GRAPH_TIMEZONE || 'America/Bogota';
const res = [];

function hoy() {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

function log(id, esperado, obtenido, http, ok) {
  res.push({ id, esperado, obtenido, http, ok });
  console.log(`${ok ? 'OK ' : 'X  '} ${id} | HTTP ${http} | ${obtenido}`);
}

const contrato = {
  id: '00000000-0000-4000-8000-000000000000',
  codigo: 'CT-PRUEBA-F2',
  empresa_nombre: 'EMPRESA SINTÉTICA SAS',
  fecha_proximo_ajuste: hoy(),
};

const alertaBase = {
  id: 'test',
  fecha_programada: hoy(),
  usuario_id: '00000000-0000-4000-8000-000000000001',
  usuario_email: DENTRO,
  recordatorio_minutos: 1440,
};

const token = await getGraphAccessToken();
const client = getGraphClient(token);
let evento = null;

// P5 — crear con el servicio del módulo (evento [PRUEBA] se marca aparte)
try {
  evento = await graphCalendarService.crearEvento({
    alerta: alertaBase,
    contrato,
    tipoAlerta: 'DIA_AJUSTE',
  });
  // Marcar [PRUEBA] para trazabilidad y limpieza
  await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).patch({
    subject: `[PRUEBA] ${evento.subject}`,
  });
  log('P5', 'Evento creado', `id=${evento.id} subject="${evento.subject}"`, 201, Boolean(evento.id));
} catch (e) {
  log('P5', 'Evento creado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
}

// P12 — verificar zona horaria y día completo
if (evento) {
  try {
    const leido = await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).get();
    const ok = leido.start?.timeZone === TZ && leido.isAllDay === true;
    log('P12', `${TZ} all-day`, `start=${leido.start?.dateTime} tz=${leido.start?.timeZone} end=${leido.end?.dateTime} allDay=${leido.isAllDay}`, 200, ok);
  } catch (e) {
    log('P12', TZ, `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

// P6 — actualizar fecha (Graph soporta PATCH; el módulo no lo expone)
if (evento) {
  try {
    const d = new Date(`${hoy()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    const manana = d.toISOString().slice(0, 10);
    await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).patch({
      start: { dateTime: `${manana}T00:00:00`, timeZone: TZ },
      end: { dateTime: `${manana}T23:59:59`, timeZone: TZ },
    });
    const leido = await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).get();
    const ok = String(leido.start?.dateTime).startsWith(manana);
    log('P6', `start=${manana}`, `start=${leido.start?.dateTime}`, 200, ok);
  } catch (e) {
    log('P6', 'Actualizado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

// P7 — eliminar con el servicio del módulo
if (evento) {
  try {
    await graphCalendarService.eliminarEvento(evento.id, DENTRO);
    let estado = 0;
    try {
      await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).get();
    } catch (e) {
      estado = e.statusCode || 0;
    }
    log('P7', '404 tras borrar', `GET posterior → ${estado}`, estado, estado === 404);
  } catch (e) {
    log('P7', 'Eliminado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

// P8 — evento en buzón fuera del grupo
try {
  const e = await graphCalendarService.crearEvento({
    alerta: { ...alertaBase, usuario_email: FUERA },
    contrato,
    tipoAlerta: 'DIA_AJUSTE',
  });
  log('P8', '403', `creado id=${e.id} (NO bloqueado)`, 201, false);
  await graphCalendarService.eliminarEvento(e.id, FUERA).catch(() => {});
} catch (e) {
  const code = e.statusCode || e.response?.status || 0;
  log('P8', '403', `${e.code}: ${e.message}`, code, code === 403);
}

fs.writeFileSync(
  new URL('../fase2-resultados-calendario.json', import.meta.url),
  JSON.stringify({ fecha: new Date().toISOString(), tz: TZ, res }, null, 2)
);

console.log('\nRESUMEN:', res.map((r) => `${r.id}:${r.ok ? 'OK' : 'FALLA'}`).join(' '));
process.exit(0);
