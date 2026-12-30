// frontend/src/components/ModalNuevaOC.jsx
import { useEffect, useId, useState } from 'react';
import {
  getProveedores,
  getProductos,
  getProductosPorProveedor,
  createOrdenCompra
} from '../services/api';
import { getTodayISO, compareISODates } from '../utils/dates';
import { BuscadorProducto } from './BuscadorProducto';
import { ModalDialog } from './ModalDialog';
import { useToast } from './toastContext';
import {
  IconClipboard,
  IconClose,
  IconPlus,
  IconTrash,
  IconPackage,
  IconInfo,
  IconAlert,
  IconSave
} from './Icon';

export function ModalNuevaOC({ isOpen, onClose, onOCCreated }) {
  const titleId = useId();
  const { notify } = useToast();

  const [proveedores, setProveedores] = useState([]);
  const [todosProductos, setTodosProductos] = useState([]);
  const [productosProveedor, setProductosProveedor] = useState([]);
  const [loadingCatalogos, setLoadingCatalogos] = useState(false);
  const [loadingProductos, setLoadingProductos] = useState(false);

  const [proveedorId, setProveedorId] = useState('');
  const [numeroOc, setNumeroOc] = useState('');
  const [fechaEmision, setFechaEmision] = useState(() => getTodayISO());
  const [fechaLimite, setFechaLimite] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [items, setItems] = useState([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;

    async function cargarProveedores() {
      setLoadingCatalogos(true);
      setError(null);
      setProveedorId('');
      setNumeroOc('');
      setFechaEmision(getTodayISO());
      setFechaLimite('');
      setObservaciones('');
      setItems([]);
      setProductosProveedor([]);

      try {
        const [resProv, resProd] = await Promise.all([getProveedores(), getProductos()]);
        if (!active) return;
        if (resProv.ok) setProveedores(resProv.data || []);
        if (resProd.ok) setTodosProductos(resProd.data || []);
      } catch {
        if (active) setError('No se pudieron cargar los catálogos de proveedores y materiales.');
      } finally {
        if (active) setLoadingCatalogos(false);
      }
    }

    cargarProveedores();
    return () => {
      active = false;
    };
  }, [isOpen]);

  const handleProveedorChange = async (nuevoProvId) => {
    setProveedorId(nuevoProvId);
    setItems([]);
    setProductosProveedor([]);

    if (!nuevoProvId) return;

    setLoadingProductos(true);
    try {
      const res = await getProductosPorProveedor(nuevoProvId);
      setProductosProveedor(res.ok && Array.isArray(res.data) ? res.data : []);
    } catch {
      setProductosProveedor([]);
    } finally {
      setLoadingProductos(false);
    }
  };

  const handleAddItem = () => {
    setItems((prev) => [...prev, { producto_id: '', cantidad_solicitada: 1 }]);
  };

  const handleRemoveItem = (index) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleItemChange = (index, field, value) => {
    setItems((prev) => {
      const updated = [...prev];
      updated[index] = {
        ...updated[index],
        [field]: field === 'cantidad_solicitada' ? Math.max(1, Number(value)) : value
      };
      return updated;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    if (!proveedorId || !numeroOc.trim() || !fechaEmision || !fechaLimite) {
      setError('Por favor, completá todos los campos obligatorios del encabezado.');
      return;
    }

    if (compareISODates(fechaLimite, fechaEmision) < 0) {
      setError('La fecha límite de entrega no puede ser anterior a la fecha de emisión.');
      return;
    }

    if (items.length === 0) {
      setError('Debés agregar al menos un producto a la Orden de Compra.');
      return;
    }

    if (items.some((i) => !i.producto_id)) {
      setError('Asegurate de haber seleccionado un producto válido en cada renglón.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await createOrdenCompra({
        proveedor_id: proveedorId,
        numero_oc: numeroOc.trim(),
        fecha_emision: fechaEmision,
        fecha_limite_entrega: fechaLimite,
        observaciones: observaciones.trim() || null,
        items
      });

      if (res.ok) {
        onClose();
        onOCCreated();
        notify(`Orden de Compra ${numeroOc.trim()} creada con éxito.`, { type: 'success' });
      } else {
        setError(res.error || 'Error al crear la Orden de Compra.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al conectar con el servidor.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog isOpen={isOpen} onClose={onClose} labelledBy={titleId} maxWidth="700px">
      <div className="dep-dialog-body">
        <div className="dep-dialog-header">
          <div className="dep-dialog-titlewrap">
            <span className="dep-dialog-icon">
              <IconClipboard size={18} />
            </span>
            <h1 id={titleId} className="dep-dialog-title">
              Nueva Orden de Compra
            </h1>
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

        {loadingCatalogos ? (
          <p style={loadingStyle}>Cargando proveedores...</p>
        ) : (
          <form onSubmit={handleSubmit}>
            <div style={rowStyle}>
              <div style={fieldStyle}>
                <label style={labelStyle}>Proveedor *</label>
                <select
                  value={proveedorId}
                  onChange={(e) => handleProveedorChange(e.target.value)}
                  required
                  autoFocus
                  style={inputStyle}
                >
                  <option value="">Seleccioná un proveedor...</option>
                  {proveedores.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre || p.razon_social}
                    </option>
                  ))}
                </select>
              </div>

              <div style={fieldStyle}>
                <label style={labelStyle}>N° Orden de Compra *</label>
                <input
                  type="text"
                  placeholder="Ej: OC-2026-005"
                  value={numeroOc}
                  onChange={(e) => setNumeroOc(e.target.value)}
                  required
                  style={inputStyle}
                />
              </div>
            </div>

            <div style={rowStyle}>
              <div style={fieldStyle}>
                <label style={labelStyle}>Fecha de Emisión *</label>
                <input
                  type="date"
                  value={fechaEmision}
                  onChange={(e) => setFechaEmision(e.target.value)}
                  required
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
                  style={inputStyle}
                />
              </div>
            </div>

            <div style={{ marginBottom: '14px' }}>
              <label style={labelStyle}>Observaciones / Notas</label>
              <input
                type="text"
                placeholder="Ej: Entregar por Portón 2"
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                style={inputStyle}
              />
            </div>

            <hr style={dividerStyle} />

            <div style={sectionHeadStyle}>
              <h2 style={sectionTitleStyle}>
                <IconPackage size={16} />
                Insumos / Productos
                {loadingProductos && (
                  <small style={{ color: 'var(--calypso-d)', fontWeight: 600 }}>(Cargando...)</small>
                )}
              </h2>
              <button
                type="button"
                onClick={handleAddItem}
                disabled={!proveedorId || todosProductos.length === 0}
                style={{
                  ...buttonAddStyle,
                  opacity: !proveedorId || todosProductos.length === 0 ? 0.5 : 1
                }}
              >
                <IconPlus size={15} /> Agregar Insumo
              </button>
            </div>

            {!proveedorId ? (
              <div style={infoBoxStyle}>
                <IconInfo size={16} />
                <span>Seleccioná un proveedor para agregar materiales (habituales o del maestro).</span>
              </div>
            ) : todosProductos.length === 0 && !loadingProductos ? (
              <div style={warningBoxStyle}>
                <IconAlert size={16} />
                <span>No hay materiales cargados en el catálogo todavía.</span>
              </div>
            ) : (
              <div style={{ marginBottom: '20px' }}>
                {productosProveedor.length === 0 && !loadingProductos && (
                  <div style={{ ...infoBoxStyle, marginBottom: '12px' }}>
                    <IconInfo size={16} />
                    <span>
                      Este proveedor aún no tiene productos habituales vinculados. Podés buscar en
                      todo el maestro de materiales; al guardar la OC se vincularán automáticamente.
                    </span>
                  </div>
                )}

                {items.map((item, index) => (
                  <div key={index} style={itemRowStyle}>
                    <div style={{ flex: 1 }}>
                      <label style={{ ...labelStyle, fontSize: '12px' }}>
                        Material (habituales del proveedor o maestro completo)
                      </label>
                      <BuscadorProducto
                        productosHabituales={productosProveedor}
                        productos={todosProductos}
                        productoSeleccionadoId={item.producto_id}
                        onSelect={(prodId) => handleItemChange(index, 'producto_id', prodId)}
                      />
                    </div>

                    <div style={{ width: '104px' }}>
                      <label style={{ ...labelStyle, fontSize: '12px' }}>Cantidad</label>
                      <input
                        type="number"
                        min="1"
                        value={item.cantidad_solicitada}
                        onChange={(e) => handleItemChange(index, 'cantidad_solicitada', e.target.value)}
                        style={{ ...inputStyle, textAlign: 'center' }}
                        required
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveItem(index)}
                      style={buttonRemoveStyle}
                      title="Eliminar renglón"
                      aria-label="Eliminar renglón"
                    >
                      <IconTrash size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="dep-dialog-footer">
              <button type="button" onClick={onClose} className="dep-btn">
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submitting || !proveedorId || todosProductos.length === 0}
                className="dep-btn dep-btn-primary"
              >
                <IconSave size={16} />
                {submitting ? 'Guardando...' : 'Crear Orden de Compra'}
              </button>
            </div>
          </form>
        )}
      </div>
    </ModalDialog>
  );
}

const FONT = 'var(--font)';
const loadingStyle = { textAlign: 'center', color: 'var(--soft)', padding: '20px', fontSize: '14px' };
const rowStyle = { display: 'flex', gap: '16px', marginBottom: '14px', flexWrap: 'wrap' };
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
const infoBoxStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '10px',
  padding: '14px',
  backgroundColor: 'var(--bg-surface-alt)',
  border: '1px dashed var(--accent-border)',
  borderRadius: '9px',
  color: 'var(--soft)',
  fontSize: '13px',
  marginBottom: '16px'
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
