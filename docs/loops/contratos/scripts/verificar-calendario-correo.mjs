/**
 * Verificación L5: por cada contrato por vencer, el correo T-30 y los eventos
 * de calendario (T-30 y DIA_AJUSTE) se registran en la misma corrida del job,
 * con graph_event_id persistido y el evento existente en el buzón del
 * responsable.
 *
 * Buzón de pruebas: sistemas@cargar.com.co (lista blanca de F2).
 * Solo escribe en la BD local; los eventos y el contrato se eliminan al final.
 */
import 'dotenv/config';
import { db } from '../../../../backend/src/config/database.js';
import { contratosRepository } from '../../../../backend/src/modules/contratos/contratos.repository.js';
import { ejecutarJobContratosAlertas } from '../../../../backend/src/jobs/contratosAlertas.job.js';
import { graphCalendarService } from '../../../../backend/src/services/graphCalendarService.js';

const BUZON = 'sistemas@cargar.com.co';
const resultados = [];
const log = (id, ok, detalle) => {
  resultados.push({ id, ok, detalle });
  console.log(`${ok ? 'OK ' : 'FALLA '} ${id} | ${detalle}`);
};

const hoyBogota = () => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const g = (t) => partes.find((p) => p.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};
const masDias = (fecha, n) => {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const hoy = hoyBogota();
const ciclo = masDias(hoy, 30);
const marca = Date.now();
let contratoId = null;
let configOriginal = null;
let estadoOriginal = null;
const responsablesDesactivados = [];
const eventosCreados = [];

try {
  const usuario = (await db.query('SELECT id, email FROM users WHERE lower(email)=lower($1)', [BUZON])).rows[0];
  if (!usuario) throw new Error(`No existe el usuario de pruebas ${BUZON}`);

  const empresa = (await db.query('SELECT id FROM companies ORDER BY created_at ASC NULLS LAST LIMIT 1')).rows[0];
  if (!empresa) throw new Error('No hay empresa para el contrato sintético');

  // Aislar: sin roles globales y sin responsables de otros contratos, para que
  // el job no envíe correos a buzones reales.
  configOriginal = (await db.query('SELECT roles_destinatarios, roles_escalamiento FROM contratos_config WHERE id=1')).rows[0];
  await db.query("UPDATE contratos_config SET roles_destinatarios='{}', roles_escalamiento='{}' WHERE id=1");

  const otros = (await db.query(
    'SELECT contrato_id, usuario_id FROM contrato_responsables WHERE activo = TRUE'
  )).rows;
  if (otros.length) {
    await db.query('UPDATE contrato_responsables SET activo = FALSE WHERE contrato_id <> $1 OR contrato_id IS NULL', [
      '00000000-0000-0000-0000-000000000000',
    ]);
    // El UPDATE anterior desactiva todos; se registran para restaurarlos.
    for (const r of otros) responsablesDesactivados.push(r);
  }

  const contratoReal = (await db.query('SELECT id, estado FROM contratos LIMIT 1')).rows[0];
  if (contratoReal) estadoOriginal = contratoReal;

  contratoId = await contratosRepository.crear(
    {
      empresa_id: empresa.id,
      codigo: `TST-L5-CAL-${marca}`,
      objeto: 'Verificación de calendario y correo',
      fecha_inicio: hoy,
      fecha_fin: null,
      periodicidad_ajuste_meses: 12,
      fecha_proximo_ajuste: ciclo,
      tarifa_vigente: 1000000,
      moneda: 'COP',
      unidad_tarifa: 'MENSUAL',
      documento_url: null,
      observaciones: 'Verificación L5',
      usuario_id: usuario.id,
    },
    null
  );
  await contratosRepository.reemplazarResponsables(
    contratoId,
    [{ usuario_id: usuario.id, tipo: 'PRINCIPAL' }],
    null
  );

  const job = await ejecutarJobContratosAlertas({ dryRun: false });
  console.log('JOB_RESULT ' + JSON.stringify(job));

  const alertas = (await db.query(
    `SELECT id, tipo_alerta, canal, estado, graph_event_id, usuario_id, fecha_programada
     FROM contrato_alertas WHERE contrato_id = $1 ORDER BY canal, tipo_alerta`,
    [contratoId]
  )).rows;

  const correos = alertas.filter((a) => a.canal === 'EMAIL');
  const calendario = alertas.filter((a) => a.canal === 'CALENDARIO');

  log(
    'CORREO_T30',
    correos.length === 1 && correos[0].tipo_alerta === 'T-30' && correos[0].estado === 'ENVIADA',
    `emails=${JSON.stringify(correos.map((a) => `${a.tipo_alerta}/${a.estado}`))}`
  );

  const tiposCal = calendario.map((a) => a.tipo_alerta).sort();
  log(
    'CALENDARIO_REGISTRADO',
    calendario.length === 2 &&
      tiposCal.join(',') === 'DIA_AJUSTE,T-30' &&
      calendario.every((a) => a.estado === 'ENVIADA' && a.graph_event_id),
    `eventos=${JSON.stringify(calendario.map((a) => `${a.tipo_alerta}/${a.estado}/${a.graph_event_id ? 'graph_id' : 'sin_graph_id'}`))}`
  );

  // Confirmar en Graph que cada graph_event_id existe en el buzón del responsable.
  for (const alerta of calendario) {
    const esperado = alerta.tipo_alerta === 'T-30' ? hoy : ciclo;
    const evento = await graphCalendarService.obtenerEvento?.(alerta.graph_event_id, BUZON);
    // Fallback si el servicio no expone obtenerEvento: consulta directa.
    let ev = evento;
    if (!ev) {
      const { getGraphAccessToken, getGraphClient } = await import(
        '../../../../backend/src/services/email/graphMailClient.js'
      );
      const client = getGraphClient(await getGraphAccessToken());
      ev = await client
        .api(`/users/${encodeURIComponent(BUZON)}/events/${encodeURIComponent(alerta.graph_event_id)}`)
        .get();
    }
    const fecha = String(ev.start?.dateTime || '').slice(0, 10);
    const coincide = fecha === esperado && String(ev.subject).includes(`TST-L5-CAL-${marca}`);
    log(
      `GRAPH_${alerta.tipo_alerta}`,
      coincide,
      `subject="${ev.subject}" start=${fecha} esperado=${esperado} allDay=${ev.isAllDay}`
    );
    eventosCreados.push(alerta.graph_event_id);
  }
} catch (error) {
  log('EJECUCION', false, `${error.code || ''} ${error.message}`);
} finally {
  // Limpieza: eventos, contrato y estado de la BD local.
  let borrados = 0;
  for (const id of eventosCreados) {
    try {
      if (await graphCalendarService.eliminarEvento(id, BUZON)) borrados += 1;
    } catch (error) {
      console.log(`  (evento ${id} no borrado: ${error.statusCode} ${error.code})`);
    }
  }
  if (contratoId) {
    await db.query('DELETE FROM contratos WHERE id = $1', [contratoId]);
  }
  if (responsablesDesactivados.length) {
    await db.query(
      'UPDATE contrato_responsables SET activo = TRUE WHERE contrato_id = ANY($1::uuid[])',
      [[...new Set(responsablesDesactivados.map((r) => r.contrato_id))]]
    );
  }
  if (configOriginal) {
    await db.query(
      'UPDATE contratos_config SET roles_destinatarios=$1, roles_escalamiento=$2 WHERE id=1',
      [configOriginal.roles_destinatarios, configOriginal.roles_escalamiento]
    );
  }
  if (estadoOriginal && contratoId) {
    await db.query('UPDATE contratos SET estado = $2 WHERE id = $1', [
      estadoOriginal.id,
      estadoOriginal.estado,
    ]);
  }
  console.log(
    `LIMPIEZA eventos_borrados=${borrados}/${eventosCreados.length} contrato_eliminado=${Boolean(contratoId)} responsables_restaurados=${responsablesDesactivados.length}`
  );
  const fallas = resultados.filter((r) => !r.ok).length;
  console.log(`RESUMEN ${resultados.length - fallas}/${resultados.length} OK`);
  await db.end();
  process.exit(fallas ? 1 : 0);
}
