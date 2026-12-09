import { contratosService } from './contratos.service.js';
import { contratosImportService } from './contratos.import.service.js';
import { contratosAlertasService } from './contratos.alertas.service.js';
import { ejecutarJobContratosAlertas } from '../../jobs/contratosAlertas.job.js';
import { validar, listarContratosSchema } from './contratos.schema.js';

function fechaArchivo() {
  return new Date().toISOString().slice(0, 10);
}

export const contratosController = {
  async listar(req, res, next) {
    try {
      const filtros = validar(listarContratosSchema, req.query);
      const resultado = await contratosService.listar(filtros);
      res.json({ success: true, ...resultado });
    } catch (error) {
      next(error);
    }
  },

  async obtener(req, res, next) {
    try {
      const contrato = await contratosService.obtener(req.params.id);
      res.json({ success: true, data: contrato });
    } catch (error) {
      next(error);
    }
  },

  async crear(req, res, next) {
    try {
      const contrato = await contratosService.crear(req.body, req);
      res.status(201).json({ success: true, data: contrato, message: 'Contrato creado' });
    } catch (error) {
      next(error);
    }
  },

  async actualizar(req, res, next) {
    try {
      const resultado = await contratosService.actualizar(req.params.id, req.body, req);
      res.json({
        success: true,
        data: resultado.contrato,
        alertas_canceladas: resultado.alertas_canceladas,
        message: 'Contrato actualizado',
      });
    } catch (error) {
      next(error);
    }
  },

  async aplicarAjuste(req, res, next) {
    try {
      const resultado = await contratosService.aplicarAjuste(req.params.id, req.body, req);
      res.json({
        success: true,
        data: resultado.contrato,
        ajuste: resultado.ajuste,
        alertas_canceladas: resultado.alertas_canceladas,
        message: 'Ajuste aplicado',
      });
    } catch (error) {
      next(error);
    }
  },

  async anular(req, res, next) {
    try {
      const resultado = await contratosService.anular(req.params.id, req.body, req);
      res.json({
        success: true,
        data: resultado.contrato,
        alertas_canceladas: resultado.alertas_canceladas,
        message: 'Contrato anulado',
      });
    } catch (error) {
      next(error);
    }
  },

  async resumen(req, res, next) {
    try {
      const data = await contratosService.resumen();
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async notificaciones(req, res, next) {
    try {
      const data = await contratosService.notificaciones(req.userId);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async usuarios(req, res, next) {
    try {
      const data = await contratosService.listarUsuarios(req.query.search || '');
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async obtenerConfiguracion(req, res, next) {
    try {
      const data = await contratosService.obtenerConfiguracion();
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async actualizarConfiguracion(req, res, next) {
    try {
      const data = await contratosService.actualizarConfiguracion(req.body, req);
      res.json({ success: true, data, message: 'Configuración de alertas actualizada' });
    } catch (error) {
      next(error);
    }
  },

  async exportar(req, res, next) {
    try {
      const filtros = validar(listarContratosSchema, { ...req.query, page: 1, limit: 100 });
      const buffer = await contratosService.exportar(filtros);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="contratos-${fechaArchivo()}.xlsx"`
      );
      res.send(Buffer.from(buffer));
    } catch (error) {
      next(error);
    }
  },

  async adjuntarDocumento(req, res, next) {
    try {
      const documento = await contratosService.adjuntarDocumento(
        req.params.id,
        req.file,
        req
      );
      res.status(201).json({
        success: true,
        data: documento,
        message: 'Documento PDF adjuntado al contrato',
      });
    } catch (error) {
      next(error);
    }
  },

  async ejecutarJob(req, res, next) {
    try {
      const dryRun =
        req.body?.dryRun === undefined ? undefined : Boolean(req.body.dryRun);
      const data = await ejecutarJobContratosAlertas({ dryRun });
      res.json({ success: true, data, message: 'Job de alertas ejecutado' });
    } catch (error) {
      next(error);
    }
  },

  async reenviarAlerta(req, res, next) {
    try {
      const resultado = await contratosAlertasService.reenviarAlerta(
        req.params.id,
        req.params.alertaId,
        req
      );
      if (!resultado.success) {
        return res.status(502).json({
          success: false,
          error: { message: resultado.errorMessage || 'No fue posible enviar la alerta' },
        });
      }
      res.json({ success: true, message: 'Alerta reenviada' });
    } catch (error) {
      next(error);
    }
  },

  async plantilla(req, res, next) {
    try {
      const buffer = await contratosImportService.generarPlantilla();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="plantilla-contratos.xlsx"'
      );
      res.send(Buffer.from(buffer));
    } catch (error) {
      next(error);
    }
  },

  async importar(req, res, next) {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          error: { message: 'Debe adjuntar un archivo Excel (.xlsx)' },
        });
      }
      const resultado = await contratosImportService.importar(req.file, req);
      res.json({ success: true, data: resultado });
    } catch (error) {
      next(error);
    }
  },
};
