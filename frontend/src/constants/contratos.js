export const ESTADOS_CONTRATO = [
  { value: 'VIGENTE', label: 'Vigente', color: '#15803d', background: '#dcfce7' },
  { value: 'POR_AJUSTAR', label: 'Por ajustar', color: '#b45309', background: '#fef3c7' },
  { value: 'VENCIDO', label: 'Vencido', color: '#b91c1c', background: '#fee2e2' },
  { value: 'TERMINADO', label: 'Terminado', color: '#475569', background: '#e2e8f0' },
  { value: 'ANULADO', label: 'Anulado', color: '#64748b', background: '#f1f5f9' },
];

export const TIPOS_ALERTA_LABEL = {
  'T-60': 'Aviso 60 días',
  'T-30': 'Aviso 30 días',
  'T-15': 'Aviso 15 días',
  'T-7': 'Aviso 7 días',
  VENCIDO: 'Ajuste vencido',
  DIA_AJUSTE: 'Día del ajuste',
};

export const CRITERIOS_AJUSTE = [
  { value: 'PORCENTAJE', label: 'Porcentaje fijo' },
  { value: 'IPC', label: 'IPC' },
  { value: 'FIJO', label: 'Valor fijo' },
  { value: 'OTRO', label: 'Otro' },
];

export const DIAS_ALERTA = [
  { value: 60, label: '60 días' },
  { value: 30, label: '30 días' },
  { value: 15, label: '15 días' },
  { value: 7, label: '7 días' },
];

export function formatoMoneda(valor, moneda = 'COP') {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return '—';
  try {
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: moneda || 'COP',
      minimumFractionDigits: 2,
    }).format(numero);
  } catch {
    return `${moneda} ${numero.toLocaleString('es-CO')}`;
  }
}

function fechaMs(valor) {
  const timestamp = new Date(valor || 0).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function obtenerAvisosCalendario(contrato) {
  if (!contrato?.responsables?.length || !contrato?.alertas?.length) return [];

  const alertasDelCiclo = contrato.alertas.filter(
    (alerta) =>
      alerta.canal === 'CALENDARIO' && alerta.ciclo_ajuste === contrato.fecha_proximo_ajuste
  );

  return contrato.responsables
    .map((responsable) => {
      const propias = alertasDelCiclo.filter(
        (alerta) => alerta.usuario_id === responsable.usuario_id
      );
      const errores403 = propias.filter(
        (alerta) => alerta.estado === 'ERROR' && String(alerta.ultimo_error_codigo) === '403'
      );
      if (!errores403.length) return null;

      const ultimoError = errores403.reduce((masReciente, alerta) =>
        fechaMs(alerta.updated_at) > fechaMs(masReciente.updated_at) ? alerta : masReciente
      );
      const ultimoExito = propias
        .filter((alerta) => alerta.estado === 'ENVIADA')
        .reduce(
          (masReciente, alerta) =>
            fechaMs(alerta.updated_at) > fechaMs(masReciente?.updated_at)
              ? alerta
              : masReciente,
          null
        );

      if (ultimoExito && fechaMs(ultimoExito.updated_at) > fechaMs(ultimoError.updated_at)) {
        return null;
      }

      return {
        usuario_id: responsable.usuario_id,
        nombre: responsable.nombre,
        email: responsable.email,
        mensaje: ultimoError.ultimo_error,
      };
    })
    .filter(Boolean);
}

export function formatoFecha(valor) {
  if (!valor) return '—';
  const texto = String(valor).slice(0, 10);
  const [anio, mes, dia] = texto.split('-');
  if (!anio || !mes || !dia) return texto;
  return `${dia}/${mes}/${anio}`;
}
