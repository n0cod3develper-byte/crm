import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  Download,
  Eye,
  FileSignature,
  Pencil,
  Plus,
  Settings,
  Upload,
  RefreshCw,
} from 'lucide-react';
import { Topbar } from '../../components/layout/Topbar';
import { ContratoForm } from '../../components/Contratos/ContratoForm';
import { ContratoDetalle } from '../../components/Contratos/ContratoDetalle';
import { ContratoConfigModal } from '../../components/Contratos/ContratoConfigModal';
import { ContratoImportModal } from '../../components/Contratos/ContratoImportModal';
import { EstadoContratoBadge } from '../../components/Contratos/EstadoContratoBadge';
import { ESTADOS_CONTRATO, formatoFecha, formatoMoneda } from '../../constants/contratos';
import { usePermissions } from '../../contexts/PermissionsContext';
import api from '../../lib/api';

const PAGE_SIZE = 25;

export function ContratosPage() {
  const qc = useQueryClient();
  const { puede, esAdmin } = usePermissions();
  const [searchParams] = useSearchParams();

  const [search, setSearch] = React.useState(() => searchParams.get('search') || '');
  const [estado, setEstado] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [nuevoAbierto, setNuevoAbierto] = React.useState(false);
  const [editando, setEditando] = React.useState(null);
  const [detalleId, setDetalleId] = React.useState(null);
  const [configAbierto, setConfigAbierto] = React.useState(false);
  const [importAbierto, setImportAbierto] = React.useState(false);
  const [exportando, setExportando] = React.useState(false);

  // Permite abrir el listado filtrado desde la búsqueda global o la campana.
  React.useEffect(() => {
    const desdeUrl = searchParams.get('search');
    if (desdeUrl !== null) {
      setSearch(desdeUrl);
      setPage(1);
    }
  }, [searchParams]);

  const { data, isLoading } = useQuery({
    queryKey: ['contratos', search, estado, page],
    queryFn: async () => {
      const { data: respuesta } = await api.get('/contratos', {
        params: {
          page,
          limit: PAGE_SIZE,
          search: search || undefined,
          estado: estado || undefined,
        },
      });
      return respuesta;
    },
  });

  const { data: resumen } = useQuery({
    queryKey: ['contratos-resumen'],
    queryFn: async () => {
      const { data: respuesta } = await api.get('/contratos/resumen');
      return respuesta.data;
    },
  });

  const contratos = data?.data || [];
  const pagination = data?.pagination || { page: 1, totalPages: 1, total: 0 };

  const invalidar = () => {
    qc.invalidateQueries({ queryKey: ['contratos'] });
    qc.invalidateQueries({ queryKey: ['contratos-resumen'] });
  };

  const abrirEdicion = async (contrato) => {
    try {
      toast.loading('Cargando contrato...', { id: 'cargar-contrato' });
      const { data: respuesta } = await api.get(`/contratos/${contrato.id}`);
      toast.dismiss('cargar-contrato');
      setEditando(respuesta.data);
    } catch {
      toast.dismiss('cargar-contrato');
      toast.error('No fue posible cargar el contrato');
    }
  };

  const exportar = async () => {
    setExportando(true);
    try {
      const respuesta = await api.get('/contratos/exportar', {
        params: { search: search || undefined, estado: estado || undefined },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(respuesta.data);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `contratos-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('No fue posible exportar los contratos');
    } finally {
      setExportando(false);
    }
  };

  const tarjetas = [
    { label: 'Contratos totales', valor: resumen?.total ?? 0, color: '#1e3a5f' },
    { label: 'Vigentes', valor: resumen?.vigentes ?? 0, color: '#15803d' },
    { label: 'Por ajustar (60 días)', valor: resumen?.por_ajustar ?? 0, color: '#b45309' },
    { label: 'Ajuste vencido', valor: resumen?.vencidos ?? 0, color: '#b91c1c' },
  ];

  return (
    <div className="app-layout">
      <Topbar
        title="Control de Contratos"
        subtitle={`Seguimiento de contratos y ajustes anuales de tarifa (${pagination.total} registrados)`}
        rightContent={
          <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {puede('contratos', 'exportar') && (
              <button className="btn btn--secondary" onClick={exportar} disabled={exportando}>
                <Download size={16} /> {exportando ? 'Exportando...' : 'Exportar'}
              </button>
            )}
            {puede('contratos', 'crear') && (
              <button className="btn btn--secondary" onClick={() => setImportAbierto(true)}>
                <Upload size={16} /> Importar
              </button>
            )}
            {esAdmin() && puede('contratos', 'editar') && (
              <button className="btn btn--secondary" onClick={() => setConfigAbierto(true)}>
                <Settings size={16} /> Alertas
              </button>
            )}
            {puede('contratos', 'crear') && (
              <button className="btn btn--primary" onClick={() => setNuevoAbierto(true)}>
                <Plus size={16} /> Nuevo contrato
              </button>
            )}
          </div>
        }
      />

      <main className="main-content">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: '0.75rem',
            marginBottom: '1.25rem',
          }}
        >
          {tarjetas.map((tarjeta) => (
            <div
              key={tarjeta.label}
              className="card"
              style={{ padding: '1rem', borderLeft: `4px solid ${tarjeta.color}` }}
            >
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--text-muted)',
                  textTransform: 'uppercase',
                  fontWeight: 600,
                  letterSpacing: '0.4px',
                }}
              >
                {tarjeta.label}
              </div>
              <div style={{ fontSize: '1.75rem', fontWeight: 700, color: tarjeta.color }}>
                {tarjeta.valor}
              </div>
            </div>
          ))}
        </div>

        <div
          style={{
            background: 'var(--bg-elevated)',
            padding: '1rem',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--border-color)',
            marginBottom: '1rem',
            display: 'flex',
            gap: '0.75rem',
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <div style={{ position: 'relative', flex: '1 1 260px', minWidth: '220px' }}>
            <input
              className="input"
              style={{ paddingLeft: '2.3rem' }}
              placeholder="Buscar por código, empresa, NIT u objeto..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <FileSignature
              size={16}
              style={{
                position: 'absolute',
                left: '0.8rem',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
          </div>
          <select
            className="input"
            style={{ flex: '0 1 190px' }}
            value={estado}
            onChange={(e) => {
              setEstado(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Todos los estados</option>
            {ESTADOS_CONTRATO.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={invalidar}
            title="Actualizar"
          >
            <RefreshCw size={15} />
          </button>
        </div>

        <div className="table-wrapper">
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {['Empresa', 'Código', 'Próximo ajuste', 'Tarifa vigente', 'Responsable', 'Estado', ''].map(
                  (titulo) => (
                    <th
                      key={titulo}
                      style={{
                        textAlign: 'left',
                        padding: '0.7rem 0.75rem',
                        borderBottom: '1px solid var(--border-color)',
                        fontSize: 'var(--text-xs)',
                        textTransform: 'uppercase',
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {titulo}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} style={{ padding: '2rem', textAlign: 'center' }}>
                    Cargando contratos...
                  </td>
                </tr>
              ) : contratos.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}
                  >
                    No hay contratos que coincidan con los filtros.
                  </td>
                </tr>
              ) : (
                contratos.map((contrato) => (
                  <tr key={contrato.id}>
                    <td style={{ padding: '0.7rem 0.75rem', borderBottom: '1px solid var(--border-color)' }}>
                      <div style={{ fontWeight: 600 }}>{contrato.empresa_nombre}</div>
                      {contrato.empresa_nit && (
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          NIT {contrato.empresa_nit}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', borderBottom: '1px solid var(--border-color)' }}>
                      <button
                        type="button"
                        onClick={() => setDetalleId(contrato.id)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--clr-primary-600)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      >
                        {contrato.codigo}
                      </button>
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', borderBottom: '1px solid var(--border-color)' }}>
                      <div>{formatoFecha(contrato.fecha_proximo_ajuste)}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {contrato.dias_para_ajuste === null
                          ? ''
                          : `${contrato.dias_para_ajuste} días`}
                      </div>
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', borderBottom: '1px solid var(--border-color)' }}>
                      {formatoMoneda(contrato.tarifa_vigente, contrato.moneda)}
                      {contrato.unidad_tarifa ? (
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {contrato.unidad_tarifa}
                        </div>
                      ) : null}
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', borderBottom: '1px solid var(--border-color)' }}>
                      {contrato.responsable_principal_nombre || '—'}
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', borderBottom: '1px solid var(--border-color)' }}>
                      <EstadoContratoBadge
                        estado={contrato.estado}
                        dias={contrato.dias_para_ajuste}
                      />
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', borderBottom: '1px solid var(--border-color)', textAlign: 'right' }}>
                      <div style={{ display: 'flex', gap: '0.3rem', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          title="Ver detalle"
                          onClick={() => setDetalleId(contrato.id)}
                        >
                          <Eye size={15} />
                        </button>
                        {puede('contratos', 'editar') && contrato.estado_contractual !== 'ANULADO' && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            title="Editar"
                            onClick={() => abrirEdicion(contrato)}
                          >
                            <Pencil size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: '0.8rem',
            gap: '1rem',
          }}
        >
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
            Página {pagination.page} de {pagination.totalPages}
          </span>
          <div style={{ display: 'flex', gap: '0.4rem' }}>
            <button
              className="btn btn--secondary btn--sm"
              disabled={page <= 1}
              onClick={() => setPage((valor) => Math.max(1, valor - 1))}
            >
              Anterior
            </button>
            <button
              className="btn btn--secondary btn--sm"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((valor) => valor + 1)}
            >
              Siguiente
            </button>
          </div>
        </div>
      </main>

      {nuevoAbierto && (
        <ContratoForm
          onClose={() => setNuevoAbierto(false)}
          onSaved={invalidar}
        />
      )}

      {editando && (
        <ContratoForm
          contrato={editando}
          onClose={() => setEditando(null)}
          onSaved={invalidar}
        />
      )}

      {detalleId && (
        <ContratoDetalle
          contratoId={detalleId}
          onClose={() => setDetalleId(null)}
          onEdit={(contrato) => {
            setDetalleId(null);
            setEditando(contrato);
          }}
        />
      )}

      {configAbierto && <ContratoConfigModal onClose={() => setConfigAbierto(false)} />}

      {importAbierto && (
        <ContratoImportModal
          onClose={() => setImportAbierto(false)}
          onImported={invalidar}
        />
      )}
    </div>
  );
}
