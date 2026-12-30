// frontend/src/components/BuscadorProducto.jsx
import { useState, useEffect, useMemo, useRef } from 'react';
import { IconSearch } from './Icon';
import { normalizarTextoBusqueda } from '../utils/ordenesFilter';
import { formatNumberAR } from '../utils/format';

const MAX_RENDERED_PER_SECTION = 40;

export function BuscadorProducto({
  productos = [],
  productosHabituales = [],
  productoSeleccionadoId,
  onSelect,
  disabled
}) {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const containerRef = useRef(null);

  const productoActual = useMemo(() => {
    return (
      productosHabituales.find((p) => p.id === productoSeleccionadoId) ||
      productos.find((p) => p.id === productoSeleccionadoId) ||
      null
    );
  }, [productosHabituales, productos, productoSeleccionadoId]);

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

  const habitualesIds = useMemo(
    () => new Set(productosHabituales.map((p) => p.id)),
    [productosHabituales]
  );

  const { habitualesMatches, maestroMatches } = useMemo(() => {
    const q = normalizarTextoBusqueda(query);
    const matches = (p) => {
      if (!q) return true;
      return (
        normalizarTextoBusqueda(p.sku).includes(q) ||
        normalizarTextoBusqueda(p.descripcion).includes(q) ||
        normalizarTextoBusqueda(p.material_antiguo).includes(q)
      );
    };

    const hab = productosHabituales.filter(matches);
    const otros = productos.filter((p) => !habitualesIds.has(p.id) && matches(p));
    return { habitualesMatches: hab, maestroMatches: otros };
  }, [query, productosHabituales, productos, habitualesIds]);

  const handleSelect = (prod) => {
    setQuery(`[${prod.sku}] ${prod.descripcion}`);
    onSelect(prod.id, prod);
    setIsOpen(false);
  };

  const tieneSeccionHabituales = productosHabituales.length > 0;
  const hayResultados = habitualesMatches.length > 0 || maestroMatches.length > 0;

  const renderOption = (prod) => (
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
      {prod.material_antiguo ? (
        <span style={oldTagStyle}>Ant: {prod.material_antiguo}</span>
      ) : null}
    </div>
  );

  return (
    <div style={{ position: 'relative', width: '100%' }} ref={containerRef}>
      <span style={searchIconStyle}>
        <IconSearch size={16} />
      </span>
      <input
        type="text"
        placeholder="Buscá por código, descripción o mat. antiguo..."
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
          {!hayResultados ? (
            <div style={{ padding: '12px', color: 'var(--soft)', fontSize: '13px', textAlign: 'center' }}>
              No se encontraron materiales coincidentes
            </div>
          ) : (
            <>
              {tieneSeccionHabituales && habitualesMatches.length > 0 && (
                <>
                  <div style={sectionHeaderStyle}>
                    Habituales del proveedor ({formatNumberAR(habitualesMatches.length)})
                  </div>
                  {habitualesMatches.slice(0, MAX_RENDERED_PER_SECTION).map(renderOption)}
                </>
              )}

              {maestroMatches.length > 0 && (
                <>
                  <div style={sectionHeaderStyle}>
                    {tieneSeccionHabituales
                      ? `Otros del maestro (${formatNumberAR(maestroMatches.length)})`
                      : `Maestro de materiales (${formatNumberAR(maestroMatches.length)})`}
                  </div>
                  {maestroMatches.slice(0, MAX_RENDERED_PER_SECTION).map(renderOption)}
                  {maestroMatches.length > MAX_RENDERED_PER_SECTION && (
                    <div style={moreHintStyle}>
                      Mostrando {MAX_RENDERED_PER_SECTION} de {formatNumberAR(maestroMatches.length)}{' '}
                      coincidencias. Escribí para afinar la búsqueda.
                    </div>
                  )}
                </>
              )}
            </>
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
  maxHeight: '260px',
  overflowY: 'auto',
  overflowX: 'hidden',
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  boxShadow: 'var(--shadow-md)',
  zIndex: 100
};

const sectionHeaderStyle = {
  position: 'sticky',
  top: 0,
  padding: '6px 12px',
  fontSize: '11.5px',
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.03em',
  backgroundColor: 'var(--calypso-t)',
  color: 'var(--calypso-d)',
  borderBottom: '1px solid var(--accent-border)',
  zIndex: 2
};

const optionStyle = {
  padding: '9px 12px',
  cursor: 'pointer',
  borderBottom: '1px solid var(--line)',
  fontSize: '13px',
  backgroundColor: 'var(--bg-surface)',
  transition: 'background .12s'
};

const oldTagStyle = {
  display: 'inline-block',
  marginLeft: '6px',
  padding: '1px 6px',
  borderRadius: '6px',
  fontSize: '11.5px',
  backgroundColor: 'var(--bg-surface-alt)',
  color: 'var(--soft)',
  border: '1px solid var(--line)'
};

const moreHintStyle = {
  padding: '8px 12px',
  fontSize: '12px',
  color: 'var(--soft)',
  textAlign: 'center',
  backgroundColor: 'var(--bg-surface-alt)'
};
