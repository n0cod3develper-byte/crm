import cron from 'node-cron';
import { db } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { graphCalendarService } from '../services/graphCalendarService.js';
import { contratosAlertasService } from '../modules/contratos/contratos.alertas.service.js';
import { ALERT_LOCK_KEY } from '../modules/contratos/contratos.constants.js';

let jobHandle = null;

export async function ejecutarJobContratosAlertas({ dryRun } = {}) {
  const esDryRun = dryRun ?? env.CONTRATOS_ALERTAS_DRY_RUN;
  const client = await db.connect();
  let bloqueo = false;

  try {
    const resultadoLock = await client.query(
      'SELECT pg_try_advisory_lock($1) AS bloqueado',
      [ALERT_LOCK_KEY]
    );
    bloqueo = resultadoLock.rows[0].bloqueado;
    if (!bloqueo) {
      logger.info('[Contratos] Job omitido: otra ejecución está en curso');
      return { omitido: true, motivo: 'lock_no_disponible' };
    }

    logger.info('[Contratos] Iniciando job de alertas', { dryRun: esDryRun });

    const generacion = await contratosAlertasService.generarAlertas({ dryRun: esDryRun });
    const envio = await contratosAlertasService.enviarPendientes({ dryRun: esDryRun });

    let calendario = { omitido: true, motivo: 'graph_no_configurado' };
    let eliminados = { omitido: true, motivo: 'graph_no_configurado' };
    if (graphCalendarService.disponible()) {
      calendario = await contratosAlertasService.sincronizarCalendario({ dryRun: esDryRun });
      eliminados = await contratosAlertasService.eliminarEventosCancelados({ dryRun: esDryRun });
    } else {
      logger.warn('[Contratos] Graph no está configurado; se omite sincronización de calendario');
    }

    const resumen = { dryRun: esDryRun, generacion, envio, calendario, eliminados };
    logger.info('[Contratos] Job finalizado', resumen);
    return resumen;
  } catch (error) {
    logger.error('[Contratos] Error ejecutando job de alertas', {
      error: error.message,
      stack: error.stack,
    });
    throw error;
  } finally {
    if (bloqueo) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [ALERT_LOCK_KEY]);
      } catch (error) {
        logger.warn('[Contratos] No se pudo liberar el advisory lock', {
          error: error.message,
        });
      }
    }
    client.release();
  }
}

export function iniciarJobContratosAlertas() {
  if (jobHandle) return jobHandle;

  jobHandle = cron.schedule(
    '0 7 * * *',
    async () => {
      logger.info('[Contratos] Ejecución programada iniciada');
      try {
        await ejecutarJobContratosAlertas();
      } catch {
        // El error ya quedó registrado en el job.
      }
    },
    { timezone: 'America/Bogota' }
  );

  logger.info('[Contratos] Job programado (07:00 America/Bogota)');
  return jobHandle;
}

export function detenerJobContratosAlertas() {
  if (jobHandle) {
    jobHandle.stop();
    logger.info('[Contratos] Job detenido');
    jobHandle = null;
  }
}
