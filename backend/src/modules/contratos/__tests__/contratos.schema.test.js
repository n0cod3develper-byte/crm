import { crearContratoSchema, actualizarContratoSchema } from '../contratos.schema.js';

const base = {
  empresa_id: '11111111-1111-4111-8111-111111111111',
  codigo: 'C-001',
  fecha_inicio: '2026-01-01',
  fecha_fin: '2026-12-31',
  periodicidad_ajuste_meses: 12,
  fecha_proximo_ajuste: '2026-06-01',
  tarifa_vigente: 1000000,
  responsables: [{ usuario_id: '22222222-2222-4222-8222-222222222222', tipo: 'PRINCIPAL' }],
};

describe('Contratos: coherencia de fechas', () => {
  it('acepta un próximo ajuste dentro de la vigencia', () => {
    expect(crearContratoSchema.safeParse(base).success).toBe(true);
  });

  it('rechaza un próximo ajuste posterior a la fecha de fin', () => {
    const resultado = crearContratoSchema.safeParse({
      ...base,
      fecha_proximo_ajuste: '2027-12-16',
      fecha_fin: '2027-01-16',
    });
    expect(resultado.success).toBe(false);
    expect(resultado.error.issues[0].path).toEqual(['fecha_proximo_ajuste']);
  });

  it('rechaza una fecha de fin anterior al inicio', () => {
    const resultado = crearContratoSchema.safeParse({
      ...base,
      fecha_inicio: '2026-06-01',
      fecha_fin: '2026-01-01',
      fecha_proximo_ajuste: '2026-06-01',
    });
    expect(resultado.success).toBe(false);
    expect(resultado.error.issues[0].path).toEqual(['fecha_fin']);
  });

  it('valida el ciclo cuando la edición envía ambas fechas', () => {
    expect(
      actualizarContratoSchema.safeParse({
        fecha_fin: '2026-12-31',
        fecha_proximo_ajuste: '2027-06-01',
      }).success
    ).toBe(false);
    expect(
      actualizarContratoSchema.safeParse({
        fecha_fin: '2027-12-31',
        fecha_proximo_ajuste: '2027-06-01',
      }).success
    ).toBe(true);
  });

  it('no bloquea ediciones que no tocan las fechas', () => {
    expect(
      actualizarContratoSchema.safeParse({ observaciones: 'Ajuste de texto' }).success
    ).toBe(true);
  });
});
