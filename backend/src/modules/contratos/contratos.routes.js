import { Router } from 'express';
import { authenticate, verificarPermiso, soloAdmin } from '../../middleware/auth.js';
import { uploadLimiter } from '../../middleware/rateLimiter.js';
import { uploadSingle, buildUploadPath } from '../../config/storage.js';
import { contratosController } from './contratos.controller.js';

const router = Router();

const puedeVer = verificarPermiso('contratos', 'ver');
const puedeCrear = verificarPermiso('contratos', 'crear');
const puedeEditar = verificarPermiso('contratos', 'editar');
const puedeAprobar = verificarPermiso('contratos', 'aprobar');
const puedeExportar = verificarPermiso('contratos', 'exportar');

router.use(authenticate);

function recibirArchivo(carpeta) {
  return (req, res, next) => {
    req.uploadPath = carpeta(req);
    uploadSingle(req, res, (error) => {
      if (error) {
        return res.status(400).json({
          success: false,
          error: { message: error.message || 'Error recibiendo el archivo' },
        });
      }
      next();
    });
  };
}

router.get('/resumen', puedeVer, contratosController.resumen);
router.get('/notificaciones', puedeVer, contratosController.notificaciones);
router.get('/config', puedeVer, contratosController.obtenerConfiguracion);
router.get('/usuarios', puedeVer, contratosController.usuarios);
router.put('/config', puedeEditar, soloAdmin, contratosController.actualizarConfiguracion);
router.post('/jobs/ejecutar', puedeEditar, soloAdmin, contratosController.ejecutarJob);
router.get('/plantilla', puedeCrear, contratosController.plantilla);
router.get('/exportar', puedeExportar, contratosController.exportar);

router.post(
  '/importar',
  puedeCrear,
  uploadLimiter,
  recibirArchivo(() => 'contratos/importaciones'),
  contratosController.importar
);

router.get('/', puedeVer, contratosController.listar);
router.post('/', puedeCrear, contratosController.crear);
router.get('/:id', puedeVer, contratosController.obtener);
router.put('/:id', puedeEditar, contratosController.actualizar);
router.post('/:id/ajuste', puedeAprobar, contratosController.aplicarAjuste);
router.post(
  '/:id/alertas/:alertaId/reenviar',
  puedeEditar,
  contratosController.reenviarAlerta
);
router.post('/:id/anular', puedeAprobar, contratosController.anular);

router.post(
  '/:id/documento',
  puedeEditar,
  uploadLimiter,
  recibirArchivo((req) => buildUploadPath('CONTRATO', req.params.id, 'documentos')),
  contratosController.adjuntarDocumento
);

export default router;
