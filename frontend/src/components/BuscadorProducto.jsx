import { useState, useEffect, useRef } from 'react';
import { IconSearch } from './Icon';

export function BuscadorProducto({ productos, productoSeleccionadoId, onSelect, disabled }) {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const containerRef = useRef(null);

  const productoActual = productos.find((p) => p.id === productoSeleccionadoId);
  const etiquetaActual = productoActual
    ? `[${productoActual.sku}] ${productoActual.descripcion}`
    : '';
  const displayValue = isOpen ? query : etiquetaActual || query;

  // Cerrar desplegable al hacer clic fuera
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const productosFiltrados = productos.filter((p) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return p.sku?.toLowerCase().includes(q) || p.descripcion?.toLowerCase().includes(q);
  });

  const handleSelect = (prod) => {
    setQuery(`[${prod.sku}] ${prod.descripcion}`);
    onSelect(prod.id);
    setIsOpen(false);
  };

  return (
    <div style={{ position: 'relative', width: '100%' }} ref={containerRef}>
      <span style={searchIconStyle}>
        <IconSearch size={16} />
      </span>
      <input
        type="text"
        placeholder="Escribí SKU o nombre..."
        value={displayValue}
        disabled={disabled}
        onChange={(e) => {
          setQuery(e.target.value);
          setIsOpen(true);
        }}
        onFocus={() => {
          setFocused(true);
          if (!disabled) {
            setQuery('');
            setIsOpen(true);
          }
        }}
        onBlur={() => setFocused(false)}
        style={{
          width: '100%',
          padding: '9px 10px 9px 34px',
          borderRadius: '8px',
          border: `1px solid ${focused ? 'var(--calypso)' : 'var(--line)'}`,
          boxShadow: focused ? '0 0 0 3px var(--calypso-t)' : 'none',
          fontSize: '14px',
          fontFamily: 'var(--font)',
          color: 'var(--ink)',
          boxSizing: 'border-box',
          outline: 'none',
          backgroundColor: disabled ? 'var(--gray)' : 'var(--bg-surface)',
          transition: 'border-color .15s, box-shadow .15s'
        }}
      />

      {isOpen && !disabled && (
        <div style={dropdownStyle}>
          {productosFiltrados.length === 0 ? (
            <div style={{ padding: '12px', color: 'var(--soft)', fontSize: '13px', textAlign: 'center' }}>
              No se encontraron productos
            </div>
          ) : (
            productosFiltrados.map((prod) => (
              <div
                key={prod.id}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(prod);
                }}
                style={optionStyle}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-surface-alt)')}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-surface)')}
              >
                <span
                  style={{
                    fontWeight: 700,
                    color: 'var(--calypso-d)',
                    fontVariantNumeric: 'tabular-nums'
                  }}
                >
                  {prod.sku}
                </span>
                <span style={{ color: 'var(--ink)' }}> — {prod.descripcion}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

const searchIconStyle = {
  position: 'absolute',
  left: '11px',
  top: '50%',
  transform: 'translateY(-50%)',
  color: 'var(--soft)',
  display: 'flex',
  pointerEvents: 'none',
  zIndex: 1
};

const dropdownStyle = {
  position: 'absolute',
  top: '100%',
  left: 0,
  right: 0,
  marginTop: '6px',
  maxHeight: '210px',
  overflowY: 'auto',
  overflowX: 'hidden',
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  boxShadow: 'var(--shadow-md)',
  zIndex: 100
};

const optionStyle = {
  padding: '9px 12px',
  cursor: 'pointer',
  borderBottom: '1px solid var(--line)',
  fontSize: '13px',
  backgroundColor: 'var(--bg-surface)',
  transition: 'background .12s'
};
