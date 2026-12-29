import { useEffect, useId, useState } from 'react';
import { getRecepcionesOC } from '../services/api';
import { ModalDialog } from './ModalDialog';
import { formatNumberAR } from '../utils/format';
import { IconClose, IconHistory, IconInfo } from './Icon';

export function ModalHistorialRecepciones({ isOpen, onClose, oc }) {
  const titleId = useId();
  const [recepciones, setRecepciones] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tablaPendiente, setTablaPendiente] = useState(false);

  useEffect(() => {
    if (!isOpen || !oc) return undefined;
    let active = true;

    async function cargar() {
      setLoading(true);
      setTablaPendiente(false);
      try {
        const res = await getRecepcionesOC(oc.id);
        if (active && res.ok) {
          setRecepciones(res.data || []);
          setTablaPendiente(Boolean(res.tablaPendiente));
        }
      } catch {
        if (active) setRecepciones([]);
      } finally {
        if (active) setLoading(false);
      }
    }

    cargar();
    return () => {
      active = false;
    };
  }, [isOpen, oc]);

  const mapItemLabel = (itemId, productoId) => {
    const found = (oc?.orden_compra_items || []).find(
      (i) => i.id === itemId || i.producto_id === productoId
    );
    if (!found) return 'Insumo';
    return `${found.productos?.sku || 'SKU'} — ${found.productos?.descripcion || ''}`;
  };

  return (
    <ModalDialog isOpen={isOpen && Boolean(oc)} onClose={onClose} labelledBy={titleId} maxWidth="600px">
      {oc && (
        <div className="dep-dialog-body">
          <div className="dep-dialog-header">
            <div className="dep-dialog-titlewrap">
              <span className="dep-dialog-icon">
                <IconHistory size={18} />
              </span>
              <div>
                <h1 id={titleId} className="dep-dialog-title">
                  Historial de Recepciones
                </h1>
                <p style={{ margin: '3px 0 0', fontSize: '13px', color: 'var(--soft)' }}>
                  OC <strong style={{ color: 'var(--ink)' }}>{oc.numero_oc}</strong> ·{' '}
                  {oc.proveedores?.nombre}
                </p>
              </div>
            </div>
            <button type="button" onClick={onClose} className="dep-dialog-close" aria-label="Cerrar">
              <IconClose size={18} />
            </button>
          </div>

          {loading ? (
            <p style={{ color: 'var(--soft)', fontSize: '14px' }}>Cargando historial de remitos...</p>
          ) : tablaPendiente ? (
            <div style={infoBoxStyle}>
              <IconInfo size={16} />
              <span>
                Para ver el historial detallado de remitos, aplicá la migración{' '}
                <code>supabase/migrations/003_recepciones_y_rpc.sql</code> en Supabase.
              </span>
            </div>
          ) : recepciones.length === 0 ? (
            <p style={{ color: 'var(--soft)', fontSize: '14px', textAlign: 'center', padding: '16px 0' }}>
              Aún no hay remitos registrados para esta Orden de Compra.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
              {recepciones.map((rec) => (
                <div key={rec.id} style={entryCardStyle}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '8px',
                      flexWrap: 'wrap',
                      marginBottom: '6px'
                    }}
                  >
                    <strong style={{ fontSize: '13.5px', color: 'var(--calypso-d)' }}>
                      {rec.numero_remito ? `Remito ${rec.numero_remito}` : 'Recepción sin N° de remito'}
                    </strong>
                    <span style={{ fontSize: '12px', color: 'var(--soft)' }}>
                      {new Date(rec.created_at).toLocaleString('es-AR')}
                    </span>
                  </div>
                  <div style={{ fontSize: '12.5px', color: 'var(--ink)', marginBottom: '6px' }}>
                    Recibido por: <strong>{rec.recibido_por}</strong>
                    {rec.observaciones ? ` · ${rec.observaciones}` : ''}
                  </div>
                  {Array.isArray(rec.detalle) && rec.detalle.length > 0 && (
                    <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12.5px', color: 'var(--ink)' }}>
                      {rec.detalle.map((d, idx) => (
                        <li key={idx}>
                          {mapItemLabel(d.item_id, d.producto_id)}:{' '}
                          <strong>+{formatNumberAR(d.cantidad_ingresada)}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="dep-dialog-footer">
            <button type="button" onClick={onClose} className="dep-btn">
              Cerrar
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
}

const infoBoxStyle = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '10px',
  padding: '12px 14px',
  backgroundColor: 'var(--calypso-t)',
  color: 'var(--calypso-d)',
  border: '1px solid var(--accent-border)',
  borderRadius: '9px',
  fontSize: '13px',
  marginBottom: '16px'
};

const entryCardStyle = {
  backgroundColor: 'var(--bg-surface-alt)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  padding: '12px 14px'
};
