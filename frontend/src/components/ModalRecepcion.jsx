import { useId, useState } from 'react';
import { registrarRecepcion } from '../services/api';
import { ModalDialog } from './ModalDialog';
import { useToast } from './toastContext';
import { IconPackage, IconClose, IconAlert, IconSave } from './Icon';

function buildInitialCantidades(oc) {
  const initialValues = {};
  (oc?.orden_compra_items || []).forEach((item) => {
    const pendiente = Math.max(
      0,
      Number(item.cantidad_solicitada) - Number(item.cantidad_recibida || 0)
    );
    initialValues[item.id] = pendiente;
  });
  return initialValues;
}

function ModalRecepcionForm({ oc, titleId, onClose, onRecepcionSuccess }) {
  const { notify } = useToast();
  const [itemsRecibidos, setItemsRecibidos] = useState(() => buildInitialCantidades(oc));
  const [numeroRemito, setNumeroRemito] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleInputChange = (itemId, valor) => {
    const num = Math.max(0, Number(valor));
    setItemsRecibidos((prev) => ({
      ...prev,
      [itemId]: num
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    const itemsPayload = Object.entries(itemsRecibidos).map(([itemId, cantidad]) => ({
      item_id: itemId,
      cantidad_ingresada: Number(cantidad)
    }));

    const totalIngresado = itemsPayload.reduce((acc, curr) => acc + curr.cantidad_ingresada, 0);
    if (totalIngresado === 0) {
      setError('Debés ingresar al menos una cantidad mayor a 0 para registrar la recepción.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await registrarRecepcion(oc.id, {
        items: itemsPayload,
        numero_remito: numeroRemito.trim() || null,
        observaciones: observaciones.trim() || null
      });

      if (res.ok) {
        onClose();
        onRecepcionSuccess();
        notify(`Recepción registrada para OC ${oc.numero_oc}.`, { type: 'success' });
      } else {
        setError(res.error || 'Ocurrió un error al registrar la recepción.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al conectar con el servidor.');
    } finally {
      setSubmitting(false);
    }
  };

  const items = oc.orden_compra_items || [];

  return (
    <div className="dep-dialog-body">
      <div className="dep-dialog-header">
        <div className="dep-dialog-titlewrap">
          <span className="dep-dialog-icon">
            <IconPackage size={18} />
          </span>
          <div>
            <h1 id={titleId} className="dep-dialog-title">
              Recepción de Mercadería
            </h1>
            <p style={subtitleStyle}>
              OC <strong style={{ color: '#211c17' }}>{oc.numero_oc}</strong>
              <span style={{ margin: '0 6px', color: '#b6a996' }}>·</span>
              {oc.proveedores?.nombre}
            </p>
          </div>
        </div>
        <button type="button" onClick={onClose} className="dep-dialog-close" aria-label="Cerrar">
          <IconClose size={18} />
        </button>
      </div>

      {error && (
        <div style={errorStyle} role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div style={metaRowStyle}>
          <div style={{ flex: '1 1 200px' }}>
            <label style={labelStyle}>N° de Remito (opcional)</label>
            <input
              type="text"
              placeholder="Ej: R-0001-00045210"
              value={numeroRemito}
              onChange={(e) => setNumeroRemito(e.target.value)}
              style={textInputStyle}
            />
          </div>
          <div style={{ flex: '2 1 260px' }}>
            <label style={labelStyle}>Observaciones de recepción</label>
            <input
              type="text"
              placeholder="Ej: Bultos conformes, sin faltantes"
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              style={textInputStyle}
            />
          </div>
        </div>

        <div style={tableWrapStyle}>
          <table
            style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '14px' }}
          >
            <thead>
              <tr>
                <th style={thStyle}>SKU / Insumo</th>
                <th style={{ ...thStyle, textAlign: 'center' }}>Pedida</th>
                <th style={{ ...thStyle, textAlign: 'center' }}>Recibida Previa</th>
                <th style={{ ...thStyle, textAlign: 'center', width: '130px' }}>Ingresa Ahora</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan="4" style={{ padding: '18px', textAlign: 'center', color: '#8c8172' }}>
                    Esta Orden de Compra no posee ítems detallados.
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const sku = item.productos?.sku || 'N/A';
                  const descripcion = item.productos?.descripcion || 'Insumo sin descripción';
                  const solicitada = Number(item.cantidad_solicitada);
                  const recibida = Number(item.cantidad_recibida || 0);
                  const pendiente = solicitada - recibida;

                  return (
                    <tr key={item.id} style={{ borderBottom: '1px solid #f1ebe0' }}>
                      <td style={tdStyle}>
                        <span
                          style={{
                            fontWeight: 700,
                            color: '#9a4508',
                            fontVariantNumeric: 'tabular-nums'
                          }}
                        >
                          {sku}
                        </span>
                        <br />
                        <small style={{ color: '#8c8172' }}>{descripcion}</small>
                      </td>
                      <td
                        style={{
                          ...tdStyle,
                          textAlign: 'center',
                          fontWeight: 700,
                          color: '#211c17',
                          fontVariantNumeric: 'tabular-nums'
                        }}
                      >
                        {solicitada}
                      </td>
                      <td
                        style={{
                          ...tdStyle,
                          textAlign: 'center',
                          color: recibida > 0 ? '#3f6b1f' : '#8c8172',
                          fontVariantNumeric: 'tabular-nums'
                        }}
                      >
                        {recibida}{' '}
                        {pendiente > 0 && (
                          <small style={{ color: '#9c2b1f' }}>(Falta {pendiente})</small>
                        )}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'center' }}>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={itemsRecibidos[item.id] ?? 0}
                          onChange={(e) => handleInputChange(item.id, e.target.value)}
                          style={inputNumberStyle}
                          required
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="dep-dialog-footer">
          <button type="button" onClick={onClose} className="dep-btn">
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting || items.length === 0}
            style={{
              ...buttonSubmitStyle,
              opacity: submitting || items.length === 0 ? 0.6 : 1
            }}
          >
            <IconSave size={16} />
            {submitting ? 'Guardando...' : 'Registrar Recepción'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ModalRecepcion({ isOpen, onClose, oc, onRecepcionSuccess }) {
  const titleId = useId();

  return (
    <ModalDialog isOpen={isOpen && Boolean(oc)} onClose={onClose} labelledBy={titleId} maxWidth="680px">
      {isOpen && oc && (
        <ModalRecepcionForm
          key={oc.id}
          oc={oc}
          titleId={titleId}
          onClose={onClose}
          onRecepcionSuccess={onRecepcionSuccess}
        />
      )}
    </ModalDialog>
  );
}

const FONT = "'Inter', system-ui, sans-serif";
const subtitleStyle = { margin: '3px 0 0', color: '#8c8172', fontSize: '13px' };
const errorStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  padding: '11px 14px',
  backgroundColor: '#f3e0da',
  color: '#9c2b1f',
  border: '1px solid #e6c4b8',
  borderRadius: '10px',
  marginBottom: '16px',
  fontSize: '13.5px',
  fontWeight: 500
};
const metaRowStyle = { display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' };
const labelStyle = { display: 'block', fontSize: '12.5px', fontWeight: 600, color: '#4a4038', marginBottom: '5px' };
const textInputStyle = {
  width: '100%',
  padding: '9px 11px',
  borderRadius: '9px',
  border: '1px solid #e6ded0',
  fontSize: '13.5px',
  fontFamily: FONT,
  color: '#211c17',
  backgroundColor: '#fffdf9',
  outline: 'none'
};
const tableWrapStyle = {
  marginBottom: '20px',
  maxHeight: '360px',
  overflowY: 'auto',
  border: '1px solid #e6ded0',
  borderRadius: '12px'
};
const thStyle = {
  padding: '11px 14px',
  backgroundColor: '#f5f0e6',
  color: '#8c8172',
  fontSize: '11px',
  fontWeight: 700,
  letterSpacing: '0.05em',
  textTransform: 'uppercase',
  borderBottom: '1px solid #e6ded0',
  position: 'sticky',
  top: 0
};
const tdStyle = { padding: '12px 14px', color: '#4a4038' };
const inputNumberStyle = {
  width: '86px',
  padding: '8px',
  borderRadius: '9px',
  border: '1px solid #e6ded0',
  textAlign: 'center',
  fontSize: '14px',
  fontWeight: 700,
  fontFamily: FONT,
  color: '#211c17',
  outline: 'none'
};
const buttonSubmitStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '7px',
  padding: '10px 18px',
  borderRadius: '9px',
  border: 'none',
  backgroundColor: '#3f6b1f',
  color: '#fffdf9',
  cursor: 'pointer',
  fontWeight: 700,
  fontFamily: FONT,
  fontSize: '14px'
};
