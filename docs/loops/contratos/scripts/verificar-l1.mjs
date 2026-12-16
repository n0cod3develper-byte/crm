import { db } from '../../../../backend/src/config/database.js';
import { contratosRepository } from '../../../../backend/src/modules/contratos/contratos.repository.js';
import { contratosService } from '../../../../backend/src/modules/contratos/contratos.service.js';
import { graphCalendarService } from '../../../../backend/src/services/graphCalendarService.js';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';

const DENTRO = 'sistemas@cargar.com.co';
const TZ = 'America/Bogota';
const hoy = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};
const masDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const empresa = (await db.query('select id from companies order by created_at asc nulls last limit 1')).rows[0];
const usuario = (await db.query('select id, email from users where lower(email)=lower($1)', [DENTRO])).rows[0];
const actual = masDias(hoy(), 40);
const nueva = masDias(hoy(), 70);

const contratoId = await contratosRepository.crear({
  empresa_id: empresa.id, codigo: `TST-L1-${Date.now()}`, objeto: 'Verificación L1',
  fecha_inicio: hoy(), fecha_fin: null, periodicidad_ajuste_meses: 12,
  fecha_proximo_ajuste: actual, tarifa_vigente: 1000, moneda: 'COP',
  unidad_tarifa: 'MENSUAL', documento_url: null, observaciones: null, usuario_id: usuario.id,
}, null);
await contratosRepository.reemplazarResponsables(contratoId, [{ usuario_id: usuario.id, tipo: 'PRINCIPAL' }], null);

const evento = await graphCalendarService.crearEvento({
  alerta: { id: 'l1', fecha_programada: actual, usuario_id: usuario.id, usuario_email: DENTRO, recordatorio_minutos: 1440 },
  contrato: { id: contratoId, codigo: 'TST-L1', empresa_nombre: 'EMPRESA SINTÉTICA', fecha_proximo_ajuste: actual },
  tipoAlerta: 'DIA_AJUSTE',
});
const client = getGraphClient(await getGraphAccessToken());
await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).patch({ subject: `[PRUEBA] ${evento.subject}` });

await db.query(
  `INSERT INTO contrato_alertas (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada, estado, graph_event_id)
   VALUES ($1,$2,'DIA_AJUSTE','CALENDARIO',$3,$2,'ENVIADA',$4)`,
  [contratoId, actual, usuario.id, evento.id]
);

const req = { userId: usuario.id, user: { id: usuario.id, full_name: 'Verificación L1' }, originalUrl: '/test/l1', method: 'PUT', ip: '127.0.0.1', get: () => 'script' };
const resultado = await contratosService.actualizar(contratoId, { fecha_proximo_ajuste: nueva }, req);

const leido = await client
  .api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`)
  .header('Prefer', `outlook.timezone="${TZ}"`)
  .get();
const alerta = (await db.query('select to_char(ciclo_ajuste,\'YYYY-MM-DD\') ciclo, to_char(fecha_programada,\'YYYY-MM-DD\') prog, estado from contrato_alertas where contrato_id=$1', [contratoId])).rows[0];

const okEvento = String(leido.start?.dateTime).startsWith(nueva);
const okAlerta = alerta.ciclo === nueva && alerta.prog === nueva && alerta.estado === 'ENVIADA';
console.log('Evento start:', leido.start?.dateTime, '| esperado:', nueva, okEvento ? 'OK' : 'FALLA');
console.log('Alerta:', JSON.stringify(alerta), okAlerta ? 'OK' : 'FALLA');
console.log('eventos_reprogramados:', resultado.eventos_reprogramados);

// Limpieza
await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(evento.id)}`).delete().catch(() => {});
await db.query('delete from contratos where id=$1', [contratoId]);
console.log('Limpieza: evento y contrato eliminados.');
process.exit(okEvento && okAlerta && resultado.eventos_reprogramados === 1 ? 0 : 1);
