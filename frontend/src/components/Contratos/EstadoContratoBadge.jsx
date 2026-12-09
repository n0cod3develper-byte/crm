import React from 'react';
import { ESTADOS_CONTRATO } from '../../constants/contratos';

export function EstadoContratoBadge({ estado, dias }) {
  const config = ESTADOS_CONTRATO.find((item) => item.value === estado) || {
    label: estado || '—',
    color: '#475569',
    background: '#e2e8f0',
  };

  return (
    <span
      className="badge"
      style={{
        color: config.color,
        background: config.background,
        border: `1px solid ${config.color}22`,
        whiteSpace: 'nowrap',
        fontWeight: 600,
      }}
    >
      {config.label}
      {estado === 'POR_AJUSTAR' && Number.isFinite(Number(dias)) ? ` · ${dias} d` : ''}
      {estado === 'VENCIDO' && Number.isFinite(Number(dias)) ? ` · ${Math.abs(dias)} d` : ''}
    </span>
  );
}
