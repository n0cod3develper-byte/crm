export const ESTADOS_CONTRATO = ['VIGENTE', 'TERMINADO', 'ANULADO'];

export const ESTADOS_CALCULADOS = [
  'VIGENTE',
  'POR_AJUSTAR',
  'VENCIDO',
  'TERMINADO',
  'ANULADO',
];

export const TIPOS_ALERTA = ['T-60', 'T-30', 'T-15', 'T-7', 'VENCIDO', 'DIA_AJUSTE'];

export const TIPOS_PREAVISO = ['T-60', 'T-30', 'T-15', 'T-7'];

export const CANALES_ALERTA = ['EMAIL', 'CALENDARIO'];

export const DIAS_ALERTA_PERMITIDOS = [60, 30, 15, 7];

export const PRIORIDAD_ALERTA = {
  VENCIDO: 0,
  'T-7': 1,
  'T-15': 2,
  'T-30': 3,
  'T-60': 4,
  DIA_AJUSTE: 5,
};

export const TIPOS_RESPONSABLE = ['PRINCIPAL', 'COPIA'];

export const CONFIG_DEFAULT = {
  dias_alertas: [60, 30, 15, 7],
  dias_escalamiento: [7],
  roles_destinatarios: [],
  roles_escalamiento: ['gerencia'],
  recordatorio_minutos: 1440,
  evento_dia_ajuste: true,
};

export const ALERT_LOCK_KEY = 987654321;

export const ESTADO_CALCULADO_SQL = `
  CASE
    WHEN c.estado = 'ANULADO' THEN 'ANULADO'
    WHEN c.estado = 'TERMINADO' OR (c.fecha_fin IS NOT NULL AND c.fecha_fin < CURRENT_DATE) THEN 'TERMINADO'
    WHEN c.fecha_proximo_ajuste < CURRENT_DATE THEN 'VENCIDO'
    WHEN c.fecha_proximo_ajuste <= CURRENT_DATE + 60 THEN 'POR_AJUSTAR'
    ELSE 'VIGENTE'
  END
`;

export function tipoAlertaDesdeDias(dias) {
  return `T-${dias}`;
}

/**
 * Tipo de alerta de preaviso para una diferencia en días.
 * El día del ajuste (0) es una alerta propia (`DIA_AJUSTE`): usar `T-7`
 * chocaba con el correo T-7 ya enviado en el mismo ciclo y el INSERT
 * (ON CONFLICT DO NOTHING) no generaba correo el día del ajuste.
 */
export function tipoParaDiferencia(dias, configurados = DIAS_ALERTA_PERMITIDOS) {
  if (dias < 0) return 'VENCIDO';
  if (dias === 0) return 'DIA_AJUSTE';
  const candidatos = [...new Set(configurados)]
    .filter((dia) => Number(dia) >= dias)
    .sort((a, b) => Number(a) - Number(b));
  if (!candidatos.length) return null;
  return `T-${candidatos[0]}`;
}

export function diasDesdeTipo(tipo) {
  const match = /^T-(\d+)$/.exec(tipo || '');
  return match ? Number(match[1]) : null;
}
