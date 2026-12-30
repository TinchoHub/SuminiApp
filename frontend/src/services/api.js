// frontend/src/services/api.js
import axios from 'axios';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

// 1. Cliente Supabase (uso exclusivo para Auth)
export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// 2. Cliente Axios para el Backend Express
const api = axios.create({
  baseURL: API_URL,
  timeout: 20000
});

// 3. Interceptor de request: adjunta Bearer JWT del usuario autenticado
api.interceptors.request.use(
  async (config) => {
    try {
      if (!config.headers.Authorization) {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.access_token) {
          config.headers.Authorization = `Bearer ${data.session.access_token}`;
        }
      }
    } catch (err) {
      console.error('Error obteniendo sesión/token para API:', err);
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// 4. Interceptor de response: maneja sesiones expiradas (401)
let onUnauthorizedCallback = null;
export const setUnauthorizedHandler = (cb) => {
  onUnauthorizedCallback = cb;
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error?.response?.status === 401 && onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
    return Promise.reject(error);
  }
);

// --- PERFIL Y PERMISOS DEL USUARIO AUTENTICADO ---
export const getMe = async (accessToken) =>
  (
    await api.get('/me', {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined
    })
  ).data;

// --- ENDPOINTS DE ROLES Y USUARIOS ---
export const getUsuarios = async () => (await api.get('/usuarios')).data;
export const createUsuario = async (data) => (await api.post('/usuarios', data)).data;
export const updateUsuario = async (id, data) => (await api.put(`/usuarios/${id}`, data)).data;
export const deleteUsuario = async (id) => (await api.delete(`/usuarios/${id}`)).data;

export const getRolesYPermisos = async () => (await api.get('/roles')).data;
export const createRol = async (data) => (await api.post('/roles', data)).data;
export const updatePermisosRol = async (rolId, modulos) =>
  (await api.put(`/roles/${rolId}/permisos`, { modulos })).data;

// --- ENDPOINTS PROVEEDORES ---
export const getProveedores = async () => (await api.get('/proveedores')).data;
export const createProveedor = async (data) => (await api.post('/proveedores', data)).data;
export const updateProveedor = async (id, data) => (await api.put(`/proveedores/${id}`, data)).data;
export const getProductosPorProveedor = async (proveedorId) =>
  (await api.get(`/proveedores/${proveedorId}/productos`)).data;

// --- ENDPOINTS PRODUCTOS ---
export const getProductos = async () => (await api.get('/productos')).data;
export const createProducto = async (data) => (await api.post('/productos', data)).data;
export const updateProducto = async (id, data) => (await api.put(`/productos/${id}`, data)).data;

export const previewImportarProductos = async (file, mapeo = null) => {
  const formData = new FormData();
  formData.append('archivo', file);
  if (mapeo) {
    formData.append('mapeo', JSON.stringify(mapeo));
  }
  return (await api.post('/productos/importar/preview', formData, { timeout: 60000 })).data;
};

export const confirmarImportarProductos = async (file, archivoHash, mapeo = null) => {
  const formData = new FormData();
  formData.append('archivo', file);
  formData.append('archivo_hash', archivoHash);
  if (mapeo) {
    formData.append('mapeo', JSON.stringify(mapeo));
  }
  return (await api.post('/productos/importar/confirmar', formData, { timeout: 60000 })).data;
};

export const getImportacionesProductos = async () =>
  (await api.get('/productos/importaciones')).data;

// --- ENDPOINTS ÓRDENES DE COMPRA ---
export const getOrdenesCompra = async (params = {}) =>
  (await api.get('/ordenes-compra', { params })).data;
export const getOrdenCompraById = async (id) => (await api.get(`/ordenes-compra/${id}`)).data;
export const createOrdenCompra = async (data) => (await api.post('/ordenes-compra', data)).data;
export const updateOrdenCompra = async (id, data) =>
  (await api.put(`/ordenes-compra/${id}`, data)).data;
export const anularOrdenCompra = async (id, motivo = '') =>
  (await api.put(`/ordenes-compra/${id}/anular`, { motivo })).data;
export const deleteOrdenCompra = async (id) => (await api.delete(`/ordenes-compra/${id}`)).data;
export const confirmarTurno = async (id) =>
  (await api.put(`/ordenes-compra/${id}/confirmar-turno`)).data;
export const registrarRecepcion = async (ocId, payload) =>
  (await api.post(`/ordenes-compra/${ocId}/recibir`, payload)).data;
export const getRecepcionesOC = async (ocId) =>
  (await api.get(`/ordenes-compra/${ocId}/recepciones`)).data;

// --- CONFIGURACIÓN Y CALENDARIO ---
export const getConfiguracionDisponibilidad = async () =>
  (await api.get('/configuracion-disponibilidad')).data;
export const updateConfiguracionDisponibilidad = async (configuracion) =>
  (await api.put('/configuracion-disponibilidad', { configuracion })).data;
export const getExcepcionesDisponibilidad = async (params = {}) =>
  (await api.get('/configuracion-excepciones', { params })).data;
export const createExcepcionDisponibilidad = async (payload) =>
  (await api.post('/configuracion-excepciones', payload)).data;
export const updateExcepcionDisponibilidad = async (id, payload) =>
  (await api.put(`/configuracion-excepciones/${id}`, payload)).data;
export const deleteExcepcionDisponibilidad = async (id) =>
  (await api.delete(`/configuracion-excepciones/${id}`)).data;
export const getTurnosCalendario = async (params = {}) =>
  (await api.get('/turnos/calendario', { params })).data;

// --- PORTAL PÚBLICO DE PROVEEDORES ---
export const validarTokenProveedor = async (token, ocId) => {
  const response = await axios.get(`${API_URL}/portal/validar-token/${encodeURIComponent(token)}`, {
    params: ocId ? { oc: ocId } : undefined
  });
  return response.data;
};

export const getConfiguracionDisponibilidadPublica = async () =>
  (await axios.get(`${API_URL}/public/configuracion-disponibilidad`)).data;

export const getDisponibilidadHorariaPublica = async (fecha, ocId) =>
  (
    await axios.get(`${API_URL}/public/disponibilidad-horaria`, {
      params: { fecha, ...(ocId ? { oc_id: ocId } : {}) }
    })
  ).data;

export const agendarTurnoProveedor = async (payload) =>
  (await axios.post(`${API_URL}/portal/agendar-turno`, payload)).data;

export default api;
