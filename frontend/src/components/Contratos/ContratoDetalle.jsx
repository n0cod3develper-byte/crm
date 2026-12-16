import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  AlertTriangle,
  Download,
  FileText,
  Paperclip,
  Pencil,
  RefreshCw,
  Upload,
  XCircle,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { EstadoContratoBadge } from './EstadoContratoBadge';
import {
  CRITERIOS_AJUSTE,
  formatoFecha,
  formatoMoneda,
  obtenerAvisosCalendario,
  TIPOS_ALERTA_LABEL,
} from '../../constants/contratos';
import { usePermissions } from '../../contexts/PermissionsContext';
import api from '../../lib/api';

const TABS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'responsables', label: 'Responsables' },
  { id: 'ajustes', label: 'Historial de ajustes' },
  { id: 'alertas', label: 'Alertas' },
  { id: 'documento', label: 'Documento' },
];

function Campo({ etiqueta, children }) {
  return (
    <div>
      <div
        style={{
          fontSize: 'var(--text-xs)',
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.4px',
          color: 'var(--text-muted)',
          marginBottom: '0.2rem',
        }}
      >
        {etiqueta}
      </div>
      <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-primary)' }}>{children}</div>
    </div>
  );
}

export function ContratoDetalle({ contratoId, onClose, onEdit }) {
  const qc = useQueryClient();
  const { puede } = usePermissions();
  const [tab, setTab] = React.useState('resumen');
  const [modalAjuste, setModalAjuste] = React.useState(false);
  const [modalAnular, setModalAnular] = React.useState(false);
  const [ajuste, setAjuste] = React.useState({
    fecha_efectiva: '',
    tarifa_nueva: '',
    porcentaje: '',
    nota: '',
  });
  const [motivo, setMotivo] = React.useState('');
  const [archivo, setArchivo] = React.useState(null);
  const [subiendo, setSubiendo] = React.useState(false);

  const { data: contrato, isLoading, refetch } = useQuery({
    queryKey: ['contrato', contratoId],
    queryFn: async () => {
      const { data } = await api.get(`/contratos/${contratoId}`);
      return data.data;
    },
    enabled: Boolean(contratoId),
  });

  const avisosCalendario = React.useMemo(() => obtenerAvisosCalendario(contrato), [contrato]);
  const avisoCalendarioPorUsuario = React.useMemo(
    () => new Map(avisosCalendario.map((aviso) => [aviso.usuario_id, aviso])),
    [avisosCalendario]
  );

  const refrescar = () => {
    refetch();
    qc.invalidateQueries({ queryKey: ['contratos'] });
    qc.invalidateQueries({ queryKey: ['contratos-resumen'] });
  };

  const ajusteMutation = useMutation({
    mutationFn: (payload) => api.post(`/contratos/${contratoId}/ajuste`, payload),
    onSuccess: () => {
      toast.success('Ajuste aplicado y nuevo ciclo programado');
      setModalAjuste(false);
      refrescar();
    },
    onError: (error) => {
      toast.error(error.response?.data?.error?.message || 'No fue posible aplicar el ajuste');
    },
  });

  const anularMutation = useMutation({
    mutationFn: () => api.post(`/contratos/${contratoId}/anular`, { motivo }),
    onSuccess: () => {
      toast.success('Contrato anulado');
      setModalAnular(false);
      setMotivo('');
      refrescar();
    },
    onError: (error) => {
      toast.error(error.response?.data?.error?.message || 'No fue posible anular el contrato');
    },
  });

  const reenviarMutation = useMutation({
    mutationFn: (alertaId) =>
      api.post(`/contratos/${contratoId}/alertas/${alertaId}/reenviar`),
    onSuccess: () => {
      toast.success('Alerta reenviada');
      refrescar();
    },
    onError: (error) => {
      toast.error(error.response?.data?.error?.message || 'No fue posible reenviar la alerta');
    },
  });

  const abrirAjuste = () => {
    if (!contrato) return;
    setAjuste({
      fecha_efectiva: contrato.fecha_proximo_ajuste || '',
      tarifa_nueva: contrato.tarifa_vigente,
      porcentaje: '',
      nota: '',
    });
    setModalAjuste(true);
  };

  const handleAjuste = (event) => {
    event.preventDefault();
    if (!ajuste.fecha_efectiva) return toast.error('Indique la fecha efectiva');
    if (ajuste.tarifa_nueva === '' || Number.isNaN(Number(ajuste.tarifa_nueva))) {
      return toast.error('Indique la nueva tarifa');
    }
    ajusteMutation.mutate({
      fecha_efectiva: ajuste.fecha_efectiva,
      tarifa_nueva: Number(ajuste.tarifa_nueva),
      porcentaje: ajuste.porcentaje === '' ? null : Number(ajuste.porcentaje),
      nota: ajuste.nota || null,
      fecha_proximo_ajuste_actual: contrato.fecha_proximo_ajuste,
    });
  };

  const subirDocumento = async (event) => {
    event.preventDefault();
    if (!archivo) return toast.error('Seleccione un archivo PDF');
    setSubiendo(true);
    try {
      const formData = new FormData();
      formData.append('documento', archivo);
      await api.post(`/contratos/${contratoId}/documento`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success('PDF adjuntado al contrato');
      setArchivo(null);
      if (event.target?.reset) event.target.reset();
      refrescar();
    } catch (error) {
      toast.error(error.response?.data?.error?.message || 'No fue posible subir el PDF');
    } finally {
      setSubiendo(false);
    }
  };

  const descargarDocumento = async () => {
    if (!contrato?.documento_id) return;
    try {
      const respuesta = await api.get(`/documentos/${contrato.documento_id}/descargar`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(respuesta.data);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = contrato.documento_nombre || `contrato-${contrato.codigo}.pdf`;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('No fue posible descargar el documento');
    }
  };

  const puedeEditar = puede('contratos', 'editar');
  const puedeAprobar = puede('contratos', 'aprobar');

  const tabla = { width: '100%', borderCollapse: 'collapse', fontSize: 'var(--text-sm)' };
  const th = {
    textAlign: 'left',
    padding: '0.5rem',
    borderBottom: '1px solid var(--border-color)',
    color: 'var(--text-muted)',
    fontSize: 'var(--text-xs)',
    textTransform: 'uppercase',
  };
  const td = { padding: '0.55rem 0.5rem', borderBottom: '1px solid var(--border-color)' };

  return (
    <>
      <Modal
        title={
          contrato
            ? `Contrato ${contrato.codigo} · ${contrato.empresa_nombre}`
            : 'Detalle del contrato'
        }
        onClose={onClose}
        maxWidth="980px"
        footer={
          <button type="button" className="btn btn--secondary" onClick={onClose}>
            Cerrar
          </button>
        }
      >
        {isLoading || !contrato ? (
          <div style={{ padding: '2rem', textAlign: 'center' }}>Cargando contrato...</div>
        ) : (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '1rem',
                flexWrap: 'wrap',
                marginBottom: '1rem',
              }}
            >
              <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <EstadoContratoBadge
                  estado={contrato.estado}
                  dias={contrato.dias_para_ajuste}
                />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                  Próximo ajuste: <strong>{formatoFecha(contrato.fecha_proximo_ajuste)}</strong>
                </span>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                  Tarifa: <strong>{formatoMoneda(contrato.tarifa_vigente, contrato.moneda)}</strong>
                </span>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {puedeEditar && contrato.estado_contractual !== 'ANULADO' && (
                  <button className="btn btn--secondary btn--sm" onClick={() => onEdit(contrato)}>
                    <Pencil size={14} /> Editar
                  </button>
                )}
                {puedeAprobar && contrato.estado_contractual === 'VIGENTE' && (
                  <button className="btn btn--primary btn--sm" onClick={abrirAjuste}>
                    <RefreshCw size={14} /> Aplicar ajuste
                  </button>
                )}
                {puedeAprobar && contrato.estado_contractual !== 'ANULADO' && (
                  <button
                    className="btn btn--secondary btn--sm"
                    style={{ color: '#b91c1c' }}
                    onClick={() => setModalAnular(true)}
                  >
                    <XCircle size={14} /> Anular
                  </button>
                )}
              </div>
            </div>

            {avisosCalendario.length > 0 && (
              <div
                role="alert"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.65rem',
                  padding: '0.75rem 0.9rem',
                  marginBottom: '1rem',
                  border: '1px solid #fcd34d',
                  borderRadius: '8px',
                  background: '#fffbeb',
                  color: '#92400e',
                  fontSize: 'var(--text-sm)',
                }}
              >
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
                <div>
                  <strong>
                    Calendario no habilitado para{' '}
                    {avisosCalendario
                      .map((aviso) => aviso.nombre || aviso.email)
                      .join(', ')}
                  </strong>
                  <div style={{ marginTop: '0.2rem', lineHeight: 1.5 }}>
                    Las alertas por correo sí se envían. El evento de calendario seguirá en
                    error y se reintentará en cada ejecución mientras el contrato permanezca
                    vigente. Solicite al administrador incluir el buzón en la política de acceso
                    de calendario de Graph.
                  </div>
                  {avisosCalendario[0]?.mensaje && (
                    <div style={{ marginTop: '0.25rem', fontSize: 'var(--text-xs)' }}>
                      {avisosCalendario[0].mensaje}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div
              style={{
                display: 'flex',
                gap: '0.25rem',
                borderBottom: '1px solid var(--border-color)',
                marginBottom: '1rem',
                overflowX: 'auto',
              }}
            >
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  style={{
                    padding: '0.55rem 0.8rem',
                    background: 'transparent',
                    border: 'none',
                    borderBottom:
                      tab === item.id ? '2px solid var(--clr-primary-500)' : '2px solid transparent',
                    color:
                      tab === item.id ? 'var(--clr-primary-600)' : 'var(--text-secondary)',
                    fontWeight: tab === item.id ? 700 : 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {tab === 'resumen' && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: '1rem',
                }}
              >
                <Campo etiqueta="Empresa">
                  {contrato.empresa_nombre}
                  {contrato.empresa_nit ? ` · NIT ${contrato.empresa_nit}` : ''}
                </Campo>
                <Campo etiqueta="Código">{contrato.codigo}</Campo>
                <Campo etiqueta="Estado contractual">{contrato.estado_contractual}</Campo>
                <Campo etiqueta="Vigencia">
                  {formatoFecha(contrato.fecha_inicio)} a{' '}
                  {contrato.fecha_fin ? formatoFecha(contrato.fecha_fin) : 'indefinida'}
                </Campo>
                <Campo etiqueta="Periodicidad del ajuste">
                  Cada {contrato.periodicidad_ajuste_meses} meses
                </Campo>
                <Campo etiqueta="Tarifa vigente">
                  {formatoMoneda(contrato.tarifa_vigente, contrato.moneda)}
                  {contrato.unidad_tarifa ? ` / ${contrato.unidad_tarifa}` : ''}
                </Campo>
                <Campo etiqueta="Criterio de ajuste">
                  {contrato.criterio_ajuste
                    ? `${CRITERIOS_AJUSTE.find((c) => c.value === contrato.criterio_ajuste)?.label || contrato.criterio_ajuste}${
                        contrato.valor_criterio !== null && contrato.valor_criterio !== undefined
                          ? ` · ${Number(contrato.valor_criterio)}`
                          : ''
                      }`
                    : 'Sin definir'}
                </Campo>
                <Campo etiqueta="Responsable principal">
                  {contrato.responsable_principal_nombre || 'Sin asignar'}
                  {contrato.responsable_principal_email
                    ? ` · ${contrato.responsable_principal_email}`
                    : ''}
                </Campo>
                <Campo etiqueta="Días para el ajuste">
                  {contrato.dias_para_ajuste === null || contrato.dias_para_ajuste === undefined
                    ? '—'
                    : `${contrato.dias_para_ajuste} días`}
                </Campo>
                <div style={{ gridColumn: '1 / -1' }}>
                  <Campo etiqueta="Objeto">{contrato.objeto || 'Sin descripción'}</Campo>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <Campo etiqueta="Observaciones">
                    {contrato.observaciones || 'Sin observaciones'}
                  </Campo>
                </div>
                {contrato.motivo_anulacion && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <Campo etiqueta="Motivo de anulación">{contrato.motivo_anulacion}</Campo>
                  </div>
                )}
              </div>
            )}

            {tab === 'responsables' && (
              <div className="table-wrapper">
                <table style={tabla}>
                  <thead>
                    <tr>
                      <th style={th}>Nombre</th>
                      <th style={th}>Correo</th>
                      <th style={th}>Tipo</th>
                      <th style={th}>Calendario</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(contrato.responsables || []).map((responsable) => {
                      const aviso = avisoCalendarioPorUsuario.get(responsable.usuario_id);
                      return (
                        <tr key={responsable.id}>
                          <td style={td}>{responsable.nombre}</td>
                          <td style={td}>{responsable.email}</td>
                          <td style={td}>{responsable.tipo}</td>
                          <td style={td}>
                            {aviso ? (
                              <span
                                title={aviso.mensaje}
                                style={{ color: '#b45309', fontWeight: 600 }}
                              >
                                No habilitado
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'ajustes' && (
              <div className="table-wrapper">
                <table style={tabla}>
                  <thead>
                    <tr>
                      <th style={th}>Fecha efectiva</th>
                      <th style={th}>Tarifa anterior</th>
                      <th style={th}>Tarifa nueva</th>
                      <th style={th}>Variación</th>
                      <th style={th}>Aplicado por</th>
                      <th style={th}>Nota</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(contrato.ajustes || []).length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)' }}>
                          Aún no se han registrado ajustes.
                        </td>
                      </tr>
                    ) : (
                      contrato.ajustes.map((item) => (
                        <tr key={item.id}>
                          <td style={td}>{formatoFecha(item.fecha_efectiva)}</td>
                          <td style={td}>{formatoMoneda(item.tarifa_anterior, contrato.moneda)}</td>
                          <td style={td}>{formatoMoneda(item.tarifa_nueva, contrato.moneda)}</td>
                          <td style={td}>
                            {item.porcentaje === null ? '—' : `${Number(item.porcentaje).toFixed(2)}%`}
                          </td>
                          <td style={td}>{item.aplicado_por_nombre || '—'}</td>
                          <td style={td}>{item.nota || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'alertas' && (
              <div className="table-wrapper">
                <table style={tabla}>
                  <thead>
                    <tr>
                      <th style={th}>Ciclo</th>
                      <th style={th}>Alerta</th>
                      <th style={th}>Canal</th>
                      <th style={th}>Programada</th>
                      <th style={th}>Estado</th>
                      <th style={th}>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(contrato.alertas || []).length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)' }}>
                          No hay alertas generadas para este contrato.
                        </td>
                      </tr>
                    ) : (
                      contrato.alertas.map((alerta) => (
                        <tr key={alerta.id}>
                          <td style={td}>{formatoFecha(alerta.ciclo_ajuste)}</td>
                          <td style={td}>{TIPOS_ALERTA_LABEL[alerta.tipo_alerta] || alerta.tipo_alerta}</td>
                          <td style={td}>{alerta.canal}</td>
                          <td style={td}>{formatoFecha(alerta.fecha_programada)}</td>
                          <td style={td}>
                            {alerta.estado}
                            {alerta.ultimo_error ? (
                              <div style={{ fontSize: '11px', color: '#b91c1c' }}>
                                {alerta.ultimo_error}
                              </div>
                            ) : null}
                          </td>
                          <td style={td}>
                            {alerta.canal === 'EMAIL' && puedeEditar ? (
                              <button
                                className="btn btn--secondary btn--sm"
                                onClick={() => reenviarMutation.mutate(alerta.id)}
                                disabled={reenviarMutation.isPending}
                              >
                                Reenviar
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'documento' && (
              <div>
                {contrato.documento_id ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '1rem',
                      padding: '0.9rem 1rem',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      marginBottom: '1rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                      <FileText size={20} />
                      <div>
                        <div style={{ fontWeight: 600 }}>
                          {contrato.documento_nombre || 'Documento del contrato'}
                        </div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                          {contrato.documento_mime || 'application/pdf'}
                        </div>
                      </div>
                    </div>
                    <button className="btn btn--secondary btn--sm" onClick={descargarDocumento}>
                      <Download size={14} /> Descargar
                    </button>
                  </div>
                ) : (
                  <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                    Este contrato aún no tiene un PDF adjunto en el CRM.
                  </p>
                )}

                {contrato.documento_url && (
                  <p style={{ fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>
                    Documento externo:{' '}
                    <a href={contrato.documento_url} target="_blank" rel="noreferrer">
                      abrir enlace
                    </a>
                  </p>
                )}

                {puedeEditar && contrato.estado_contractual !== 'ANULADO' && (
                  <form
                    onSubmit={subirDocumento}
                    style={{
                      display: 'flex',
                      gap: '0.6rem',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      padding: '1rem',
                      border: '1px dashed var(--border-color)',
                      borderRadius: '8px',
                    }}
                  >
                    <Paperclip size={18} />
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      className="input"
                      style={{ flex: 1, minWidth: '220px' }}
                      onChange={(e) => setArchivo(e.target.files?.[0] || null)}
                    />
                    <button
                      type="submit"
                      className="btn btn--primary btn--sm"
                      disabled={subiendo || !archivo}
                    >
                      <Upload size={14} /> {subiendo ? 'Subiendo...' : 'Adjuntar PDF'}
                    </button>
                  </form>
                )}
              </div>
            )}
          </>
        )}
      </Modal>

      {modalAjuste && contrato && (
        <Modal
          title={`Aplicar ajuste · ${contrato.codigo}`}
          onClose={() => setModalAjuste(false)}
          maxWidth="520px"
          footer={
            <>
              <button className="btn btn--secondary" onClick={() => setModalAjuste(false)}>
                Cancelar
              </button>
              <button
                className="btn btn--primary"
                type="submit"
                form="form-ajuste"
                disabled={ajusteMutation.isPending}
              >
                {ajusteMutation.isPending ? 'Aplicando...' : 'Aplicar ajuste'}
              </button>
            </>
          }
        >
          <form id="form-ajuste" onSubmit={handleAjuste}>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginTop: 0 }}>
              Tarifa actual: <strong>{formatoMoneda(contrato.tarifa_vigente, contrato.moneda)}</strong>.
              El nuevo ciclo se programará automáticamente.
            </p>
            <label style={{ display: 'block', marginBottom: '0.75rem' }}>
              Fecha efectiva *
              <input
                type="date"
                className="input"
                value={ajuste.fecha_efectiva}
                onChange={(e) => setAjuste({ ...ajuste, fecha_efectiva: e.target.value })}
                required
              />
            </label>
            <label style={{ display: 'block', marginBottom: '0.75rem' }}>
              Nueva tarifa *
              <input
                type="number"
                min="0"
                step="0.01"
                className="input"
                value={ajuste.tarifa_nueva}
                onChange={(e) => setAjuste({ ...ajuste, tarifa_nueva: e.target.value })}
                required
              />
            </label>
            <label style={{ display: 'block', marginBottom: '0.75rem' }}>
              Variación (%) — opcional
              <input
                type="number"
                step="0.01"
                className="input"
                placeholder="Se calcula automáticamente"
                value={ajuste.porcentaje}
                onChange={(e) => setAjuste({ ...ajuste, porcentaje: e.target.value })}
              />
            </label>
            <label style={{ display: 'block' }}>
              Nota
              <textarea
                className="input"
                rows={3}
                value={ajuste.nota}
                onChange={(e) => setAjuste({ ...ajuste, nota: e.target.value })}
                placeholder="Soporte o justificación del ajuste"
              />
            </label>
          </form>
        </Modal>
      )}

      {modalAnular && contrato && (
        <Modal
          title={`Anular contrato ${contrato.codigo}`}
          onClose={() => setModalAnular(false)}
          maxWidth="500px"
          footer={
            <>
              <button className="btn btn--secondary" onClick={() => setModalAnular(false)}>
                Cancelar
              </button>
              <button
                className="btn btn--primary"
                style={{ background: '#b91c1c' }}
                type="submit"
                form="form-anular"
                disabled={anularMutation.isPending || motivo.trim().length < 10}
              >
                {anularMutation.isPending ? 'Anulando...' : 'Anular contrato'}
              </button>
            </>
          }
        >
          <form id="form-anular" onSubmit={(e) => { e.preventDefault(); anularMutation.mutate(); }}>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginTop: 0 }}>
              Esta acción anula el contrato y cancela sus alertas pendientes. No se puede deshacer.
            </p>
            <label style={{ display: 'block' }}>
              Motivo * (mínimo 10 caracteres)
              <textarea
                className="input"
                rows={3}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                required
                minLength={10}
                maxLength={500}
              />
            </label>
          </form>
        </Modal>
      )}
    </>
  );
}
