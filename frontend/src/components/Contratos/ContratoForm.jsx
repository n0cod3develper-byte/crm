import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { Modal } from '../common/Modal';
import { SearchableSelect } from '../ui/SearchableSelect';
import { CRITERIOS_AJUSTE } from '../../constants/contratos';
import api from '../../lib/api';

function sumarMeses(fecha, meses) {
  if (!fecha) return '';
  const base = new Date(`${fecha}T00:00:00`);
  if (Number.isNaN(base.getTime())) return '';
  const dia = base.getDate();
  base.setMonth(base.getMonth() + Number(meses || 0));
  if (base.getDate() < dia) base.setDate(0);
  const anio = base.getFullYear();
  const mes = String(base.getMonth() + 1).padStart(2, '0');
  const diaFinal = String(base.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${diaFinal}`;
}

function estadoInicial(contrato) {
  const principal = contrato?.responsables?.find((r) => r.tipo === 'PRINCIPAL');
  const copias = (contrato?.responsables || [])
    .filter((r) => r.tipo === 'COPIA')
    .map((r) => r.usuario_id);

  return {
    empresa_id: contrato?.empresa_id || '',
    codigo: contrato?.codigo || '',
    objeto: contrato?.objeto || '',
    fecha_inicio: contrato?.fecha_inicio || '',
    fecha_fin: contrato?.fecha_fin || '',
    periodicidad_ajuste_meses: contrato?.periodicidad_ajuste_meses || 12,
    fecha_proximo_ajuste: contrato?.fecha_proximo_ajuste || '',
    tarifa_vigente: contrato?.tarifa_vigente ?? '',
    moneda: contrato?.moneda || 'COP',
    unidad_tarifa: contrato?.unidad_tarifa || '',
    criterio_ajuste: contrato?.criterio_ajuste || '',
    valor_criterio: contrato?.valor_criterio ?? '',
    documento_url: contrato?.documento_url || '',
    observaciones: contrato?.observaciones || '',
    principal: principal?.usuario_id || '',
    copias,
  };
}

export function ContratoForm({ contrato, onClose, onSaved }) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState(() => estadoInicial(contrato));
  const [empresaInicial] = React.useState(
    contrato
      ? {
          id: contrato.empresa_id,
          name: contrato.empresa_nombre,
          nit: contrato.empresa_nit,
        }
      : null
  );

  const { data: usuarios = [] } = useQuery({
    queryKey: ['contratos-usuarios'],
    queryFn: async () => {
      const { data } = await api.get('/contratos/usuarios');
      return data.data || [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const mutation = useMutation({
    mutationFn: (payload) =>
      contrato
        ? api.put(`/contratos/${contrato.id}`, payload)
        : api.post('/contratos', payload),
    onSuccess: () => {
      toast.success(contrato ? 'Contrato actualizado' : 'Contrato creado');
      qc.invalidateQueries({ queryKey: ['contratos'] });
      qc.invalidateQueries({ queryKey: ['contratos-resumen'] });
      qc.invalidateQueries({ queryKey: ['contrato', contrato?.id] });
      onSaved?.();
      onClose();
    },
    onError: (error) => {
      toast.error(error.response?.data?.error?.message || 'No fue posible guardar el contrato');
    },
  });

  const actualizar = (nombre, valor) => {
    setForm((anterior) => {
      const siguiente = { ...anterior, [nombre]: valor };
      if (
        !contrato &&
        (nombre === 'fecha_inicio' || nombre === 'periodicidad_ajuste_meses') &&
        !anterior.fecha_proximo_ajuste
      ) {
        siguiente.fecha_proximo_ajuste = sumarMeses(
          siguiente.fecha_inicio,
          siguiente.periodicidad_ajuste_meses
        );
      }
      return siguiente;
    });
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!form.empresa_id) return toast.error('Seleccione la empresa');
    if (!form.codigo.trim()) return toast.error('El código es obligatorio');
    if (!form.fecha_inicio) return toast.error('La fecha de inicio es obligatoria');
    if (form.fecha_fin && form.fecha_fin < form.fecha_inicio) {
      return toast.error('La fecha de fin no puede ser anterior a la fecha de inicio');
    }
    if (form.fecha_fin && form.fecha_proximo_ajuste > form.fecha_fin) {
      return toast.error('El próximo ajuste no puede ser posterior a la fecha de fin');
    }
    if (!form.principal) return toast.error('Seleccione el responsable principal');
    if (form.tarifa_vigente === '' || Number.isNaN(Number(form.tarifa_vigente))) {
      return toast.error('Ingrese una tarifa válida');
    }

    const responsables = [
      { usuario_id: form.principal, tipo: 'PRINCIPAL' },
      ...form.copias
        .filter((id) => id !== form.principal)
        .map((id) => ({ usuario_id: id, tipo: 'COPIA' })),
    ];

    mutation.mutate({
      empresa_id: form.empresa_id,
      codigo: form.codigo.trim().toUpperCase(),
      objeto: form.objeto || null,
      fecha_inicio: form.fecha_inicio,
      fecha_fin: form.fecha_fin || null,
      periodicidad_ajuste_meses: Number(form.periodicidad_ajuste_meses),
      fecha_proximo_ajuste: form.fecha_proximo_ajuste || null,
      tarifa_vigente: Number(form.tarifa_vigente),
      moneda: form.moneda || 'COP',
      unidad_tarifa: form.unidad_tarifa || null,
      criterio_ajuste: form.criterio_ajuste || null,
      valor_criterio: form.valor_criterio === '' ? null : Number(form.valor_criterio),
      documento_url: form.documento_url || null,
      observaciones: form.observaciones || null,
      responsables,
    });
  };

  const label = {
    display: 'block',
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    color: 'var(--text-secondary)',
    marginBottom: '0.35rem',
  };
  const grid = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
    gap: '0.9rem',
  };
  const full = { gridColumn: '1 / -1' };

  return (
    <Modal
      title={contrato ? `Editar contrato ${contrato.codigo}` : 'Nuevo contrato'}
      onClose={onClose}
      maxWidth="880px"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            form="contrato-form"
            className="btn btn--primary"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? 'Guardando...' : contrato ? 'Guardar cambios' : 'Crear contrato'}
          </button>
        </>
      }
    >
      <form id="contrato-form" onSubmit={handleSubmit}>
        <div style={grid}>
          <div style={full}>
            <label style={label}>Empresa *</label>
            <SearchableSelect
              value={form.empresa_id}
              initialItem={empresaInicial}
              onChange={(valor) => actualizar('empresa_id', valor ? String(valor) : '')}
              fetchFn={async (termino) => {
                const { data } = await api.get('/companies', {
                  params: { search: termino || undefined, limit: 20 },
                });
                return data.data || [];
              }}
              getOptionLabel={(item) => `${item.name}${item.nit ? ` · ${item.nit}` : ''}`}
              renderOption={(item) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{item.name}</div>
                  {item.nit && (
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      NIT {item.nit}
                    </div>
                  )}
                </div>
              )}
              placeholder="Buscar empresa por nombre o NIT..."
            />
          </div>

          <div>
            <label style={label}>Código del contrato *</label>
            <input
              className="input"
              value={form.codigo}
              onChange={(e) => actualizar('codigo', e.target.value)}
              placeholder="Ej: CT-2026-001"
              maxLength={50}
              required
            />
            <small style={{ color: 'var(--text-muted)' }}>Único por empresa.</small>
          </div>

          <div>
            <label style={label}>Moneda</label>
            <select
              className="input"
              value={form.moneda}
              onChange={(e) => actualizar('moneda', e.target.value)}
            >
              <option value="COP">COP</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
          </div>

          <div style={full}>
            <label style={label}>Objeto del contrato</label>
            <textarea
              className="input"
              rows={2}
              value={form.objeto}
              onChange={(e) => actualizar('objeto', e.target.value)}
              placeholder="Descripción breve del servicio u objeto contractual"
              maxLength={2000}
            />
          </div>

          <div>
            <label style={label}>Fecha de inicio *</label>
            <input
              type="date"
              className="input"
              value={form.fecha_inicio}
              onChange={(e) => actualizar('fecha_inicio', e.target.value)}
              required
            />
          </div>

          <div>
            <label style={label}>Fecha de fin</label>
            <input
              type="date"
              className="input"
              value={form.fecha_fin}
              onChange={(e) => actualizar('fecha_fin', e.target.value)}
            />
          </div>

          <div>
            <label style={label}>Periodicidad del ajuste (meses) *</label>
            <input
              type="number"
              min="1"
              max="60"
              className="input"
              value={form.periodicidad_ajuste_meses}
              onChange={(e) => actualizar('periodicidad_ajuste_meses', e.target.value)}
              required
            />
          </div>

          <div>
            <label style={label}>Próximo ajuste</label>
            <input
              type="date"
              className="input"
              value={form.fecha_proximo_ajuste}
              onChange={(e) => actualizar('fecha_proximo_ajuste', e.target.value)}
            />
            <small style={{ color: 'var(--text-muted)' }}>
              Si se deja vacío, se calcula con inicio + periodicidad.
            </small>
          </div>

          <div>
            <label style={label}>Tarifa vigente *</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="input"
              value={form.tarifa_vigente}
              onChange={(e) => actualizar('tarifa_vigente', e.target.value)}
              placeholder="0.00"
              required
            />
          </div>

          <div>
            <label style={label}>Unidad de la tarifa</label>
            <input
              className="input"
              value={form.unidad_tarifa}
              onChange={(e) => actualizar('unidad_tarifa', e.target.value)}
              placeholder="Ej: MENSUAL, HORA, VIAJE"
              maxLength={50}
            />
          </div>

          <div>
            <label style={label}>Criterio de ajuste</label>
            <select
              className="input"
              value={form.criterio_ajuste}
              onChange={(e) => actualizar('criterio_ajuste', e.target.value)}
            >
              <option value="">Sin definir</option>
              {CRITERIOS_AJUSTE.map((criterio) => (
                <option key={criterio.value} value={criterio.value}>
                  {criterio.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={label}>Valor del criterio</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="input"
              value={form.valor_criterio}
              onChange={(e) => actualizar('valor_criterio', e.target.value)}
              placeholder="Ej: 8.5 (% o valor según el criterio)"
            />
          </div>

          <div>
            <label style={label}>Responsable principal *</label>
            <select
              className="input"
              value={form.principal}
              onChange={(e) => actualizar('principal', e.target.value)}
              required
            >
              <option value="">Seleccione un usuario</option>
              {usuarios.map((usuario) => (
                <option key={usuario.id} value={usuario.id}>
                  {usuario.nombre} · {usuario.email}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={label}>Responsables en copia</label>
            <select
              className="input"
              multiple
              size={4}
              value={form.copias}
              onChange={(e) =>
                actualizar(
                  'copias',
                  Array.from(e.target.selectedOptions).map((opcion) => opcion.value)
                )
              }
            >
              {usuarios
                .filter((usuario) => usuario.id !== form.principal)
                .map((usuario) => (
                  <option key={usuario.id} value={usuario.id}>
                    {usuario.nombre} · {usuario.email}
                  </option>
                ))}
            </select>
            <small style={{ color: 'var(--text-muted)' }}>
              Reciben las alertas por correo y eventos de calendario.
            </small>
          </div>

          <div style={full}>
            <label style={label}>URL externa del documento (opcional)</label>
            <input
              className="input"
              value={form.documento_url}
              onChange={(e) => actualizar('documento_url', e.target.value)}
              placeholder="https://..."
            />
            <small style={{ color: 'var(--text-muted)' }}>
              Para adjuntar el PDF al CRM, guárdelo primero y use la pestaña Documento.
            </small>
          </div>

          <div style={full}>
            <label style={label}>Observaciones</label>
            <textarea
              className="input"
              rows={3}
              value={form.observaciones}
              onChange={(e) => actualizar('observaciones', e.target.value)}
              maxLength={2000}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
