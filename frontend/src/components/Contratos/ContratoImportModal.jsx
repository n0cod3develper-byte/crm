import React from 'react';
import { toast } from 'react-hot-toast';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Modal } from '../common/Modal';
import api from '../../lib/api';

export function ContratoImportModal({ onClose, onImported }) {
  const [archivo, setArchivo] = React.useState(null);
  const [resultado, setResultado] = React.useState(null);
  const [cargando, setCargando] = React.useState(false);
  const [descargando, setDescargando] = React.useState(false);

  const descargarPlantilla = async () => {
    setDescargando(true);
    try {
      const respuesta = await api.get('/contratos/plantilla', { responseType: 'blob' });
      const url = URL.createObjectURL(respuesta.data);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = 'plantilla-contratos.xlsx';
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('No fue posible descargar la plantilla');
    } finally {
      setDescargando(false);
    }
  };

  const importar = async (event) => {
    event.preventDefault();
    if (!archivo) return toast.error('Seleccione un archivo Excel');
    setCargando(true);
    setResultado(null);
    try {
      const formData = new FormData();
      formData.append('documento', archivo);
      const { data } = await api.post('/contratos/importar', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 120000,
      });
      setResultado(data.data);
      toast.success(`${data.data.insertados} contrato(s) importado(s)`);
      onImported?.();
    } catch (error) {
      toast.error(error.response?.data?.error?.message || 'No fue posible importar el archivo');
    } finally {
      setCargando(false);
    }
  };

  const td = {
    padding: '0.45rem 0.5rem',
    borderBottom: '1px solid var(--border-color)',
    fontSize: 'var(--text-xs)',
  };

  return (
    <Modal
      title="Importar contratos por Excel"
      onClose={onClose}
      maxWidth="720px"
      footer={
        <>
          <button className="btn btn--secondary" onClick={onClose}>
            Cerrar
          </button>
          <button
            type="submit"
            form="form-importar-contratos"
            className="btn btn--primary"
            disabled={cargando || !archivo}
          >
            <Upload size={14} /> {cargando ? 'Importando...' : 'Importar contratos'}
          </button>
        </>
      }
    >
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
          <FileSpreadsheet size={22} />
          <div>
            <div style={{ fontWeight: 600 }}>Plantilla de contratos</div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              Columnas: NIT, código, fechas, tarifa, responsable, entre otras.
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={descargarPlantilla}
          disabled={descargando}
        >
          <Download size={14} /> {descargando ? 'Descargando...' : 'Descargar plantilla'}
        </button>
      </div>

      <form id="form-importar-contratos" onSubmit={importar}>
        <label
          style={{
            display: 'block',
            fontSize: 'var(--text-xs)',
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginBottom: '0.35rem',
          }}
        >
          Archivo .xlsx
        </label>
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="input"
          onChange={(e) => {
            setArchivo(e.target.files?.[0] || null);
            setResultado(null);
          }}
        />
        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
          La importación es parcial: las filas válidas se crean y las inválidas se reportan.
          Máximo 1000 filas.
        </p>
      </form>

      {resultado && (
        <div style={{ marginTop: '1rem' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0,1fr))',
              gap: '0.6rem',
              marginBottom: '0.8rem',
            }}
          >
            {[
              ['Filas', resultado.total],
              ['Creados', resultado.insertados],
              ['Omitidos', resultado.omitidos],
            ].map(([etiqueta, valor]) => (
              <div
                key={etiqueta}
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.6rem',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>{valor}</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{etiqueta}</div>
              </div>
            ))}
          </div>

          {resultado.errores?.length > 0 && (
            <div className="table-wrapper" style={{ maxHeight: '240px', overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ ...td, textAlign: 'left', fontWeight: 700 }}>Fila</th>
                    <th style={{ ...td, textAlign: 'left', fontWeight: 700 }}>Código</th>
                    <th style={{ ...td, textAlign: 'left', fontWeight: 700 }}>Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.errores.map((error, indice) => (
                    <tr key={`${error.fila}-${indice}`}>
                      <td style={td}>{error.fila}</td>
                      <td style={td}>{error.codigo || '—'}</td>
                      <td style={td}>{error.motivo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
