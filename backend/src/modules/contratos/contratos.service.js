import fs from 'fs';
import ExcelJS from 'exceljs';
import { withTransaction } from '../../config/database.js';
import { documentoService } from '../../services/documentoService.js';
import { detectarTipoReal } from '../../services/fileTypeService.js';
import { AuditLogRepository } from '../admin/auditLog.repository.js';
import { AppError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { graphCalendarService } from '../../services/graphCalendarService.js';
import { contratosRepository } from './contratos.repository.js';
import { contratosAlertasService, hoyBogota } from './contratos.alertas.service.js';
import {
  validar,
  crearContratoSchema,
  actualizarContratoSchema,
  aplicarAjusteSchema,
  anularContratoSchema,
  configuracionSchema,
} from './contratos.schema.js';
import { CONFIG_DEFAULT, DIAS_ALERTA_PERMITIDOS } from './contratos.constants.js';

function errorHttp(statusCode, mensaje) {
  return new AppError(mensaje, statusCode);
}

function normalizarContrato(fila) {
  if (!fila) return null;
  return {
    ...fila,
    estado: fila.estado_calculado,
    estado_contractual: fila.estado,
    dias_para_ajuste:
      fila.dias_para_ajuste === null || fila.dias_para_ajuste === undefined
        ? null
        : Number(fila.dias_para_ajuste),
  };
}

function ordenarDias(dias) {
  return [...new Set(dias)].sort((a, b) => b - a);
}

async function auditar(req, accion, datosAntes, datosDespues, ruta) {
  try {
    await AuditLogRepository.insertar({
      userId: req.user?.id,
      userName: req.user?.full_name || req.user?.email,
      modulo: 'contratos',
      accion,
      ruta: ruta || req.originalUrl,
      metodo: req.method,
      datosAntes,
      datosDespues,
      ipAddress: req.ip,
      userAgent: req.get?.('user-agent'),
    });
  } catch {
    // La auditoría no debe tumbar la operación principal.
  }
}

function validarResponsables(responsables) {
  const ids = responsables.map((r) => r.usuario_id);
  if (new Set(ids).size !== ids.length) {
    throw errorHttp(422, 'Un usuario no puede repetirse como responsable');
  }
  const principales = responsables.filter((r) => r.tipo === 'PRINCIPAL');
  if (principales.length !== 1) {
    throw errorHttp(422, 'Debe existir exactamente un responsable principal');
  }
}

function validarFechas(fechaInicio, fechaFin, fechaProximoAjuste) {
  if (fechaFin && fechaFin < fechaInicio) {
    throw errorHttp(422, 'La fecha de fin no puede ser anterior a la fecha de inicio');
  }
  if (fechaFin && fechaProximoAjuste && fechaProximoAjuste > fechaFin) {
    throw errorHttp(
      422,
      'La fecha del próximo ajuste no puede ser posterior a la fecha de fin del contrato'
    );
  }
}

function sumarDias(fecha, dias) {
  const base = new Date(`${fecha}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + dias);
  return base.toISOString().slice(0, 10);
}

function fechaEventoParaCiclo(tipoAlerta, ciclo) {
  return tipoAlerta === 'DIA_AJUSTE' ? ciclo : sumarDias(ciclo, -30);
}

/**
 * Mueve los eventos de calendario ya creados al nuevo ciclo, conservando el
 * eventId. Si Graph falla o la nueva fecha ya pasó, cancela la alerta para
 * que el job la recree o para que el evento se elimine.
 */
async function reprogramarEventosCalendario(contratoId, cicloAnterior, cicloNuevo) {
  if (!cicloAnterior || !cicloNuevo || cicloAnterior === cicloNuevo) return 0;

  const alertas = await contratosRepository.alertasCalendarioConEvento(
    contratoId,
    cicloAnterior
  );
  let movidas = 0;

  for (const alerta of alertas) {
    const nuevaFecha = fechaEventoParaCiclo(alerta.tipo_alerta, cicloNuevo);
    if (nuevaFecha < hoyBogota()) {
      await contratosRepository.cancelarAlerta(alerta.id);
      continue;
    }
    try {
      await graphCalendarService.actualizarEvento(alerta.graph_event_id, {
        fecha: nuevaFecha,
        buzon: alerta.usuario_email,
      });
      await contratosRepository.moverAlertaCiclo(alerta.id, {
        ciclo: cicloNuevo,
        fechaProgramada: nuevaFecha,
      });
      movidas += 1;
    } catch {
      // Si no se puede mover, se cancela: el job la recreará en el nuevo ciclo.
      await contratosRepository.cancelarAlerta(alerta.id);
    }
  }

  return movidas;
}

async function validarUsuarios(responsables, client) {
  validarResponsables(responsables);
  const usuarios = await contratosRepository.usuariosPorIds(
    responsables.map((r) => r.usuario_id),
    client
  );
  if (usuarios.length !== responsables.length) {
    throw errorHttp(422, 'Uno o más responsables no existen o están inactivos');
  }
  return usuarios;
}

export class ContratosService {
  async listar(filtros) {
    const { filas, total } = await contratosRepository.listar(filtros);
    return {
      data: filas.map(normalizarContrato),
      pagination: {
        page: filtros.page,
        limit: filtros.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / filtros.limit)),
      },
    };
  }

  async obtener(id) {
    const fila = await contratosRepository.obtenerPorId(id);
    if (!fila) throw errorHttp(404, 'Contrato no encontrado');

    const [responsables, ajustes, alertas] = await Promise.all([
      contratosRepository.listarResponsables(id),
      contratosRepository.listarAjustes(id),
      contratosRepository.listarAlertas(id),
    ]);

    return { ...normalizarContrato(fila), responsables, ajustes, alertas };
  }

  async crear(datosEntrada, req) {
    const datos = validar(crearContratoSchema, datosEntrada);
    validarFechas(datos.fecha_inicio, datos.fecha_fin, datos.fecha_proximo_ajuste);

    const id = await withTransaction(async (client) => {
      const empresa = await contratosRepository.empresaPorId(datos.empresa_id, client);
      if (!empresa) throw errorHttp(422, 'La empresa seleccionada no existe');

      if (await contratosRepository.existeCodigo(datos.empresa_id, datos.codigo, null, client)) {
        throw errorHttp(409, 'Ya existe un contrato con ese código para la empresa');
      }

      await validarUsuarios(datos.responsables, client);

      const nuevoId = await contratosRepository.crear(
        { ...datos, usuario_id: req.userId },
        client
      );
      await contratosRepository.reemplazarResponsables(nuevoId, datos.responsables, client);
      return nuevoId;
    });

    const creado = await this.obtener(id);
    await auditar(req, 'CREAR_CONTRATO', null, {
      id,
      empresa_id: creado.empresa_id,
      codigo: creado.codigo,
      fecha_proximo_ajuste: creado.fecha_proximo_ajuste,
    });
    return creado;
  }

  async actualizar(id, datosEntrada, req) {
    const cambios = validar(actualizarContratoSchema, datosEntrada);
    if (!Object.keys(cambios).length) {
      throw errorHttp(422, 'No se enviaron cambios');
    }

    let antes = null;
    const alertasCanceladas = [];
    let cicloAnterior = null;
    let cicloNuevo = null;
    let cambioCiclo = false;
    let responsablesAntes = [];

    await withTransaction(async (client) => {
      const actual = await contratosRepository.obtenerBasicoParaActualizar(id, client);
      if (!actual) throw errorHttp(404, 'Contrato no encontrado');
      if (actual.estado === 'ANULADO') {
        throw errorHttp(409, 'No se puede editar un contrato anulado');
      }
      antes = actual;
      cicloAnterior = actual.fecha_proximo_ajuste;

      const completo = {
        empresa_id: cambios.empresa_id ?? actual.empresa_id,
        codigo: cambios.codigo ?? actual.codigo,
        objeto: cambios.objeto !== undefined ? cambios.objeto : actual.objeto,
        fecha_inicio: cambios.fecha_inicio ?? actual.fecha_inicio,
        fecha_fin: cambios.fecha_fin !== undefined ? cambios.fecha_fin : actual.fecha_fin,
        periodicidad_ajuste_meses:
          cambios.periodicidad_ajuste_meses ?? actual.periodicidad_ajuste_meses,
        fecha_proximo_ajuste:
          cambios.fecha_proximo_ajuste !== undefined
            ? cambios.fecha_proximo_ajuste
            : actual.fecha_proximo_ajuste,
        tarifa_vigente: cambios.tarifa_vigente ?? actual.tarifa_vigente,
        moneda: cambios.moneda ?? actual.moneda,
        unidad_tarifa:
          cambios.unidad_tarifa !== undefined ? cambios.unidad_tarifa : actual.unidad_tarifa,
        criterio_ajuste:
          cambios.criterio_ajuste !== undefined
            ? cambios.criterio_ajuste
            : actual.criterio_ajuste,
        valor_criterio:
          cambios.valor_criterio !== undefined
            ? cambios.valor_criterio
            : actual.valor_criterio,
        documento_url:
          cambios.documento_url !== undefined ? cambios.documento_url : actual.documento_url,
        observaciones:
          cambios.observaciones !== undefined ? cambios.observaciones : actual.observaciones,
        usuario_id: req.userId,
      };

      if (!completo.fecha_proximo_ajuste) {
        completo.fecha_proximo_ajuste = await contratosRepository.calcularSiguienteCiclo(
          completo.fecha_inicio,
          completo.periodicidad_ajuste_meses,
          Number(String(completo.fecha_inicio).slice(8, 10)),
          client
        );
      }
      // El ciclo solo se revalida cuando la edición toca fechas o periodicidad:
      // así un contrato histórico con ciclo fuera de vigencia (p. ej. EJE-001)
      // se puede corregir sin quedar bloqueado para cualquier otro cambio.
      const tocaCiclo = ['fecha_inicio', 'fecha_fin', 'fecha_proximo_ajuste', 'periodicidad_ajuste_meses'].some(
        (campo) => Object.prototype.hasOwnProperty.call(cambios, campo)
      );
      validarFechas(
        completo.fecha_inicio,
        completo.fecha_fin,
        tocaCiclo ? completo.fecha_proximo_ajuste : null
      );

      if (cambios.empresa_id || cambios.codigo) {
        if (completo.empresa_id !== actual.empresa_id) {
          const empresa = await contratosRepository.empresaPorId(completo.empresa_id, client);
          if (!empresa) throw errorHttp(422, 'La empresa seleccionada no existe');
        }
        const duplicado = await contratosRepository.existeCodigo(
          completo.empresa_id,
          completo.codigo,
          id,
          client
        );
        if (duplicado) {
          throw errorHttp(409, 'Ya existe un contrato con ese código para la empresa');
        }
      }

      if (cambios.responsables) {
        await validarUsuarios(cambios.responsables, client);
        responsablesAntes = await contratosRepository.listarResponsables(id, client);
      }

      await contratosRepository.actualizar(id, completo, client);

      if (cambios.responsables) {
        await contratosRepository.reemplazarResponsables(id, cambios.responsables, client);
      }

      cicloNuevo = completo.fecha_proximo_ajuste;
      cambioCiclo =
        completo.fecha_proximo_ajuste !== actual.fecha_proximo_ajuste ||
        completo.periodicidad_ajuste_meses !== actual.periodicidad_ajuste_meses;
      if (cambioCiclo) {
        const canceladas = await contratosRepository.cancelarTodasAlertasPendientes(id, client);
        alertasCanceladas.push(...canceladas);
      }
    });

    let eventosReprogramados = 0;
    if (cambioCiclo) {
      eventosReprogramados = await reprogramarEventosCalendario(
        id,
        cicloAnterior,
        cicloNuevo
      );
    }

    let reprogramacion = null;
    if (cambios.responsables) {
      reprogramacion = await contratosAlertasService.reprogramarPorResponsables(id, {
        anteriores: responsablesAntes.map((r) => r.usuario_id),
        actuales: cambios.responsables.map((r) => r.usuario_id),
      });
    }

    const actualizado = await this.obtener(id);
    await auditar(req, 'EDITAR_CONTRATO', antes, {
      id,
      codigo: actualizado.codigo,
      fecha_proximo_ajuste: actualizado.fecha_proximo_ajuste,
    });
    if (cambios.responsables) {
      await auditar(req, 'CAMBIAR_RESPONSABLES', null, {
        contrato_id: id,
        responsables: actualizado.responsables.map((r) => ({
          usuario_id: r.usuario_id,
          tipo: r.tipo,
        })),
      });
    }

    return {
      contrato: actualizado,
      alertas_canceladas: alertasCanceladas.length,
      eventos_reprogramados: eventosReprogramados,
      reprogramacion_responsables: reprogramacion,
    };
  }

  async aplicarAjuste(id, datosEntrada, req) {
    const datos = validar(aplicarAjusteSchema, datosEntrada);

    let resultado = null;
    let cicloAnterior = null;
    const alertasCanceladas = [];

    await withTransaction(async (client) => {
      const actual = await contratosRepository.obtenerBasicoParaActualizar(id, client);
      if (!actual) throw errorHttp(404, 'Contrato no encontrado');
      cicloAnterior = actual.fecha_proximo_ajuste;
      if (actual.estado !== 'VIGENTE') {
        throw errorHttp(409, 'Solo se puede aplicar ajuste a contratos vigentes');
      }
      if (datos.fecha_proximo_ajuste_actual !== actual.fecha_proximo_ajuste) {
        throw errorHttp(
          409,
          'El ciclo del contrato cambió. Recargue la información antes de aplicar el ajuste'
        );
      }
      if (datos.fecha_efectiva < actual.fecha_inicio) {
        throw errorHttp(422, 'La fecha efectiva no puede ser anterior al inicio del contrato');
      }
      if (actual.fecha_fin && actual.fecha_fin < hoyBogota()) {
        throw errorHttp(409, 'El contrato está terminado; no se puede aplicar ajuste');
      }
      if (actual.fecha_fin && datos.fecha_efectiva > actual.fecha_fin) {
        throw errorHttp(
          422,
          'La fecha efectiva del ajuste no puede ser posterior al fin del contrato'
        );
      }

      const tarifaAnterior = Number(actual.tarifa_vigente);
      const tarifaNueva = Number(datos.tarifa_nueva);
      const porcentajeCalculado =
        tarifaAnterior > 0
          ? Number((((tarifaNueva - tarifaAnterior) / tarifaAnterior) * 100).toFixed(2))
          : null;
      const porcentaje =
        datos.porcentaje === null || datos.porcentaje === undefined
          ? porcentajeCalculado
          : datos.porcentaje;

      const siguiente = await contratosRepository.calcularSiguienteCiclo(
        datos.fecha_efectiva,
        actual.periodicidad_ajuste_meses,
        Number(String(actual.fecha_inicio).slice(8, 10)),
        client
      );

      try {
        await contratosRepository.insertarAjuste(
          {
            contrato_id: id,
            fecha_efectiva: datos.fecha_efectiva,
            tarifa_anterior: tarifaAnterior,
            tarifa_nueva: tarifaNueva,
            porcentaje,
            aplicado_por: req.userId,
            nota: datos.nota,
          },
          client
        );
      } catch (error) {
        if (error.code === '23505') {
          throw errorHttp(409, 'Ya existe un ajuste registrado para esa fecha efectiva');
        }
        throw error;
      }

      await contratosRepository.actualizarCiclo(
        id,
        {
          tarifa: tarifaNueva,
          fechaProximoAjuste: siguiente,
          usuarioId: req.userId,
        },
        client
      );

      const canceladas = await contratosRepository.cancelarAlertasPendientes(
        id,
        actual.fecha_proximo_ajuste,
        client
      );
      alertasCanceladas.push(...canceladas);

      resultado = {
        tarifa_anterior: tarifaAnterior,
        tarifa_nueva: tarifaNueva,
        porcentaje,
        fecha_efectiva: datos.fecha_efectiva,
        fecha_proximo_ajuste: siguiente,
      };
    });

    const eventosReprogramados = await reprogramarEventosCalendario(
      id,
      cicloAnterior,
      resultado.fecha_proximo_ajuste
    );

    const contrato = await this.obtener(id);
    await auditar(req, 'APLICAR_AJUSTE', null, { contrato_id: id, ...resultado });
    return {
      contrato,
      ajuste: resultado,
      alertas_canceladas: alertasCanceladas.length,
      eventos_reprogramados: eventosReprogramados,
    };
  }

  async anular(id, datosEntrada, req) {
    const datos = validar(anularContratoSchema, datosEntrada);

    let alertasCanceladas = [];
    await withTransaction(async (client) => {
      const actual = await contratosRepository.obtenerBasicoParaActualizar(id, client);
      if (!actual) throw errorHttp(404, 'Contrato no encontrado');
      if (actual.estado === 'ANULADO') {
        throw errorHttp(409, 'El contrato ya está anulado');
      }

      const anulado = await contratosRepository.anular(id, datos.motivo, req.userId, client);
      if (!anulado) throw errorHttp(409, 'No fue posible anular el contrato');

      alertasCanceladas = await contratosRepository.cancelarAlertasDelContrato(id, client);
    });

    // Borra de inmediato los eventos de calendario de las alertas canceladas.
    try {
      await contratosAlertasService.eliminarEventosCancelados({ dryRun: false });
    } catch {
      // El job los eliminará en su próxima ejecución.
    }

    const contrato = await this.obtener(id);
    await auditar(req, 'ANULAR_CONTRATO', null, {
      contrato_id: id,
      motivo: datos.motivo,
    });
    return { contrato, alertas_canceladas: alertasCanceladas.length };
  }

  async adjuntarDocumento(id, archivo, req) {
    if (!archivo) throw errorHttp(400, 'No se recibió el archivo PDF');

    const contrato = await contratosRepository.obtenerPorId(id);
    if (!contrato) throw errorHttp(404, 'Contrato no encontrado');
    if (contrato.estado_contractual === 'ANULADO') {
      throw errorHttp(409, 'No se puede adjuntar documento a un contrato anulado');
    }

    const buffer = fs.readFileSync(archivo.path);
    const tipo = await detectarTipoReal(buffer);
    if (tipo.mime !== 'application/pdf') {
      throw errorHttp(422, 'El documento del contrato debe ser un PDF válido');
    }

    const tipoDocumento = await contratosRepository.tipoDocumentoContrato();
    const documento = await documentoService.subirDocumento(
      'CONTRATO',
      id,
      archivo,
      {
        tipo_documento_id: tipoDocumento?.id || null,
        nombre_display: `Contrato ${contrato.codigo}`,
        descripcion: `Documento del contrato ${contrato.codigo} - ${contrato.empresa_nombre}`,
      },
      req.userId,
      req.uploadPath
    );

    await contratosRepository.actualizarDocumento(id, documento.id, req.userId);

    if (contrato.documento_id && contrato.documento_id !== documento.id) {
      try {
        await documentoService.archivarDocumento(contrato.documento_id);
      } catch {
        // El documento anterior puede haberse eliminado; no bloquea el nuevo adjunto.
      }
    }

    await auditar(req, 'EDITAR_CONTRATO', null, {
      contrato_id: id,
      documento_id: documento.id,
      documento_nombre: documento.nombre_original,
    });

    return documento;
  }

  async listarUsuarios(search) {
    return contratosRepository.listarUsuariosActivos(search);
  }

  async resumen() {
    return contratosRepository.resumen();
  }

  async notificaciones(usuarioId) {
    const config = await contratosRepository.obtenerConfig();
    const roles = [...new Set([...(config.roles_destinatarios || []), ...(config.roles_escalamiento || [])])];
    return contratosRepository.pendientesParaUsuario(usuarioId, roles);
  }

  async obtenerConfiguracion() {
    const [config, roles] = await Promise.all([
      contratosRepository.obtenerConfig(),
      contratosRepository.listarRoles(),
    ]);
    return {
      ...config,
      dias_alertas: ordenarDias(config.dias_alertas || CONFIG_DEFAULT.dias_alertas),
      dias_escalamiento: ordenarDias(config.dias_escalamiento || []),
      roles_disponibles: roles,
    };
  }

  async actualizarConfiguracion(datosEntrada, req) {
    const cambios = validar(configuracionSchema, datosEntrada);
    const actual = await contratosRepository.obtenerConfig();

    const diasAlertas = ordenarDias(
      cambios.dias_alertas ?? actual.dias_alertas ?? CONFIG_DEFAULT.dias_alertas
    );
    if (!diasAlertas.includes(30)) diasAlertas.push(30);
    const diasFinales = ordenarDias(diasAlertas.filter((d) => DIAS_ALERTA_PERMITIDOS.includes(d)));

    const rolesDestinatarios =
      cambios.roles_destinatarios ?? actual.roles_destinatarios ?? [];
    const rolesEscalamiento =
      cambios.roles_escalamiento ?? actual.roles_escalamiento ?? CONFIG_DEFAULT.roles_escalamiento;

    const solicitados = [...new Set([...rolesDestinatarios, ...rolesEscalamiento])];
    const existentes = solicitados.length
      ? await contratosRepository.rolesExistentes(solicitados)
      : [];
    const inexistentes = solicitados.filter((rol) => !existentes.includes(rol));
    if (inexistentes.length) {
      throw errorHttp(422, `Roles inexistentes: ${inexistentes.join(', ')}`);
    }

    const merged = {
      dias_alertas: diasFinales,
      dias_escalamiento: cambios.dias_escalamiento ?? actual.dias_escalamiento ?? [],
      roles_destinatarios: rolesDestinatarios,
      roles_escalamiento: rolesEscalamiento,
      recordatorio_minutos:
        cambios.recordatorio_minutos ?? actual.recordatorio_minutos ?? CONFIG_DEFAULT.recordatorio_minutos,
      evento_dia_ajuste:
        cambios.evento_dia_ajuste ?? actual.evento_dia_ajuste ?? CONFIG_DEFAULT.evento_dia_ajuste,
    };

    const config = await contratosRepository.actualizarConfig(merged, req.userId);
    await auditar(req, 'ACTUALIZAR_CONFIG_ALERTAS', actual, config);

    // Los roles seleccionados cambian los buzones que reciben las alertas:
    // se crean/retiran los eventos del ciclo en curso sin esperar al job.
    try {
      const calendario = await contratosAlertasService.reconciliarCalendario();
      logger.info('[Contratos] Calendario reconciliado tras cambiar la configuración', {
        ...calendario,
      });
    } catch (error) {
      logger.warn('[Contratos] No se pudo reconciliar el calendario tras la configuración', {
        error: error.message,
      });
    }

    return config;
  }

  async exportar(filtros) {
    const filas = await contratosRepository.listarParaExportar(filtros);
    const workbook = new ExcelJS.Workbook();
    const hoja = workbook.addWorksheet('Contratos');

    hoja.columns = [
      { header: 'Código', key: 'codigo', width: 18 },
      { header: 'Empresa', key: 'empresa_nombre', width: 30 },
      { header: 'NIT', key: 'empresa_nit', width: 18 },
      { header: 'Objeto', key: 'objeto', width: 40 },
      { header: 'Fecha inicio', key: 'fecha_inicio', width: 14 },
      { header: 'Fecha fin', key: 'fecha_fin', width: 14 },
      { header: 'Periodicidad (meses)', key: 'periodicidad_ajuste_meses', width: 16 },
      { header: 'Próximo ajuste', key: 'fecha_proximo_ajuste', width: 16 },
      { header: 'Días para ajuste', key: 'dias_para_ajuste', width: 14 },
      { header: 'Tarifa vigente', key: 'tarifa_vigente', width: 16 },
      { header: 'Moneda', key: 'moneda', width: 10 },
      { header: 'Unidad', key: 'unidad_tarifa', width: 16 },
      { header: 'Estado', key: 'estado', width: 14 },
      { header: 'Responsable', key: 'responsable_principal_nombre', width: 28 },
      { header: 'Correo responsable', key: 'responsable_principal_email', width: 30 },
    ];

    filas.forEach((fila) => {
      const normal = normalizarContrato(fila);
      hoja.addRow({
        ...normal,
        tarifa_vigente: Number(normal.tarifa_vigente),
        dias_para_ajuste: normal.dias_para_ajuste,
      });
    });

    hoja.getRow(1).font = { bold: true };
    hoja.views = [{ state: 'frozen', ySplit: 1 }];
    hoja.autoFilter = { from: 'A1', to: 'O1' };

    return workbook.xlsx.writeBuffer();
  }
}

export const contratosService = new ContratosService();
