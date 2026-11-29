// frontend/src/App.jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import {
  supabase,
  getOrdenesCompra,
  confirmarTurno,
  setUnauthorizedHandler
} from './services/api';
import { Login } from './components/Login';
import { EstadoBadge } from './components/EstadoBadge';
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
  IconSend
} from './components/Icon';

const OPCIONES_ESTADO = [
  { value: 'PENDIENTE_TURNO', label: 'Pendiente Turno' },
  { value: 'TURNO_SOLICITADO', label: 'Turno Solicitado' },
  { value: 'TURNO_CONFIRMADO', label: 'Turno Confirmado' },
  { value: 'ENTREGADO_PARCIAL', label: 'Entregado Parcial' },
  { value: 'ENTREGADO_TOTAL', label: 'Entregado Total' },
  { value: 'ANULADA', label: 'Anulada' }
];

const ESTADOS_ACTIVOS_DEFECTO = [
  'PENDIENTE_TURNO',
  'TURNO_SOLICITADO',
  'TURNO_CONFIRMADO',
  'ENTREGADO_PARCIAL',
  'ENTREGADO_TOTAL'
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
    sub: 'Productos, stock y proveedores registrados en el sistema.'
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
  const [estadosSeleccionados, setEstadosSeleccionados] = useState(ESTADOS_ACTIVOS_DEFECTO);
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

  const cargarPerfilYPermisos = useCallback(async (userId) => {
    try {
      const { data: perfil, error: perfilError } = await supabase
        .from('perfiles')
        .select('nombre, rol')
        .eq('id', userId)
        .maybeSingle();

      if (perfilError || !perfil) {
        setUserPerfil(null);
        setPermisos([]);
        setError(
          'No se pudo cargar tu perfil de usuario. Recargá la página o contactá a un administrador.'
        );
        return;
      }

      setError(null);
      setUserPerfil(perfil);
      const rolActual = perfil.rol;

      if (rolActual.toUpperCase() === 'ADMIN') {
        setPermisos([
          'ORDENES_VER',
          'ORDENES_CREAR',
          'TURNO_CONFIRMAR',
          'RECEPCION_MERCADERIA',
          'CATALOGOS_GESTION',
          'CONFIGURACION_CUPOS',
          'USUARIOS_ABM',
          'REPORTES_VER'
        ]);
        return;
      }

      const { data: listaPermisos, error: permError } = await supabase
        .from('rol_permisos')
        .select('modulo_id')
        .eq('rol_id', rolActual);

      if (!permError && listaPermisos) {
        setPermisos(listaPermisos.map((p) => p.modulo_id));
      } else {
        setPermisos([]);
      }
    } catch {
      setUserPerfil(null);
      setPermisos([]);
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
          await cargarPerfilYPermisos(data.session.user.id);
        }
      } finally {
        if (active) setCheckingAuth(false);
      }
    }

    loadSession();

    const { data: authListener } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      setSession(newSession);
      if (newSession) {
        await cargarPerfilYPermisos(newSession.user.id);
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

  const toggleEstadoFiltro = (estadoValue) => {
    setEstadosSeleccionados((prev) =>
      prev.includes(estadoValue)
        ? prev.filter((e) => e !== estadoValue)
        : [...prev, estadoValue]
    );
    setCurrentPage(1);
  };

  const ordenesFiltradasYOrdenadas = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    const filtradas = ordenes.filter((oc) => {
      const estadoActual = normalizarEstado(oc.estado);
      if (!estadosSeleccionados.includes(estadoActual)) return false;

      if (query !== '') {
        const numeroOcMatch = oc.numero_oc?.toLowerCase().includes(query);
        const proveedorMatch = oc.proveedores?.nombre?.toLowerCase().includes(query);
        const skuMatch = oc.orden_compra_items?.some(
          (item) =>
            item.productos?.sku?.toLowerCase().includes(query) ||
            item.productos?.descripcion?.toLowerCase().includes(query)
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
  }, [ordenes, estadosSeleccionados, searchTerm, sortField, sortDir]);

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
        <div className="dep-sidebar-mark">
          <IconPackage size={26} />
        </div>
        <div className="dep-spinner" role="status" aria-label="Cargando" />
        <p>Cargando aplicación...</p>
      </div>
    );
  }

  if (!session) {
    return (
      <Login
        onLoginSuccess={async (sess) => {
          setSession(sess);
          await cargarPerfilYPermisos(sess.user.id);
        }}
      />
    );
  }

  const rol = userPerfil?.rol || 'SIN_ROL';
  const nombreUsuario = userPerfil?.nombre || session.user.email;
  const inicial = (nombreUsuario || '?').trim().charAt(0);

  const tabsVisibles = TABS.filter((t) => tienePermiso(t.permiso));
  const currentTab =
    tabsVisibles.find((t) => location.pathname.startsWith(t.path)) || tabsVisibles[0] || TABS[0];
  const defaultPath = tabsVisibles[0]?.path || '/ordenes';

  return (
    <div className="dep-shell">
      <aside className="dep-sidebar">
        <div className="dep-sidebar-brand">
          <div className="dep-sidebar-mark">
            <IconPackage size={19} />
          </div>
          <div>
            <h1>Control de Depósito</h1>
            <span>Consola logística</span>
          </div>
        </div>

        <nav className="dep-nav" aria-label="Navegación principal">
          <div className="dep-nav-label">Navegación</div>
          {tabsVisibles.map((t) => {
            const TabIcon = t.icon;
            return (
              <NavLink
                key={t.id}
                to={t.path}
                className={({ isActive }) => `dep-navitem ${isActive ? 'active' : ''}`}
              >
                <TabIcon size={17} /> {t.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="dep-sidebar-user">
          <div className="dep-user-avatar">{inicial}</div>
          <div className="dep-user-meta">
            <div className="dep-user-name">{nombreUsuario}</div>
            <div className="dep-user-role">{rol}</div>
          </div>
          <button
            type="button"
            className="dep-iconbtn"
            onClick={handleLogout}
            title="Cerrar sesión"
            aria-label="Cerrar sesión"
          >
            <IconLogout size={15} />
          </button>
        </div>
      </aside>

      <main className="dep-main">
        <div className="dep-app">
          <div className="dep-pageheader">
            <div>
              <h2>{currentTab?.title}</h2>
              <p>{currentTab?.sub}</p>
            </div>

            {currentTab?.id === 'ORDENES' && (
              <div className="dep-actions">
                {tienePermiso('ORDENES_CREAR') && (
                  <button
                    type="button"
                    className="dep-btn dep-btn-accent"
                    onClick={() => setIsModalNuevaOpen(true)}
                  >
                    <IconPlus /> Nueva OC
                  </button>
                )}

                <button type="button" className="dep-btn" onClick={fetchOrdenes}>
                  <IconRefresh /> Actualizar
                </button>
              </div>
            )}
          </div>

          <Routes>
            <Route path="/" element={<Navigate to={defaultPath} replace />} />

            <Route
              path="/ordenes"
              element={
                tienePermiso('ORDENES_VER') ? (
                  <>
                    <div className="dep-toolbar">
                      <div className="dep-toolbar-row">
                        <div className="dep-search">
                          <IconSearch />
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

                        {(fechaDesde || fechaHasta) && (
                          <button
                            type="button"
                            className="dep-abtn"
                            onClick={() => {
                              setFechaDesde('');
                              setFechaHasta('');
                            }}
                          >
                            Limpiar fechas
                          </button>
                        )}
                      </div>

                      <div className="dep-toolbar-row">
                        <div className="dep-filter-chips" role="group" aria-label="Filtrar por estado">
                          {OPCIONES_ESTADO.map((opt) => {
                            const active = estadosSeleccionados.includes(opt.value);
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                className={`dep-chip ${active ? 'active' : ''}`}
                                onClick={() => toggleEstadoFiltro(opt.value)}
                                aria-pressed={active}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="dep-count">
                          Mostrando <strong>{ordenesFiltradasYOrdenadas.length}</strong> de{' '}
                          <strong>{ordenes.length}</strong> OCs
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
                        <div className="dep-table-wrap">
                          <table className="dep-table">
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
                            </thead>
                            <tbody>
                              {ordenesPaginadas.length === 0 ? (
                                <tr>
                                  <td colSpan="8">
                                    <div className="dep-empty">
                                      <IconInbox size={30} />
                                      <div>No se encontraron Órdenes de Compra.</div>
                                    </div>
                                  </td>
                                </tr>
                              ) : (
                                ordenesPaginadas.map((oc) => {
                                  let turno = null;
                                  if (Array.isArray(oc.turnos) && oc.turnos.length > 0) {
                                    turno = oc.turnos[oc.turnos.length - 1];
                                  } else if (
                                    oc.turnos &&
                                    typeof oc.turnos === 'object' &&
                                    !Array.isArray(oc.turnos)
                                  ) {
                                    turno = oc.turnos;
                                  }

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
                                        <small className="dep-prov-mail">
                                          {oc.proveedores?.email_contacto || oc.proveedores?.email}
                                        </small>
                                      </td>
                                      <td>
                                        {items.map((item) => (
                                          <div key={item.id} className="dep-item">
                                            <span>{item.productos?.sku}</span>
                                            <strong>
                                              {item.cantidad_recibida || 0} /{' '}
                                              {item.cantidad_solicitada}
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
                                                <IconEdit size={13} /> Editar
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
                                                    <IconLink size={13} /> Link
                                                  </>
                                                )}
                                              </button>
                                              {mailtoHref && (
                                                <a
                                                  href={mailtoHref}
                                                  className="dep-abtn"
                                                  title="Enviar link por email al proveedor"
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
                                                className="dep-abtn dep-abtn-success"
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
                              Página <strong>{safePage}</strong> de <strong>{totalPages}</strong>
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
                tienePermiso('CATALOGOS_GESTION') ? (
                  <GestionCatalogos />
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
    </div>
  );
}
