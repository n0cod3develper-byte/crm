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
const { EquiposRepository } = await import('../../equipos/equipos.repository.js');
const { ServiciosRepository } = await import('../servicios.repository.js');
const { BadRequestError } = await import('../../../utils/errors.js');

describe('H1–H4 — Correcciones de horómetros', () => {
  let equiposRepo;
  let serviciosRepo;

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery.mockResolvedValue({ rows: [] });
    equiposRepo = new EquiposRepository();
    serviciosRepo = new ServiciosRepository();
  });

  // ═══════════════════════════════════════════════════════════
  // H1 — `force` no permite eludir la protección
  // ═══════════════════════════════════════════════════════════
  describe('H1 — Seguridad: force no elude la protección contra decrementos', () => {

    it('T1: Usuario sin privilegios — rechaza decremento incluso con force:true en data', async () => {
      // Simula que el controlador pasa _allowDecrement: false (usuario sin privilegios)
      // pero el body incluía force: true

      // FOR UPDATE — equipo actual tiene horómetro 500
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro_actual: '500.0', odometro: '0' }],
      });

      await expect(
        equiposRepo.update('eq-1', {
          horometro_actual: 300,
          force: true,            // H1: esto se debe ignorar
          _allowDecrement: false, // Autorización del servidor: NO autorizado
          actualizado_por: 'Operador Test'
        })
      ).rejects.toThrow(BadRequestError);
    });

    it('T2: Usuario autorizado (admin/gerencia) — permite decremento con _allowDecrement:true', async () => {
      // FOR UPDATE — equipo actual tiene horómetro 500
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro_actual: '500.0', odometro: '0' }],
      });
      // UPDATE equipos — retorna equipo actualizado
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '300.0' }],
      });
      // findById post-update
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '300.0' }],
      });

      const result = await equiposRepo.update('eq-1', {
        horometro_actual: 300,
        _allowDecrement: true, // Autorización del servidor: SÍ autorizado
        actualizado_por: 'Gerente Test'
      });

      expect(result).toBeDefined();
      expect(result.horometro_actual).toBe('300.0');
    });

    it('T3: Incremento normal — funciona sin _allowDecrement', async () => {
      // FOR UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro_actual: '500.0', odometro: '0' }],
      });
      // UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '600.0' }],
      });
      // findById post-update
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '600.0' }],
      });

      const result = await equiposRepo.update('eq-1', {
        horometro_actual: 600,
        _allowDecrement: false,
        actualizado_por: 'Operador Test'
      });

      expect(result).toBeDefined();
      expect(result.horometro_actual).toBe('600.0');
    });

    it('T1b: force:true NO se persiste en la BD (se limpia del data)', async () => {
      // FOR UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro_actual: '500.0', odometro: '0' }],
      });
      // UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '600.0' }],
      });
      // findById post-update
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '600.0' }],
      });

      await equiposRepo.update('eq-1', {
        horometro_actual: 600,
        force: true,
        _allowDecrement: false,
        actualizado_por: 'Operador Test'
      });

      // Verificar que ninguna query contiene 'force' como columna
      const allCalls = mockQuery.mock.calls;
      const forceInQuery = allCalls.find(call =>
        typeof call[0] === 'string' && call[0].includes('force =')
      );
      expect(forceInQuery).toBeUndefined();
    });
  });

  // ═══════════════════════════════════════════════════════════
  // H2 — Transacciones y FOR UPDATE
  // ═══════════════════════════════════════════════════════════
  describe('H2 — Concurrencia: validación transaccional con FOR UPDATE', () => {

    it('T4: La lectura del horómetro actual usa FOR UPDATE', async () => {
      // FOR UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro_actual: '100.0', odometro: '0' }],
      });
      // UPDATE
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '200.0' }],
      });
      // findById post-update
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-1', horometro_actual: '200.0' }],
      });

      await equiposRepo.update('eq-1', {
        horometro_actual: 200,
        _allowDecrement: false,
        actualizado_por: 'Test'
      });

      // Verificar que la primera query contiene FOR UPDATE
      const forUpdateCall = mockQuery.mock.calls.find(call =>
        typeof call[0] === 'string' &&
        call[0].includes('FOR UPDATE') &&
        call[0].includes('FROM equipos')
      );
      expect(forUpdateCall).toBeDefined();
    });

    it('T5: Si la validación falla, no se persisten cambios (rollback implícito por withTransaction)', async () => {
      // FOR UPDATE — equipo con 500
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro_actual: '500.0', odometro: '0' }],
      });

      // El update lanza error -> withTransaction hace rollback
      await expect(
        equiposRepo.update('eq-1', {
          horometro_actual: 100,
          _allowDecrement: false,
          actualizado_por: 'Test'
        })
      ).rejects.toThrow(BadRequestError);

      // No debe haberse ejecutado ningún UPDATE tras el error
      const updateCalls = mockQuery.mock.calls.filter(call =>
        typeof call[0] === 'string' && call[0].includes('UPDATE equipos SET')
      );
      expect(updateCalls).toHaveLength(0);
    });
  });

  // ═══════════════════════════════════════════════════════════
  // H3 — El cierre del equipo saliente participa en su resync
  // ═══════════════════════════════════════════════════════════
  describe('H3 — Sustitución: el cierre del equipo saliente NO se excluye de su resync', () => {

    it('T6: getUltimoEventoOperativo — la fuente de tramos NO filtra por excludeRemisionId', async () => {
      // Escenario: equipo A cierra en 400, se sustituye.
      // La llamada incluye excludeRemisionId='rem-1',
      // pero la fuente de tramos NO debe filtrarlo.

      // Mock: la query devuelve el tramo cerrado con horometro_cierre = 400
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '400.0', fecha: '2026-10-25', created_at: '2026-10-25T10:00:00Z' }],
      });

      const resultado = await serviciosRepo.getUltimoEventoOperativo(
        { query: mockQuery }, // mock client
        'eq-A',
        'rem-1'  // excludeRemisionId
      );

      // Verificar que la query SQL de tramos NO contiene el filtro r.id != $2
      const queryCall = mockQuery.mock.calls[0][0];
      
      // La fuente #4 (tramos) NO debe tener JOIN remisiones ni filtro de exclusión
      // Buscamos la sección de tramos
      const tramosSection = queryCall.substring(queryCall.indexOf('remision_tramos_equipo'));
      expect(tramosSection).not.toContain('r.id != $2');
      expect(tramosSection).not.toContain('JOIN remisiones');

      // El resultado debe ser el tramo con 400
      expect(resultado).toBeDefined();
      expect(parseFloat(resultado.horometro)).toBe(400);
    });
  });

  // ═══════════════════════════════════════════════════════════
  // H4 — Atribución correcta del horómetro del equipo entrante
  // ═══════════════════════════════════════════════════════════
  describe('H4 — Sustitución: el cierre histórico de A NO se atribuye a B', () => {

    it('T7+T10: getUltimoEventoOperativo — remisiones con sustitución se excluyen de fuentes 1/1.1', async () => {
      // Mock: no hay eventos para B porque la fuente 1 excluye tiene_sustitucion=TRUE
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const resultado = await serviciosRepo.getUltimoEventoOperativo(
        { query: mockQuery },
        'eq-B',
        null
      );

      // Verificar que la query incluye la condición tiene_sustitucion = FALSE
      const queryCall = mockQuery.mock.calls[0][0];
      
      // Buscar en las fuentes 1 y 1.1 (antes de "Días fijo")
      const antesDF = queryCall.substring(0, queryCall.indexOf('Días fijo'));
      expect(antesDF).toContain('tiene_sustitucion = FALSE');

      expect(resultado).toBeNull();
    });

    it('T8: Equipo A post-sustitución — su tramo cerrado es su último evento válido', async () => {
      // Mock: la query devuelve el tramo cerrado de A con 400
      // (la fuente #4 SÍ incluye tramos del equipo A)
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '400.0', fecha: '2026-10-25', created_at: '2026-10-25T10:00:00Z' }],
      });

      const resultado = await serviciosRepo.getUltimoEventoOperativo(
        { query: mockQuery },
        'eq-A',
        null
      );

      expect(resultado).toBeDefined();
      expect(parseFloat(resultado.horometro)).toBe(400);
    });

    it('T9: Equipo B post-sustitución — conserva su horómetro 900 (no contaminado)', async () => {
      // Si B no tiene eventos propios en la BD, el resultado es null
      // y findLastHorometro cae al fallback del maestro
      mockQuery.mockResolvedValueOnce({ rows: [] }); // getUltimoEventoOperativo -> sin eventos

      const resultado = await serviciosRepo.getUltimoEventoOperativo(
        { query: mockQuery },
        'eq-B',
        null
      );

      // Sin contaminación: B no recibe la lectura de A
      expect(resultado).toBeNull();
    });

    it('T9b: findLastHorometro para B sin eventos propios — usa maestro como fallback', async () => {
      // 1. SELECT equipos WHERE id = $1
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-B', horometro_actual: '900.0' }],
      });
      // 2. getUltimoEventoOperativo -> sin eventos
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const resultado = await serviciosRepo.findLastHorometro('eq-B');

      expect(resultado).toBe(900);
    });
  });

  // ═══════════════════════════════════════════════════════════
  // Pruebas de regresión
  // ═══════════════════════════════════════════════════════════
  describe('Regresión — comportamiento existente preservado', () => {

    it('T14: Remisión SIN sustitución — su horometro_regreso sigue participando en la consulta', async () => {
      // Remisión normal completada (tiene_sustitucion = FALSE) con horómetro 750
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '750.0', fecha: '2026-10-20', created_at: '2026-10-20T10:00:00Z' }],
      });

      const resultado = await serviciosRepo.getUltimoEventoOperativo(
        { query: mockQuery },
        'eq-normal',
        null
      );

      expect(resultado).toBeDefined();
      expect(parseFloat(resultado.horometro)).toBe(750);
    });

    it('T11: Sustitución múltiple A→B→C — cada equipo conserva su tramo', async () => {
      // Para equipo A: tramo cerrado con 400
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '400.0', fecha: '2026-10-15', created_at: '2026-10-15T10:00:00Z' }],
      });
      const resA = await serviciosRepo.getUltimoEventoOperativo({ query: mockQuery }, 'eq-A', null);
      expect(parseFloat(resA.horometro)).toBe(400);

      jest.clearAllMocks();

      // Para equipo B: tramo cerrado con 950
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '950.0', fecha: '2026-10-20', created_at: '2026-10-20T10:00:00Z' }],
      });
      const resB = await serviciosRepo.getUltimoEventoOperativo({ query: mockQuery }, 'eq-B', null);
      expect(parseFloat(resB.horometro)).toBe(950);

      jest.clearAllMocks();

      // Para equipo C: sin eventos propios todavía
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const resC = await serviciosRepo.getUltimoEventoOperativo({ query: mockQuery }, 'eq-C', null);
      expect(resC).toBeNull();
    });

    it('Valor cero es válido y no se confunde con nulo', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'eq-0', horometro_actual: '0' }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [{ horometro: '0', fecha: '2026-10-25', created_at: '2026-10-25T10:00:00Z' }],
      });

      const resultado = await serviciosRepo.findLastHorometro('eq-0');
      expect(resultado).toBe(0);
      expect(resultado).not.toBeNull();
    });

    it('Equipo nulo retorna null sin error', async () => {
      const resultado = await serviciosRepo.findLastHorometro(null);
      expect(resultado).toBeNull();
    });
  });
});
