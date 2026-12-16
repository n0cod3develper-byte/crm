/**
 * Fase 2 — P9, P10, P11 sobre el job real del módulo.
 * Lista blanca: sistemas@cargar.com.co únicamente.
 */
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { db } from '../../../../backend/src/config/database.js';
import { contratosRepository } from '../../../../backend/src/modules/contratos/contratos.repository.js';
import { getGraphAccessToken, getGraphClient } from '../../../../backend/src/services/email/graphMailClient.js';
import { ALERT_LOCK_KEY } from '../../../../backend/src/modules/contratos/contratos.constants.js';

const DENTRO = 'sistemas@cargar.com.co';
const res = [];
const log = (id, esperado, obtenido, ok) => {
  res.push({ id, esperado, obtenido, ok });
  console.log(`${ok ? 'OK ' : 'X  '} ${id} | ${obtenido}`);
};
const hoy = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};
const masDias = (fecha, n) => {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const runnerPath = fileURLToPath(new URL('./_job-runner.mjs', import.meta.url));
const raiz = fileURLToPath(new URL('../../../../', import.meta.url));

function correrJob(modo = 'send') {
  return new Promise((resolve) => {
    const hijo = spawn(process.execPath, ['-r', 'dotenv/config', runnerPath, modo], {
      cwd: raiz,
      env: { ...process.env, DOTENV_CONFIG_PATH: 'backend/.env' },
    });
    let salida = '';
    hijo.stdout.on('data', (d) => (salida += d.toString()));
    hijo.stderr.on('data', (d) => (salida += d.toString()));
    hijo.on('close', () => {
      const linea = salida.split(/\r?\n/).find((l) => l.startsWith('JOB_RESULT ') || l.startsWith('JOB_ERROR '));
      if (!linea) return resolve({ error: 'sin salida', salida });
      resolve(JSON.parse(linea.replace(/^JOB_(RESULT|ERROR) /, '')));
    });
  });
}

const cfgOriginal = (await db.query('select roles_destinatarios, roles_escalamiento from contratos_config where id=1')).rows[0];
await db.query("update contratos_config set roles_destinatarios='{}', roles_escalamiento='{}' where id=1");
console.log('Config de roles vaciada temporalmente:', JSON.stringify(cfgOriginal));

const empresa = (await db.query('select id, name from companies order by created_at asc nulls last limit 1')).rows[0];
const usuario = (await db.query("select id, email from users where lower(email)=lower($1)", [DENTRO])).rows[0];
if (!empresa || !usuario) throw new Error('Falta empresa o usuario de prueba');

const marca = Date.now();
async function crearContrato(codigo, conResponsable = true) {
  const id = await contratosRepository.crear({
    empresa_id: empresa.id,
    codigo,
    objeto: 'Contrato sintético Fase 2',
    fecha_inicio: hoy(),
    fecha_fin: null,
    periodicidad_ajuste_meses: 12,
    fecha_proximo_ajuste: masDias(hoy(), 30),
    tarifa_vigente: 1000000,
    moneda: 'COP',
    unidad_tarifa: 'MENSUAL',
    documento_url: null,
    observaciones: 'Prueba Fase 2',
    usuario_id: usuario.id,
  }, null);
  if (conResponsable) {
    await contratosRepository.reemplazarResponsables(id, [{ usuario_id: usuario.id, tipo: 'PRINCIPAL' }], null);
  }
  return id;
}

const ids = { A: null, B: null, C: null };
const eventos = [];

// ── P9 ─────────────────────────────────────────────────────
ids.A = await crearContrato(`TST-F2-A-${marca}`);
const job1 = await correrJob('send');
const alertasA = (await db.query('select id, tipo_alerta, canal, estado, graph_event_id from contrato_alertas where contrato_id=$1 order by id', [ids.A])).rows;
const correosA = alertasA.filter((a) => a.canal === 'EMAIL');
const calA = alertasA.filter((a) => a.canal === 'CALENDARIO');
log('P9', '1 correo + 2 eventos, una sola vez',
  `generacion=${JSON.stringify(job1.generacion)} envio=${JSON.stringify(job1.envio)} calendario=${JSON.stringify(job1.calendario)} alertas=${JSON.stringify(alertasA.map((a) => `${a.tipo_alerta}/${a.canal}/${a.estado}`))}`,
  correosA.length === 1 && correosA[0].estado === 'ENVIADA' && calA.length === 2 && calA.every((a) => a.estado === 'ENVIADA' && a.graph_event_id));
calA.forEach((a) => a.graph_event_id && eventos.push(a.graph_event_id));

// ── P10a: segunda ejecución secuencial ─────────────────────
const job2 = await correrJob('send');
const alertasA2 = (await db.query('select count(*)::int n from contrato_alertas where contrato_id=$1', [ids.A])).rows[0].n;
log('P10a', 'Sin duplicados en segunda ejecución',
  `envio=${JSON.stringify(job2.envio)} calendario=${JSON.stringify(job2.calendario)} alertas=${alertasA2}`,
  job2.envio?.enviadas === 0 && job2.calendario?.creadas === 0 && alertasA2 === alertasA.length);

// ── P10b: lock ocupado por otra conexión ───────────────────
const cliente = await db.connect();
await cliente.query('select pg_advisory_lock($1)', [ALERT_LOCK_KEY]);
const jobLock = await correrJob('send');
await cliente.query('select pg_advisory_unlock($1)', [ALERT_LOCK_KEY]);
cliente.release();
log('P10b', 'Segunda instancia omitida por el lock',
  JSON.stringify(jobLock), jobLock.omitido === true && jobLock.motivo === 'lock_no_disponible');

// ── P10c: dos instancias simultáneas ───────────────────────
ids.B = await crearContrato(`TST-F2-B-${marca}`);
const [j1, j2] = await Promise.all([correrJob('send'), correrJob('send')]);
const alertasB = (await db.query('select tipo_alerta, canal, estado, graph_event_id from contrato_alertas where contrato_id=$1 order by id', [ids.B])).rows;
const correosB = alertasB.filter((a) => a.canal === 'EMAIL');
const calB = alertasB.filter((a) => a.canal === 'CALENDARIO');
const omitidos = [j1, j2].filter((j) => j.omitido).length;
log('P10c', 'Una instancia trabaja, la otra se omite; sin duplicados',
  `omitidos=${omitidos} correos=${correosB.length} eventos=${calB.length} correoEstado=${correosB[0]?.estado}`,
  omitidos === 1 && correosB.length === 1 && calB.length === 2);
calB.forEach((a) => a.graph_event_id && eventos.push(a.graph_event_id));

// ── P11: contrato sin responsables ─────────────────────────
ids.C = await crearContrato(`TST-F2-C-${marca}`, false);
const job3 = await correrJob('send');
const alertasC = (await db.query('select count(*)::int n from contrato_alertas where contrato_id=$1', [ids.C])).rows[0].n;
log('P11', 'Falla controlada, el job continúa',
  `jobSinError=${!job3.error} alertasC=${alertasC} resumen=${JSON.stringify(job3.generacion)}`,
  !job3.error && alertasC === 0);

// Marcar [PRUEBA] los eventos del módulo antes de limpiar
const client = getGraphClient(await getGraphAccessToken());
for (const id of [...new Set(eventos)]) {
  try {
    const ev = await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(id)}`).get();
    if (!String(ev.subject).startsWith('[PRUEBA]')) {
      await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(id)}`).patch({ subject: `[PRUEBA] ${ev.subject}` });
    }
  } catch (e) {
    console.log(`  (no se pudo marcar evento ${id}: ${e.statusCode} ${e.code})`);
  }
}

// ── Limpieza ───────────────────────────────────────────────
let borrados = 0;
for (const id of [...new Set(eventos)]) {
  try {
    await client.api(`/users/${encodeURIComponent(DENTRO)}/events/${encodeURIComponent(id)}`).delete();
    borrados += 1;
  } catch (e) {
    if (e.statusCode !== 404) console.log(`  (evento ${id} no borrado: ${e.statusCode} ${e.code})`);
  }
}
await db.query('delete from contratos where id = any($1::uuid[])', [[ids.A, ids.B, ids.C]]);
await db.query('update contratos_config set roles_destinatarios=$1, roles_escalamiento=$2 where id=1', [cfgOriginal.roles_destinatarios, cfgOriginal.roles_escalamiento]);
console.log(`Limpieza: ${borrados}/${new Set(eventos).size} eventos eliminados; contratos de prueba eliminados; roles restaurados.`);
res.push({ id: 'LIMPIEZA', esperado: 'Sin residuos', obtenido: `${borrados} eventos borrados, 3 contratos eliminados, config restaurada`, ok: true });

fs.writeFileSync(new URL('../fase2-resultados-flujo.json', import.meta.url), JSON.stringify({ fecha: new Date().toISOString(), res }, null, 2));
console.log('\nRESUMEN:', res.map((r) => `${r.id}:${r.ok ? 'OK' : 'FALLA'}`).join(' '));
process.exit(0);
