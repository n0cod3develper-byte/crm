import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Handlebars from 'handlebars';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { sendMailWithRetry } from '../../services/email/emailService.js';
import { graphCalendarService } from '../../services/graphCalendarService.js';
import { AuditLogRepository } from '../admin/auditLog.repository.js';
import { AppError } from '../../utils/errors.js';
import { contratosRepository } from './contratos.repository.js';
import { diasDesdeTipo, tipoParaDiferencia } from './contratos.constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let plantilla = null;
try {
  const ruta = path.join(__dirname, '..', '..', 'templates', 'contrato_alerta.hbs');
  plantilla = Handlebars.compile(fs.readFileSync(ruta, 'utf-8'));
} catch (error) {
  logger.error('[Contratos] No se pudo cargar la plantilla de alertas', {
    error: error.message,
  });
}

const ETIQUETAS = {
  'T-60': 'Ajuste de tarifa en 60 días',
  'T-30': 'Ajuste de tarifa en 30 días',
  'T-15': 'Ajuste de tarifa en 15 días',
  'T-7': 'Ajuste de tarifa en 7 días',
  VENCIDO: 'Ajuste de tarifa vencido',
  DIA_AJUSTE: 'Ajuste de tarifa hoy',
};

export function hoyBogota() {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const obtener = (tipo) => partes.find((parte) => parte.type === tipo)?.value;
  return `${obtener('year')}-${obtener('month')}-${obtener('day')}`;
}

function sumarDias(fecha, dias) {
  const base = new Date(`${fecha}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + dias);
  return base.toISOString().slice(0, 10);
}

function diferenciaDias(fecha) {
  const hoy = new Date(`${hoyBogota()}T00:00:00Z`);
  const objetivo = new Date(`${fecha}T00:00:00Z`);
  return Math.round((objetivo.getTime() - hoy.getTime()) / 86400000);
}

function fechaISO(valor) {
  if (!valor) return null;
  if (typeof valor === 'string') return valor.slice(0, 10);
  if (valor instanceof Date) {
    const anio = valor.getFullYear();
    const mes = String(valor.getMonth() + 1).padStart(2, '0');
    const dia = String(valor.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }
  return String(valor).slice(0, 10);
}

function formatearTarifa(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return '0,00';
  return new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numero);
}

function enmascararEmail(email) {
  if (!email || !email.includes('@')) return 'sin-correo';
  const [local, dominio] = email.split('@');
  return `${local.slice(0, 1)}***@${dominio}`;
}

export function normalizarErrorCalendario(error) {
  const statusCode = Number(error.statusCode || error.response?.status || 0);
  const noAutorizado =
    statusCode === 401 ||
    error.code === 'InvalidAuthenticationToken' ||
    error.code === 'Unauthorized';
  const accesoDenegado = statusCode === 403 || error.code === 'ErrorAccessDenied';
  const buzonInexistente = statusCode === 404 || error.code === 'ErrorInvalidUser';
  const codigo = String(
    statusCode || (noAutorizado ? 401 : accesoDenegado ? 403 : error.code) || 'GRAPH_ERROR'
  ).slice(0, 50);

  return {
    codigo,
    // Un buzón fuera de la política (403) sí puede habilitarse más adelante;
    // una dirección inexistente en el tenant (404) no se arregla reintentando.
    reintentable: !buzonInexistente,
    mensaje: noAutorizado
      ? 'Graph rechazó la autenticación (401). Verifique tenant, client id y secreto; la alerta se reintentará.'
      : accesoDenegado
        ? 'Calendario no habilitado para este buzón. Un administrador debe incluir el buzón en la política de acceso de Graph.'
        : buzonInexistente
          ? 'El buzón no existe en el tenant de Microsoft 365. Corrija el correo del destinatario; no se reintentará.'
          : String(error.message || 'Error creando evento de calendario').slice(0, 1000),
  };
}

async function destinatariosDeAlerta(contratoId, tipoAlerta, config) {
  const responsables = await contratosRepository.responsablesActivos(contratoId);
  const usuarios = [];

  responsables.forEach((responsable) => {
    if (responsable.usuario_id && responsable.email) {
      usuarios.push({
        id: responsable.usuario_id,
        email: responsable.email,
        nombre: responsable.nombre,
      });
    }
  });

  const diasEscalamiento = config.dias_escalamiento || [];
  const diaTipo = diasDesdeTipo(tipoAlerta);
  const escalar =
    tipoAlerta === 'VENCIDO' ||
    (diaTipo !== null && diasEscalamiento.includes(diaTipo));

  const roles = [
    ...(config.roles_destinatarios || []),
    ...(escalar ? config.roles_escalamiento || [] : []),
  ];
  const rolesUnicos = [...new Set(roles)];

  if (rolesUnicos.length) {
    const porRol = await contratosRepository.usuariosPorRoles(rolesUnicos);
    porRol.forEach((usuario) => {
      if (usuario.id && usuario.email) {
        usuarios.push({ id: usuario.id, email: usuario.email, nombre: usuario.full_name });
      }
    });
  }

  // Un usuario puede ser responsable y pertenecer a un rol seleccionado: el
  // evento de calendario se crea una sola vez por usuario y tipo de alerta.
  const unicos = [];
  const vistos = new Set();
  for (const usuario of usuarios) {
    if (vistos.has(usuario.id)) continue;
    vistos.add(usuario.id);
    unicos.push(usuario);
  }

  return {
    responsables,
    usuarios: unicos,
    emails: unicos.map((usuario) => usuario.email),
    escalar,
  };
}

/**
 * Deja los eventos de calendario del ciclo alineados con los buzones que
 * reciben las alertas del contrato: responsables activos + usuarios de los
 * roles configurados (`roles_destinatarios`). Crea los que faltan, reactiva
 * los cancelados que vuelven a ser necesarios y cancela los de usuarios que
 * dejaron de ser destinatarios.
 */
async function reconciliarCalendarioContrato(contrato, config, { dryRun = false } = {}) {
  const resumen = { creadas: 0, canceladas: 0, reactivadas: 0 };
  const ciclo = fechaISO(contrato.fecha_proximo_ajuste);
  if (!ciclo || diferenciaDias(ciclo) < 0) return resumen;

  const hoy = hoyBogota();
  const deseadas = new Map();
  const fechaTreinta = sumarDias(ciclo, -30);
  const tipos = [];
  if (fechaTreinta >= hoy) tipos.push(['T-30', fechaTreinta]);
  if (config.evento_dia_ajuste) tipos.push(['DIA_AJUSTE', ciclo]);

  for (const [tipo, fecha] of tipos) {
    // Cada evento usa los mismos destinatarios que el correo de su tipo: el
    // escalamiento de un día concreto no se traslada al resto de eventos.
    const { usuarios } = await destinatariosDeAlerta(contrato.id, tipo, config);
    for (const usuario of usuarios) {
      deseadas.set(`${usuario.id}|${tipo}`, {
        usuario_id: usuario.id,
        tipo,
        fecha,
      });
    }
  }

  const existentes = await contratosRepository.alertasCalendarioDelCiclo(contrato.id, ciclo);
  const vigentes = new Set();

  for (const alerta of existentes) {
    if (alerta.estado === 'CANCELADA') continue;
    const clave = `${alerta.usuario_id}|${alerta.tipo_alerta}`;
    if (deseadas.has(clave)) {
      vigentes.add(clave);
      continue;
    }
    if (!dryRun) await contratosRepository.cancelarAlerta(alerta.id);
    resumen.canceladas += 1;
  }

  for (const [clave, deseada] of deseadas) {
    if (vigentes.has(clave)) continue;
    const cancelada = existentes.find(
      (alerta) =>
        alerta.estado === 'CANCELADA' &&
        `${alerta.usuario_id}|${alerta.tipo_alerta}` === clave
    );

    if (dryRun) {
      if (cancelada) resumen.reactivadas += 1;
      else resumen.creadas += 1;
      continue;
    }

    if (cancelada) {
      // El índice único impide insertar otra fila: se revive la existente.
      // Si el evento ya se había borrado en Graph se limpia el id para
      // que el job lo vuelva a crear; si sigue existiendo queda ENVIADA.
      const eventoExiste = Boolean(cancelada.graph_event_id && !cancelada.evento_borrado_at);
      await contratosRepository.actualizarAlerta(cancelada.id, {
        estado: eventoExiste ? 'ENVIADA' : 'PENDIENTE',
        fecha_programada: deseada.fecha,
        ...(eventoExiste ? {} : { graph_event_id: null }),
        evento_borrado_at: null,
      });
      resumen.reactivadas += 1;
      continue;
    }

    const creada = await contratosRepository.registrarAlerta({
      contrato_id: contrato.id,
      ciclo_ajuste: ciclo,
      tipo_alerta: deseada.tipo,
      canal: 'CALENDARIO',
      usuario_id: deseada.usuario_id,
      fecha_programada: deseada.fecha,
    });
    if (creada) resumen.creadas += 1;
  }

  return resumen;
}

async function procesarEmail(alerta, { dryRun = false } = {}) {
  const contrato = await contratosRepository.obtenerPorId(alerta.contrato_id);
  if (!contrato) return { success: false, errorMessage: 'Contrato no encontrado' };

  const config = await contratosRepository.obtenerConfig();
  const { responsables, escalar } = await destinatariosDeAlerta(
    contrato.id,
    alerta.tipo_alerta,
    config
  );

  const destinatarios = (alerta.destinatarios_email || []).filter(Boolean);
  const respuestaResponsable =
    responsables.find((r) => r.tipo === 'PRINCIPAL' && r.email)?.email ||
    responsables.find((r) => r.email)?.email ||
    null;

  if (!destinatarios.length) {
    if (dryRun) {
      logger.warn('[Contratos] DRY RUN: alerta sin destinatarios, no se marca ERROR', {
        alertaId: alerta.id,
        contrato: contrato.codigo,
      });
      return { success: false, dryRun: true, errorMessage: 'Alerta sin destinatarios de correo' };
    }
    await contratosRepository.actualizarAlerta(alerta.id, {
      estado: 'ERROR',
      reintentable: false,
      ultimo_error: 'Alerta sin destinatarios de correo',
      intentos: Number(alerta.intentos || 0) + 1,
    });
    return { success: false, errorMessage: 'Alerta sin destinatarios de correo' };
  }

  if (!plantilla) {
    return { success: false, errorMessage: 'Plantilla de correo no disponible' };
  }

  const dias = diferenciaDias(contrato.fecha_proximo_ajuste);
  const htmlBody = plantilla({
    contrato,
    responsables,
    etiqueta_alerta: ETIQUETAS[alerta.tipo_alerta] || 'Alerta de contrato',
    tipo_alerta: alerta.tipo_alerta,
    dias_para_ajuste: Math.max(0, dias),
    es_dia_ajuste: dias === 0,
    es_vencido: alerta.tipo_alerta === 'VENCIDO' || dias < 0,
    es_escalamiento: escalar,
    moneda: contrato.moneda,
    tarifa_formateada: formatearTarifa(contrato.tarifa_vigente),
    url_contrato: `${env.FRONTEND_URL}/contratos/${contrato.id}`,
    anio: new Date().getFullYear(),
  });

  const asunto = `${ETIQUETAS[alerta.tipo_alerta] || 'Alerta'} - ${contrato.codigo} - ${contrato.empresa_nombre}`;

  if (dryRun) {
    logger.info('[Contratos] DRY RUN: correo no enviado', {
      alertaId: alerta.id,
      contrato: contrato.codigo,
      destinatarios: destinatarios.map(enmascararEmail),
      replyTo: respuestaResponsable ? enmascararEmail(respuestaResponsable) : null,
      asunto,
    });
    return { success: true, dryRun: true };
  }

  const resultado = await sendMailWithRetry({
    to: destinatarios,
    subject: asunto,
    htmlBody,
    ...(respuestaResponsable && { replyTo: respuestaResponsable }),
  });

  if (resultado.success) {
    await contratosRepository.actualizarAlerta(alerta.id, {
      estado: 'ENVIADA',
      enviada_at: new Date(),
      intentos: Number(alerta.intentos || 0) + 1,
      ultimo_error: null,
      ultimo_error_codigo: null,
    });
    return { success: true };
  }

  const codigo = String(resultado.errorCode || '');
  const noAutorizado =
    codigo === '401' ||
    /unauthorized|invalidauthenticationtoken|invalid_client|invalid_grant/i.test(
      `${codigo} ${resultado.errorMessage || ''}`
    );
  const reintentable =
    noAutorizado ||
    codigo === '429' ||
    codigo === 'TooManyRequests' ||
    codigo.startsWith('5') ||
    /too many requests|temporarily unavailable|service unavailable/i.test(
      resultado.errorMessage || ''
    );

  await contratosRepository.actualizarAlerta(alerta.id, {
    estado: 'ERROR',
    reintentable,
    intentos: Number(alerta.intentos || 0) + 1,
    ultimo_error: String(resultado.errorMessage || 'Error enviando correo').slice(0, 1000),
    ultimo_error_codigo: codigo.slice(0, 50) || null,
  });

  return resultado;
}

async function procesarCalendario(alerta, { dryRun = false } = {}) {
  const contrato = await contratosRepository.obtenerPorId(alerta.contrato_id);
  if (!contrato) return { success: false };

  const desactualizada =
    contrato.estado !== 'VIGENTE' ||
    contrato.fecha_proximo_ajuste !== fechaISO(alerta.ciclo_ajuste);

  if (dryRun) {
    logger.info('[Contratos] DRY RUN: evento de calendario no creado', {
      alertaId: alerta.id,
      contrato: contrato.codigo,
      tipo: alerta.tipo_alerta,
      usuario: enmascararEmail(alerta.usuario_email),
      cancelaria: desactualizada,
    });
    return { success: true, dryRun: true, cancelaria: desactualizada };
  }

  if (desactualizada) {
    await contratosRepository.actualizarAlerta(alerta.id, {
      estado: 'CANCELADA',
      updated_at: new Date(),
    });
    return { success: true, cancelada: true };
  }

  try {
    const evento = await graphCalendarService.crearEvento({
      alerta: {
        ...alerta,
        fecha_programada: fechaISO(alerta.fecha_programada),
      },
      contrato,
      tipoAlerta: alerta.tipo_alerta,
    });

    await contratosRepository.actualizarAlerta(alerta.id, {
      estado: 'ENVIADA',
      graph_event_id: evento.id,
      enviada_at: new Date(),
      intentos: Number(alerta.intentos || 0) + 1,
      ultimo_error: null,
      ultimo_error_codigo: null,
    });
    return { success: true };
  } catch (error) {
    const normalizado = normalizarErrorCalendario(error);
    logger.warn('[Contratos] No se pudo crear el evento de calendario', {
      alertaId: alerta.id,
      contrato: contrato.codigo,
      usuario: enmascararEmail(alerta.usuario_email),
      codigo: normalizado.codigo,
      error: error.message,
    });

    await contratosRepository.actualizarAlerta(alerta.id, {
      estado: 'ERROR',
      reintentable: normalizado.reintentable,
      intentos: Number(alerta.intentos || 0) + 1,
      ultimo_error: normalizado.mensaje,
      ultimo_error_codigo: normalizado.codigo,
    });
    return { success: false, errorMessage: normalizado.mensaje };
  }
}

export class ContratosAlertasService {
  async generarAlertas({ dryRun = false } = {}) {
    // Persistir TERMINADO antes de generar: un contrato con fecha_fin vencida
    // deja de alertar y sus alertas pendientes se cancelan. En DRY RUN solo se
    // consulta qué contratos cambiarían, sin escribir estados.
    let terminados;
    if (dryRun) {
      terminados = await contratosRepository.contratosVencidosParaTerminar();
      if (terminados.length) {
        logger.info('[Contratos] DRY RUN: contratos que se marcarían TERMINADO', {
          cantidad: terminados.length,
        });
      }
    } else {
      terminados = await contratosRepository.marcarTerminados();
      if (terminados.length) {
        await contratosRepository.cancelarAlertasPendientesDeContratos(terminados);
        logger.info('[Contratos] Contratos marcados como TERMINADO', {
          cantidad: terminados.length,
        });
      }
    }

    const registrarAlerta = async (datos) =>
      dryRun ? { id: null, simulado: true } : contratosRepository.registrarAlerta(datos);

    const config = await contratosRepository.obtenerConfig();
    const dias = (config.dias_alertas || []).filter((dia) => Number.isFinite(Number(dia)));
    const configurados = dias.length ? dias : [60, 30, 15, 7];
    const contratos = await contratosRepository.contratosParaAlertas();

    const resumen = {
      contratos: contratos.length,
      emails: 0,
      calendarios: 0,
      terminados: terminados.length,
      sin_destinatarios: 0,
      errores: 0,
    };

    for (const contrato of contratos) {
      try {
      const ciclo = contrato.fecha_proximo_ajuste;
      const diferencia = diferenciaDias(ciclo);
      const tipo = tipoParaDiferencia(diferencia, configurados);

      if (tipo) {
        const { emails } = await destinatariosDeAlerta(contrato.id, tipo, config);
        if (emails.length) {
          const insertada = await registrarAlerta({
            contrato_id: contrato.id,
            ciclo_ajuste: ciclo,
            tipo_alerta: tipo,
            canal: 'EMAIL',
            destinatarios_email: emails,
            fecha_programada: hoyBogota(),
          });
          if (insertada) resumen.emails += 1;
        } else {
          resumen.sin_destinatarios += 1;
          logger.warn('[Contratos] Contrato sin destinatarios para la alerta', {
            contrato: contrato.codigo,
            tipo,
          });
        }
      }

      if (diferencia < 0) continue;

      // Cada evento va a los mismos buzones que el correo de su tipo:
      // responsables del contrato y usuarios de los roles destinatarios, más
      // los roles de escalamiento en los días configurados para escalar.
      const fechaTreinta = sumarDias(ciclo, -30);
      if (fechaTreinta >= hoyBogota()) {
        const { usuarios: destinatariosTreinta } = await destinatariosDeAlerta(
          contrato.id,
          'T-30',
          config
        );
        for (const usuario of destinatariosTreinta) {
          const creada = await registrarAlerta({
            contrato_id: contrato.id,
            ciclo_ajuste: ciclo,
            tipo_alerta: 'T-30',
            canal: 'CALENDARIO',
            usuario_id: usuario.id,
            fecha_programada: fechaTreinta,
          });
          if (creada) resumen.calendarios += 1;
        }
      }

      if (config.evento_dia_ajuste) {
        const { usuarios: destinatariosDiaAjuste } = await destinatariosDeAlerta(
          contrato.id,
          'DIA_AJUSTE',
          config
        );
        for (const usuario of destinatariosDiaAjuste) {
          const creada = await registrarAlerta({
            contrato_id: contrato.id,
            ciclo_ajuste: ciclo,
            tipo_alerta: 'DIA_AJUSTE',
            canal: 'CALENDARIO',
            usuario_id: usuario.id,
            fecha_programada: ciclo,
          });
          if (creada) resumen.calendarios += 1;
        }
      }
      } catch (error) {
        resumen.errores += 1;
        logger.warn('[Contratos] No se pudieron generar alertas para el contrato', {
          contrato: contrato.codigo,
          error: error.message,
        });
      }
    }

    if (dryRun) {
      logger.info('[Contratos] Alertas generadas en modo DRY RUN', resumen);
    }
    return resumen;
  }

  /**
   * Reajusta las alertas del ciclo en curso cuando cambian los responsables:
   * retira los eventos de calendario de los retirados, actualiza los
   * destinatarios de los correos aún pendientes y crea los eventos de los
   * nuevos responsables.
   */
  async reprogramarPorResponsables(contratoId, { anteriores = [], actuales = [] } = {}) {
    const contrato = await contratosRepository.obtenerPorId(contratoId);
    if (!contrato || contrato.estado !== 'VIGENTE') {
      return { removidos: 0, agregados: 0, calendarios_creados: 0, eventos_eliminados: 0 };
    }

    const ciclo = contrato.fecha_proximo_ajuste;
    const removidos = anteriores.filter((id) => !actuales.includes(id));
    const agregados = actuales.filter((id) => !anteriores.includes(id));
    const config = await contratosRepository.obtenerConfig();

    // Los correos son una sola fila por contrato/ciclo/tipo: se actualiza la
    // lista de destinatarios de los que aún no se han enviado.
    const emailsPendientes = await contratosRepository.alertasEmailPendientesCiclo(
      contratoId,
      ciclo
    );
    for (const alerta of emailsPendientes) {
      const { emails } = await destinatariosDeAlerta(contratoId, alerta.tipo_alerta, config);
      if (emails.length) {
        await contratosRepository.actualizarAlerta(alerta.id, {
          destinatarios_email: emails,
        });
      }
    }

    // Reconciliar con los buzones completos (responsables + roles) cubre
    // retirados, agregados y usuarios que son destinatarios por rol.
    const calendario = await reconciliarCalendarioContrato(contrato, config);

    let eventosEliminados = 0;
    if (calendario.canceladas) {
      try {
        const resultado = await this.eliminarEventosCancelados({ dryRun: false });
        eventosEliminados = resultado.eliminadas;
      } catch {
        // El job de limpieza los borrará en su próxima ejecución.
      }
    }

    return {
      removidos: removidos.length,
      agregados: agregados.length,
      calendarios_creados: calendario.creadas + calendario.reactivadas,
      eventos_eliminados: eventosEliminados,
    };
  }

  /**
   * Alinea los eventos de calendario de todos los contratos vigentes con los
   * buzones configurados. Se usa al guardar la configuración de alertas y
   * puede limitarse a unos contratos concretos.
   */
  async reconciliarCalendario({ dryRun = false, contratoIds = null } = {}) {
    const config = await contratosRepository.obtenerConfig();
    const contratos = await contratosRepository.contratosParaAlertas();
    const filtro = contratoIds ? new Set(contratoIds) : null;
    const resumen = { contratos: 0, creadas: 0, canceladas: 0, reactivadas: 0 };

    for (const contrato of contratos) {
      if (filtro && !filtro.has(contrato.id)) continue;
      resumen.contratos += 1;
      const parcial = await reconciliarCalendarioContrato(contrato, config, { dryRun });
      resumen.creadas += parcial.creadas;
      resumen.canceladas += parcial.canceladas;
      resumen.reactivadas += parcial.reactivadas;
    }

    if (!dryRun && resumen.canceladas) {
      try {
        await this.eliminarEventosCancelados({ dryRun: false });
      } catch {
        // El job de limpieza los borrará en su próxima ejecución.
      }
    }

    return resumen;
  }

  async enviarPendientes({ dryRun = false, limite = 200 } = {}) {
    const pendientes = await contratosRepository.alertasPendientesDeEnvio(limite);
    const resumen = { procesadas: pendientes.length, enviadas: 0, errores: 0 };

    for (const alerta of pendientes) {
      const resultado = await procesarEmail(alerta, { dryRun });
      if (resultado.success) resumen.enviadas += 1;
      else resumen.errores += 1;
    }

    return resumen;
  }

  async sincronizarCalendario({ dryRun = false, limite = 500 } = {}) {
    const pendientes = await contratosRepository.alertasCalendarioPendientes(limite);
    const resumen = { procesadas: pendientes.length, creadas: 0, errores: 0 };

    for (const alerta of pendientes) {
      const resultado = await procesarCalendario(alerta, { dryRun });
      if (resultado.success) resumen.creadas += 1;
      else resumen.errores += 1;
    }

    return resumen;
  }

  async eliminarEventosCancelados({ dryRun = false } = {}) {
    const canceladas = await contratosRepository.alertasCalendarioCanceladas();
    const resumen = { procesadas: canceladas.length, eliminadas: 0, errores: 0 };

    for (const alerta of canceladas) {
      if (dryRun) {
        logger.info('[Contratos] DRY RUN: evento cancelado no eliminado', {
          alertaId: alerta.id,
        });
        continue;
      }
      try {
        await graphCalendarService.eliminarEvento(
          alerta.graph_event_id,
          alerta.usuario_email || undefined
        );
        await contratosRepository.actualizarAlerta(alerta.id, {
          evento_borrado_at: new Date(),
        });
        resumen.eliminadas += 1;
      } catch (error) {
        logger.warn('[Contratos] No se pudo eliminar evento de calendario', {
          alertaId: alerta.id,
          error: error.message,
        });
        resumen.errores += 1;
      }
    }

    return resumen;
  }

  async reenviarAlerta(contratoId, alertaId, req) {
    const alerta = await contratosRepository.obtenerAlerta(alertaId);
    if (!alerta || alerta.contrato_id !== contratoId) {
      throw new AppError('Alerta no encontrada', 404);
    }
    if (alerta.canal !== 'EMAIL') {
      throw new AppError('Solo se pueden reenviar alertas de correo', 422);
    }

    await contratosRepository.actualizarAlerta(alertaId, {
      estado: 'PENDIENTE',
      reintentable: true,
      fecha_programada: hoyBogota(),
      intentos: 0,
      ultimo_error: null,
      ultimo_error_codigo: null,
    });

    const recargada = await contratosRepository.obtenerAlerta(alertaId);
    const resultado = await procesarEmail(recargada);

    try {
      await AuditLogRepository.insertar({
        userId: req.user?.id,
        userName: req.user?.full_name || req.user?.email,
        modulo: 'contratos',
        accion: 'REENVIAR_ALERTA',
        ruta: req.originalUrl,
        metodo: req.method,
        datosDespues: {
          contrato_id: contratoId,
          alerta_id: alertaId,
          exito: Boolean(resultado.success),
        },
        ipAddress: req.ip,
        userAgent: req.get?.('user-agent'),
      });
    } catch {
      // noop
    }

    return {
      success: Boolean(resultado.success),
      errorMessage: resultado.errorMessage || null,
    };
  }
}

export const contratosAlertasService = new ContratosAlertasService();
