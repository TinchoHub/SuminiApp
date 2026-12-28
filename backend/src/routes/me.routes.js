import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';

const MODULOS_ADMIN_FALLBACK = [
  'ORDENES_VER',
  'ORDENES_CREAR',
  'TURNO_CONFIRMAR',
  'RECEPCION_MERCADERIA',
  'CATALOGOS_GESTION',
  'CONFIGURACION_CUPOS',
  'USUARIOS_ABM',
  'REPORTES_VER'
];

export function createMeRouter({ supabase, autenticarUsuario }) {
  const router = Router();

  // GET /api/me: devuelve perfil y permisos del usuario autenticado leyendo con service_role
  router.get(
    '/',
    autenticarUsuario,
    asyncHandler(async (req, res) => {
      const { id, email, nombre, rol } = req.user;

      if (rol.toUpperCase() === 'ADMIN') {
        const { data: modulos } = await supabase.from('modulos').select('id');
        const fromDb = (modulos || []).map((m) => m.id).filter(Boolean);
        const permisos = [...new Set([...MODULOS_ADMIN_FALLBACK, ...fromDb])];

        return res.json({
          ok: true,
          data: { id, email, nombre, rol, permisos }
        });
      }

      const { data: listaPermisos, error } = await supabase
        .from('rol_permisos')
        .select('modulo_id')
        .eq('rol_id', rol);

      if (error) {
        throw new AppError(error.message || 'Error al obtener permisos del usuario.', 500);
      }

      const permisos = (listaPermisos || []).map((p) => p.modulo_id).filter(Boolean);

      return res.json({
        ok: true,
        data: { id, email, nombre, rol, permisos }
      });
    })
  );

  return router;
}
