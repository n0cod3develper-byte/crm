import { QuotesServiciosRepository } from './quotes_servicios.repository.js';
import { generateQuoteServicioPDF } from './quotes_servicios.pdf.js';
import { v4 as uuidv4 } from 'uuid';

const repo = new QuotesServiciosRepository();

// ── Valores de estado permitidos ────────────────────────────────
const ESTADOS_VALIDOS = ['BORRADOR', 'PENDIENTE', 'ACEPTADA', 'RECHAZADA', 'FACTURADA', 'ANULADA'];
const ESTADOS_BLOQUEADOS = ['ACEPTADA', 'RECHAZADA', 'FACTURADA', 'ANULADA'];
const ROLES_PRIVILEGIADOS = ['admin', 'gerencia'];

export async function getQuotes(req, res, next) {
  try {
    const { companyId, status, search, limit, cursor } = req.query;
    const result = await repo.findAll({ companyId, status, search, limit: parseInt(limit) || 50, cursor });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function getQuote(req, res, next) {
  try {
    const quote = await repo.findById(req.params.id);
    if (!quote) return res.status(404).json({ message: 'Cotización no encontrada' });
    res.json(quote);
  } catch (err) {
    next(err);
  }
}

export async function createQuote(req, res, next) {
  try {
    const userId = req.user?.id || null;
    // COT-F-03: ignorar cualquier estado que venga en el body — siempre se crea en BORRADOR
    const dataLimpia = { ...req.body, estado: 'BORRADOR' };
    const quote = await repo.create(dataLimpia, userId);
    res.status(201).json({ message: 'Cotización creada', data: quote });
  } catch (err) {
    next(err);
  }
}

export async function updateQuote(req, res, next) {
  try {
    const userRole = req.user?.role;
    const esPrivilegiado = ROLES_PRIVILEGIADOS.includes(userRole);

    // ── C-01 FIX: El PUT completo tampoco puede modificar una cotización bloqueada ──
    // Sin esta verificación, cualquier usuario podría usar PUT para bypassar la restricción de estado
    if (!esPrivilegiado) {
      const current = await repo.findById(req.params.id);
      if (!current) return res.status(404).json({ message: 'Cotización no encontrada' });
      if (ESTADOS_BLOQUEADOS.includes(current.estado)) {
        return res.status(403).json({
          message: `La cotización está en estado "${current.estado}" y no puede ser modificada. Solo Administradores o Gerencia pueden editarla.`
        });
      }
    }

    // COT-F-03: ignorar el campo "estado" del body — el estado solo se modifica via PATCH /:id/status
    const { estado: _ignorado, ...dataLimpia } = req.body;
    const quote = await repo.update(req.params.id, dataLimpia);
    res.json({ message: 'Cotización actualizada', data: quote });
  } catch (err) {
    next(err);
  }
}

export async function updateQuoteStatus(req, res, next) {
  try {
    const { status } = req.body;
    if (!status) return res.status(400).json({ message: 'El estado es requerido' });

    // ── C-02 FIX: Validar que el estado destino sea un valor permitido ──
    if (!ESTADOS_VALIDOS.includes(status)) {
      return res.status(400).json({ message: `Estado inválido. Los valores permitidos son: ${ESTADOS_VALIDOS.join(', ')}` });
    }

    const userRole = req.user?.role;
    const esPrivilegiado = ROLES_PRIVILEGIADOS.includes(userRole);

    // ── H-01 FIX: Operación atómica — verificar estado actual y actualizar en una sola query ──
    // Evita race condition TOCTOU entre la lectura del estado y la escritura
    const quote = await repo.updateStatusAtomic(req.params.id, status, esPrivilegiado ? [] : ESTADOS_BLOQUEADOS);

    if (!quote) {
      // La query no actualizó ninguna fila: o no existe o está en estado bloqueado
      // Verificamos cuál es el caso para dar el mensaje correcto
      const current = await repo.findById(req.params.id);
      if (!current) {
        return res.status(404).json({ message: 'Cotización no encontrada' });
      }
      // La cotización existe pero está bloqueada para este usuario
      return res.status(403).json({
        message: `La cotización está en estado "${current.estado}" y no puede ser modificada. Solo Administradores o Gerencia pueden cambiar el estado desde este punto.`
      });
    }

    res.json({ message: 'Estado actualizado', data: quote });
  } catch (err) {
    next(err);
  }
}

export async function deleteQuote(req, res, next) {
  try {
    // COT-F-02: soloAdmin ya garantiza que solo admin llega aquí (via routes).
    // Adicionalmente bloqueamos borrado de cotizaciones en estados terminales para preservar trazabilidad.
    const current = await repo.findById(req.params.id);
    if (!current) return res.status(404).json({ message: 'Cotización no encontrada' });
    if (ESTADOS_BLOQUEADOS.includes(current.estado)) {
      return res.status(403).json({
        message: `No se puede eliminar una cotización en estado "${current.estado}". Para desactivarla, use la opción Anular.`
      });
    }
    await repo.delete(req.params.id);
    res.json({ message: 'Cotización eliminada' });
  } catch (err) {
    next(err);
  }
}

export async function downloadPDF(req, res, next) {
  try {
    const quote = await repo.findById(req.params.id);
    if (!quote) return res.status(404).json({ message: 'Cotización no encontrada' });
    
    // Generamos el PDF (devolvemos un stream o buffer según tu implementación actual de pdf)
    const pdfBuffer = await generateQuoteServicioPDF(quote);
    
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Cotizacion_Servicio_${quote.consecutivo}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
}
