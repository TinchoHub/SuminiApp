import { useState, useEffect } from 'react';
import {
  getUsuarios,
  createUsuario,
  updateUsuario,
  deleteUsuario,
  getRolesYPermisos,
  createRol,
  updatePermisosRol
} from '../services/api';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './toastContext';
import { IconUser, IconShield, IconEdit, IconTrash, IconPlus, IconSave, IconAlert } from './Icon';

export function UsuariosABM({ currentUserId }) {
  const { notify } = useToast();
  const [subTab, setSubTab] = useState('USUARIOS');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Estados de Usuarios
  const [usuarios, setUsuarios] = useState([]);
  const [editUserId, setEditUserId] = useState(null);
  const [uNombre, setUNombre] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRol, setURol] = useState('OPERADOR');
  const [userToDelete, setUserToDelete] = useState(null);

  // Estados de Roles y Permisos
  const [roles, setRoles] = useState([]);
  const [modulos, setModulos] = useState([]);
  const [permisosMatriz, setPermisosMatriz] = useState([]);

  const [rId, setRId] = useState('');
  const [rNombre, setRNombre] = useState('');
  const [rDesc, setRDesc] = useState('');
  const [rModulosSeleccionados, setRModulosSeleccionados] = useState([]);

  const [rolEdicion, setRolEdicion] = useState(null);
  const [permisosEditando, setPermisosEditando] = useState([]);

  const reloadDatos = async () => {
    setError('');
    try {
      const [resUsers, resRoles] = await Promise.all([getUsuarios(), getRolesYPermisos()]);
      if (resUsers?.ok) setUsuarios(resUsers.data || []);
      if (resRoles?.ok && resRoles.data) {
        const { roles: listaRoles, modulos: listaModulos, permisos: listaPermisos } = resRoles.data;
        setRoles(listaRoles || []);
        setModulos(listaModulos || []);
        setPermisosMatriz(listaPermisos || []);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al conectar con el servidor de usuarios y roles.');
    }
  };

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const [resUsers, resRoles] = await Promise.all([getUsuarios(), getRolesYPermisos()]);
        if (!active) return;
        if (resUsers?.ok) setUsuarios(resUsers.data || []);
        if (resRoles?.ok && resRoles.data) {
          const { roles: listaRoles, modulos: listaModulos, permisos: listaPermisos } = resRoles.data;
          setRoles(listaRoles || []);
          setModulos(listaModulos || []);
          setPermisosMatriz(listaPermisos || []);
          if (listaRoles?.length > 0) {
            setURol(listaRoles[0].id);
          }
        }
      } catch (err) {
        if (active) {
          setError(
            err.response?.data?.error || 'Error al conectar con el servidor de usuarios y roles.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  const handleGuardarUsuario = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (editUserId) {
        await updateUsuario(editUserId, { nombre: uNombre.trim(), rol: uRol });
        notify('Usuario actualizado con éxito.', { type: 'success' });
      } else {
        await createUsuario({
          email: uEmail.trim(),
          password: uPassword,
          nombre: uNombre.trim(),
          rol: uRol
        });
        notify('Usuario creado con éxito.', { type: 'success' });
      }
      resetUserForm();
      await reloadDatos();
    } catch (err) {
      setError(err.response?.data?.error || 'Error al guardar usuario.');
    }
  };

  const handleEditUser = (user) => {
    setEditUserId(user.id);
    setUNombre(user.nombre);
    setURol(user.rol);
    setUEmail('');
    setUPassword('');
  };

  const confirmDeleteUser = async () => {
    if (!userToDelete) return;
    const target = userToDelete;
    setUserToDelete(null);
    setError('');
    try {
      await deleteUsuario(target.id);
      notify(`Usuario ${target.nombre} eliminado.`, { type: 'success' });
      await reloadDatos();
    } catch (err) {
      setError(err.response?.data?.error || 'Error al eliminar usuario.');
    }
  };

  const resetUserForm = () => {
    setEditUserId(null);
    setUNombre('');
    setUEmail('');
    setUPassword('');
  };

  const handleCrearRol = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await createRol({
        id: rId.trim(),
        nombre: rNombre.trim(),
        descripcion: rDesc.trim(),
        modulos: rModulosSeleccionados
      });
      notify('Nuevo rol creado con éxito.', { type: 'success' });
      setRId('');
      setRNombre('');
      setRDesc('');
      setRModulosSeleccionados([]);
      await reloadDatos();
    } catch (err) {
      setError(err.response?.data?.error || 'Error al crear rol.');
    }
  };

  const handleToggleModuloNuevoRol = (mId) => {
    setRModulosSeleccionados((prev) =>
      prev.includes(mId) ? prev.filter((id) => id !== mId) : [...prev, mId]
    );
  };

  const handleSeleccionarRolEdicion = (rol) => {
    setRolEdicion(rol);
    const modulosDelRol = permisosMatriz.filter((p) => p.rol_id === rol.id).map((p) => p.modulo_id);
    setPermisosEditando(modulosDelRol);
  };

  const handleTogglePermisoEditando = (mId) => {
    setPermisosEditando((prev) =>
      prev.includes(mId) ? prev.filter((id) => id !== mId) : [...prev, mId]
    );
  };

  const handleGuardarPermisosRol = async () => {
    if (!rolEdicion) return;
    setError('');
    try {
      await updatePermisosRol(rolEdicion.id, permisosEditando);
      notify(`Permisos actualizados para el rol ${rolEdicion.nombre}.`, { type: 'success' });
      await reloadDatos();
    } catch (err) {
      setError(err.response?.data?.error || 'Error al actualizar permisos.');
    }
  };

  if (loading) {
    return <p style={{ color: '#5A6E73', fontFamily: FONT }}>Cargando administración de acceso...</p>;
  }

  return (
    <div style={{ maxWidth: '1040px', margin: '0 auto', fontFamily: FONT }}>
      <div style={subTabsStyle}>
        <button
          type="button"
          onClick={() => setSubTab('USUARIOS')}
          style={subTab === 'USUARIOS' ? subTabActiveStyle : subTabStyle}
        >
          <IconUser size={16} /> Usuarios
        </button>
        <button
          type="button"
          onClick={() => setSubTab('ROLES')}
          style={subTab === 'ROLES' ? subTabActiveStyle : subTabStyle}
        >
          <IconShield size={16} /> Roles y Permisos
        </button>
      </div>

      {error && (
        <div style={alertErrorStyle} role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {subTab === 'USUARIOS' && (
        <div>
          <form onSubmit={handleGuardarUsuario} style={cardStyle}>
            <h3 style={formTitleStyle}>
              {editUserId ? (
                <>
                  <IconEdit size={16} /> Editar Usuario
                </>
              ) : (
                <>
                  <IconPlus size={16} /> Crear Nuevo Usuario
                </>
              )}
            </h3>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '14px'
              }}
            >
              <div>
                <label style={labelStyle}>Nombre Completo</label>
                <input
                  type="text"
                  value={uNombre}
                  onChange={(e) => setUNombre(e.target.value)}
                  required
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>Rol Asignado</label>
                <select value={uRol} onChange={(e) => setURol(e.target.value)} style={inputStyle}>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nombre} ({r.id})
                    </option>
                  ))}
                </select>
              </div>
              {!editUserId && (
                <>
                  <div>
                    <label style={labelStyle}>Correo Electrónico</label>
                    <input
                      type="email"
                      value={uEmail}
                      onChange={(e) => setUEmail(e.target.value)}
                      required
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Contraseña</label>
                    <input
                      type="password"
                      minLength={6}
                      value={uPassword}
                      onChange={(e) => setUPassword(e.target.value)}
                      required
                      style={inputStyle}
                    />
                  </div>
                </>
              )}
            </div>
            <div style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
              <button type="submit" style={btnPrimary}>
                {editUserId ? 'Guardar Cambios' : 'Registrar Usuario'}
              </button>
              {editUserId && (
                <button type="button" onClick={resetUserForm} style={btnSecondary}>
                  Cancelar
                </button>
              )}
            </div>
          </form>

          <h3 style={sectionHeadingStyle}>Usuarios Registrados</h3>
          <div style={tableContainerStyle}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Nombre</th>
                  <th style={thStyle}>Rol</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map((u, idx) => {
                  const esUsuarioActual = currentUserId && u.id === currentUserId;
                  return (
                    <tr
                      key={u.id}
                      style={{
                        ...trStyle,
                        backgroundColor: idx % 2 === 1 ? '#F4FAFB' : '#FFFFFF'
                      }}
                    >
                      <td style={{ ...tdStyle, fontWeight: 600, color: '#15272B' }}>
                        {u.nombre}{' '}
                        {esUsuarioActual && (
                          <small style={{ color: '#5A6E73', fontWeight: 500 }}>(vos)</small>
                        )}
                      </td>
                      <td style={tdStyle}>
                        <span style={rolChipStyle}>{u.rol}</span>
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => handleEditUser(u)}
                            style={btnAction}
                            title="Editar"
                            aria-label={`Editar ${u.nombre}`}
                          >
                            <IconEdit size={15} />
                          </button>
                          {!esUsuarioActual && (
                            <button
                              type="button"
                              onClick={() => setUserToDelete(u)}
                              style={btnActionDanger}
                              title="Eliminar"
                              aria-label={`Eliminar ${u.nombre}`}
                            >
                              <IconTrash size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'ROLES' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: '20px',
            alignItems: 'start'
          }}
        >
          <div>
            <form onSubmit={handleCrearRol} style={cardStyle}>
              <h3 style={formTitleStyle}>
                <IconPlus size={16} /> Crear Nuevo Rol
              </h3>
              <div style={{ marginBottom: '12px' }}>
                <label style={labelStyle}>Identificador (ID Único)</label>
                <input
                  type="text"
                  placeholder="EJ: SUPERVISOR"
                  value={rId}
                  onChange={(e) => setRId(e.target.value)}
                  required
                  style={inputStyle}
                />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={labelStyle}>Nombre del Rol</label>
                <input
                  type="text"
                  placeholder="Ej: Supervisor de Turnos"
                  value={rNombre}
                  onChange={(e) => setRNombre(e.target.value)}
                  required
                  style={inputStyle}
                />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={labelStyle}>Descripción</label>
                <input
                  type="text"
                  value={rDesc}
                  onChange={(e) => setRDesc(e.target.value)}
                  style={inputStyle}
                />
              </div>

              <label style={labelStyle}>Asignar Permisos Iniciales:</label>
              <div style={checkListStyle}>
                {modulos.map((m) => (
                  <label key={m.id} style={checkItemStyle}>
                    <input
                      type="checkbox"
                      checked={rModulosSeleccionados.includes(m.id)}
                      onChange={() => handleToggleModuloNuevoRol(m.id)}
                      style={{ accentColor: '#0099A8' }}
                    />
                    <span>
                      <strong style={{ color: '#15272B' }}>{m.nombre}</strong>{' '}
                      <span style={{ color: '#5A6E73' }}>({m.categoria})</span>
                    </span>
                  </label>
                ))}
              </div>

              <button
                type="submit"
                style={{ ...btnPrimary, marginTop: '14px', width: '100%', justifyContent: 'center' }}
              >
                Guardar Nuevo Rol
              </button>
            </form>
          </div>

          <div style={cardStyle}>
            <h3 style={formTitleStyle}>
              <IconShield size={16} /> Editar Permisos de Rol
            </h3>
            <p style={{ fontSize: '13px', color: '#5A6E73', marginTop: 0 }}>
              Seleccioná un rol para modificar sus accesos:
            </p>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '18px' }}>
              {roles.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => handleSeleccionarRolEdicion(r)}
                  style={rolEdicion?.id === r.id ? rolPillActive : rolPill}
                >
                  {r.nombre}
                </button>
              ))}
            </div>

            {rolEdicion ? (
              <div>
                <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', color: '#15272B' }}>
                  Permisos para:{' '}
                  <span style={{ color: '#056572', fontWeight: 700 }}>{rolEdicion.nombre}</span>
                </h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '9px', marginBottom: '16px' }}>
                  {modulos.map((m) => (
                    <label
                      key={m.id}
                      style={{
                        fontSize: '14px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        color: '#15272B'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={permisosEditando.includes(m.id)}
                        onChange={() => handleTogglePermisoEditando(m.id)}
                        style={{ accentColor: '#0099A8' }}
                      />
                      <span>
                        <strong style={{ color: '#15272B' }}>{m.nombre}</strong>{' '}
                        <small style={{ color: '#5A6E73' }}>[{m.categoria}]</small>
                      </span>
                    </label>
                  ))}
                </div>
                <button type="button" onClick={handleGuardarPermisosRol} style={btnPrimary}>
                  <IconSave size={15} /> Actualizar Permisos de {rolEdicion.id}
                </button>
              </div>
            ) : (
              <p style={{ color: '#5A6E73', fontStyle: 'italic', fontSize: '13px' }}>
                Hacé clic en uno de los roles superiores para editar sus permisos.
              </p>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(userToDelete)}
        title="Eliminar usuario"
        message={`¿Seguro que deseás eliminar la cuenta de "${userToDelete?.nombre || ''}"? Esta acción revocará su acceso de inmediato.`}
        confirmLabel="Sí, eliminar"
        cancelLabel="Cancelar"
        onConfirm={confirmDeleteUser}
        onCancel={() => setUserToDelete(null)}
      />
    </div>
  );
}

const FONT = 'var(--font)';
const subTabsStyle = {
  display: 'flex',
  gap: '6px',
  marginBottom: '20px',
  background: '#FFFFFF',
  border: '1px solid #E2E9EA',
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
  color: '#5A6E73',
  fontWeight: 600,
  fontSize: '13.5px',
  cursor: 'pointer',
  fontFamily: FONT
};
const subTabActiveStyle = {
  ...subTabStyle,
  backgroundColor: '#0099A8',
  color: '#FFFFFF',
  fontSize: '14px',
  fontWeight: 700
};
const cardStyle = {
  background: '#FFFFFF',
  padding: '20px',
  borderRadius: '9px',
  border: '1px solid #E2E9EA',
  marginBottom: '20px',
  boxShadow: 'var(--shadow-sm)'
};
const formTitleStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  marginTop: 0,
  marginBottom: '16px',
  color: '#056572',
  fontSize: '15px',
  fontWeight: 700
};
const sectionHeadingStyle = { fontSize: '15px', fontWeight: 700, color: '#056572', margin: '0 0 12px' };
const labelStyle = { display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#15272B' };
const inputStyle = {
  width: '100%',
  padding: '9px 11px',
  borderRadius: '8px',
  border: '1px solid #E2E9EA',
  boxSizing: 'border-box',
  fontSize: '14px',
  fontFamily: FONT,
  color: '#15272B',
  backgroundColor: '#FFFFFF',
  outline: 'none'
};
const tableContainerStyle = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E2E9EA',
  borderRadius: '9px',
  overflowX: 'auto',
  boxShadow: 'var(--shadow-sm)'
};
const tableStyle = { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '14px' };
const thStyle = {
  padding: '11px 16px',
  backgroundColor: '#0099A8',
  color: '#FFFFFF',
  fontSize: '14px',
  fontWeight: 700,
  borderBottom: '1px solid #056572'
};
const trStyle = { borderBottom: '1px solid #E2E9EA' };
const tdStyle = { padding: '12px 16px', color: '#15272B' };
const rolChipStyle = {
  display: 'inline-block',
  padding: '3px 10px',
  borderRadius: '12px',
  backgroundColor: '#E8F5F6',
  color: '#056572',
  border: '1px solid #C9E7EA',
  fontSize: '11.5px',
  fontWeight: 700
};
const checkListStyle = {
  maxHeight: '210px',
  overflowY: 'auto',
  border: '1px solid #E2E9EA',
  padding: '10px',
  borderRadius: '8px',
  background: '#F4FAFB'
};
const checkItemStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '13px',
  marginBottom: '8px',
  cursor: 'pointer',
  color: '#15272B'
};
const btnPrimary = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '10px 16px',
  backgroundColor: '#0099A8',
  color: '#FFFFFF',
  border: 'none',
  borderRadius: '8px',
  cursor: 'pointer',
  fontWeight: 700,
  fontFamily: FONT,
  fontSize: '14px'
};
const btnSecondary = {
  padding: '10px 16px',
  backgroundColor: '#FFFFFF',
  color: '#5A6E73',
  border: '1px solid #E2E9EA',
  borderRadius: '8px',
  cursor: 'pointer',
  fontWeight: 600,
  fontFamily: FONT,
  fontSize: '13.5px'
};
const btnAction = {
  display: 'inline-grid',
  placeItems: 'center',
  width: '32px',
  height: '32px',
  backgroundColor: '#FFFFFF',
  border: '1px solid #E2E9EA',
  borderRadius: '7px',
  cursor: 'pointer',
  color: '#056572'
};
const btnActionDanger = {
  display: 'inline-grid',
  placeItems: 'center',
  width: '32px',
  height: '32px',
  backgroundColor: 'var(--danger-tint)',
  border: '1px solid var(--danger-border)',
  borderRadius: '7px',
  cursor: 'pointer',
  color: 'var(--danger)'
};
const rolPill = {
  padding: '6px 13px',
  borderRadius: '999px',
  border: '1px solid #E2E9EA',
  cursor: 'pointer',
  background: '#FFFFFF',
  color: '#5A6E73',
  fontWeight: 600,
  fontSize: '13px',
  fontFamily: FONT
};
const rolPillActive = {
  ...rolPill,
  background: '#E8F5F6',
  color: '#056572',
  borderColor: '#0099A8',
  fontWeight: 700
};
const alertErrorStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  padding: '11px 16px',
  backgroundColor: 'var(--danger-tint)',
  color: 'var(--danger)',
  border: '1px solid var(--danger-border)',
  borderRadius: '9px',
  marginBottom: '16px',
  fontSize: '13.5px',
  fontWeight: 500
};
