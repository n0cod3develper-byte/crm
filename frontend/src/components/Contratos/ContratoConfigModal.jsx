import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { Play } from 'lucide-react';
import { Modal } from '../common/Modal';
import { DIAS_ALERTA } from '../../constants/contratos';
import api from '../../lib/api';

export function ContratoConfigModal({ onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['contratos-config'],
    queryFn: async () => {
      const { data: respuesta } = await api.get('/contratos/config');
      return respuesta.data;
    },
  });

  React.useEffect(() => {
    if (data && !form) {
      setForm({
        dias_alertas: data.dias_alertas || [60, 30, 15, 7],
        dias_escalamiento: data.dias_escalamiento || [7],
        roles_destinatarios: data.roles_destinatarios || [],
        roles_escalamiento: data.roles_escalamiento || ['gerencia'],
        recordatorio_minutos: data.recordatorio_minutos ?? 1440,
        evento_dia_ajuste: data.evento_dia_ajuste !== false,
      });
    }
  }, [data, form]);

  const guardar = useMutation({
    mutationFn: (payload) => api.put('/contratos/config', payload),
    onSuccess: () => {
      toast.success('Configuración de alertas guardada');
      qc.invalidateQueries({ queryKey: ['contratos-config'] });
      qc.invalidateQueries({ queryKey: ['contratos-notificaciones'] });
      onClose();
    },
    onError: (error) => {
      toast.error(error.response?.data?.error?.message || 'No fue posible guardar la configuración');
    },
  });

  const ejecutar = useMutation({
    mutationFn: () => api.post('/contratos/jobs/ejecutar', { dryRun: true }),
    onSuccess: ({ data: respuesta }) => {
      const r = respuesta.data || {};
      toast.success(
        `Simulación completada: ${r.generacion?.emails || 0} correo(s), ${r.generacion?.calendarios || 0} evento(s)`
      );
    },
    onError: (error) => {
      toast.error(error.response?.data?.error?.message || 'No fue posible ejecutar la simulación');
    },
  });

  if (isLoading || !form) {
    return (
      <Modal title="Alertas de contratos" onClose={onClose} maxWidth="640px">
        <div style={{ padding: '2rem', textAlign: 'center' }}>Cargando configuración...</div>
      </Modal>
    );
  }

  const toggleDia = (dia) => {
    if (dia === 30) return;
    setForm((anterior) => ({
      ...anterior,
      dias_alertas: anterior.dias_alertas.includes(dia)
        ? anterior.dias_alertas.filter((valor) => valor !== dia)
        : [...anterior.dias_alertas, dia].sort((a, b) => b - a),
    }));
  };

  const toggleEscalamiento = (dia) => {
    setForm((anterior) => ({
      ...anterior,
      dias_escalamiento: anterior.dias_escalamiento.includes(dia)
        ? anterior.dias_escalamiento.filter((valor) => valor !== dia)
        : [...anterior.dias_escalamiento, dia],
    }));
  };

  const rolesDisponibles = data.roles_disponibles || [];
  const seleccionMultiple = (valor, campo) =>
    setForm((anterior) => ({
      ...anterior,
      [campo]: Array.from(valor.target.selectedOptions).map((opcion) => opcion.value),
    }));

  const label = {
    display: 'block',
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    color: 'var(--text-secondary)',
    marginBottom: '0.35rem',
  };

  return (
    <Modal
      title="Alertas y calendario de contratos"
      onClose={onClose}
      maxWidth="680px"
      footer={
        <>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => ejecutar.mutate()}
            disabled={ejecutar.isPending}
          >
            <Play size={14} /> {ejecutar.isPending ? 'Ejecutando...' : 'Simular job'}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => guardar.mutate(form)}
            disabled={guardar.isPending}
          >
            {guardar.isPending ? 'Guardando...' : 'Guardar configuración'}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: '1.1rem' }}>
        <div>
          <label style={label}>Correos de aviso previo</label>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            {DIAS_ALERTA.map((dia) => (
              <label
                key={dia.value}
                style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: 'var(--text-sm)' }}
              >
                <input
                  type="checkbox"
                  checked={form.dias_alertas.includes(dia.value)}
                  disabled={dia.value === 30}
                  onChange={() => toggleDia(dia.value)}
                />
                {dia.label}
                {dia.value === 30 && (
                  <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>(siempre activo)</span>
                )}
              </label>
            ))}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>
            El aviso de 30 días se mantiene siempre para dar tiempo a la gestión.
          </small>
        </div>

        <div>
          <label style={label}>Escalamiento a Gerencia</label>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            {DIAS_ALERTA.filter((dia) => form.dias_alertas.includes(dia.value)).map((dia) => (
              <label
                key={dia.value}
                style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: 'var(--text-sm)' }}
              >
                <input
                  type="checkbox"
                  checked={form.dias_escalamiento.includes(dia.value)}
                  onChange={() => toggleEscalamiento(dia.value)}
                />
                {dia.label}
              </label>
            ))}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>
            Los contratos vencidos siempre escalan a los roles de escalamiento.
          </small>
        </div>

        <div>
          <label style={label}>Roles que reciben copia de las alertas</label>
          <select
            className="input"
            multiple
            size={5}
            value={form.roles_destinatarios}
            onChange={(e) => seleccionMultiple(e, 'roles_destinatarios')}
          >
            {rolesDisponibles.map((rol) => (
              <option key={rol.slug} value={rol.slug}>
                {rol.nombre} ({rol.slug})
              </option>
            ))}
          </select>
          <small style={{ color: 'var(--text-muted)' }}>
            Además de los responsables del contrato.
          </small>
        </div>

        <div>
          <label style={label}>Roles de escalamiento</label>
          <select
            className="input"
            multiple
            size={5}
            value={form.roles_escalamiento}
            onChange={(e) => seleccionMultiple(e, 'roles_escalamiento')}
          >
            {rolesDisponibles.map((rol) => (
              <option key={rol.slug} value={rol.slug}>
                {rol.nombre} ({rol.slug})
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: '1rem' }}>
          <div>
            <label style={label}>Recordatorio del evento (minutos antes)</label>
            <input
              type="number"
              min="0"
              max="10080"
              step="15"
              className="input"
              value={form.recordatorio_minutos}
              onChange={(e) =>
                setForm({ ...form, recordatorio_minutos: Number(e.target.value) })
              }
            />
            <small style={{ color: 'var(--text-muted)' }}>
              1440 = un día. 0 desactiva el recordatorio.
            </small>
          </div>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: 'var(--text-sm)' }}>
              <input
                type="checkbox"
                checked={form.evento_dia_ajuste}
                onChange={(e) => setForm({ ...form, evento_dia_ajuste: e.target.checked })}
              />
              Crear evento de calendario el día del ajuste
            </label>
          </div>
        </div>

        <div
          style={{
            padding: '0.75rem 0.9rem',
            borderRadius: '8px',
            background: 'var(--bg-tertiary)',
            fontSize: 'var(--text-xs)',
            color: 'var(--text-secondary)',
            lineHeight: 1.6,
          }}
        >
          El job se ejecuta todos los días a las 07:00 (America/Bogota). La simulación no envía
          correos ni crea eventos; solo calcula las alertas que se generarían.
        </div>
      </div>
    </Modal>
  );
}
