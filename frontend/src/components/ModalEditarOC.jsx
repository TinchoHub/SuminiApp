// frontend/src/components/ModalEditarOC.jsx
import { useEffect, useId, useState } from 'react';
import {
  getProductos,
  getProductosPorProveedor,
  updateOrdenCompra,
  deleteOrdenCompra,
  anularOrdenCompra
} from '../services/api';
import { getTodayISO, compareISODates } from '../utils/dates';
import { formatNumberAR } from '../utils/format';
import { EstadoBadge } from './EstadoBadge';
import { BuscadorProducto } from './BuscadorProducto';
import { ModalDialog } from './ModalDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './toastContext';
import {
  IconEdit,
  IconClose,
  IconPlus,
  IconTrash,
  IconLock,
  IconPackage,
  IconAlert,
  IconSave,
  IconBan
} from './Icon';

export function ModalEditarOC({ isOpen, onClose, oc, onOCUpdated }) {
  const titleId = useId();
  const { notify } = useToast();

  const [todosProductos, setTodosProductos] = useState([]);
  const [productosCat, setProductosCat] = useState([]);
  const [loadingCat, setLoadingCat] = useState(false);

  const [fechaEmision, setFechaEmision] = useState('');
  const [fechaLimite, setFechaLimite] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [items, setItems] = useState([]);

  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmMode, setConfirmMode] = useState(null); // 'delete' | 'anular' | null
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isOpen || !oc) return undefined;
    let active = true;

    async function inicializar() {
      setLoadingCat(true);
      setError(null);
      setConfirmMode(null);

      const fEmisionOC =
        oc.fecha_emision || (oc.created_at ? oc.created_at.split('T')[0] : getTodayISO());
      setFechaEmision(fEmisionOC);
      setFechaLimite(oc.fecha_limite_entrega || '');
      setObservaciones(oc.observaciones || '');

      if (Array.isArray(oc.orden_compra_items)) {
        setItems(
          oc.orden_compra_items.map((item) => ({
            id: item.id,
            producto_id: item.producto_id || item.productos?.id,
            cantidad_solicitada: item.cantidad_solicitada,
            cantidad_recibida: item.cantidad_recibida || 0,
            sku: item.productos?.sku || '',
            descripcion: item.productos?.descripcion || ''
          }))
        );
      } else {
        setItems([]);
      }

      const provId = oc.proveedor_id || oc.proveedores?.id;

      try {
        const [resTodos, resProv] = await Promise.all([
          getProductos(),
          provId ? getProductosPorProveedor(provId) : Promise.resolve({ ok: true, data: [] })
        ]);
        if (active) {
          setTodosProductos(resTodos.ok && Array.isArray(resTodos.data) ? resTodos.data : []);
          setProductosCat(resProv.ok && Array.isArray(resProv.data) ? resProv.data : []);
        }
      } catch {
        if (active) setError('No se pudieron cargar los materiales del catálogo.');
      } finally {
        if (active) setLoadingCat(false);
      }
    }

    inicializar();
    return () => {
      active = false;
    };
  }, [isOpen, oc]);

  const tieneRecepciones = items.some((i) => Number(i.cantidad_recibida || 0) > 0);
  const estaCerrada =
    oc?.estado === 'ENTREGADO_TOTAL' || oc?.estado === 'ANULADA' || oc?.estado === 'RECIBIDA';

  const handleAddItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: null,
        producto_id: '',
        cantidad_solicitada: 1,
        cantidad_recibida: 0,
        sku: '',
        descripcion: ''
      }
    ]);
  };

  const handleRemoveItem = (index) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleItemChange = (index, field, value) => {
    setItems((prev) => {
      const updated = [...prev];
      if (field === 'producto_id') {
        const prod =
          productosCat.find((p) => p.id === value) || todosProductos.find((p) => p.id === value);
        updated[index] = {
          ...updated[index],
          producto_id: value,
          sku: prod?.sku || '',
          descripcion: prod?.descripcion || ''
        };
      } else if (field === 'cantidad_solicitada') {
        updated[index] = {
          ...updated[index],
          cantidad_solicitada: Math.max(1, Number(value))
        };
      }
      return updated;
    });
  };

  const ejecutarEliminar = async () => {
    setConfirmMode(null);
    try {
      setDeleting(true);
      setError(null);
      const res = await deleteOrdenCompra(oc.id);
      if (res.ok) {
        onClose();
        onOCUpdated();
        notify(`Orden de Compra ${oc.numero_oc} eliminada.`, { type: 'success' });
      } else {
        setError(res.error || 'Ocurrió un error al eliminar la OC.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al conectar con el servidor.');
    } finally {
      setDeleting(false);
    }
  };

  const ejecutarAnular = async () => {
    setConfirmMode(null);
    try {
      setDeleting(true);
      setError(null);
      const res = await anularOrdenCompra(oc.id, 'Anulada desde gestión de OC');
      if (res.ok) {
        onClose();
        onOCUpdated();
        notify(`Orden de Compra ${oc.numero_oc} anulada.`, { type: 'info' });
      } else {
        setError(res.error || 'Ocurrió un error al anular la OC.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al conectar con el servidor.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    if (!fechaEmision || !fechaLimite) {
      setError('Las Fechas de Emisión y Límite de Entrega son obligatorias.');
      return;
    }

    if (compareISODates(fechaLimite, fechaEmision) < 0) {
      setError('La fecha límite de entrega no puede ser anterior a la fecha de emisión.');
      return;
    }

    if (items.length === 0) {
      setError('La Orden de Compra debe contener al menos un producto.');
      return;
    }

    if (items.some((i) => !i.producto_id)) {
      setError('Asegurate de haber seleccionado un producto válido en cada renglón.');
      return;
    }

    for (const item of items) {
      if (Number(item.cantidad_solicitada) < Number(item.cantidad_recibida)) {
        setError(
          `La cantidad solicitada para ${item.sku || 'el producto'} no puede ser menor a lo recibido (${item.cantidad_recibida}).`
        );
        return;
      }
    }

    try {
      setSubmitting(true);
      const payload = {
        fecha_emision: fechaEmision,
        fecha_limite_entrega: fechaLimite,
        observaciones,
        items: items.map((i) => ({
          id: i.id || undefined,
          producto_id: i.producto_id,
          cantidad_solicitada: Number(i.cantidad_solicitada),
          cantidad_recibida: Number(i.cantidad_recibida || 0)
        }))
      };

      const res = await updateOrdenCompra(oc.id, payload);
      if (res.ok) {
        onClose();
        onOCUpdated();
        notify(`Cambios guardados en ${oc.numero_oc}.`, { type: 'success' });
      } else {
        setError(res.error || 'Ocurrió un error al actualizar la OC.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al conectar con el servidor.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <ModalDialog isOpen={isOpen && Boolean(oc)} onClose={onClose} labelledBy={titleId} maxWidth="720px">
        {oc && (
          <div className="dep-dialog-body">
            <div className="dep-dialog-header">
              <div className="dep-dialog-titlewrap" style={{ alignItems: 'flex-start' }}>
                <span className="dep-dialog-icon">
                  <IconEdit size={18} />
                </span>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <h1 id={titleId} className="dep-dialog-title">
                      {oc.numero_oc}
                    </h1>
                    <EstadoBadge estado={oc.estado} />
                  </div>
                  <p style={subtitleStyle}>
                    Proveedor:{' '}
                    <strong style={{ color: 'var(--ink)' }}>
                      {oc.proveedores?.nombre || oc.proveedores?.razon_social || 'N/A'}
                    </strong>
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

            {loadingCat ? (
              <p style={loadingStyle}>Cargando productos del proveedor...</p>
            ) : (
              <form onSubmit={handleSubmit}>
                <div style={rowStyle}>
                  <div style={fieldStyle}>
                    <label style={labelStyle}>Fecha de Emisión *</label>
                    <input
                      type="date"
                      value={fechaEmision}
                      onChange={(e) => setFechaEmision(e.target.value)}
                      required
                      disabled={estaCerrada}
                      style={inputStyle}
                    />
                  </div>

                  <div style={fieldStyle}>
                    <label style={labelStyle}>Fecha Límite de Entrega *</label>
                    <input
                      type="date"
                      min={fechaEmision || undefined}
                      value={fechaLimite}
                      onChange={(e) => setFechaLimite(e.target.value)}
                      required
                      disabled={estaCerrada}
                      style={inputStyle}
                    />
                  </div>
                </div>

                <div style={{ marginBottom: '12px' }}>
                  <label style={labelStyle}>Observaciones / Notas</label>
                  <input
                    type="text"
                    value={observaciones}
                    onChange={(e) => setObservaciones(e.target.value)}
                    disabled={estaCerrada}
                    style={inputStyle}
                  />
                </div>

                <hr style={dividerStyle} />

                <div style={sectionHeadStyle}>
                  <h2 style={sectionTitleStyle}>
                    <IconPackage size={16} /> Detalle de Insumos / Productos
                  </h2>
                  {!estaCerrada && (
                    <button
                      type="button"
                      onClick={handleAddItem}
                      disabled={todosProductos.length === 0}
                      style={{ ...buttonAddStyle, opacity: todosProductos.length === 0 ? 0.5 : 1 }}
                    >
                      <IconPlus size={15} /> Agregar Producto
                    </button>
                  )}
                </div>

                {todosProductos.length === 0 ? (
                  <div style={warningBoxStyle}>
                    <IconAlert size={16} />
                    <span>No hay materiales cargados en el catálogo todavía.</span>
                  </div>
                ) : (
                  <div style={{ marginBottom: '20px' }}>
                    {items.map((item, index) => {
                      const yaRecibido = Number(item.cantidad_recibida || 0);

                      return (
                        <div key={item.id || index} style={itemRowStyle}>
                          <div style={{ flex: 1 }}>
                            <label style={{ ...labelStyle, fontSize: '12px' }}>
                              Material (habituales del proveedor o maestro completo)
                            </label>
                            <BuscadorProducto
                              productosHabituales={productosCat}
                              productos={todosProductos}
                              productoSeleccionadoId={item.producto_id}
                              onSelect={(prodId) => handleItemChange(index, 'producto_id', prodId)}
                              disabled={yaRecibido > 0 || estaCerrada}
                            />
                          </div>

                          <div style={{ width: '104px' }}>
                            <label style={{ ...labelStyle, fontSize: '12px' }}>Cant. Pedida</label>
                            <input
                              type="number"
                              min={yaRecibido > 0 ? yaRecibido : 1}
                              value={item.cantidad_solicitada}
                              onChange={(e) =>
                                handleItemChange(index, 'cantidad_solicitada', e.target.value)
                              }
                              disabled={estaCerrada}
                              style={{ ...inputStyle, textAlign: 'center' }}
                              required
                            />
                          </div>

                          <div style={{ width: '82px', textAlign: 'center' }}>
                            <label style={{ ...labelStyle, fontSize: '12px' }}>Recibido</label>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '7px 10px',
                                borderRadius: '8px',
                                backgroundColor: yaRecibido > 0 ? 'var(--badge-done-bg)' : 'var(--gray)',
                                color: yaRecibido > 0 ? 'var(--badge-done-ink)' : 'var(--soft)',
                                border: yaRecibido > 0 ? '1px solid var(--badge-done-border)' : '1px solid var(--line)',
                                fontWeight: 700,
                                fontSize: '13px',
                                fontVariantNumeric: 'tabular-nums'
                              }}
                            >
                              {formatNumberAR(yaRecibido)}
                            </span>
                          </div>

                          {yaRecibido === 0 && !estaCerrada ? (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(index)}
                              style={buttonRemoveStyle}
                              title="Eliminar renglón"
                              aria-label="Eliminar renglón"
                            >
                              <IconTrash size={16} />
                            </button>
                          ) : (
                            <div style={lockStyle} title="Bloqueado por recepciones previas o cierre">
                              <IconLock size={15} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div style={footerStyle}>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {!estaCerrada && (
                      <button
                        type="button"
                        onClick={() => setConfirmMode('anular')}
                        disabled={submitting || deleting}
                        className="dep-btn dep-btn-danger"
                      >
                        <IconBan size={15} />
                        Anular OC
                      </button>
                    )}

                    {!tieneRecepciones && !estaCerrada && (
                      <button
                        type="button"
                        onClick={() => setConfirmMode('delete')}
                        disabled={submitting || deleting}
                        className="dep-btn"
                        title="Eliminar definitivamente (solo disponible sin recepciones)"
                      >
                        <IconTrash size={15} />
                        {deleting ? 'Eliminando...' : 'Eliminar'}
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button
                      type="button"
                      onClick={onClose}
                      disabled={submitting || deleting}
                      className="dep-btn"
                    >
                      Cancelar
                    </button>
                    {!estaCerrada && (
                      <button
                        type="submit"
                        disabled={submitting || deleting || todosProductos.length === 0}
                        className="dep-btn dep-btn-primary"
                      >
                        <IconSave size={16} />
                        {submitting ? 'Guardando...' : 'Guardar Cambios'}
                      </button>
                    )}
                  </div>
                </div>
              </form>
            )}
          </div>
        )}
      </ModalDialog>

      <ConfirmDialog
        isOpen={confirmMode === 'delete'}
        title="Eliminar Orden de Compra"
        message={`¿Seguro que deseás eliminar permanentemente la OC ${oc?.numero_oc || ''}? Esta acción no se puede deshacer.`}
        confirmLabel="Sí, eliminar"
        cancelLabel="Cancelar"
        onConfirm={ejecutarEliminar}
        onCancel={() => setConfirmMode(null)}
      />

      <ConfirmDialog
        isOpen={confirmMode === 'anular'}
        title="Anular Orden de Compra"
        message={`La OC ${oc?.numero_oc || ''} pasará a estado ANULADA, liberando su turno agendado pero conservando el historial. ¿Confirmás?`}
        confirmLabel="Sí, anular OC"
        cancelLabel="Cancelar"
        onConfirm={ejecutarAnular}
        onCancel={() => setConfirmMode(null)}
      />
    </>
  );
}

const FONT = 'var(--font)';
const subtitleStyle = { margin: '5px 0 0', color: 'var(--soft)', fontSize: '13px' };
const loadingStyle = { textAlign: 'center', color: 'var(--soft)', padding: '20px', fontSize: '14px' };
const rowStyle = { display: 'flex', gap: '16px', marginBottom: '12px', flexWrap: 'wrap' };
const fieldStyle = { flex: 1, minWidth: '200px' };
const labelStyle = { display: 'block', fontSize: '13px', fontWeight: 600, color: 'var(--ink)', marginBottom: '5px' };
const inputStyle = {
  width: '100%',
  padding: '9px 11px',
  borderRadius: '8px',
  border: '1px solid var(--line)',
  boxSizing: 'border-box',
  fontSize: '14px',
  fontFamily: FONT,
  color: 'var(--ink)',
  backgroundColor: 'var(--bg-surface)',
  outline: 'none'
};
const errorStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  padding: '11px 14px',
  backgroundColor: 'var(--danger-tint)',
  color: 'var(--danger)',
  border: '1px solid var(--danger-border)',
  borderRadius: '9px',
  marginBottom: '16px',
  fontSize: '13.5px',
  fontWeight: 500
};
const dividerStyle = { border: 'none', borderTop: '1px solid var(--line)', margin: '18px 0' };
const sectionHeadStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginBottom: '12px',
  gap: '12px',
  flexWrap: 'wrap'
};
const sectionTitleStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  margin: 0,
  fontSize: '14px',
  fontWeight: 700,
  color: 'var(--calypso-d)'
};
const warningBoxStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '10px',
  padding: '12px 14px',
  backgroundColor: 'var(--calypso-t)',
  color: 'var(--calypso-d)',
  border: '1px solid var(--accent-border)',
  borderRadius: '9px',
  fontSize: '13px',
  marginBottom: '16px'
};
const itemRowStyle = {
  display: 'flex',
  gap: '12px',
  alignItems: 'flex-end',
  backgroundColor: 'var(--bg-surface-alt)',
  padding: '12px',
  borderRadius: '9px',
  marginBottom: '8px',
  border: '1px solid var(--line)'
};
const buttonAddStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '7px 12px',
  borderRadius: '8px',
  border: '1px solid var(--accent-border)',
  backgroundColor: 'var(--calypso-t)',
  color: 'var(--calypso-d)',
  fontSize: '13px',
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: FONT
};
const buttonRemoveStyle = {
  display: 'grid',
  placeItems: 'center',
  width: '38px',
  height: '38px',
  background: 'var(--danger-tint)',
  border: '1px solid var(--danger-border)',
  borderRadius: '8px',
  cursor: 'pointer',
  color: 'var(--danger)',
  flexShrink: 0
};
const lockStyle = {
  display: 'grid',
  placeItems: 'center',
  width: '38px',
  height: '38px',
  background: 'var(--gray)',
  borderRadius: '8px',
  color: 'var(--soft)',
  flexShrink: 0
};
const footerStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  borderTop: '1px solid var(--line)',
  paddingTop: '16px',
  marginTop: '12px',
  gap: '10px',
  flexWrap: 'wrap'
};
