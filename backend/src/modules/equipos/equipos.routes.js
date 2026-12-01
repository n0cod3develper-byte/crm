import { Router } from 'express';
import { equiposController } from './equipos.controller.js';
import { authenticate, verificarPermiso } from '../../middleware/auth.js';
import { BadRequestError } from '../../utils/errors.js';
import multer from 'multer';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB
});

// Importación Excel: archivo en memoria, 5 MB máx. El tipo real se valida por magic bytes.
const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB
});

const importUploadSingle = (req, res, next) => {
  importUpload.single('archivo')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new BadRequestError('El archivo excede el tamaño máximo permitido de 5 MB'));
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return next(new BadRequestError('El archivo debe enviarse en el campo "archivo"'));
    }
    return next(err);
  });
};

// ─── Rutas públicas (no requieren autenticación) ────────
// GET /:id/foto es público para que el <img> del navegador pueda
// cargar la foto sin necesidad de enviar cookies de autenticación
router.get('/:id/foto',            equiposController.servirFoto);

// ─── Todas las rutas debajo requieren autenticación ─────
router.use(authenticate);

// ⚠️ IMPORTANTE: /by-company/:id debe estar ANTES de /:id para que Express
// no interprete la cadena literal 'by-company' como un valor de :id.
router.get('/by-company/:id',      equiposController.listByCompany);
router.get('/externos',            equiposController.listExternos);
router.post('/repair-estados',     equiposController.repairEstados);

// Importación masiva (ANTES de /:id para no interpretar 'import' como id)
router.get('/import/plantilla',    verificarPermiso('equipos', 'crear'), equiposController.descargarPlantilla);
router.post('/import/validar',     verificarPermiso('equipos', 'crear'), importUploadSingle, equiposController.validarImportacion);
router.post('/import/confirmar',   verificarPermiso('equipos', 'crear'), importUploadSingle, equiposController.confirmarImportacion);

router.get('/',                    equiposController.list);
router.post('/',                   equiposController.create);
router.get('/:id',                 equiposController.get);
router.put('/:id',                 equiposController.update); // PUT como pidió el usuario
router.delete('/:id',              equiposController.remove);

// Rutas extendidas (estado, horómetro, fotos, historial)
router.patch('/:id/estado',        equiposController.cambiarEstado);
router.patch('/:id/horometro',     equiposController.actualizarHorometro);
router.post('/:id/foto',           upload.single('foto'), equiposController.subirFoto);
router.delete('/:id/foto',         equiposController.eliminarFoto);
router.get('/:id/historial-estado', equiposController.historialEstado);

// Rutas de detalle del equipo
router.get('/:id/ordenes-trabajo',  equiposController.getDetailOTs);
router.get('/:id/remisiones',       equiposController.getDetailRemisiones);
router.get('/:id/tiempos',          equiposController.getDetailTiempos);

export default router;

