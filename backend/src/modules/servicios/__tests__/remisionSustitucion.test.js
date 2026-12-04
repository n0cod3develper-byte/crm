import { jest } from '@jest/globals';

const mockClient = {
  query: jest.fn(),
};

// En Jest ESM se debe usar la ruta relativa desde el archivo de test
jest.unstable_mockModule('../../../config/database.js', () => ({
  query: jest.fn(),
  withTransaction: jest.fn(async (callback) => callback(mockClient)),
}));

// Dynamic import post-mocking
const { RemisionSustitucionService } = await import('../remisionSustitucion.service.js');
const { BadRequestError, NotFoundError } = await import('../../../utils/errors.js');

describe('RemisionSustitucionService — Pruebas de Sustitución y Horómetros', () => {
  let service;

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient.query.mockResolvedValue({ rows: [] });
    service = new RemisionSustitucionService();
  });

  it('debe rechazar si falta equipo_nuevo_id, fecha_efectiva o horometro_apertura_entrante', async () => {
    await expect(
      service.reemplazarEquipo('rem-1', { fecha_efectiva: '2026-08-10', horometro_apertura_entrante: 100 }, null)
    ).rejects.toThrow('equipo_nuevo_id es requerido');

    await expect(
      service.reemplazarEquipo('rem-1', { equipo_nuevo_id: 'eq-2', horometro_apertura_entrante: 100 }, null)
    ).rejects.toThrow('fecha_efectiva es requerida');

    await expect(
      service.reemplazarEquipo('rem-1', { equipo_nuevo_id: 'eq-2', fecha_efectiva: '2026-08-10' }, null)
    ).rejects.toThrow('El horómetro de apertura de la máquina entrante es obligatorio');

    await expect(
      service.reemplazarEquipo('rem-1', { equipo_nuevo_id: 'eq-2', fecha_efectiva: '2026-08-10', horometro_apertura_entrante: -5 }, null)
    ).rejects.toThrow('debe ser un número mayor o igual a 0');
  });

  it('debe rechazar si la remisión está FACTURADA o ANULADA', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'rem-1', equipo_id: 'eq-1', fecha_servicio: '2026-08-01', estado: 'FACTURADA', tiene_sustitucion: false }],
    });

    await expect(
      service.reemplazarEquipo('rem-1', { equipo_nuevo_id: 'eq-2', fecha_efectiva: '2026-08-10', horometro_apertura_entrante: 100 }, null)
    ).rejects.toThrow('No se puede reemplazar el equipo en una remisión en estado FACTURADA');
  });

  it('debe rechazar si el equipo nuevo es igual al equipo actual', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'rem-1', equipo_id: 'eq-1', fecha_servicio: '2026-08-01', estado: 'EN_PROCESO', tiene_sustitucion: false }],
    });

    await expect(
      service.reemplazarEquipo('rem-1', { equipo_nuevo_id: 'eq-1', fecha_efectiva: '2026-08-10', horometro_apertura_entrante: 100 }, null)
    ).rejects.toThrow('El equipo nuevo debe ser diferente al equipo actual');
  });

  it('debe rechazar si la fecha efectiva es anterior a la fecha de servicio', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'rem-1', equipo_id: 'eq-1', fecha_servicio: '2026-08-05', estado: 'EN_PROCESO', tiene_sustitucion: false }],
    });

    await expect(
      service.reemplazarEquipo('rem-1', { equipo_nuevo_id: 'eq-2', fecha_efectiva: '2026-08-01', horometro_apertura_entrante: 100 }, null)
    ).rejects.toThrow('La fecha efectiva (2026-08-01) no puede ser anterior a la fecha de inicio');
  });

  it('debe rechazar si el equipo nuevo está FUERA_DE_SERVICIO', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'rem-1', equipo_id: 'eq-1', fecha_servicio: '2026-08-01', estado: 'EN_PROCESO', tiene_sustitucion: false }],
    });
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'eq-2', estado: 'FUERA_DE_SERVICIO', marca: 'CAT', modelo: '320', serie: 'S-99' }],
    });

    await expect(
      service.reemplazarEquipo('rem-1', { equipo_nuevo_id: 'eq-2', fecha_efectiva: '2026-08-05', horometro_apertura_entrante: 100 }, null)
    ).rejects.toThrow('está en estado FUERA_DE_SERVICIO y no puede ser asignado');
  });

  // ═════════════════════════════════════════════════════════════════════════
  // PRUEBA 1: Horómetro de regreso (A tiene salida 1445.3 y regreso 1446.2)
  // Resultado: Apertura A = 1445.3, Cierre A = 1446.2
  // ═════════════════════════════════════════════════════════════════════════
  it('Prueba 1 — Horómetro de regreso: A salida 1445.3 y regreso 1446.2 -> Tramo A: apertura 1445.3, cierre 1446.2', async () => {
    // 1. SELECT remision
    mockClient.query.mockResolvedValueOnce({
      rows: [{
        id: 'rem-1',
        equipo_id: 'eq-A',
        fecha_servicio: '2026-08-01',
        estado: 'PENDIENTE',
        tiene_sustitucion: false,
        numero_remision: 'REM-1001',
        horometro_salida: '1445.3',
        horometro_regreso: '1446.2'
      }],
    });
    // 2. SELECT equipo nuevo
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'eq-B', estado: 'OPERATIVO', marca: 'Komatsu', modelo: 'PC200', serie: 'K-500' }],
    });
    // 3. INSERT tramo inicial
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 4. UPDATE remisiones tiene_sustitucion
    mockClient.query.mockResolvedValueOnce({ rows: [] });

    // 5. sincronizarHorometroEquipo eq-A
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-A', horometro_actual: '1445.3', fecha_horometro: '2026-08-01' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ horometro: '1446.2', fecha: '2026-08-04' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] }); // UPDATE eq-A horometro

    // 6. INSERT tramo nuevo eq-B
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 7. UPDATE remisiones
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 8. liberar eq-A
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'ALQUILADO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ total: '0' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 9. marcar eq-B ALQUILADO
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'OPERATIVO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 10. sincronizar eq-B
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-B', horometro_actual: '1475.6', fecha_horometro: '2026-08-05' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 11. SELECT tramos finales
    mockClient.query.mockResolvedValueOnce({
      rows: [
        { id: 't-1', equipo_id: 'eq-A', fecha_inicio: '2026-08-01', fecha_fin: '2026-08-04', dias_facturables: 4, horometro_apertura: 1445.3, horometro_cierre: 1446.2 },
        { id: 't-2', equipo_id: 'eq-B', fecha_inicio: '2026-08-05', fecha_fin: null, dias_facturables: null, horometro_apertura: 1475.6, horometro_cierre: null }
      ],
    });

    const result = await service.reemplazarEquipo('rem-1', {
      equipo_nuevo_id: 'eq-B',
      fecha_efectiva: '2026-08-05',
      motivo: 'Falla técnica',
      horometro_cierre_saliente: '1446.2', // Regreso de A
      horometro_apertura_entrante: '1475.6' // Apertura real de B
    }, { nombre: 'Coordinador', apellido: 'Operaciones' });

    // Verificar INSERT tramo A
    const insertTramoA = mockClient.query.mock.calls.find(c =>
      typeof c[0] === 'string' &&
      c[0].includes('INSERT INTO remision_tramos_equipo') &&
      c[1][1] === 'eq-A'
    );
    expect(insertTramoA).toBeDefined();
    // Parámetro $8 es horometro_apertura (1445.3) y $9 es horometro_cierre (1446.2)
    expect(insertTramoA[1][7]).toBe(1445.3);
    expect(insertTramoA[1][8]).toBe(1446.2);
    // Motivo del reemplazo debe estar asociado a la máquina saliente (la que fue remplazada)
    expect(insertTramoA[1][5]).toBe('Falla técnica');

    // Verificar INSERT tramo B
    const insertTramoB = mockClient.query.mock.calls.find(c =>
      typeof c[0] === 'string' &&
      c[0].includes('INSERT INTO remision_tramos_equipo') &&
      c[1][1] === 'eq-B'
    );
    expect(insertTramoB).toBeDefined();
    expect(insertTramoB[1][3]).toBeNull(); // El equipo entrante no tiene motivo de reemplazo
    expect(insertTramoB[1][5]).toBe(1475.6); // Apertura de B
    expect(insertTramoB[0]).toContain('$6, NULL'); // Cierre de B explícitamente NULL en SQL

    expect(result.tramos[0].horometro_cierre).toBe(1446.2);
    expect(result.tramos[1].horometro_apertura).toBe(1475.6);
  });

  // ═════════════════════════════════════════════════════════════════════════
  // PRUEBA 2: Apertura de B ingresada por el usuario (B tiene historial 1470.1, usuario pone 1475.6)
  // ═════════════════════════════════════════════════════════════════════════
  it('Prueba 2 — Apertura de B ingresada por el usuario: B con historial 1470.1, usuario captura 1475.6 -> Apertura guardada = 1475.6', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{
        id: 'rem-1',
        equipo_id: 'eq-A',
        fecha_servicio: '2026-08-01',
        estado: 'PENDIENTE',
        tiene_sustitucion: false,
        numero_remision: 'REM-1002',
        horometro_salida: '1445.3',
        horometro_regreso: '1446.2'
      }],
    });
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'eq-B', estado: 'OPERATIVO', marca: 'CAT', modelo: '416', serie: 'CAT-123' }],
    });
    // INSERT tramo A
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // UPDATE tiene_sustitucion
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // sincronizar eq-A
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-A', horometro_actual: '1445.3', fecha_horometro: '2026-08-01' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ horometro: '1446.2', fecha: '2026-08-04' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // INSERT tramo B
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // UPDATE remisiones
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // liberar eq-A
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'ALQUILADO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ total: '0' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // marcar eq-B ALQUILADO
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'OPERATIVO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // sincronizar eq-B
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-B', horometro_actual: '1475.6', fecha_horometro: '2026-08-05' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // SELECT tramos finales
    mockClient.query.mockResolvedValueOnce({
      rows: [
        { id: 't-1', equipo_id: 'eq-A', fecha_inicio: '2026-08-01', fecha_fin: '2026-08-04', dias_facturables: 4, horometro_apertura: 1445.3, horometro_cierre: 1446.2 },
        { id: 't-2', equipo_id: 'eq-B', fecha_inicio: '2026-08-05', fecha_fin: null, dias_facturables: null, horometro_apertura: 1475.6, horometro_cierre: null }
      ],
    });

    await service.reemplazarEquipo('rem-1', {
      equipo_nuevo_id: 'eq-B',
      fecha_efectiva: '2026-08-05',
      motivo: 'Reasignación',
      horometro_cierre_saliente: '1446.2',
      horometro_apertura_entrante: '1475.6' // Usuario ingresa lectura real
    }, null);

    // Comprobar que en remisiones se guardó horometro_salida = 1475.6 (y NO 1470.1 ni 1446.2)
    const updateRemCall = mockClient.query.mock.calls.find(c =>
      typeof c[0] === 'string' &&
      c[0].includes('UPDATE remisiones SET') &&
      c[0].includes('horometro_salida =')
    );
    expect(updateRemCall).toBeDefined();
    expect(updateRemCall[1][0]).toBe('eq-B');
    expect(updateRemCall[1][2]).toBe(1475.6);
  });

  // ═════════════════════════════════════════════════════════════════════════
  // PRUEBA 3: Máquina B sin historial previo (máquina nueva en 0 o primera asignación)
  // ═════════════════════════════════════════════════════════════════════════
  it('Prueba 3 — Máquina B sin historial: acepta apertura inicial ingresada por usuario (ej: 0.0) sin heredar de A', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{
        id: 'rem-1',
        equipo_id: 'eq-A',
        fecha_servicio: '2026-08-01',
        estado: 'PENDIENTE',
        tiene_sustitucion: false,
        numero_remision: 'REM-1003',
        horometro_salida: '500.0',
        horometro_regreso: '512.0'
      }],
    });
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'eq-B', estado: 'OPERATIVO', marca: 'Yale', modelo: 'GLP', serie: 'Y-001' }],
    });
    // INSERT tramo A
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // UPDATE tiene_sustitucion
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // sincronizar eq-A
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-A', horometro_actual: '500.0', fecha_horometro: '2026-08-01' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ horometro: '512.0', fecha: '2026-08-04' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // INSERT tramo B
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // UPDATE remisiones
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // liberar eq-A
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'ALQUILADO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ total: '0' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // marcar eq-B ALQUILADO
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'OPERATIVO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // sincronizar eq-B
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-B', horometro_actual: '0.0', fecha_horometro: '2026-08-05' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // SELECT tramos finales
    mockClient.query.mockResolvedValueOnce({
      rows: [
        { id: 't-1', equipo_id: 'eq-A', fecha_inicio: '2026-08-01', fecha_fin: '2026-08-04', dias_facturables: 4, horometro_apertura: 500.0, horometro_cierre: 512.0 },
        { id: 't-2', equipo_id: 'eq-B', fecha_inicio: '2026-08-05', fecha_fin: null, dias_facturables: null, horometro_apertura: 0.0, horometro_cierre: null }
      ],
    });

    const res = await service.reemplazarEquipo('rem-1', {
      equipo_nuevo_id: 'eq-B',
      fecha_efectiva: '2026-08-05',
      motivo: 'Máquina nueva asignada',
      horometro_cierre_saliente: '512.0',
      horometro_apertura_entrante: '0.0' // Lectura 0 válida para máquina nueva
    }, null);

    expect(res.tramos[1].horometro_apertura).toBe(0.0);
    expect(res.tramos[1].horometro_cierre).toBeNull();
  });

  // ═════════════════════════════════════════════════════════════════════════
  // PRUEBA 6: Error y rollback — reversión atómica si ocurre una excepción
  // ═════════════════════════════════════════════════════════════════════════
  it('Prueba 6 — Error y rollback: si una operación dentro de la transacción falla, se rechaza la promesa', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{
        id: 'rem-1',
        equipo_id: 'eq-A',
        fecha_servicio: '2026-08-01',
        estado: 'PENDIENTE',
        tiene_sustitucion: false,
        numero_remision: 'REM-1004',
        horometro_salida: '100.0'
      }],
    });
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'eq-B', estado: 'OPERATIVO', marca: 'CAT', modelo: '416', serie: 'CAT-123' }],
    });
    // Simular fallo de base de datos en el INSERT del tramo
    mockClient.query.mockRejectedValueOnce(new Error('DB_CONSTRAINT_VIOLATION'));

    await expect(
      service.reemplazarEquipo('rem-1', {
        equipo_nuevo_id: 'eq-B',
        fecha_efectiva: '2026-08-05',
        motivo: 'Fallo simulado',
        horometro_cierre_saliente: '105.0',
        horometro_apertura_entrante: '200.0'
      }, null)
    ).rejects.toThrow('DB_CONSTRAINT_VIOLATION');
  });

  // ═════════════════════════════════════════════════════════════════════════
  // PRUEBA 8: Sustituciones sucesivas A -> B -> C preservan cada tramo
  // ═════════════════════════════════════════════════════════════════════════
  it('Prueba 8 — Sustitución subsiguiente (A -> B -> C): cierra tramo B con su cierre y abre C con su apertura', async () => {
    // 1. SELECT remision (ya tiene tiene_sustitucion = TRUE y equipo_id = eq-B)
    mockClient.query.mockResolvedValueOnce({
      rows: [{
        id: 'rem-1',
        equipo_id: 'eq-B',
        fecha_servicio: '2026-08-01',
        estado: 'PENDIENTE',
        tiene_sustitucion: true,
        numero_remision: 'REM-1005',
        horometro_salida: '1475.6',
        horometro_regreso: null
      }],
    });
    // 2. SELECT equipo C
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 'eq-C', estado: 'OPERATIVO', marca: 'Hyster', modelo: 'H50', serie: 'H-999' }],
    });
    // 3. SELECT tramo vigente de B
    mockClient.query.mockResolvedValueOnce({
      rows: [{ id: 't-2', fecha_inicio: '2026-08-05' }],
    });
    // 4. UPDATE tramo vigente B (cierre = 1482.0)
    mockClient.query.mockResolvedValueOnce({ rows: [] });

    // 5. sincronizar eq-B
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-B', horometro_actual: '1475.6', fecha_horometro: '2026-08-05' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ horometro: '1482.0', fecha: '2026-08-09' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });

    // 6. INSERT tramo nuevo C (apertura = 3100.0)
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 7. UPDATE remisiones (equipo_id = eq-C, horometro_salida = 3100.0)
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 8. liberar eq-B
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'ALQUILADO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [{ total: '0' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 9. marcar eq-C ALQUILADO
    mockClient.query.mockResolvedValueOnce({ rows: [{ estado: 'OPERATIVO' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 10. sincronizar eq-C
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'eq-C', horometro_actual: '3100.0', fecha_horometro: '2026-08-10' }] });
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 11. SELECT tramos finales
    mockClient.query.mockResolvedValueOnce({
      rows: [
        { id: 't-1', equipo_id: 'eq-A', fecha_inicio: '2026-08-01', fecha_fin: '2026-08-04', dias_facturables: 4, horometro_apertura: 1445.3, horometro_cierre: 1446.2 },
        { id: 't-2', equipo_id: 'eq-B', fecha_inicio: '2026-08-05', fecha_fin: '2026-08-09', dias_facturables: 5, horometro_apertura: 1475.6, horometro_cierre: 1482.0 },
        { id: 't-3', equipo_id: 'eq-C', fecha_inicio: '2026-08-10', fecha_fin: null, dias_facturables: null, horometro_apertura: 3100.0, horometro_cierre: null }
      ],
    });

    const res = await service.reemplazarEquipo('rem-1', {
      equipo_nuevo_id: 'eq-C',
      fecha_efectiva: '2026-08-10',
      motivo: 'Segunda sustitución por potencia',
      horometro_cierre_saliente: '1482.0',
      horometro_apertura_entrante: '3100.0'
    }, null);

    expect(res.tramos).toHaveLength(3);
    // Tramo A intacto
    expect(res.tramos[0].horometro_cierre).toBe(1446.2);
    // Tramo B cerrado con su corte
    expect(res.tramos[1].horometro_apertura).toBe(1475.6);
    expect(res.tramos[1].horometro_cierre).toBe(1482.0);
    // Tramo C vigente con su apertura
    expect(res.tramos[2].horometro_apertura).toBe(3100.0);
    expect(res.tramos[2].horometro_cierre).toBeNull();
  });
});
