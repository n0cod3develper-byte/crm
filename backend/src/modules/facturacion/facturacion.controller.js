import { FacturacionRepository } from './facturacion.repository.js';
import { generatePrefacturaPdf } from '../../utils/pdfGenerator.js';
import { NotFoundError } from '../../utils/errors.js';
import { obtenerPermisosUsuario } from '../../middleware/auth.js';

const repo = new FacturacionRepository();

export const getOtsPendientes = async (req, res, next) => {
  try {
    const { empresa_id, search, limit, offset } = req.query;
    const ots = await repo.getOtsPendientes({ empresa_id, search, limit, offset });
    res.json({ success: true, data: ots });
  } catch (err) { next(err); }
};

export const getRemisionesPendientes = async (req, res, next) => {
  try {
    const { empresa_id, search, limit, offset } = req.query;
    const remisiones = await repo.getRemisionesPendientes({ empresa_id, search, limit, offset });
    res.json({ success: true, data: remisiones });
  } catch (err) { next(err); }
};

export const getResumenCartera = async (req, res, next) => {
  try {
    const resumen = await repo.getResumenCartera();
    res.json({ success: true, data: resumen });
  } catch (err) { next(err); }
};

export const getFacturas = async (req, res, next) => {
  try {
    const { estado, empresa_id, search, fecha_desde, fecha_hasta, limit, offset } = req.query;
    const facturas = await repo.getFacturas({ estado, empresa_id, search, fecha_desde, fecha_hasta, limit, offset });
    res.json({ success: true, data: facturas });
  } catch (err) { next(err); }
};

export const getFactura = async (req, res, next) => {
  try {
    const factura = await repo.getFacturaById(req.params.id);
    if (!factura) throw new NotFoundError('Factura');
    res.json({ success: true, data: factura });
  } catch (err) { next(err); }
};

export const createPrefactura = async (req, res, next) => {
  try {
    const factura = await repo.createPrefactura(req.body, req.user.id);
    res.status(201).json({ success: true, data: factura });
  } catch (err) { next(err); }
};

export const createPrefacturaFromRemisiones = async (req, res, next) => {
  try {
    const factura = await repo.createPrefacturaFromRemisiones(req.body, req.user.id);
    res.status(201).json({ success: true, data: factura });
  } catch (err) { next(err); }
};

export const confirmarFactura = async (req, res, next) => {
  try {
    console.log("CONFIRMAR FACTURA REQ BODY:", req.body);
    const factura = await repo.confirmarFactura(req.params.id, req.body, req.user.id);
    res.json({ success: true, data: factura });
  } catch (err) { next(err); }
};

export const updateFactura = async (req, res, next) => {
  try {
    const factura = await repo.updateFactura(req.params.id, req.body, req.user.id);
    res.json({ success: true, data: factura });
  } catch (err) { next(err); }
};

export const anularFactura = async (req, res, next) => {
  try {
    const { motivo } = req.body;
    // FAC-H-01: validar motivo obligatorio con longitud mínima
    if (!motivo || !motivo.trim() || motivo.trim().length < 5) {
      return res.status(400).json({
        success: false,
        error: 'El motivo de anulación es obligatorio y debe tener al menos 5 caracteres'
      });
    }
    await repo.anularFactura(req.params.id, motivo.trim(), req.user.id);
    res.json({ success: true, message: 'Factura anulada correctamente' });
  } catch (err) { next(err); }
};

export const downloadPDF = async (req, res, next) => {
  try {
    const factura = await repo.getFacturaById(req.params.id);
    if (!factura) throw new NotFoundError('Factura');

    const pdfBuffer = await generatePrefacturaPdf(factura);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${factura.consecutivo_interno}.pdf"`,
      'Content-Length': pdfBuffer.length,
    });
    res.send(pdfBuffer);
  } catch (err) { next(err); }
};

export const updateFacturaFields = async (req, res, next) => {
  try {
    const { numero_factura, fecha_factura, total, notas } = req.body;
    const { rol } = await obtenerPermisosUsuario(req.user.id);
    const isAdmin = rol?.slug === 'admin' || rol?.slug === 'superadmin';
    const factura = await repo.updateFacturaFields(req.params.id, { numero_factura, fecha_factura, total, notas }, isAdmin);
    res.json({ success: true, data: factura });
  } catch (err) { next(err); }
};
