// frontend/src/App.jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import {
  supabase,
  getMe,
  getOrdenesCompra,
  confirmarTurno,
  setUnauthorizedHandler
} from './services/api';
import { getTodayISO } from './utils/dates';
import { formatNumberAR } from './utils/format';
import {
  COLUMN_FILTERS_INITIAL,
  normalizarTextoBusqueda,
  getColumnDisplayTexts,
  matchesColumnFilters
} from './utils/ordenesFilter';
import { Login } from './components/Login';
import { EstadoBadge } from './components/EstadoBadge';
import { OcasaLogo } from './components/OcasaLogo';
import { ThemeToggle } from './components/ThemeToggle';
import { ModalNuevaOC } from './components/ModalNuevaOC';
import { ModalRecepcion } from './components/ModalRecepcion';
import { ModalEditarOC } from './components/ModalEditarOC';
import { ModalHistorialRecepciones } from './components/ModalHistorialRecepciones';
import { VistaCalendario } from './components/VistaCalendario';
import { ConfigDisponibilidad } from './components/ConfigDisponibilidad';
import { GestionCatalogos } from './components/GestionCatalogos';
import { UsuariosABM } from './components/UsuariosABM';
import { useToast } from './components/toastContext';
import {
  IconPackage,
  IconPlus,
  IconRefresh,
  IconLogout,
  IconSearch,
  IconClipboard,
  IconCalendar,
  IconGrid,
  IconSettings,
  IconUsers,
  IconClock,
  IconLink,
  IconCheck,
  IconEdit,
  IconInbox,
  IconChevron,
  IconHistory,
  IconSend,
  IconTruck
} from './components/Icon';

const FILTROS_RAPIDOS = [
  {
    id: 'TODOS',
    label: 'Todos',
    estados: [
      'PENDIENTE_TURNO',
      'TURNO_SOLICITADO',
      'TURNO_CONFIRMADO',
      'ENTREGADO_PARCIAL',
      'ENTREGADO_TOTAL'
    ]
  },
  {
    id: 'PENDIENTES',
    label: 'Pendientes',
    estados: ['PENDIENTE_TURNO', 'TURNO_SOLICITADO']
  },
  {
    id: 'CONFIRMADOS',
    label: 'Confirmados',
    estados: ['TURNO_CONFIRMADO']
  },
  {
    id: 'RECEPCIONADOS',
    label: 'Recepcionados',
    estados: ['ENTREGADO_PARCIAL', 'ENTREGADO_TOTAL']
  },
  {
    id: 'ANULADAS',
    label: 'Anuladas',
    estados: ['ANULADA']
  }
];

const PAGE_SIZE = 15;

const TABS = [
  {
    id: 'ORDENES',
    path: '/ordenes',
    label: 'Órdenes de Compra',
    icon: IconClipboard,
    permiso: 'ORDENES_VER',
    title: 'Órdenes de Compra',
    sub: 'Seguimiento de OCs, turnos y recepción de mercadería.'
  },
  {
    id: 'CALENDARIO',
    path: '/calendario',
    label: 'Calendario de Turnos',
    icon: IconCalendar,
    permiso: 'ORDENES_VER',
    title: 'Calendario de Turnos',
    sub: 'Vista semanal de turnos agendados en el depósito.'
  },
  {
    id: 'CATALOGOS',
    path: '/catalogos',
    label: 'Catálogos',
    icon: IconGrid,
    permiso: 'CATALOGOS_GESTION',
    title: 'Catálogos',
    sub: 'Maestro de materiales (SAP) y proveedores registrados en el sistema.'
  },
  {
    id: 'CONFIGURACION',
    path: '/configuracion',
    label: 'Horarios y Cupos',
    icon: IconSettings,
    permiso: 'CONFIGURACION_CUPOS',
    title: 'Horarios y Cupos',
    sub: 'Disponibilidad de turnos de recepción por día.'
  },
  {
    id: 'USUARIOS',
    path: '/usuarios',
    label: 'Usuarios',
    icon: IconUsers,
    permiso: 'USUARIOS_ABM',
    title: 'Usuarios',
    sub: 'Cuentas, roles y permisos de acceso al sistema.'
  }
];

function normalizarEstado(estado) {
  if (estado === 'ENTREGADO' || estado === 'RECIBIDA') return 'ENTREGADO_TOTAL';
  if (estado === 'RECIBIDA_PARCIAL') return 'ENTREGADO_PARCIAL';
  return estado;
}

function obtenerTurnoDeOC(oc) {
  if (Array.isArray(oc?.turnos) && oc.turnos.length > 0) {
    return oc.turnos[oc.turnos.length - 1];
  }
  if (oc?.turnos && typeof oc.turnos === 'object' && !Array.isArray(oc.turnos)) {
    return oc.turnos;
  }
  return null;
}

export default function App() {
  const location = useLocation();
  const { notify } = useToast();

  // --- SESIÓN Y PERMISOS ---
  const [session, setSession] = useState(null);
  const [userPerfil, setUserPerfil] = useState(null);
  const [permisos, setPermisos] = useState([]);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // --- ÓRDENES, FILTROS Y PAGINACIÓN ---
  const [ordenes, setOrdenes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [filtroRapidoId, setFiltroRapidoId] = useState('TODOS');
  const [columnFilters, setColumnFilters] = useState(COLUMN_FILTERS_INITIAL);
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [sortField, setSortField] = useState('fecha_emision');
  const [sortDir, setSortDir] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);

  // --- MODALES ---
  const [isModalNuevaOpen, setIsModalNuevaOpen] = useState(false);
  const [selectedOcRecepcion, setSelectedOcRecepcion] = useState(null);
  const [selectedOcEditar, setSelectedOcEditar] = useState(null);
  const [selectedOcHistorial, setSelectedOcHistorial] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  const tienePermiso = useCallback(
    (moduloId) => {
      if (userPerfil?.rol?.toUpperCase() === 'ADMIN') return true;
      return permisos.includes(moduloId);
    },
    [userPerfil, permisos]
  );

  const cargarPerfilYPermisos = useCallback(async (accessToken) => {
    try {
      const res = await getMe(accessToken);

      if (!res?.ok || !res?.data) {
        setUserPerfil(null);
        setPermisos([]);
        setError(
          'No se pudo cargar tu perfil de usuario. Recargá la página o contactá a un administrador.'
        );
        return;
      }

      const { nombre, rol, permisos: listaPermisos } = res.data;
      setError(null);
      setUserPerfil({ nombre, rol });
      setPermisos(Array.isArray(listaPermisos) ? listaPermisos : []);
    } catch (err) {
      setUserPerfil(null);
      setPermisos([]);
      setError(
        err?.response?.data?.error ||
          'No se pudo cargar tu perfil de usuario. Recargá la página o contactá a un administrador.'
      );
    }
  }, []);

  const handleLogout = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
    setUserPerfil(null);
    setPermisos([]);
    setOrdenes([]);
  }, []);

  // Registrar handler para respuestas 401 (sesión expirada)
  useEffect(() => {
    setUnauthorizedHandler(async () => {
      await handleLogout();
      notify('Tu sesión expiró. Iniciá sesión nuevamente.', { type: 'error' });
    });
    return () => setUnauthorizedHandler(null);
  }, [handleLogout, notify]);

  // Verificar sesión inicial y escuchar cambios de Supabase Auth
  useEffect(() => {
    let active = true;

    async function loadSession() {
      try {
        const { data } = await supabase.auth.getSession();
        if (active && data?.session) {
          setSession(data.session);
          await cargarPerfilYPermisos(data.session.access_token);
        }
      } finally {
        if (active) setCheckingAuth(false);
      }
    }

    loadSession();

    const { data: authListener } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      setSession(newSession);
      if (newSession) {
        await cargarPerfilYPermisos(newSession.access_token);
      } else {
        setUserPerfil(null);
        setPermisos([]);
      }
    });

    return () => {
      active = false;
      authListener?.subscription?.unsubscribe();
    };
  }, [cargarPerfilYPermisos]);

  const fetchOrdenes = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = {};
      if (fechaDesde) params.desde = fechaDesde;
      if (fechaHasta) params.hasta = fechaHasta;

      const res = await getOrdenesCompra(params);
      if (res.ok) {
        setOrdenes(res.data || []);
      } else {
        setError('Error al obtener la información.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo conectar con el servidor.');
    } finally {
      setLoading(false);
    }
  }, [fechaDesde, fechaHasta]);

  useEffect(() => {
    if (!session || !tienePermiso('ORDENES_VER')) return undefined;
    let active = true;

    async function initOrdenes() {
      setLoading(true);
      setError(null);
      try {
        const params = {};
        if (fechaDesde) params.desde = fechaDesde;
        if (fechaHasta) params.hasta = fechaHasta;
        const res = await getOrdenesCompra(params);
        if (!active) return;
        if (res.ok) {
          setOrdenes(res.data || []);
        } else {
          setError('Error al obtener la información.');
        }
      } catch (err) {
        if (active) {
          setError(err.response?.data?.error || 'No se pudo conectar con el servidor.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    initOrdenes();
    return () => {
      active = false;
    };
  }, [session, tienePermiso, fechaDesde, fechaHasta]);

  const handleSortChange = (field) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
    setCurrentPage(1);
  };

  // KPIs calculados dinámicamente sobre todas las órdenes cargadas (no solo las visibles)
  // con "hoy" resuelto en zona horaria America/Argentina/Buenos_Aires
  const kpis = useMemo(() => {
    const hoyISO = getTodayISO('America/Argentina/Buenos_Aires');
    const totalOrdenes = ordenes.length;
    let turnosConfirmados = 0;
    let pendientesAgendar = 0;
    let recepcionesHoy = 0;

    for (const oc of ordenes) {
      const est = normalizarEstado(oc.estado);
      if (est === 'TURNO_CONFIRMADO') {
        turnosConfirmados += 1;
      }
      if (est === 'PENDIENTE_TURNO') {
        pendientesAgendar += 1;
      }
      const turno = obtenerTurnoDeOC(oc);
      if (est !== 'ANULADA' && turno?.fecha_turno === hoyISO && turno?.estado !== 'CANCELADO') {
        recepcionesHoy += 1;
      }
    }

    return { totalOrdenes, turnosConfirmados, pendientesAgendar, recepcionesHoy };
  }, [ordenes]);

  const filtroActivoObj = useMemo(
    () => FILTROS_RAPIDOS.find((f) => f.id === filtroRapidoId) || FILTROS_RAPIDOS[0],
    [filtroRapidoId]
  );

  const handleColumnFilterChange = (colKey, value) => {
    setColumnFilters((prev) => ({ ...prev, [colKey]: value }));
    setCurrentPage(1);
  };

  const hayAlgunFiltroActivo = useMemo(() => {
    const hayColumna = Object.values(columnFilters).some((v) => v.trim() !== '');
    return (
      hayColumna ||
      searchTerm.trim() !== '' ||
      filtroRapidoId !== 'TODOS' ||
      Boolean(fechaDesde) ||
      Boolean(fechaHasta)
    );
  }, [columnFilters, searchTerm, filtroRapidoId, fechaDesde, fechaHasta]);

  const handleLimpiarFiltros = () => {
    setColumnFilters(COLUMN_FILTERS_INITIAL);
    setSearchTerm('');
    setFiltroRapidoId('TODOS');
    setFechaDesde('');
    setFechaHasta('');
    setCurrentPage(1);
  };

  const ordenesFiltradasYOrdenadas = useMemo(() => {
    const query = normalizarTextoBusqueda(searchTerm);
    const estadosPermitidos = filtroActivoObj.estados;

    const filtradas = ordenes.filter((oc) => {
      const estadoActual = normalizarEstado(oc.estado);
      if (!estadosPermitidos.includes(estadoActual)) return false;

      const turno = obtenerTurnoDeOC(oc);
      const displayTexts = getColumnDisplayTexts(oc, { estadoNorm: estadoActual, turno });

      if (!matchesColumnFilters(displayTexts, columnFilters)) return false;

      if (query !== '') {
        const numeroOcMatch = normalizarTextoBusqueda(oc.numero_oc).includes(query);
        const proveedorMatch = normalizarTextoBusqueda(oc.proveedores?.nombre).includes(query);
        const skuMatch = oc.orden_compra_items?.some(
          (item) =>
            normalizarTextoBusqueda(item.productos?.sku).includes(query) ||
            normalizarTextoBusqueda(item.productos?.descripcion).includes(query)
        );
        return numeroOcMatch || proveedorMatch || skuMatch;
      }

      return true;
    });

    return filtradas.sort((a, b) => {
      const valA = a[sortField] || a.created_at?.split('T')[0] || '';
      const valB = b[sortField] || b.created_at?.split('T')[0] || '';
      if (valA < valB) return sortDir === 'asc' ? -1 : 1;
      if (valA > valB) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [ordenes, filtroActivoObj, searchTerm, columnFilters, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(ordenesFiltradasYOrdenadas.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const ordenesPaginadas = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return ordenesFiltradasYOrdenadas.slice(start, start + PAGE_SIZE);
  }, [ordenesFiltradasYOrdenadas, safePage]);

  const buildPortalLink = (oc) => {
    if (!oc.token_acceso) return null;
    return `${window.location.origin}/agendar/${oc.token_acceso}?oc=${oc.id}`;
  };

  const handleCopyLink = (oc) => {
    const link = buildPortalLink(oc);
    if (!link) {
      notify('Esta Orden de Compra no posee un token de acceso válido.', { type: 'error' });
      return;
    }

    navigator.clipboard
      .writeText(link)
      .then(() => {
        setCopiedId(oc.id);
        notify(`Enlace de agendamiento copiado para ${oc.numero_oc}.`, { type: 'success' });
        setTimeout(() => setCopiedId(null), 2500);
      })
      .catch(() => {
        notify('No se pudo copiar el enlace al portapapeles.', { type: 'error' });
      });
  };

  const buildMailtoLink = (oc) => {
    const link = buildPortalLink(oc);
    const email = oc.proveedores?.email_contacto || oc.proveedores?.email || '';
    if (!link || !email) return null;

    const subject = encodeURIComponent(`Agendar turno de entrega — OC ${oc.numero_oc}`);
    const body = encodeURIComponent(
      `Hola ${oc.proveedores?.nombre || ''},\n\nTe compartimos el enlace para agendar el turno de entrega de la Orden de Compra ${oc.numero_oc} (fecha límite: ${oc.fecha_limite_entrega || 'a confirmar'}):\n\n${link}\n\nSaludos,\nEquipo de Depósito`
    );
    return `mailto:${email}?subject=${subject}&body=${body}`;
  };

  const handleConfirmarTurno = async (ocId, numeroOc) => {
    try {
      const res = await confirmarTurno(ocId);
      if (res.ok) {
        await fetchOrdenes();
        notify(`Turno confirmado para ${numeroOc}.`, { type: 'success' });
      }
    } catch (err) {
      notify(err.response?.data?.error || 'Error al confirmar el turno.', { type: 'error' });
    }
  };

  if (checkingAuth) {
    return (
      <div className="dep-splash">
        <div
          style={{
            display: 'inline-flex',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--line)',
            borderRadius: '9px',
            padding: '32px'
          }}
        >
          <OcasaLogo height={32} />
        </div>
        <div className="dep-spinner" role="status" aria-label="Cargando" />
        <p style={{ margin: 0, fontSize: 13.5 }}>Cargando SuminiApp...</p>
      </div>
    );
  }

  if (!session) {
    return (
      <Login
        onLoginSuccess={async (sess) => {
          setSession(sess);
          await cargarPerfilYPermisos(sess.access_token);
        }}
      />
    );
  }

  const rol = userPerfil?.rol || 'SIN_ROL';
  const nombreUsuario = userPerfil?.nombre || session.user.email;

  const puedeGestionarCatalogos = tienePermiso('CATALOGOS_GESTION');
  const puedeImportarMateriales = tienePermiso('CATALOGOS_IMPORTAR');
  const tabsVisibles = TABS.filter((t) =>
    t.id === 'CATALOGOS'
      ? puedeGestionarCatalogos || puedeImportarMateriales
      : tienePermiso(t.permiso)
  );
  const currentTab =
    tabsVisibles.find((t) => location.pathname.startsWith(t.path)) || tabsVisibles[0] || TABS[0];
  const defaultPath = tabsVisibles[0]?.path || '/ordenes';

  return (
    <div className="dep-shell">
      {/* Cabecera superior OCASA */}
      <header className="dep-topbar">
        <div className="dep-topbar-inner">
          <div className="dep-brand-group">
            <div className="dep-brand-logo-wrap">
              <OcasaLogo height={28} className="dep-brand-logo" />
            </div>
            <div className="dep-brand-divider" aria-hidden="true" />
            <div className="dep-brand-titles">
              <h1 className="dep-brand-title">SuminiApp · Control de Depósito</h1>
              <p className="dep-brand-subtitle">
                <span>{nombreUsuario}</span>
                <span className="dep-role-pill">{rol}</span>
              </p>
            </div>
          </div>

          <div className="dep-topbar-actions">
            {tienePermiso('ORDENES_CREAR') && (
              <button
                type="button"
                className="dep-btn dep-btn-primary"
                onClick={() => setIsModalNuevaOpen(true)}
              >
                <IconPlus size={15} /> Nueva OC
              </button>
            )}

            {tienePermiso('ORDENES_VER') && (
              <button type="button" className="dep-btn" onClick={fetchOrdenes} disabled={loading}>
                <IconRefresh size={15} /> Actualizar
              </button>
            )}

            <ThemeToggle />

            <button type="button" className="dep-btn dep-btn-logout" onClick={handleLogout}>
              <IconLogout size={15} /> Salir
            </button>
          </div>
        </div>
      </header>

      {/* Navegación por pestañas */}
      <nav className="dep-tabsbar" aria-label="Navegación principal">
        <div className="dep-tabs-inner">
          {tabsVisibles.map((t) => {
            const TabIcon = t.icon;
            return (
              <NavLink
                key={t.id}
                to={t.path}
                className={({ isActive }) => `dep-tabitem ${isActive ? 'active' : ''}`}
              >
                <TabIcon size={16} />
                <span>{t.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>

      {/* Contenido principal */}
      <main className="dep-main">
        <div className="dep-app">
          <div className="dep-pageheader">
            <div>
              <h2>{currentTab?.title}</h2>
              <p>{currentTab?.sub}</p>
            </div>
          </div>

          <Routes>
            <Route path="/" element={<Navigate to={defaultPath} replace />} />

            <Route
              path="/ordenes"
              element={
                tienePermiso('ORDENES_VER') ? (
                  <>
                    {/* Fila de 4 tarjetas KPI */}
                    <section className="dep-kpi-grid" aria-label="Indicadores de órdenes de compra">
                      <article className="dep-kpi-card">
                        <div className="dep-kpi-head">
                          <span className="dep-kpi-label">Total Órdenes</span>
                          <span className="dep-kpi-icon">
                            <IconClipboard size={15} />
                          </span>
                        </div>
                        <div className="dep-kpi-value">{formatNumberAR(kpis.totalOrdenes)}</div>
                        <span className="dep-kpi-note">Total de órdenes registradas</span>
                      </article>

                      <article className="dep-kpi-card">
                        <div className="dep-kpi-head">
                          <span className="dep-kpi-label">Turnos Confirmados</span>
                          <span className="dep-kpi-icon dep-kpi-icon--green">
                            <IconCheck size={15} />
                          </span>
                        </div>
                        <div className="dep-kpi-value">
                          {formatNumberAR(kpis.turnosConfirmados)}
                        </div>
                        <span className="dep-kpi-note">
                          <span className="dep-kpi-dot" aria-hidden="true" />
                          Listos para recepción en muelle
                        </span>
                      </article>

                      <article className="dep-kpi-card dep-kpi-card--pending">
                        <div className="dep-kpi-head">
                          <span className="dep-kpi-label">Pendientes de Agendar</span>
                          <span className="dep-kpi-icon dep-kpi-icon--orange">
                            <IconClock size={15} />
                          </span>
                        </div>
                        <div className="dep-kpi-value dep-kpi-value--pending">
                          {formatNumberAR(kpis.pendientesAgendar)}
                        </div>
                        <span className="dep-kpi-note">Requieren turno del proveedor</span>
                      </article>

                      <article className="dep-kpi-card">
                        <div className="dep-kpi-head">
                          <span className="dep-kpi-label">Recepciones Hoy</span>
                          <span className="dep-kpi-icon">
                            <IconTruck size={15} />
                          </span>
                        </div>
                        <div className="dep-kpi-value">{formatNumberAR(kpis.recepcionesHoy)}</div>
                        <span className="dep-kpi-note">Turnos programados para hoy</span>
                      </article>
                    </section>

                    {/* Barra de búsqueda y filtros rápidos */}
                    <div className="dep-toolbar">
                      <div className="dep-toolbar-row">
                        <div className="dep-search">
                          <IconSearch size={16} />
                          <input
                            type="text"
                            placeholder="Buscar por N° OC, Proveedor o SKU..."
                            value={searchTerm}
                            onChange={(e) => {
                              setSearchTerm(e.target.value);
                              setCurrentPage(1);
                            }}
                          />
                        </div>

                        <div className="dep-filter-chips" role="group" aria-label="Filtros rápidos">
                          {FILTROS_RAPIDOS.map((filtro) => {
                            const active = filtroRapidoId === filtro.id;
                            return (
                              <button
                                key={filtro.id}
                                type="button"
                                className={`dep-chip ${active ? 'active' : ''}`}
                                onClick={() => {
                                  setFiltroRapidoId(filtro.id);
                                  setCurrentPage(1);
                                }}
                                aria-pressed={active}
                              >
                                {filtro.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="dep-toolbar-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <label className="dep-date-filter">
                            Desde
                            <input
                              type="date"
                              value={fechaDesde}
                              onChange={(e) => {
                                setFechaDesde(e.target.value);
                                setCurrentPage(1);
                              }}
                            />
                          </label>

                          <label className="dep-date-filter">
                            Hasta
                            <input
                              type="date"
                              value={fechaHasta}
                              onChange={(e) => {
                                setFechaHasta(e.target.value);
                                setCurrentPage(1);
                              }}
                            />
                          </label>

                          {hayAlgunFiltroActivo && (
                            <button
                              type="button"
                              className="dep-btn"
                              onClick={handleLimpiarFiltros}
                            >
                              Limpiar filtros
                            </button>
                          )}
                        </div>

                        <div className="dep-count" aria-live="polite">
                          <strong>{formatNumberAR(ordenesFiltradasYOrdenadas.length)}</strong> de{' '}
                          <strong>{formatNumberAR(ordenes.length)}</strong> órdenes
                        </div>
                      </div>
                    </div>

                    {loading && <p className="dep-loading">Cargando Órdenes de Compra...</p>}
                    {error && (
                      <div className="dep-alert" role="alert">
                        {error}
                      </div>
                    )}

                    {!loading && !error && (
                      <>
                        <div
                          className="dep-table-wrap"
                          tabIndex={0}
                          role="region"
                          aria-label="Tabla de Órdenes de Compra"
                        >
                          <table className="dep-table">
                            <colgroup>
                              <col className="dep-col-oc" />
                              <col className="dep-col-emision" />
                              <col className="dep-col-limite" />
                              <col className="dep-col-proveedor" />
                              <col className="dep-col-insumos" />
                              <col className="dep-col-turno" />
                              <col className="dep-col-estado" />
                              <col className="dep-col-acciones" />
                            </colgroup>
                            <thead>
                              <tr>
                                <th>N° OC</th>
                                <th
                                  className="sortable"
                                  onClick={() => handleSortChange('fecha_emision')}
                                >
                                  <span className="dep-th-inner">
                                    Emisión{' '}
                                    <IconChevron
                                      dir={sortField === 'fecha_emision' ? sortDir : 'updown'}
                                    />
                                  </span>
                                </th>
                                <th
                                  className="sortable"
                                  onClick={() => handleSortChange('fecha_limite_entrega')}
                                >
                                  <span className="dep-th-inner">
                                    Límite{' '}
                                    <IconChevron
                                      dir={
                                        sortField === 'fecha_limite_entrega' ? sortDir : 'updown'
                                      }
                                    />
                                  </span>
                                </th>
                                <th>Proveedor</th>
                                <th>Insumos / Progreso</th>
                                <th>Turno Asignado</th>
                                <th>Estado</th>
                                <th style={{ textAlign: 'right' }}>Acciones</th>
                              </tr>
                              <tr className="dep-filter-row">
                                <th>
                                  <input
                                    type="search"
                                    className="dep-col-filter-input"
                                    placeholder="Filtrar..."
                                    aria-label="Filtrar por N° OC"
                                    value={columnFilters.numero_oc}
                                    onChange={(e) =>
                                      handleColumnFilterChange('numero_oc', e.target.value)
                                    }
                                  />
                                </th>
                                <th>
                                  <input
                                    type="search"
                                    className="dep-col-filter-input"
                                    placeholder="Filtrar..."
                                    aria-label="Filtrar por fecha de emisión"
                                    value={columnFilters.fecha_emision}
                                    onChange={(e) =>
                                      handleColumnFilterChange('fecha_emision', e.target.value)
                                    }
                                  />
                                </th>
                                <th>
                                  <input
                                    type="search"
                                    className="dep-col-filter-input"
                                    placeholder="Filtrar..."
                                    aria-label="Filtrar por fecha límite"
                                    value={columnFilters.fecha_limite_entrega}
                                    onChange={(e) =>
                                      handleColumnFilterChange(
                                        'fecha_limite_entrega',
                                        e.target.value
                                      )
                                    }
                                  />
                                </th>
                                <th>
                                  <input
                                    type="search"
                                    className="dep-col-filter-input"
                                    placeholder="Filtrar..."
                                    aria-label="Filtrar por proveedor"
                                    value={columnFilters.proveedor}
                                    onChange={(e) =>
                                      handleColumnFilterChange('proveedor', e.target.value)
                                    }
                                  />
                                </th>
                                <th>
                                  <input
                                    type="search"
                                    className="dep-col-filter-input"
                                    placeholder="Filtrar..."
                                    aria-label="Filtrar por insumos o progreso"
                                    value={columnFilters.insumos}
                                    onChange={(e) =>
                                      handleColumnFilterChange('insumos', e.target.value)
                                    }
                                  />
                                </th>
                                <th>
                                  <input
                                    type="search"
                                    className="dep-col-filter-input"
                                    placeholder="Filtrar..."
                                    aria-label="Filtrar por turno asignado"
                                    value={columnFilters.turno}
                                    onChange={(e) =>
                                      handleColumnFilterChange('turno', e.target.value)
                                    }
                                  />
                                </th>
                                <th>
                                  <input
                                    type="search"
                                    className="dep-col-filter-input"
                                    placeholder="Filtrar..."
                                    aria-label="Filtrar por estado"
                                    value={columnFilters.estado}
                                    onChange={(e) =>
                                      handleColumnFilterChange('estado', e.target.value)
                                    }
                                  />
                                </th>
                                <th aria-hidden="true" />
                              </tr>
                            </thead>
                            <tbody>
                              {ordenesPaginadas.length === 0 ? (
                                <tr className="dep-empty-row">
                                  <td colSpan={8}>
                                    <div className="dep-empty">
                                      <IconInbox size={30} />
                                      <div>
                                        {hayAlgunFiltroActivo
                                          ? 'No se encontraron órdenes que coincidan con los filtros aplicados.'
                                          : 'No se encontraron Órdenes de Compra.'}
                                      </div>
                                      {hayAlgunFiltroActivo && (
                                        <button
                                          type="button"
                                          className="dep-btn"
                                          style={{ marginTop: 12 }}
                                          onClick={handleLimpiarFiltros}
                                        >
                                          Limpiar filtros
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              ) : (
                                ordenesPaginadas.map((oc) => {
                                  const turno = obtenerTurnoDeOC(oc);
                                  const items = oc.orden_compra_items || [];
                                  const fEmision =
                                    oc.fecha_emision || oc.created_at?.split('T')[0] || 'N/A';
                                  const estadoNorm = normalizarEstado(oc.estado);
                                  const esCerrada =
                                    estadoNorm === 'ENTREGADO_TOTAL' || estadoNorm === 'ANULADA';
                                  const tieneAlgunaRecepcion = items.some(
                                    (i) => Number(i.cantidad_recibida || 0) > 0
                                  );
                                  const mailtoHref = buildMailtoLink(oc);

                                  return (
                                    <tr key={oc.id}>
                                      <td className="dep-oc">{oc.numero_oc}</td>
                                      <td className="dep-nowrap">
                                        <span className="dep-inline">
                                          <IconCalendar size={14} /> {fEmision}
                                        </span>
                                      </td>
                                      <td className="dep-nowrap">
                                        <span className="dep-inline dep-due">
                                          <IconClock size={14} /> {oc.fecha_limite_entrega}
                                        </span>
                                      </td>
                                      <td>
                                        <span className="dep-prov-name">
                                          {oc.proveedores?.nombre || 'Sin Proveedor'}
                                        </span>
                                        {(oc.proveedores?.email_contacto ||
                                          oc.proveedores?.email) && (
                                          <small
                                            className="dep-prov-mail"
                                            title={
                                              oc.proveedores?.email_contacto ||
                                              oc.proveedores?.email
                                            }
                                          >
                                            {oc.proveedores?.email_contacto ||
                                              oc.proveedores?.email}
                                          </small>
                                        )}
                                      </td>
                                      <td>
                                        {items.map((item) => (
                                          <div key={item.id} className="dep-item">
                                            <span>{item.productos?.sku}</span>
                                            <strong>
                                              {formatNumberAR(item.cantidad_recibida || 0)} /{' '}
                                              {formatNumberAR(item.cantidad_solicitada)}
                                            </strong>
                                          </div>
                                        ))}
                                      </td>
                                      <td>
                                        {turno ? (
                                          <div className="dep-turno">
                                            <span className="dep-inline">
                                              <IconCalendar size={14} />{' '}
                                              <strong>{turno.fecha_turno}</strong>
                                            </span>
                                            <div
                                              className="dep-cell-muted"
                                              style={{ fontSize: 12, marginTop: 2 }}
                                            >
                                              {turno.hora_inicio?.slice(0, 5)} hs
                                            </div>
                                          </div>
                                        ) : (
                                          <span className="dep-cell-muted">Sin agendar</span>
                                        )}
                                      </td>
                                      <td>
                                        <EstadoBadge estado={estadoNorm} />
                                      </td>
                                      <td>
                                        <div className="dep-row-actions">
                                          {tienePermiso('ORDENES_CREAR') && !esCerrada && (
                                            <>
                                              <button
                                                type="button"
                                                className="dep-abtn"
                                                onClick={() => setSelectedOcEditar(oc)}
                                              >
                                                <IconEdit size={13} /> Detalles
                                              </button>
                                              <button
                                                type="button"
                                                className={`dep-abtn ${copiedId === oc.id ? 'dep-abtn-done' : ''}`}
                                                onClick={() => handleCopyLink(oc)}
                                              >
                                                {copiedId === oc.id ? (
                                                  <>
                                                    <IconCheck size={13} /> Copiado
                                                  </>
                                                ) : (
                                                  <>
                                                    <IconLink size={13} /> Enlace
                                                  </>
                                                )}
                                              </button>
                                              {mailtoHref && (
                                                <a
                                                  href={mailtoHref}
                                                  className="dep-abtn"
                                                  title="Enviar enlace por email al proveedor"
                                                  aria-label={`Enviar enlace por correo para ${oc.numero_oc}`}
                                                >
                                                  <IconSend size={13} />
                                                </a>
                                              )}
                                            </>
                                          )}

                                          {estadoNorm === 'TURNO_SOLICITADO' &&
                                            tienePermiso('TURNO_CONFIRMAR') && (
                                              <button
                                                type="button"
                                                className="dep-abtn dep-abtn-info"
                                                onClick={() =>
                                                  handleConfirmarTurno(oc.id, oc.numero_oc)
                                                }
                                              >
                                                <IconCheck size={13} /> Confirmar
                                              </button>
                                            )}

                                          {(estadoNorm === 'TURNO_CONFIRMADO' ||
                                            estadoNorm === 'ENTREGADO_PARCIAL') &&
                                            tienePermiso('RECEPCION_MERCADERIA') && (
                                              <button
                                                type="button"
                                                className="dep-abtn dep-abtn-primary"
                                                onClick={() => setSelectedOcRecepcion(oc)}
                                              >
                                                <IconPackage size={13} /> Recibir
                                              </button>
                                            )}

                                          {tieneAlgunaRecepcion && (
                                            <button
                                              type="button"
                                              className="dep-abtn"
                                              onClick={() => setSelectedOcHistorial(oc)}
                                              title="Ver historial de recepciones y remitos"
                                              aria-label={`Ver historial de recepciones de ${oc.numero_oc}`}
                                            >
                                              <IconHistory size={13} />
                                            </button>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>

                        {totalPages > 1 && (
                          <div className="dep-pagination">
                            <span>
                              Página <strong>{formatNumberAR(safePage)}</strong> de{' '}
                              <strong>{formatNumberAR(totalPages)}</strong>
                            </span>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button
                                type="button"
                                className="dep-btn"
                                disabled={safePage <= 1}
                                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                              >
                                Anterior
                              </button>
                              <button
                                type="button"
                                className="dep-btn"
                                disabled={safePage >= totalPages}
                                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                              >
                                Siguiente
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <div className="dep-alert">No tenés permisos para ver Órdenes de Compra.</div>
                )
              }
            />

            <Route
              path="/calendario"
              element={
                tienePermiso('ORDENES_VER') ? (
                  <VistaCalendario puedeConfirmar={tienePermiso('TURNO_CONFIRMAR')} />
                ) : (
                  <Navigate to={defaultPath} replace />
                )
              }
            />

            <Route
              path="/catalogos"
              element={
                puedeGestionarCatalogos || puedeImportarMateriales ? (
                  <GestionCatalogos
                    puedeGestionar={puedeGestionarCatalogos}
                    puedeImportar={puedeImportarMateriales}
                  />
                ) : (
                  <Navigate to={defaultPath} replace />
                )
              }
            />

            <Route
              path="/configuracion"
              element={
                tienePermiso('CONFIGURACION_CUPOS') ? (
                  <ConfigDisponibilidad />
                ) : (
                  <Navigate to={defaultPath} replace />
                )
              }
            />

            <Route
              path="/usuarios"
              element={
                tienePermiso('USUARIOS_ABM') ? (
                  <UsuariosABM currentUserId={session?.user?.id} />
                ) : (
                  <Navigate to={defaultPath} replace />
                )
              }
            />

            <Route path="*" element={<Navigate to={defaultPath} replace />} />
          </Routes>

          {/* MODALES */}
          <ModalNuevaOC
            isOpen={isModalNuevaOpen}
            onClose={() => setIsModalNuevaOpen(false)}
            onOCCreated={fetchOrdenes}
          />
          <ModalRecepcion
            isOpen={Boolean(selectedOcRecepcion)}
            oc={selectedOcRecepcion}
            onClose={() => setSelectedOcRecepcion(null)}
            onRecepcionSuccess={fetchOrdenes}
          />
          <ModalEditarOC
            isOpen={Boolean(selectedOcEditar)}
            oc={selectedOcEditar}
            onClose={() => setSelectedOcEditar(null)}
            onOCUpdated={fetchOrdenes}
          />
          <ModalHistorialRecepciones
            isOpen={Boolean(selectedOcHistorial)}
            oc={selectedOcHistorial}
            onClose={() => setSelectedOcHistorial(null)}
          />
        </div>
      </main>

      {/* Pie de página con logo OCASA */}
      <footer className="dep-footer">
        <div className="dep-footer-inner">
          <div className="dep-footer-brand">
            <div className="dep-footer-logo-wrap">
              <OcasaLogo height={28} className="dep-footer-logo" />
            </div>
            <span>SuminiApp · Control de Depósito y Compras</span>
          </div>
          <span>Operaciones Logísticas</span>
        </div>
      </footer>
    </div>
  );
}
