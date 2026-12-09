import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';

const DENTRO = 'sistemas@cargar.com.co';
const client = getGraphClient(await getGraphAccessToken());

const r = await client
  .api(`/users/${encodeURIComponent(DENTRO)}/events`)
  .query({ $filter: "start/dateTime ge '2026-12-01T00:00:00Z'", $top: 50, $select: 'id,subject,start,end,isAllDay' })
  .get();

const eventos = r.value || [];
const sospechosos = eventos.filter((e) =>
  /\[PRUEBA\]|CT-PRUEBA|TST-F2|Ajuste de tarifa/i.test(e.subject || '')
);
console.log('Eventos desde 2026-12-01:', eventos.length);
console.log('Eventos [PRUEBA]/contratos:', sospechosos.length);
if (sospechosos.length) console.log(JSON.stringify(sospechosos, null, 2));
console.log(sospechosos.length === 0 ? 'LIMPIEZA OK' : 'QUEDAN RESIDUOS');
process.exit(0);
