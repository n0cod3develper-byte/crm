import fs from 'fs';
import { graphCalendarService } from '../../../../backend/src/services/graphCalendarService.js';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';
import { env } from '../../../../backend/src/config/env.js';

const DENTRO = 'sistemas@cargar.com.co';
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
const masDias = (fecha, n) => {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const contrato = { id: '00000000-0000-4000-8000-000000000000', codigo: 'CT-PRUEBA-F2', empresa_nombre: 'EMPRESA SINTÉTICA SAS', fecha_proximo_ajuste: hoy() };
const alerta = { id: 'test', fecha_programada: hoy(), usuario_id: '00000000-0000-4000-8000-000000000001', usuario_email: DENTRO, recordatorio_minutos: 1440 };

const client = getGraphClient(await getGraphAccessToken());
let evento = null;

try {
  evento = await graphCalendarService.crearEvento({ alerta, contrato, tipoAlerta: 'DIA_AJUSTE' });
  await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).patch({ subject: `[PRUEBA] ${evento.subject}` });
  log('P5', 'Evento creado', `id=${evento.id}`, 201, true);
} catch (e) {
  log('P5', 'Evento creado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
}

if (evento) {
  try {
    const leido = await client
      .api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`)
      .header('Prefer', `outlook.timezone="${TZ}"`)
      .get();
    const fechaEsperada = hoy();
    const fechaRender = String(leido.start?.dateTime).slice(0, 10);
    const ok = fechaRender === fechaEsperada && leido.isAllDay === true;
    log('P12', `all-day ${fechaEsperada} en ${TZ}`, `render=${leido.start?.dateTime} tz=${leido.start?.timeZone} end=${leido.end?.dateTime} allDay=${leido.isAllDay}`, 200, ok);
  } catch (e) {
    log('P12', TZ, `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

if (evento) {
  try {
    const manana = masDias(hoy(), 1);
    const pasado = masDias(hoy(), 2);
    await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).patch({
      isAllDay: true,
      start: { dateTime: `${manana}T00:00:00`, timeZone: TZ },
      end: { dateTime: `${pasado}T00:00:00`, timeZone: TZ },
    });
    const leido = await client
      .api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`)
      .header('Prefer', `outlook.timezone="${TZ}"`)
      .get();
    const ok = String(leido.start?.dateTime).startsWith(manana);
    log('P6', `start=${manana}`, `render=${leido.start?.dateTime}`, 200, ok);
  } catch (e) {
    log('P6', 'Actualizado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

if (evento) {
  try {
    await graphCalendarService.eliminarEvento(evento.id, DENTRO);
    let estado = 0;
    try { await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).get(); }
    catch (e) { estado = e.statusCode || 0; }
    log('P7', '404 tras borrar', `GET posterior → ${estado}`, estado, estado === 404);
  } catch (e) {
    log('P7', 'Eliminado', `${e.code}: ${e.message}`, e.statusCode || 0, false);
  }
}

fs.writeFileSync(new URL('../fase2-resultados-calendario2.json', import.meta.url), JSON.stringify({ fecha: new Date().toISOString(), tz: TZ, res }, null, 2));
console.log('\nRESUMEN:', res.map((r) => `${r.id}:${r.ok ? 'OK' : 'FALLA'}`).join(' '));
process.exit(0);
