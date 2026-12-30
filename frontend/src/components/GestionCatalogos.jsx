// frontend/src/components/GestionCatalogos.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getProveedores,
  createProveedor,
  updateProveedor,
  getProductos,
  createProducto,
  updateProducto,
  getProductosPorProveedor
} from '../services/api';
import { useToast } from './toastContext';
import { formatNumberAR } from '../utils/format';
import { normalizarTextoBusqueda } from '../utils/ordenesFilter';
import { nextProductoSortState, ordenarProductos } from '../utils/productosSort';
import { ImportarMaterialesSAP } from './ImportarMaterialesSAP';
import {
  IconBuilding,
  IconTag,
  IconEdit,
  IconPlus,
  IconSearch,
  IconUpload,
  IconChevron,
  IconAlert,
  IconRefresh
} from './Icon';

const PROD_PAGE_SIZES = [25, 50, 100];
const PROV_TABLE_PAGE_SIZE = 25;
const PROV_PICKER_PAGE_SIZE = 15;

export function GestionCatalogos({ puedeGestionar = true, puedeImportar = false }) {
  const { notify } = useToast();
  const [subTab, setSubTab] = useState(puedeGestionar ? 'PROVEEDORES' : 'IMPORTAR'); // 'PROVEEDORES' | 'PRODUCTOS' | 'IMPORTAR'

  const [proveedores, setProveedores] = useState([]);
  const [productos, setProductos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filtro, setFiltro] = useState('');

  // Paginación y ordenamiento de tablas principales
  const [provPage, setProvPage] = useState(1);
  const [prodPage, setProdPage] = useState(1);
  const [prodPageSize, setProdPageSize] = useState(25);
  const [prodSort, setProdSort] = useState({ field: null, dir: null });

  // Estados Formulario Proveedor
  const [editingProv, setEditingProv] = useState(null);
  const [provNombre, setProvNombre] = useState('');
  const [provCuit, setProvCuit] = useState('');
  const [provEmail, setProvEmail] = useState('');
  const [provTelefono, setProvTelefono] = useState('');
  const [provProductos, setProvProductos] = useState([]);
  const [provProductosIniciales, setProvProductosIniciales] = useState([]);
  const [loadingProvVinculos, setLoadingProvVinculos] = useState(false);
  const [provVinculosError, setProvVinculosError] = useState(null);
  const provEditReqRef = useRef(0);
  const [pickerFiltro, setPickerFiltro] = useState('');
  const [pickerSoloVinculados, setPickerSoloVinculados] = useState(false);
  const [pickerPage, setPickerPage] = useState(1);

  // Estados Formulario Producto
  const [editingProd, setEditingProd] = useState(null);
  const [prodSku, setProdSku] = useState('');
  const [prodDescripcion, setProdDescripcion] = useState('');
  const [prodMaterialAntiguo, setProdMaterialAntiguo] = useState('');
  const [prodUnidad, setProdUnidad] = useState('UNIDAD');

  const reloadData = useCallback(async () => {
    setError(null);
    try {
      const [resProv, resProd] = await Promise.all([getProveedores(), getProductos()]);
      if (resProv.ok) setProveedores(resProv.data || []);
      if (resProd.ok) setProductos(resProd.data || []);
    } catch {
      setError('Error al cargar datos del catálogo.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const [resProv, resProd] = await Promise.all([getProveedores(), getProductos()]);
        if (!active) return;
        if (resProv.ok) setProveedores(resProv.data || []);
        if (resProd.ok) setProductos(resProd.data || []);
      } catch {
        if (active) setError('Error al cargar datos del catálogo.');
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  const provProductosSet = useMemo(() => new Set(provProductos), [provProductos]);
  const provProductosInicialesSet = useMemo(
    () => new Set(provProductosIniciales),
    [provProductosIniciales]
  );

  const vinculosDelta = useMemo(() => {
    if (!editingProv || loadingProvVinculos || provVinculosError) {
      return { agregar: [], quitar: [] };
    }
    const agregar = provProductos.filter((id) => !provProductosInicialesSet.has(id));
    const quitar = provProductosIniciales.filter((id) => !provProductosSet.has(id));
    return { agregar, quitar };
  }, [
    editingProv,
    loadingProvVinculos,
    provVinculosError,
    provProductos,
    provProductosIniciales,
    provProductosInicialesSet,
    provProductosSet
  ]);

  const proveedoresFiltrados = useMemo(() => {
    const q = normalizarTextoBusqueda(filtro);
    if (!q) return proveedores;
    return proveedores.filter(
      (p) =>
        normalizarTextoBusqueda(p.nombre || p.razon_social).includes(q) ||
        normalizarTextoBusqueda(p.cuit).includes(q) ||
        normalizarTextoBusqueda(p.email_contacto || p.email).includes(q)
    );
  }, [proveedores, filtro]);

  const provTotalPages = Math.max(1, Math.ceil(proveedoresFiltrados.length / PROV_TABLE_PAGE_SIZE));
  const provSafePage = Math.min(provPage, provTotalPages);
  const proveedoresPaginados = useMemo(() => {
    const start = (provSafePage - 1) * PROV_TABLE_PAGE_SIZE;
    return proveedoresFiltrados.slice(start, start + PROV_TABLE_PAGE_SIZE);
  }, [proveedoresFiltrados, provSafePage]);

  const productosFiltrados = useMemo(() => {
    const q = normalizarTextoBusqueda(filtro);
    if (!q) return productos;
    return productos.filter(
      (p) =>
        normalizarTextoBusqueda(p.sku).includes(q) ||
        normalizarTextoBusqueda(p.descripcion).includes(q) ||
        normalizarTextoBusqueda(p.material_antiguo).includes(q)
    );
  }, [productos, filtro]);

  const productosOrdenados = useMemo(
    () => ordenarProductos(productosFiltrados, prodSort),
    [productosFiltrados, prodSort]
  );

  const prodTotalPages = Math.max(1, Math.ceil(productosOrdenados.length / prodPageSize));
  const prodSafePage = Math.min(prodPage, prodTotalPages);
  const prodRangeStart = productosOrdenados.length === 0 ? 0 : (prodSafePage - 1) * prodPageSize + 1;
  const prodRangeEnd = Math.min(prodSafePage * prodPageSize, productosOrdenados.length);
  const productosPaginados = useMemo(() => {
    const start = (prodSafePage - 1) * prodPageSize;
    return productosOrdenados.slice(start, start + prodPageSize);
  }, [productosOrdenados, prodSafePage, prodPageSize]);

  const handleProdSort = (field) => {
    setProdSort((prev) => nextProductoSortState(prev, field));
    setProdPage(1);
  };

  const getProdAriaSort = (field) => {
    if (prodSort.field !== field) return 'none';
    return prodSort.dir === 'asc' ? 'ascending' : 'descending';
  };

  const getProdSortTitle = (label, field) => {
    if (prodSort.field !== field) return `Ordenar por ${label} (ascendente)`;
    if (prodSort.dir === 'asc') return `Ordenar por ${label} (descendente)`;
    return `Quitar orden de ${label} (volver al orden original)`;
  };

  // Filtro y paginación del selector de productos dentro del formulario de Proveedores
  const pickerProductosFiltrados = useMemo(() => {
    const q = normalizarTextoBusqueda(pickerFiltro);
    return productos.filter((prod) => {
      if (pickerSoloVinculados && !provProductosSet.has(prod.id)) return false;
      if (!q) return true;
      return (
        normalizarTextoBusqueda(prod.sku).includes(q) ||
        normalizarTextoBusqueda(prod.descripcion).includes(q) ||
        normalizarTextoBusqueda(prod.material_antiguo).includes(q)
      );
    });
  }, [productos, pickerFiltro, pickerSoloVinculados, provProductosSet]);

  const pickerTotalPages = Math.max(
    1,
    Math.ceil(pickerProductosFiltrados.length / PROV_PICKER_PAGE_SIZE)
  );
  const pickerSafePage = Math.min(pickerPage, pickerTotalPages);
  const pickerProductosPaginados = useMemo(() => {
    const start = (pickerSafePage - 1) * PROV_PICKER_PAGE_SIZE;
    return pickerProductosFiltrados.slice(start, start + PROV_PICKER_PAGE_SIZE);
  }, [pickerProductosFiltrados, pickerSafePage]);

  // Handlers Proveedores
  const cargarVinculosProveedor = useCallback(async (provId) => {
    const reqId = ++provEditReqRef.current;
    setLoadingProvVinculos(true);
    setProvVinculosError(null);

    try {
      const res = await getProductosPorProveedor(provId);
      if (reqId !== provEditReqRef.current) return;
      if (res.ok && Array.isArray(res.data)) {
        const ids = res.data.map((prod) => prod.id);
        setProvProductosIniciales(ids);
        setProvProductos(ids);
      } else {
        setProvVinculosError(
          res.error ||
            'No se pudieron cargar los vínculos del proveedor. La edición de vínculos quedó deshabilitada para evitar cambios accidentales.'
        );
      }
    } catch (err) {
      if (reqId !== provEditReqRef.current) return;
      setProvVinculosError(
        err.response?.data?.error ||
          'No se pudieron cargar los vínculos del proveedor. Podés guardar los datos generales, pero la edición de vínculos quedó deshabilitada.'
      );
    } finally {
      if (reqId === provEditReqRef.current) {
        setLoadingProvVinculos(false);
      }
    }
  }, []);

  const handleEditProvClick = async (p) => {
    setEditingProv(p);
    setProvNombre(p.nombre || p.razon_social || '');
    setProvCuit(p.cuit || '');
    setProvEmail(p.email_contacto || p.email || '');
    setProvTelefono(p.telefono || '');
    setProvProductos([]);
    setProvProductosIniciales([]);
    setPickerFiltro('');
    setPickerSoloVinculados(false);
    setPickerPage(1);

    await cargarVinculosProveedor(p.id);
  };

  const handleResetProvForm = () => {
    provEditReqRef.current += 1;
    setEditingProv(null);
    setProvNombre('');
    setProvCuit('');
    setProvEmail('');
    setProvTelefono('');
    setProvProductos([]);
    setProvProductosIniciales([]);
    setLoadingProvVinculos(false);
    setProvVinculosError(null);
    setPickerFiltro('');
    setPickerSoloVinculados(false);
    setPickerPage(1);
  };

  const handleToggleProdSelection = (prodId) => {
    if (editingProv && (loadingProvVinculos || provVinculosError)) return;
    setProvProductos((prev) =>
      prev.includes(prodId) ? prev.filter((id) => id !== prodId) : [...prev, prodId]
    );
  };

  const handleSaveProveedor = async (e) => {
    e.preventDefault();
    try {
      const basePayload = {
        nombre: provNombre.trim(),
        razon_social: provNombre.trim(),
        cuit: provCuit.trim() || null,
        email_contacto: provEmail.trim(),
        email: provEmail.trim(),
        telefono: provTelefono.trim() || null
      };

      if (editingProv) {
        const updatePayload = { ...basePayload };
        if (!loadingProvVinculos && !provVinculosError) {
          if (vinculosDelta.agregar.length > 0) {
            updatePayload.vinculos_agregar = vinculosDelta.agregar;
          }
          if (vinculosDelta.quitar.length > 0) {
            updatePayload.vinculos_quitar = vinculosDelta.quitar;
          }
        }
        await updateProveedor(editingProv.id, updatePayload);
        notify('Proveedor actualizado con éxito.', { type: 'success' });
      } else {
        await createProveedor({
          ...basePayload,
          producto_ids: provProductos
        });
        notify('Proveedor creado con éxito.', { type: 'success' });
      }
      handleResetProvForm();
      await reloadData();
    } catch (err) {
      notify(err.response?.data?.error || 'Error al guardar el proveedor.', { type: 'error' });
    }
  };

  // Handlers Productos
  const handleEditProdClick = (p) => {
    setEditingProd(p);
    setProdSku(p.sku || '');
    setProdDescripcion(p.descripcion || '');
    setProdMaterialAntiguo(p.material_antiguo || '');
    setProdUnidad(p.unidad_medida || 'UNIDAD');
  };

  const handleResetProdForm = () => {
    setEditingProd(null);
    setProdSku('');
    setProdDescripcion('');
    setProdMaterialAntiguo('');
    setProdUnidad('UNIDAD');
  };

  const handleSaveProducto = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        sku: prodSku.trim(),
        descripcion: prodDescripcion.trim(),
        material_antiguo: prodMaterialAntiguo.trim() || null,
        unidad_medida: prodUnidad
      };
      if (editingProd) {
        await updateProducto(editingProd.id, payload);
        notify('Producto actualizado con éxito.', { type: 'success' });
      } else {
        await createProducto(payload);
        notify('Producto creado con éxito.', { type: 'success' });
      }
      handleResetProdForm();
      await reloadData();
    } catch (err) {
      notify(err.response?.data?.error || 'Error al guardar el producto/SKU.', { type: 'error' });
    }
  };

  return (
    <div style={{ fontFamily: FONT }}>
      {/* Sub-Pestañas y búsqueda */}
      <div style={topBarStyle}>
        <div style={subTabsStyle}>
          {puedeGestionar && (
            <button
              type="button"
              onClick={() => {
                setSubTab('PROVEEDORES');
                setFiltro('');
                setProvPage(1);
              }}
              style={subTab === 'PROVEEDORES' ? subTabActiveStyle : subTabStyle}
            >
              <IconBuilding size={16} /> Proveedores{' '}
              <span style={countBadge(subTab === 'PROVEEDORES')}>
                {formatNumberAR(proveedores.length)}
              </span>
            </button>
          )}

          {puedeGestionar && (
            <button
              type="button"
              onClick={() => {
                setSubTab('PRODUCTOS');
                setFiltro('');
                setProdPage(1);
              }}
              style={subTab === 'PRODUCTOS' ? subTabActiveStyle : subTabStyle}
            >
              <IconTag size={16} /> Productos / SKUs{' '}
              <span style={countBadge(subTab === 'PRODUCTOS')}>
                {formatNumberAR(productos.length)}
              </span>
            </button>
          )}

          {puedeImportar && (
            <button
              type="button"
              onClick={() => {
                setSubTab('IMPORTAR');
                setFiltro('');
              }}
              style={subTab === 'IMPORTAR' ? subTabActiveStyle : subTabStyle}
            >
              <IconUpload size={16} /> Importar SAP
            </button>
          )}
        </div>

        {subTab !== 'IMPORTAR' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <div className="dep-search" style={{ minWidth: '250px', maxWidth: '340px' }}>
              <IconSearch />
              <input
                type="text"
                placeholder={
                  subTab === 'PROVEEDORES'
                    ? 'Filtrar proveedor, CUIT o email...'
                    : 'Filtrar por SKU, descripción o mat. antiguo...'
                }
                value={filtro}
                onChange={(e) => {
                  setFiltro(e.target.value);
                  setProvPage(1);
                  setProdPage(1);
                }}
              />
            </div>

            {subTab === 'PRODUCTOS' && puedeImportar && (
              <button
                type="button"
                className="dep-btn dep-btn-primary"
                onClick={() => setSubTab('IMPORTAR')}
              >
                <IconUpload size={15} /> Importar desde SAP
              </button>
            )}
          </div>
        )}
      </div>

      {loading && <p style={{ color: 'var(--soft)', fontSize: '14px' }}>Cargando catálogo...</p>}
      {error && <div className="dep-alert">{error}</div>}

      {!loading && subTab === 'IMPORTAR' && puedeImportar && (
        <ImportarMaterialesSAP onImportSuccess={reloadData} />
      )}

      {!loading && subTab === 'PROVEEDORES' && puedeGestionar && (
        <div className="dep-split-catalog">
          <form onSubmit={handleSaveProveedor} style={cardStyle}>
            <h3 style={formTitleStyle}>
              {editingProv ? (
                <>
                  <IconEdit size={16} /> Editar Proveedor
                </>
              ) : (
                <>
                  <IconPlus size={16} /> Nuevo Proveedor
                </>
              )}
            </h3>

            <div style={fieldStyle}>
              <label style={labelStyle}>Nombre / Razón Social *</label>
              <input
                type="text"
                value={provNombre}
                onChange={(e) => setProvNombre(e.target.value)}
                required
                style={inputStyle}
                placeholder="Ej: AgroRiego Argentina S.A."
              />
            </div>

            <div style={fieldStyle}>
              <label style={labelStyle}>CUIT / Identificación Fiscal</label>
              <input
                type="text"
                value={provCuit}
                onChange={(e) => setProvCuit(e.target.value)}
                style={inputStyle}
                placeholder="Ej: 30-12345678-9"
              />
            </div>

            <div style={fieldStyle}>
              <label style={labelStyle}>Email de Contacto *</label>
              <input
                type="email"
                value={provEmail}
                onChange={(e) => setProvEmail(e.target.value)}
                required
                style={inputStyle}
                placeholder="contacto@agroriego.com"
              />
            </div>

            <div style={fieldStyle}>
              <label style={labelStyle}>Teléfono</label>
              <input
                type="text"
                value={provTelefono}
                onChange={(e) => setProvTelefono(e.target.value)}
                style={inputStyle}
                placeholder="+54 11 1234-5678"
              />
            </div>

            <div style={fieldStyle}>
              <div style={pickerHeaderStyle}>
                <label style={{ ...labelStyle, marginBottom: 0 }}>
                  Productos habituales{' '}
                  {editingProv && loadingProvVinculos
                    ? '(cargando...)'
                    : editingProv && provVinculosError
                      ? '(edición deshabilitada)'
                      : `(${formatNumberAR(provProductos.length)} vinculados)`}
                </label>
                {!(editingProv && (loadingProvVinculos || provVinculosError)) && (
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSoloVinculados(false);
                        setPickerPage(1);
                      }}
                      style={!pickerSoloVinculados ? pickerPillActiveStyle : pickerPillStyle}
                    >
                      Todos
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSoloVinculados(true);
                        setPickerPage(1);
                      }}
                      style={pickerSoloVinculados ? pickerPillActiveStyle : pickerPillStyle}
                    >
                      Vinculados ({formatNumberAR(provProductos.length)})
                    </button>
                  </div>
                )}
              </div>

              {editingProv && provVinculosError ? (
                <div style={vinculosErrorBoxStyle} role="alert">
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <IconAlert size={16} style={{ marginTop: '2px' }} />
                    <div style={{ flex: 1 }}>
                      <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.4 }}>
                        {provVinculosError}
                      </p>
                      <button
                        type="button"
                        onClick={() => cargarVinculosProveedor(editingProv.id)}
                        style={{ ...miniPageBtnStyle, marginTop: '8px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                      >
                        <IconRefresh size={13} /> Reintentar carga de vínculos
                      </button>
                    </div>
                  </div>
                </div>
              ) : editingProv && loadingProvVinculos ? (
                <div style={checkListStyle}>
                  <p style={{ margin: 0, fontSize: '13px', color: 'var(--soft)' }}>
                    Cargando productos vinculados del proveedor...
                  </p>
                </div>
              ) : (
                <>
                  {editingProv && (vinculosDelta.agregar.length > 0 || vinculosDelta.quitar.length > 0) && (
                    <p style={{ margin: '0 0 6px', fontSize: '12.5px', color: 'var(--calypso-d)', fontWeight: 600 }}>
                      Cambios pendientes en vínculos:{' '}
                      {vinculosDelta.agregar.length > 0 ? `+${formatNumberAR(vinculosDelta.agregar.length)} a agregar` : ''}
                      {vinculosDelta.agregar.length > 0 && vinculosDelta.quitar.length > 0 ? ' · ' : ''}
                      {vinculosDelta.quitar.length > 0 ? `-${formatNumberAR(vinculosDelta.quitar.length)} a quitar` : ''}
                    </p>
                  )}

                  <div style={{ position: 'relative', marginBottom: '8px' }}>
                    <span style={pickerSearchIconStyle}>
                      <IconSearch size={14} />
                    </span>
                    <input
                      type="text"
                      value={pickerFiltro}
                      onChange={(e) => {
                        setPickerFiltro(e.target.value);
                        setPickerPage(1);
                      }}
                      placeholder="Buscar código, descripción o mat. antiguo..."
                      aria-label="Filtrar productos del proveedor"
                      style={{ ...inputStyle, paddingLeft: '30px', fontSize: '13.5px', padding: '7px 10px 7px 30px' }}
                    />
                  </div>

                  <div style={checkListStyle}>
                    {productos.length === 0 ? (
                      <p style={{ margin: 0, fontSize: '13px', color: 'var(--soft)' }}>
                        No hay productos cargados en el catálogo.
                      </p>
                    ) : pickerProductosPaginados.length === 0 ? (
                      <p style={{ margin: 0, fontSize: '13px', color: 'var(--soft)' }}>
                        {pickerSoloVinculados
                          ? 'Este proveedor aún no tiene productos vinculados coincidentes.'
                          : 'Sin materiales coincidentes con la búsqueda.'}
                      </p>
                    ) : (
                      pickerProductosPaginados.map((prod) => (
                        <label key={prod.id} style={checkItemStyle}>
                          <input
                            type="checkbox"
                            checked={provProductosSet.has(prod.id)}
                            onChange={() => handleToggleProdSelection(prod.id)}
                            style={{ accentColor: 'var(--calypso)', flexShrink: 0 }}
                          />
                          <span style={{ lineHeight: 1.3 }}>
                            <strong style={{ color: 'var(--calypso-d)', fontVariantNumeric: 'tabular-nums' }}>
                              {prod.sku}
                            </strong>{' '}
                            — {prod.descripcion}
                            {prod.material_antiguo ? (
                              <span style={{ color: 'var(--soft)', fontSize: '12px' }}>
                                {' '}
                                (Ant: {prod.material_antiguo})
                              </span>
                            ) : null}
                          </span>
                        </label>
                      ))
                    )}
                  </div>

                  {pickerProductosFiltrados.length > PROV_PICKER_PAGE_SIZE && (
                    <div style={miniPaginationStyle}>
                      <span style={{ fontSize: '12px', color: 'var(--soft)' }}>
                        Pág. <strong>{formatNumberAR(pickerSafePage)}</strong> /{' '}
                        <strong>{formatNumberAR(pickerTotalPages)}</strong> (
                        {formatNumberAR(pickerProductosFiltrados.length)})
                      </span>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => setPickerPage((p) => Math.max(1, p - 1))}
                          disabled={pickerSafePage <= 1}
                          style={{
                            ...miniPageBtnStyle,
                            opacity: pickerSafePage <= 1 ? 0.5 : 1,
                            cursor: pickerSafePage <= 1 ? 'not-allowed' : 'pointer'
                          }}
                        >
                          Anterior
                        </button>
                        <button
                          type="button"
                          onClick={() => setPickerPage((p) => Math.min(pickerTotalPages, p + 1))}
                          disabled={pickerSafePage >= pickerTotalPages}
                          style={{
                            ...miniPageBtnStyle,
                            opacity: pickerSafePage >= pickerTotalPages ? 0.5 : 1,
                            cursor: pickerSafePage >= pickerTotalPages ? 'not-allowed' : 'pointer'
                          }}
                        >
                          Siguiente
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--soft)' }}>
                También se vinculan automáticamente al guardar una Orden de Compra manual.
              </p>
            </div>

            <div style={{ display: 'flex', gap: '8px', marginTop: '16px' }}>
              <button type="submit" style={btnPrimaryStyle}>
                {editingProv ? 'Guardar Cambios' : 'Crear Proveedor'}
              </button>
              {editingProv && (
                <button type="button" onClick={handleResetProvForm} style={btnSecondaryStyle}>
                  Cancelar
                </button>
              )}
            </div>
          </form>

          <div>
            <div style={tableContainerStyle}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={thStyle}>Nombre</th>
                    <th style={thStyle}>CUIT</th>
                    <th style={thStyle}>Email</th>
                    <th style={thStyle}>Teléfono</th>
                    <th style={{ ...thStyle, textAlign: 'center' }}>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {proveedoresPaginados.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={{ ...tdStyle, textAlign: 'center', color: 'var(--soft)' }}>
                        Sin proveedores coincidentes.
                      </td>
                    </tr>
                  ) : (
                    proveedoresPaginados.map((p, idx) => (
                      <tr
                        key={p.id}
                        style={{
                          ...trStyle,
                          backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                        }}
                      >
                        <td style={{ ...tdStyle, fontWeight: 600, color: 'var(--ink)' }}>
                          {p.nombre || p.razon_social}
                        </td>
                        <td style={{ ...tdStyle, fontVariantNumeric: 'tabular-nums' }}>
                          {p.cuit || '—'}
                        </td>
                        <td style={tdStyle}>{p.email_contacto || p.email}</td>
                        <td style={tdStyle}>{p.telefono || '—'}</td>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleEditProvClick(p)}
                            style={btnSmallStyle}
                            title="Editar"
                            aria-label={`Editar ${p.nombre || p.razon_social}`}
                          >
                            <IconEdit size={15} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {provTotalPages > 1 && (
              <div className="dep-pagination" style={{ marginTop: '12px' }}>
                <span>
                  Página <strong>{formatNumberAR(provSafePage)}</strong> de{' '}
                  <strong>{formatNumberAR(provTotalPages)}</strong> (
                  {formatNumberAR(proveedoresFiltrados.length)} proveedores)
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="dep-btn"
                    disabled={provSafePage <= 1}
                    onClick={() => setProvPage((p) => Math.max(1, p - 1))}
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    className="dep-btn"
                    disabled={provSafePage >= provTotalPages}
                    onClick={() => setProvPage((p) => Math.min(provTotalPages, p + 1))}
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && subTab === 'PRODUCTOS' && puedeGestionar && (
        <div className="dep-split-catalog">
          <form onSubmit={handleSaveProducto} style={cardStyle}>
            <h3 style={formTitleStyle}>
              {editingProd ? (
                <>
                  <IconEdit size={16} /> Editar Material
                </>
              ) : (
                <>
                  <IconPlus size={16} /> Nuevo Material
                </>
              )}
            </h3>
            <div style={fieldStyle}>
              <label style={labelStyle}>Código / SKU *</label>
              <input
                type="text"
                value={prodSku}
                onChange={(e) => setProdSku(e.target.value)}
                required
                maxLength={60}
                style={inputStyle}
                placeholder="Ej: 60004083"
              />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>Descripción / Insumo *</label>
              <input
                type="text"
                value={prodDescripcion}
                onChange={(e) => setProdDescripcion(e.target.value)}
                required
                maxLength={250}
                style={inputStyle}
                placeholder="Ej: Precinto de seguridad numerado"
              />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>Material antiguo (SAP)</label>
              <input
                type="text"
                value={prodMaterialAntiguo}
                onChange={(e) => setProdMaterialAntiguo(e.target.value)}
                maxLength={60}
                style={inputStyle}
                placeholder="Opcional — referencia anterior"
              />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>Unidad de Medida</label>
              <select
                value={prodUnidad}
                onChange={(e) => setProdUnidad(e.target.value)}
                style={inputStyle}
              >
                <option value="UNIDAD">Unidades (un)</option>
                <option value="CAJA">Cajas</option>
                <option value="METRO">Metros (m)</option>
                <option value="KG">Kilogramos (kg)</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '16px' }}>
              <button type="submit" style={btnPrimaryStyle}>
                {editingProd ? 'Guardar Cambios' : 'Crear Material'}
              </button>
              {editingProd && (
                <button type="button" onClick={handleResetProdForm} style={btnSecondaryStyle}>
                  Cancelar
                </button>
              )}
            </div>
          </form>

          <div>
            <div style={tableMetaRowStyle}>
              <span style={{ fontSize: '13px', color: 'var(--soft)' }}>
                Mostrando{' '}
                <strong>
                  {formatNumberAR(prodRangeStart)}–{formatNumberAR(prodRangeEnd)}
                </strong>{' '}
                de <strong>{formatNumberAR(productosFiltrados.length)}</strong> materiales
                {filtro.trim() ? ` (total en maestro: ${formatNumberAR(productos.length)})` : ''}
              </span>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: 'var(--soft)' }}>
                Por página:
                <select
                  value={prodPageSize}
                  onChange={(e) => {
                    setProdPageSize(Number(e.target.value));
                    setProdPage(1);
                  }}
                  style={{ ...inputStyle, width: 'auto', padding: '4px 8px', fontSize: '13px' }}
                >
                  {PROD_PAGE_SIZES.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div style={tableContainerStyle}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    {[
                      { field: 'sku', label: 'Código / SKU' },
                      { field: 'descripcion', label: 'Descripción' },
                      { field: 'material_antiguo', label: 'Material antiguo' }
                    ].map((col) => {
                      const isActive = prodSort.field === col.field;
                      return (
                        <th
                          key={col.field}
                          scope="col"
                          aria-sort={getProdAriaSort(col.field)}
                          style={{ ...thStyle, padding: 0 }}
                        >
                          <button
                            type="button"
                            className="dep-th-sort-btn"
                            data-active={isActive ? 'true' : 'false'}
                            onClick={() => handleProdSort(col.field)}
                            title={getProdSortTitle(col.label, col.field)}
                          >
                            <span>{col.label}</span>
                            <span className="dep-th-sort-icon" aria-hidden="true">
                              <IconChevron dir={isActive ? prodSort.dir : 'updown'} />
                            </span>
                          </button>
                        </th>
                      );
                    })}
                    <th scope="col" style={thStyle}>
                      Unidad
                    </th>
                    <th scope="col" style={{ ...thStyle, textAlign: 'center' }}>
                      Acción
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {productosPaginados.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={{ ...tdStyle, textAlign: 'center', color: 'var(--soft)' }}>
                        Sin materiales coincidentes.
                      </td>
                    </tr>
                  ) : (
                    productosPaginados.map((p, idx) => (
                      <tr
                        key={p.id}
                        style={{
                          ...trStyle,
                          backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                        }}
                      >
                        <td
                          style={{
                            ...tdStyle,
                            fontWeight: 700,
                            color: 'var(--calypso-d)',
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {p.sku}
                        </td>
                        <td style={{ ...tdStyle, color: 'var(--ink)' }}>{p.descripcion}</td>
                        <td
                          style={{
                            ...tdStyle,
                            color: p.material_antiguo ? 'var(--ink)' : 'var(--soft)',
                            fontVariantNumeric: 'tabular-nums'
                          }}
                        >
                          {p.material_antiguo || '—'}
                        </td>
                        <td style={{ ...tdStyle, color: 'var(--soft)', whiteSpace: 'nowrap' }}>
                          {p.unidad_medida || 'UNIDAD'}
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleEditProdClick(p)}
                            style={btnSmallStyle}
                            title="Editar"
                            aria-label={`Editar ${p.sku}`}
                          >
                            <IconEdit size={15} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {prodTotalPages > 1 && (
              <div className="dep-pagination" style={{ marginTop: '12px' }}>
                <span>
                  Página <strong>{formatNumberAR(prodSafePage)}</strong> de{' '}
                  <strong>{formatNumberAR(prodTotalPages)}</strong>
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="dep-btn"
                    disabled={prodSafePage <= 1}
                    onClick={() => setProdPage((p) => Math.max(1, p - 1))}
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    className="dep-btn"
                    disabled={prodSafePage >= prodTotalPages}
                    onClick={() => setProdPage((p) => Math.min(prodTotalPages, p + 1))}
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const FONT = 'var(--font)';
const topBarStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '12px',
  flexWrap: 'wrap',
  marginBottom: '18px'
};
const subTabsStyle = {
  display: 'flex',
  gap: '6px',
  flexWrap: 'wrap',
  background: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  padding: '5px',
  width: 'fit-content',
  boxShadow: 'var(--shadow-sm)'
};
const subTabStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  padding: '8px 14px',
  borderRadius: '7px',
  border: 'none',
  backgroundColor: 'transparent',
  color: 'var(--soft)',
  fontWeight: 600,
  fontSize: '13.5px',
  cursor: 'pointer',
  fontFamily: FONT
};
const subTabActiveStyle = {
  ...subTabStyle,
  backgroundColor: 'var(--btn-primary-bg)',
  color: 'var(--btn-primary-ink)',
  fontSize: '14px',
  fontWeight: 700
};
const countBadge = (active) => ({
  display: 'inline-grid',
  placeItems: 'center',
  minWidth: '20px',
  height: '20px',
  padding: '0 6px',
  borderRadius: '10px',
  fontSize: '11px',
  fontWeight: 700,
  backgroundColor: active ? 'rgba(0, 0, 0, 0.2)' : 'var(--calypso-t)',
  color: active ? 'var(--btn-primary-ink)' : 'var(--calypso-d)'
});
const cardStyle = {
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  padding: '20px',
  boxShadow: 'var(--shadow-sm)'
};
const formTitleStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  marginTop: 0,
  marginBottom: '16px',
  color: 'var(--calypso-d)',
  fontSize: '15px',
  fontWeight: 700
};
const tableMetaRowStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '10px',
  flexWrap: 'wrap',
  marginBottom: '10px'
};
const tableContainerStyle = {
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  overflowX: 'auto',
  boxShadow: 'var(--shadow-sm)'
};
const tableStyle = { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13.5px' };
const thStyle = {
  padding: '11px 14px',
  backgroundColor: 'var(--thead-bg)',
  color: 'var(--thead-ink)',
  fontSize: '14px',
  fontWeight: 700,
  borderBottom: '1px solid var(--thead-border)'
};
const trStyle = { borderBottom: '1px solid var(--line)' };
const tdStyle = { padding: '11px 14px', color: 'var(--ink)' };
const fieldStyle = { marginBottom: '13px' };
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
const pickerHeaderStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '8px',
  flexWrap: 'wrap',
  marginBottom: '6px'
};
const pickerPillStyle = {
  padding: '3px 8px',
  borderRadius: '12px',
  border: '1px solid var(--line)',
  backgroundColor: 'var(--bg-surface)',
  color: 'var(--soft)',
  fontSize: '12px',
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: FONT
};
const pickerPillActiveStyle = {
  ...pickerPillStyle,
  backgroundColor: 'var(--calypso-t)',
  color: 'var(--calypso-d)',
  borderColor: 'var(--accent-border)'
};
const pickerSearchIconStyle = {
  position: 'absolute',
  left: '10px',
  top: '50%',
  transform: 'translateY(-50%)',
  color: 'var(--soft)',
  display: 'flex',
  pointerEvents: 'none'
};
const checkListStyle = {
  maxHeight: '220px',
  overflowY: 'auto',
  border: '1px solid var(--line)',
  borderRadius: '8px',
  padding: '10px',
  backgroundColor: 'var(--bg-surface-alt)'
};
const vinculosErrorBoxStyle = {
  border: '1px solid var(--danger-border)',
  borderRadius: '8px',
  padding: '12px',
  backgroundColor: 'var(--danger-tint)',
  color: 'var(--danger)'
};
const checkItemStyle = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '8px',
  fontSize: '13px',
  marginBottom: '7px',
  cursor: 'pointer',
  color: 'var(--ink)'
};
const miniPaginationStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '8px',
  marginTop: '8px'
};
const miniPageBtnStyle = {
  padding: '4px 9px',
  borderRadius: '6px',
  border: '1px solid var(--line)',
  backgroundColor: 'var(--bg-surface)',
  color: 'var(--ink)',
  fontSize: '12px',
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: FONT
};
const btnPrimaryStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  backgroundColor: 'var(--btn-primary-bg)',
  color: 'var(--btn-primary-ink)',
  border: 'none',
  padding: '10px 16px',
  borderRadius: '8px',
  cursor: 'pointer',
  fontWeight: 700,
  fontFamily: FONT,
  fontSize: '14px'
};
const btnSecondaryStyle = {
  backgroundColor: 'var(--bg-surface)',
  color: 'var(--soft)',
  border: '1px solid var(--line)',
  padding: '10px 16px',
  borderRadius: '8px',
  cursor: 'pointer',
  fontWeight: 600,
  fontFamily: FONT,
  fontSize: '13.5px'
};
const btnSmallStyle = {
  display: 'inline-grid',
  placeItems: 'center',
  width: '32px',
  height: '32px',
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '7px',
  cursor: 'pointer',
  color: 'var(--calypso-d)'
};
