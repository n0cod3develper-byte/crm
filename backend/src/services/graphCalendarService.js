import { getGraphAccessToken, getGraphClient } from './email/graphMailClient.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

function sumarDias(fecha, dias) {
  const base = new Date(`${fecha}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + dias);
  return base.toISOString().slice(0, 10);
}

function escapeHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function construirEvento({ alerta, contrato, tipoAlerta }) {
  const esDiaAjuste = tipoAlerta === 'DIA_AJUSTE';
  const fecha = alerta.fecha_programada;
  const titulo = esDiaAjuste
    ? `Ajuste de tarifa hoy: ${contrato.codigo}`
    : `Ajuste de tarifa próximo: ${contrato.codigo}`;

  return {
    subject: `${titulo} - ${contrato.empresa_nombre}`,
    body: {
      contentType: 'HTML',
      content: `
        <p>Contrato <strong>${escapeHtml(contrato.codigo)}</strong> de
        <strong>${escapeHtml(contrato.empresa_nombre)}</strong>.</p>
        <p>Fecha del ciclo de ajuste: <strong>${escapeHtml(contrato.fecha_proximo_ajuste)}</strong>.</p>
        <p>${esDiaAjuste
          ? 'Hoy corresponde aplicar el ajuste anual de tarifa.'
          : 'Quedan 30 días o menos para el ajuste anual de tarifa.'}</p>
        <p>Ingrese al CRM para revisar el contrato y registrar el ajuste.</p>
      `,
    },
    start: {
      dateTime: `${fecha}T00:00:00`,
      timeZone: env.CONTRATOS_GRAPH_TIMEZONE,
    },
    end: {
      dateTime: `${sumarDias(fecha, 1)}T00:00:00`,
      timeZone: env.CONTRATOS_GRAPH_TIMEZONE,
    },
    isAllDay: true,
    categories: ['Contratos', 'Ajuste de tarifa'],
    transactionId: `contrato-${contrato.id}-${contrato.fecha_proximo_ajuste}-${tipoAlerta}-${alerta.usuario_id}`,
    ...(Number(alerta.recordatorio_minutos) > 0 && {
      reminderMinutesBeforeStart: Number(alerta.recordatorio_minutos),
    }),
  };
}

function validarConfiguracion() {
  if (!env.GRAPH_SENDER_MAILBOX) {
    throw new Error('GRAPH_SENDER_MAILBOX no está configurado');
  }
}

async function clienteGraph() {
  validarConfiguracion();
  const token = await getGraphAccessToken();
  return getGraphClient(token);
}

export const graphCalendarService = {
  disponible() {
    return Boolean(
      env.GRAPH_SENDER_MAILBOX &&
        env.GRAPH_TENANT_ID &&
        env.GRAPH_CLIENT_ID &&
        env.GRAPH_CLIENT_SECRET
    );
  },

  async crearEvento({ alerta, contrato, tipoAlerta }) {
    const client = await clienteGraph();
    const evento = construirEvento({ alerta, contrato, tipoAlerta });
    const buzon = alerta.usuario_email || env.GRAPH_SENDER_MAILBOX;
    const creado = await client
      .api(`/users/${encodeURIComponent(buzon)}/events`)
      .post(evento);
    logger.info('[Contratos] Evento de calendario creado', {
      id: creado.id,
      contrato: contrato.codigo,
      tipoAlerta,
    });
    return creado;
  },

  async actualizarEvento(eventId, { fecha, buzon = env.GRAPH_SENDER_MAILBOX } = {}) {
    if (!eventId || !fecha) return false;
    const client = await clienteGraph();
    await client
      .api(
        `/users/${encodeURIComponent(buzon)}/events/${encodeURIComponent(eventId)}`
      )
      .patch({
        start: {
          dateTime: `${fecha}T00:00:00`,
          timeZone: env.CONTRATOS_GRAPH_TIMEZONE,
        },
        end: {
          dateTime: `${sumarDias(fecha, 1)}T00:00:00`,
          timeZone: env.CONTRATOS_GRAPH_TIMEZONE,
        },
      });
    logger.info('[Contratos] Evento de calendario actualizado', { id: eventId, fecha });
    return true;
  },

  async eliminarEvento(eventId, buzon = env.GRAPH_SENDER_MAILBOX) {
    if (!eventId) return false;
    const client = await clienteGraph();
    try {
      await client
        .api(
          `/users/${encodeURIComponent(buzon)}/events/${encodeURIComponent(eventId)}`
        )
        .delete();
      return true;
    } catch (error) {
      if (error.statusCode === 404) return true;
      throw error;
    }
  },
};
