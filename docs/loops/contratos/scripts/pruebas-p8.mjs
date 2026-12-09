import fs from 'fs';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';
import { env } from '../../../../backend/src/config/env.js';

const TENANT_FUERA = 'servicioalcliente@cargar.com.co';
const TZ = env.CONTRATOS_GRAPH_TIMEZONE || 'America/Bogota';
const hoy = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};
const manana = (() => { const d = new Date(`${hoy()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();

const client = getGraphClient(await getGraphAccessToken());
let evento = null;
let resultado;
try {
  evento = await client.api(`/users/${encodeURIComponent(TENANT_FUERA)}/events`).post({
    subject: '[PRUEBA] evento en buzón fuera del grupo de calendario',
    body: { contentType: 'Text', content: 'Prueba negativa de ApplicationAccessPolicy (calendario)' },
    start: { dateTime: `${hoy()}T00:00:00`, timeZone: TZ },
    end: { dateTime: `${manana}T00:00:00`, timeZone: TZ },
    isAllDay: true,
  });
  resultado = { id: 'P8', esperado: '403', obtenido: `creado id=${evento.id} (NO bloqueado)`, http: 201, ok: false };
} catch (e) {
  const code = e.statusCode || e.response?.status || 0;
  resultado = { id: 'P8', esperado: '403', obtenido: `${e.code}: ${e.message}`, http: code, ok: code === 403 };
} finally {
  if (evento?.id) {
    try {
      await client.api(`/users/${encodeURIComponent(TENANT_FUERA)}/events/${encodeURIComponent(evento.id)}`).delete();
      console.log('Evento de P8 eliminado inmediatamente.');
    } catch (e) {
      console.log(`ATENCIÓN: no se pudo borrar el evento (${e.statusCode} ${e.code})`);
    }
  }
}
console.log(`${resultado.ok ? 'OK ' : 'X  '} P8 | HTTP ${resultado.http} | ${resultado.obtenido}`);
fs.writeFileSync(new URL('../fase2-resultados-p8.json', import.meta.url), JSON.stringify({ fecha: new Date().toISOString(), resultado }, null, 2));
process.exit(0);
