import { tipoParaDiferencia } from '../contratos.constants.js';

describe('Contratos: tipo de alerta por diferencia de días', () => {
  const configurados = [60, 30, 15, 7];

  it('el día del ajuste genera DIA_AJUSTE y no T-7', () => {
    expect(tipoParaDiferencia(0, configurados)).toBe('DIA_AJUSTE');
  });

  it('elige el siguiente preaviso configurado', () => {
    expect(tipoParaDiferencia(45, configurados)).toBe('T-60');
    expect(tipoParaDiferencia(5, configurados)).toBe('T-7');
    expect(tipoParaDiferencia(30, configurados)).toBe('T-30');
  });

  it('marca VENCIDO en fechas pasadas y null fuera de rango', () => {
    expect(tipoParaDiferencia(-1, configurados)).toBe('VENCIDO');
    expect(tipoParaDiferencia(61, configurados)).toBeNull();
  });
});
