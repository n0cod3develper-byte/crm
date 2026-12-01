import React, { useRef, useState } from 'react';
import {
  Upload, Download, FileSpreadsheet, CheckCircle2, AlertTriangle,
  ArrowLeft, Info, Loader2, ShieldCheck
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { Modal } from '../common/Modal';
import api from '../../lib/api';

const MAX_MB = 5;
const SPIN = { animation: 'spin 1s linear infinite' };

const COLUMNAS_OBLIGATORIAS = [
  'NIT Empresa',
  'Serial',
  'Marca',
  'Modelo',
  'Fabricante Motor',
  'Centro de Costos',
];

function Paso({ numero, titulo, activo, completado }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1 }}>
      <div style={{
        width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '0.8rem', fontWeight: 800,
        background: completado
          ? 'rgba(34,197,94,0.12)'
          : activo ? 'var(--clr-primary-500)' : 'var(--bg-elevated)',
        color: completado
          ? 'var(--clr-success)'
          : activo ? '#fff' : 'var(--text-muted)',
        border: activo || completado ? 'none' : '1px solid var(--border-color)',
      }}>
        {completado ? <CheckCircle2 size={16} /> : numero}
      </div>
      <span style={{
        fontSize: 'var(--text-xs)',
        fontWeight: activo ? 700 : 500,
        color: activo ? 'var(--text-primary)' : 'var(--text-muted)',
      }}>
        {titulo}
      </span>
    </div>
  );
}

export function EquipoImportModal({ isOpen, onClose, onSuccess }) {
  const [step, setStep] = useState('upload');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [validando, setValidando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [descargando, setDescargando] = useState(false);
  const [error, setError] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef(null);

  if (!isOpen) return null;

  const reset = () => {
    setStep('upload');
    setFile(null);
    setPreview(null);
    setResultado(null);
    setError(null);
    setIsDragging(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const mensajeError = (err, fallback) =>
    err.response?.data?.message || err.response?.data?.error?.message || err.message || fallback;

  const handleDownloadTemplate = async () => {
    setDescargando(true);
    try {
      const res = await api.get('/equipos/import/plantilla', {
        responseType: 'blob',
        timeout: 30000,
      });
      const url = URL.createObjectURL(
        new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'plantilla_equipos.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Plantilla descargada');
    } catch (err) {
      toast.error(mensajeError(err, 'No se pudo descargar la plantilla'));
    } finally {
      setDescargando(false);
    }
  };

  const seleccionarArchivo = (nuevo) => {
    if (!nuevo) return;
    if (!nuevo.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('El archivo debe ser Excel .xlsx');
      return;
    }
    if (nuevo.size > MAX_MB * 1024 * 1024) {
      toast.error(`El archivo supera el tamaño máximo de ${MAX_MB} MB`);
      return;
    }
    setFile(nuevo);
    setPreview(null);
    setResultado(null);
    setError(null);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    seleccionarArchivo(e.dataTransfer.files?.[0]);
  };

  const construirFormData = () => {
    const fd = new FormData();
    fd.append('archivo', file);
    return fd;
  };

  const handleValidar = async () => {
    if (!file) return;
    setValidando(true);
    setError(null);
    try {
      const { data } = await api.post('/equipos/import/validar', construirFormData(), {
        timeout: 120000,
      });
      setPreview(data.data);
      setStep('preview');
    } catch (err) {
      const msg = mensajeError(err, 'Error al validar el archivo');
      setError(msg);
      toast.error(msg);
    } finally {
      setValidando(false);
    }
  };

  const handleConfirmar = async () => {
    if (!file) return;
    setConfirmando(true);
    setError(null);
    try {
      const { data } = await api.post('/equipos/import/confirmar', construirFormData(), {
        timeout: 120000,
      });
      setResultado(data.data);
      setStep('done');
      toast.success(`${data.data.importadas} equipo(s) importado(s)`);
      onSuccess?.();
    } catch (err) {
      const msg = mensajeError(err, 'Error al importar los equipos');
      setError(msg);
      toast.error(msg);
    } finally {
      setConfirmando(false);
    }
  };

  const conErrores = (preview?.con_errores || 0) > 0;

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', width: '100%' }}>
      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
        {step === 'upload' && `Máximo ${MAX_MB} MB y 500 filas`}
        {step === 'preview' && !conErrores && `${preview?.validas || 0} fila(s) listas para crear`}
        {step === 'preview' && conErrores && 'Corrige el archivo antes de confirmar'}
        {step === 'done' && 'La lista de equipos se actualizó'}
      </div>

      <div style={{ display: 'flex', gap: '0.75rem' }}>
        {step === 'upload' && (
          <>
            <button type="button" className="btn btn--secondary" onClick={handleClose} disabled={validando}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={handleValidar}
              disabled={!file || validando}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              {validando ? <Loader2 size={16} style={SPIN} /> : <ShieldCheck size={16} />}
              {validando ? 'Validando...' : 'Validar archivo'}
            </button>
          </>
        )}

        {step === 'preview' && (
          <>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => { setStep('upload'); setPreview(null); setError(null); }}
              disabled={confirmando}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              <ArrowLeft size={16} /> Elegir otro archivo
            </button>
            {!conErrores && (
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleConfirmar}
                disabled={confirmando}
                style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
              >
                {confirmando ? <Loader2 size={16} style={SPIN} /> : <CheckCircle2 size={16} />}
                {confirmando ? 'Importando...' : `Confirmar importación (${preview?.validas || 0})`}
              </button>
            )}
          </>
        )}

        {step === 'done' && (
          <button type="button" className="btn btn--primary" onClick={handleClose}>
            Cerrar y ver equipos
          </button>
        )}
      </div>
    </div>
  );

  return (
    <Modal title="Importar equipos por Excel" onClose={handleClose} maxWidth="760px" footer={footer}>
      {/* Indicador de pasos */}
      <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.25rem' }}>
        <Paso numero={1} titulo="Subir y validar" activo={step === 'upload'} completado={step !== 'upload'} />
        <Paso numero={2} titulo="Revisar" activo={step === 'preview'} completado={step === 'done'} />
        <Paso numero={3} titulo="Confirmar" activo={step === 'done'} completado={false} />
      </div>

      {error && (
        <div style={{
          display: 'flex', alignItems: 'flex-start', gap: '0.6rem',
          padding: '0.75rem 1rem', marginBottom: '1rem',
          background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)',
          borderRadius: 'var(--radius-md)', color: 'var(--clr-danger)',
          fontSize: 'var(--text-sm)',
        }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {step === 'upload' && (
        <>
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            gap: '1rem', padding: '1rem', marginBottom: '1.25rem',
            background: 'rgba(37,99,235,0.06)', border: '1px solid rgba(37,99,235,0.2)',
            borderRadius: 'var(--radius-md)',
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <Info size={20} color="var(--clr-primary-500)" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-primary)' }}>
                  Descarga la plantilla oficial
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                  Incluye listas desplegables, instrucciones y ejemplos. No modifiques los encabezados.
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={handleDownloadTemplate}
              disabled={descargando}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' }}
            >
              {descargando ? <Loader2 size={15} style={SPIN} /> : <Download size={15} />}
              Bajar plantilla
            </button>
          </div>

          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            style={{
              border: `2px dashed ${isDragging ? 'var(--clr-primary-500)' : 'var(--border-color)'}`,
              borderRadius: 'var(--radius-lg)',
              padding: '2rem 1.5rem',
              textAlign: 'center',
              cursor: 'pointer',
              background: isDragging ? 'rgba(37,99,235,0.04)' : 'var(--bg-app)',
              transition: 'all 0.2s',
              marginBottom: '1.25rem',
            }}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={(e) => { seleccionarArchivo(e.target.files?.[0]); e.target.value = ''; }}
              accept=".xlsx"
              style={{ display: 'none' }}
            />

            {file ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
                <div style={{ padding: '0.75rem', borderRadius: '50%', background: 'rgba(34,197,94,0.1)', color: 'var(--clr-success)' }}>
                  <FileSpreadsheet size={32} />
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)', wordBreak: 'break-all' }}>
                  {file.name}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  {(file.size / 1024).toFixed(1)} KB — clic o arrastra otro archivo para cambiarlo
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
                <div style={{ padding: '0.75rem', borderRadius: '50%', background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                  <Upload size={32} />
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                  Arrastra tu archivo Excel aquí o haz clic para seleccionarlo
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  Solo .xlsx — máximo {MAX_MB} MB
                </div>
              </div>
            )}
          </div>

          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', lineHeight: 1.6 }}>
            <div style={{ fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
              Columnas obligatorias
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.6rem' }}>
              {COLUMNAS_OBLIGATORIAS.map((col) => (
                <span key={col} className="badge badge--gray" style={{ fontSize: '10px' }}>{col}</span>
              ))}
            </div>
            Los equipos existentes no se actualizan: un serial ya registrado se reporta como error. La importación es
            atómica, si una fila falla no se crea ninguna. Queda registro en auditoría de quién y cuántos equipos creó.
          </div>
        </>
      )}

      {step === 'preview' && preview && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <div style={{ padding: '1rem', borderRadius: 'var(--radius-md)', background: 'var(--bg-elevated)', textAlign: 'center', border: '1px solid var(--border-color)' }}>
              <FileSpreadsheet size={22} color="var(--clr-info)" style={{ margin: '0 auto 0.25rem' }} />
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-primary)' }}>{preview.total}</div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Filas leídas</div>
            </div>
            <div style={{ padding: '1rem', borderRadius: 'var(--radius-md)', background: 'rgba(34,197,94,0.1)', textAlign: 'center', border: '1px solid rgba(34,197,94,0.2)' }}>
              <CheckCircle2 size={22} color="var(--clr-success)" style={{ margin: '0 auto 0.25rem' }} />
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--clr-success)' }}>{preview.validas}</div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Válidas</div>
            </div>
            <div style={{
              padding: '1rem', borderRadius: 'var(--radius-md)', textAlign: 'center',
              background: conErrores ? 'rgba(239,68,68,0.08)' : 'var(--bg-elevated)',
              border: `1px solid ${conErrores ? 'rgba(239,68,68,0.25)' : 'var(--border-color)'}`,
            }}>
              <AlertTriangle size={22} color={conErrores ? 'var(--clr-danger)' : 'var(--text-muted)'} style={{ margin: '0 auto 0.25rem' }} />
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: conErrores ? 'var(--clr-danger)' : 'var(--text-muted)' }}>{preview.con_errores}</div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Con errores</div>
            </div>
          </div>

          {conErrores ? (
            <>
              <div style={{
                display: 'flex', alignItems: 'flex-start', gap: '0.6rem',
                padding: '0.75rem 1rem', marginBottom: '0.75rem',
                background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)',
                borderRadius: 'var(--radius-md)', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)',
              }}>
                <AlertTriangle size={18} color="#f59e0b" style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  No se importará ningún equipo hasta corregir todas las filas. Edita el archivo y vuelve a validarlo.
                </span>
              </div>

              <div style={{ maxHeight: '280px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)' }}>
                <table style={{ width: '100%', fontSize: 'var(--text-xs)', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border-color)', position: 'sticky', top: 0 }}>
                      <th style={{ padding: '0.5rem', textAlign: 'left', width: 60 }}>Fila</th>
                      <th style={{ padding: '0.5rem', textAlign: 'left', width: 170 }}>Serial</th>
                      <th style={{ padding: '0.5rem', textAlign: 'left' }}>Errores</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(preview.errores || []).map((fila, idx) => (
                      <tr key={`${fila.fila}-${idx}`} style={{ borderBottom: '1px solid var(--border-color)', verticalAlign: 'top' }}>
                        <td style={{ padding: '0.5rem', fontWeight: 700 }}>{fila.fila}</td>
                        <td style={{ padding: '0.5rem' }}>
                          <code>{fila.serial || '—'}</code>
                        </td>
                        <td style={{ padding: '0.5rem', color: 'var(--clr-danger)' }}>
                          <ul style={{ margin: 0, paddingLeft: '1rem' }}>
                            {(fila.errores || []).map((msg, i) => <li key={i}>{msg}</li>)}
                          </ul>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div style={{
              display: 'flex', alignItems: 'flex-start', gap: '0.6rem',
              padding: '0.85rem 1rem',
              background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.25)',
              borderRadius: 'var(--radius-md)', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)',
            }}>
              <CheckCircle2 size={18} color="var(--clr-success)" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Todo listo. Se crearán <strong>{preview.validas}</strong> equipo(s) al confirmar. Esta acción no se puede
                deshacer desde la importación.
              </span>
            </div>
          )}
        </>
      )}

      {step === 'done' && resultado && (
        <div style={{ textAlign: 'center', padding: '1.5rem 0' }}>
          <div style={{
            width: 64, height: 64, borderRadius: '50%', margin: '0 auto 1rem',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(34,197,94,0.12)', color: 'var(--clr-success)',
          }}>
            <CheckCircle2 size={34} />
          </div>
          <h3 style={{ fontSize: '1.15rem', fontWeight: 800, marginBottom: '0.35rem' }}>
            {resultado.importadas} equipo(s) importado(s)
          </h3>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginBottom: '1rem' }}>
            Se procesaron {resultado.total} fila(s) del archivo en una sola transacción.
          </p>
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
            fontSize: 'var(--text-xs)', color: 'var(--text-muted)',
            padding: '0.5rem 0.85rem', borderRadius: 'var(--radius-md)',
            background: 'var(--bg-app)', border: '1px solid var(--border-color)',
          }}>
            <ShieldCheck size={14} /> Importación registrada en auditoría
          </div>
        </div>
      )}
    </Modal>
  );
}
