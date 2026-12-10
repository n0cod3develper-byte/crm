/**
 * Verificación: el correo y los eventos de calendario llegan a cada buzón
 * destinatario de la alerta, incluidos los usuarios de los roles seleccionados
 * en la configuración (no solo los responsables del contrato).
 *
 * Escenario:
 * - Contrato sintético a 30 días con responsables sistemas@ y gerencia@.
 * - `roles_destinatarios = ['contabilidad']` (buzón dhenao@), temporalmente.
 * - Se aísla el contrato real (CT-0982) para no enviarle correos.
 * - Job real (correo + Graph), con limpieza de eventos, contrato y configuración.
 */
import 'dotenv/config';
import { db } from '../../../../backend/src/config/database.js';
import { contratosRepository } from '../../../../backend/src/modules/contratos/contratos.repository.js';
import { ejecutarJobContratosAlertas } from '../../../../backend/src/jobs/contratosAlertas.job.js';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';

const RESPONSABLES = ['sistemas@cargar.com.co', 'gerencia@cargar.com.co'];
const ROL_DESTINATARIO = 'contabilidad';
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
const codigo = `TST-BUZONES-${marca}`;
let contratoId = null;
let configOriginal = null;
let contratoReal = null;
let client = null;
const eventosCreados = [];

try {
  const usuarios = (
    await db.query('SELECT id, email FROM users WHERE email = ANY($1::text[])', [
      RESPONSABLES,
    ])
  ).rows;
  const porEmail = new Map(usuarios.map((u) => [u.email, u]));
  for (const email of RESPONSABLES) {
    if (!porEmail.has(email)) throw new Error(`No existe el usuario ${email}`);
  }

  const usuariosRol = (
    await db.query(
      `SELECT u.id, u.email
       FROM users u
       JOIN roles r ON r.id = u.rol_id
       WHERE r.slug = $1 AND COALESCE(u.is_active, TRUE) = TRUE AND u.email IS NOT NULL`,
      [ROL_DESTINATARIO]
    )
  ).rows;
  if (!usuariosRol.length) throw new Error(`El rol ${ROL_DESTINATARIO} no tiene usuarios con correo`);

  const empresa = (
    await db.query('SELECT id FROM companies ORDER BY created_at ASC NULLS LAST LIMIT 1')
  ).rows[0];
  if (!empresa) throw new Error('No hay empresa para el contrato sintético');

  configOriginal = (
    await db.query('SELECT roles_destinatarios, roles_escalamiento FROM contratos_config WHERE id=1')
  ).rows[0];
  await db.query(
    `UPDATE contratos_config SET roles_destinatarios = ARRAY[$1]::text[], roles_escalamiento = '{}' WHERE id=1`,
    [ROL_DESTINATARIO]
  );

  // Aislar el contrato real para que el job no le envíe correos ni lo marque.
  const real = (
    await db.query(`SELECT id, estado FROM contratos WHERE codigo = 'CT-0982' LIMIT 1`)
  ).rows[0];
  if (real) {
    contratoReal = real;
    await db.query(`UPDATE contratos SET estado = 'TERMINADO' WHERE id = $1`, [real.id]);
    await db.query(
      `UPDATE contrato_responsables SET activo = FALSE WHERE contrato_id = $1`,
      [real.id]
    );
  }

  contratoId = await contratosRepository.crear(
    {
      empresa_id: empresa.id,
      codigo,
      objeto: 'Verificación de eventos por buzón',
      fecha_inicio: hoy,
      fecha_fin: null,
      periodicidad_ajuste_meses: 12,
      fecha_proximo_ajuste: ciclo,
      tarifa_vigente: 1000000,
      moneda: 'COP',
      unidad_tarifa: 'MENSUAL',
      documento_url: null,
      observaciones: 'Verificación de destinatarios de calendario',
      usuario_id: porEmail.get(RESPONSABLES[0]).id,
    },
    null
  );
  await contratosRepository.reemplazarResponsables(
    contratoId,
    RESPONSABLES.map((email, indice) => ({
      usuario_id: porEmail.get(email).id,
      tipo: indice === 0 ? 'PRINCIPAL' : 'COPIA',
    })),
    null
  );

  const job = await ejecutarJobContratosAlertas({ dryRun: false });
  console.log('JOB_RESULT ' + JSON.stringify(job));

  const alertas = (
    await db.query(
      `SELECT a.id, a.tipo_alerta, a.canal, a.estado, a.graph_event_id,
              a.destinatarios_email, a.usuario_id, u.email AS usuario_email,
              to_char(a.fecha_programada, 'YYYY-MM-DD') AS fecha_programada
       FROM contrato_alertas a
       LEFT JOIN users u ON u.id = a.usuario_id
       WHERE a.contrato_id = $1
       ORDER BY a.canal, a.tipo_alerta, u.email`,
      [contratoId]
    )
  ).rows;

  const correo = alertas.find((a) => a.canal === 'EMAIL');
  const esperadosEmail = [...RESPONSABLES, ...usuariosRol.map((u) => u.email)];
  log(
    'CORREO_A_TODOS',
    Boolean(
      correo &&
        correo.estado === 'ENVIADA' &&
        esperadosEmail.every((email) => correo.destinatarios_email.includes(email))
    ),
    `estado=${correo?.estado} destinatarios=${JSON.stringify(correo?.destinatarios_email)} esperados=${JSON.stringify(esperadosEmail)}`
  );

  const calendario = alertas.filter((a) => a.canal === 'CALENDARIO');
  const usuariosEsperados = [...new Set([...RESPONSABLES, ...usuariosRol.map((u) => u.email)])];
  const claves = new Set(calendario.map((a) => `${a.usuario_email}|${a.tipo_alerta}`));
  const faltantes = usuariosEsperados.flatMap((email) =>
    ['T-30', 'DIA_AJUSTE'].filter((tipo) => !claves.has(`${email}|${tipo}`))
  );
  log(
    'CALENDARIO_POR_BUZON',
    faltantes.length === 0 &&
      calendario.length === usuariosEsperados.length * 2 &&
      calendario.every((a) => a.estado === 'ENVIADA' && a.graph_event_id),
    `filas=${calendario.length} esperadas=${usuariosEsperados.length * 2} faltantes=${JSON.stringify(faltantes)} estados=${JSON.stringify(calendario.map((a) => `${a.usuario_email}/${a.tipo_alerta}/${a.estado}`))}`
  );

  client = getGraphClient(await getGraphAccessToken());
  for (const alerta of calendario) {
    const esperado = alerta.tipo_alerta === 'T-30' ? hoy : ciclo;
    let ev = null;
    try {
      ev = await client
        .api(
          `/users/${encodeURIComponent(alerta.usuario_email)}/events/${encodeURIComponent(alerta.graph_event_id)}`
        )
        .get();
      eventosCreados.push({ id: alerta.graph_event_id, email: alerta.usuario_email });
    } catch (error) {
      log(
        `GRAPH_${alerta.tipo_alerta}_${alerta.usuario_email}`,
        false,
        `${error.statusCode} ${error.code}: ${String(error.message).slice(0, 120)}`
      );
      continue;
    }
    const fecha = String(ev.start?.dateTime || '').slice(0, 10);
    log(
      `GRAPH_${alerta.tipo_alerta}_${alerta.usuario_email}`,
      fecha === esperado && String(ev.subject).includes(codigo),
      `subject="${ev.subject}" start=${fecha} esperado=${esperado} allDay=${ev.isAllDay}`
    );
  }
} catch (error) {
  log('EJECUCION', false, `${error.code || ''} ${error.message}`);
} finally {
  let borrados = 0;
  for (const evento of eventosCreados) {
    try {
      await client
        .api(
          `/users/${encodeURIComponent(evento.email)}/events/${encodeURIComponent(evento.id)}`
        )
        .delete();
      borrados += 1;
    } catch (error) {
      console.log(
        `  (evento ${evento.id} de ${evento.email} no borrado: ${error.statusCode} ${error.code})`
      );
    }
  }
  if (contratoId) await db.query('DELETE FROM contratos WHERE id = $1', [contratoId]);
  if (configOriginal) {
    await db.query(
      'UPDATE contratos_config SET roles_destinatarios=$1, roles_escalamiento=$2 WHERE id=1',
      [configOriginal.roles_destinatarios, configOriginal.roles_escalamiento]
    );
  }
  if (contratoReal) {
    await db.query('UPDATE contratos SET estado = $2 WHERE id = $1', [
      contratoReal.id,
      contratoReal.estado,
    ]);
    await db.query(
      `UPDATE contrato_responsables SET activo = TRUE WHERE contrato_id = $1`,
      [contratoReal.id]
    );
  }
  console.log(
    `LIMPIEZA eventos_borrados=${borrados}/${eventosCreados.length} contrato_eliminado=${Boolean(contratoId)} config_restaurada=${Boolean(configOriginal)}`
  );
  const fallas = resultados.filter((r) => !r.ok).length;
  console.log(`RESUMEN ${resultados.length - fallas}/${resultados.length} OK`);
  await db.end();
  process.exit(fallas ? 1 : 0);
}
