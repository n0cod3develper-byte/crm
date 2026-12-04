import { jest } from '@jest/globals';

// ─────────────────────────────────────────────────────────────
// Mock de infraestructura (DB, Logs)
// ─────────────────────────────────────────────────────────────
const mockQuery = jest.fn();

jest.unstable_mockModule('../../../config/database.js', () => ({
  query: mockQuery,
  withTransaction: jest.fn(async (cb) => {
    const mockClient = { query: mockQuery };
    return await cb(mockClient);
  }),
  db: { on: jest.fn(), query: mockQuery },
}));

jest.unstable_mockModule('../../../utils/logger.js', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    http: jest.fn(),
  },
}));

// Dynamic imports post-mocking
const { ServiciosRepository } = await import('../servicios.repository.js');
const { serviciosController } = await import('../servicios.controller.js');
const { BadRequestError } = await import('../../../utils/errors.js');

describe('ServiciosRepository — Recuperación y Validación de Horómetros (F1–F9)', () => {
  let repo;

  beforeEach(() => {
    jest.clearAllMocks();
    repo = new ServiciosRepository();
  });

  describe('findLastHorometro(equipo_id) y getUltimoEventoOperativo (F6)', () => {
    it('debe retornar null inmediatamente si no se provee equipo_id', async () => {
      const res = await repo.findLastHorometro(null);
      expect(res).toBeNull();
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('debe retornar null si el equipo no existe en la base de datos', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] }); // SELECT id FROM equipos WHERE id = $1

      const res = await repo.findLastHorometro('eq-inexistente');
      expect(res).toBeNull();
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it('Prueba A — Continuidad: recupera el último horómetro aplicable (1.480)', async () => {
      // 1. Verificación de existencia del equipo
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'eq-1', horometro_actual: '0' }] });
      // 2. Consulta de getUltimoEventoOperativo
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '1480.0', fecha: '2026-10-20' }],
      });

      const res = await repo.findLastHorometro('eq-1');
      expect(res).toBe(1480.0);
      expect(mockQuery).toHaveBeenCalledTimes(2);
    });

    it('Prueba B — Aislamiento entre equipos: equipo A devuelve 1.525 y equipo B devuelve 760', async () => {
      // Consulta Equipo A
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'eq-A', horometro_actual: '0' }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ horometro: '1525.0', fecha: '2026-10-21' }] });
      const resA = await repo.findLastHorometro('eq-A');
      expect(resA).toBe(1525.0);

      // Consulta Equipo B
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'eq-B', horometro_actual: '0' }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ horometro: '760.0', fecha: '2026-10-21' }] });
      const resB = await repo.findLastHorometro('eq-B');
      expect(resB).toBe(760.0);

      // Los valores de A y B están completamente aislados
      expect(resA).not.toBe(resB);
    });

    it('Prueba B.2 — Aislamiento: equipo con horómetro real 0 devuelve 0 (no null ni hereda de otro)', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'eq-nuevo', horometro_actual: '0' }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ horometro: '0.0', fecha: '2026-10-22' }] });

      const res = await repo.findLastHorometro('eq-nuevo');
      expect(res).toBe(0.0);
    });

    it('Prueba D — Cronología y Caso C: evento reciente (1.580) prevalece sin que el maestro gane el orden', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'eq-1', horometro_actual: '15200.0' }] });
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '1580.0', fecha: '2026-10-23' }],
      });

      const res = await repo.findLastHorometro('eq-1');
      expect(res).toBe(1580.0);

      // Verificar que el query de getUltimoEventoOperativo incluye ORDER BY cronológico
      const sqlExecuted = mockQuery.mock.calls[1][0];
      expect(sqlExecuted).toContain('ORDER BY fecha DESC, created_at DESC');
      expect(sqlExecuted).toContain('WITH eventos AS');
    });

    it('Prueba F — Fuentes múltiples (F4, F5, F6): consolida remisiones, segundo horómetro, días fijos y OTs', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'eq-1', horometro_actual: '500.0' }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ horometro: '2100.5', fecha: '2026-10-24' }] });

      const res = await repo.findLastHorometro('eq-1');
      expect(res).toBe(2100.5);

      const sqlExecuted = mockQuery.mock.calls[1][0];
      expect(sqlExecuted).toContain('remisiones');
      expect(sqlExecuted).toContain('segundo_horometro_regreso');
      expect(sqlExecuted).toContain('remision_dias_fijo');
      expect(sqlExecuted).toContain('ordenes_trabajo');

      // F4: Días fijo deben filtrar por estados terminales de la remisión
      expect(sqlExecuted).toMatch(/JOIN remisiones r ON r\.id = df\.remision_id[\s\S]*r\.estado IN \('REALIZADA', 'LIQUIDADA', 'FACTURADA', 'PARCIALMENTE_FACTURADA'\)/);

      // F5: OTs deben incluir estados de corte y facturación
      expect(sqlExecuted).toContain('LIQUIDADA_CORTE');
      expect(sqlExecuted).toContain('FACTURADA');
      expect(sqlExecuted).toContain('PARCIALMENTE_FACTURADA');
    });

    it('Prueba F.2 — Fallback al maestro: si el equipo no tiene eventos operativos previos, usa horometro_actual', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'eq-virgen', horometro_actual: '350.0' }] });
      // Sin eventos operativos en el historial
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const res = await repo.findLastHorometro('eq-virgen');
      expect(res).toBe(350.0);
    });
  });

  describe('Sincronización y consistencia del horómetro (F1, F2, F5)', () => {
    it('Prueba A (F1) — Anulación de la última remisión: NO reinicia a 0 el horómetro si el equipo ya tenía un valor conocido', async () => {
      // Mock de SELECT en softDelete
      mockQuery.mockResolvedValueOnce({
        rows: [{ equipo_id: 'eq-1', estado: 'REALIZADA', numero_remision: 'REM-101' }],
      });
      // Mock de UPDATE remisiones softDelete
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'rem-1' }] });
      // Mock de SELECT estado FROM equipos
      mockQuery.mockResolvedValueOnce({ rows: [{ estado: 'OPERATIVO' }] });

      // Mock de sincronizarHorometroEquipo:
      // 1. SELECT FOR UPDATE (F5) -> el equipo tiene un valor base conocido de 9000.0
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '9000.0', fecha_horometro: '2026-10-01' }],
      });
      // 2. getUltimoEventoOperativo -> no quedan eventos operativos restantes
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await repo.softDelete('rem-1', { id: 'u-1', email: 'test@cargar.com' }, 'Anulación de prueba');

      // F1: Comprobar que NUNCA se ejecutó un UPDATE a horometro_actual = 0
      const resetToZeroCall = mockQuery.mock.calls.find(call =>
        typeof call[0] === 'string' && call[0].includes('UPDATE equipos SET') && call[0].includes('horometro_actual = $1') && call[1] && call[1][0] === 0
      );
      expect(resetToZeroCall).toBeUndefined();
    });

    it('Prueba A.2 (F1) — Horómetro real 0 legítimo: si existe un evento operativo con 0, se guarda 0', async () => {
      // Mock de SELECT FOR UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-cero', horometro_actual: '50.0', fecha_horometro: '2026-10-01' }],
      });
      // Evento operativo real con 0.0
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '0.0', fecha: '2026-10-25' }],
      });
      // UPDATE equipos
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await repo.sincronizarHorometroEquipo(null, 'eq-cero');

      const updateCall = mockQuery.mock.calls.find(call =>
        typeof call[0] === 'string' && call[0].includes('UPDATE equipos SET') && call[0].includes('horometro_actual = $1')
      );
      expect(updateCall).toBeDefined();
      expect(updateCall[1][0]).toBe(0);
      expect(updateCall[1][1]).toBe('2026-10-25');
      expect(updateCall[1][2]).toBe('eq-cero');
    });

    it('Prueba B (F2) — Corrección manual: sincronización de un evento anterior (2026-10-15) NO sobrescribe corrección manual (2026-10-26)', async () => {
      // 1. SELECT FOR UPDATE: el equipo fue corregido manualmente el 2026-10-26 a 9500
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '9500.0', fecha_horometro: '2026-10-26' }],
      });
      // 2. Evento que se intenta sincronizar (un evento pasado del 2026-10-15 con 8200)
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '8200.0', fecha: '2026-10-15' }],
      });

      await repo.sincronizarHorometroEquipo(null, 'eq-1');

      // F2: NO debe haber ejecutado UPDATE equipos para rebajarlo al evento viejo de 8200
      const overwriteCall = mockQuery.mock.calls.find(call =>
        typeof call[0] === 'string' && call[0].includes('UPDATE equipos SET') && call[0].includes('horometro_actual = $1')
      );
      expect(overwriteCall).toBeUndefined();
    });

    it('Prueba B.2 (F2) — Evento posterior legítimo (2026-10-27) sí actualiza el horómetro por encima de la corrección manual (2026-10-26)', async () => {
      // 1. SELECT FOR UPDATE: equipo con corrección el 2026-10-26 a 9500
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '9500.0', fecha_horometro: '2026-10-26' }],
      });
      // 2. Nuevo evento operativo fechado 2026-10-27 con 9550
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '9550.0', fecha: '2026-10-27' }],
      });
      // 3. UPDATE equipos
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await repo.sincronizarHorometroEquipo(null, 'eq-1');

      const updateCall = mockQuery.mock.calls.find(call =>
        typeof call[0] === 'string' && call[0].includes('UPDATE equipos SET') && call[0].includes('horometro_actual = $1')
      );
      expect(updateCall).toBeDefined();
      expect(updateCall[1][0]).toBe(9550);
      expect(updateCall[1][1]).toBe('2026-10-27');
    });

    it('Prueba D (F5) — Concurrencia: sincronizarHorometroEquipo bloquea la fila del equipo con FOR UPDATE', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '1000.0', fecha_horometro: '2026-10-20' }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '1020.0', fecha: '2026-10-22' }],
      });
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await repo.sincronizarHorometroEquipo(null, 'eq-1');

      const forUpdateCall = mockQuery.mock.calls.find(call =>
        typeof call[0] === 'string' && call[0].includes('FOR UPDATE') && call[0].includes('FROM equipos')
      );
      expect(forUpdateCall).toBeDefined();
      expect(forUpdateCall[1][0]).toBe('eq-1');
    });

    it('Prueba E (F8) — Validación de entrada: rechaza captura errónea cuando horómetro regreso < salida aun si es 0', async () => {
      const reqInvalido = {
        body: {
          fecha_servicio: '2026-10-26',
          company_id: 'comp-1',
          catalogo_servicio_id: 'cat-1',
          horometro_salida: 500,
          horometro_regreso: 0, // Captura errónea
        }
      };
      const res = {};
      const next = jest.fn();

      await serviciosController.create(reqInvalido, res, next);
      expect(next).toHaveBeenCalledWith(expect.any(BadRequestError));
      expect(next.mock.calls[0][0].message).toBe('El horómetro de regreso no puede ser menor al horómetro de salida');
    });

    it('Prueba E.2 (F8) — Validación de entrada: acepta horómetro de salida 0 y regreso 0 para máquina nueva', async () => {
      // Mock de generarNumeroRemision
      mockQuery.mockResolvedValueOnce({ rows: [{ ultimo_valor: 200 }] });
      mockQuery.mockResolvedValueOnce({ rows: [] }); // check exists
      // Mock de INSERT remisiones
      mockQuery.mockResolvedValueOnce({
        rows: [{
          id: 'rem-nueva',
          numero_remision: 'REM-201',
          equipo_id: 'eq-nuevo',
          estado: 'REALIZADA',
          horometro_salida: 0,
          horometro_regreso: 0,
        }],
      });
      // Sincronizar: FOR UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-nuevo', horometro_actual: 0, fecha_horometro: '2026-10-26' }],
      });
      // Sincronizar: eventos
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '0.0', fecha: '2026-10-26' }],
      });
      // UPDATE equipos
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const reqValido = {
        body: {
          fecha_servicio: '2026-10-26',
          company_id: 'comp-1',
          catalogo_servicio_id: 'cat-1',
          equipo_id: 'eq-nuevo',
          estado: 'REALIZADA',
          horometro_salida: 0,
          horometro_regreso: 0,
        },
        user: { id: 'u-1' }
      };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      const next = jest.fn();

      await serviciosController.create(reqValido, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });
});
