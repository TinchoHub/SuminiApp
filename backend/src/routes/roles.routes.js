import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { rolCreateSchema, rolPermisosUpdateSchema } from '../utils/validators.js';

export function createRolesRouter({ supabase, autenticarUsuario, verificarPermiso }) {
  const router = Router();

  router.get(
    '/',
    autenticarUsuario,
    verificarPermiso('USUARIOS_ABM'),
    asyncHandler(async (_req, res) => {
      const [
        { data: roles, error: errRoles },
        { data: modulos, error: errModulos },
        { data: permisos, error: errPermisos }
      ] = await Promise.all([
        supabase.from('roles').select('*').order('nombre'),
        supabase.from('modulos').select('*').order('categoria'),
        supabase.from('rol_permisos').select('*')
      ]);

      if (errRoles || errModulos || errPermisos) {
        throw new AppError((errRoles || errModulos || errPermisos).message, 500);
      }

      return res.json({ ok: true, data: { roles, modulos, permisos } });
    })
  );

  router.post(
    '/',
    autenticarUsuario,
    verificarPermiso('USUARIOS_ABM'),
    asyncHandler(async (req, res) => {
      const { id, nombre, descripcion, modulos } = rolCreateSchema.parse(req.body || {});
      const idFormateado = id.toUpperCase().trim().replace(/\s+/g, '_');

      const { data: rol, error: errRol } = await supabase
        .from('roles')
        .insert([{ id: idFormateado, nombre, descripcion: descripcion || null }])
        .select()
        .single();

      if (errRol) throw new AppError(errRol.message, 400);

      if (modulos.length > 0) {
        const registrosPermisos = [...new Set(modulos)].map((mId) => ({
          rol_id: idFormateado,
          modulo_id: mId
        }));
        const { error: errPerms } = await supabase.from('rol_permisos').insert(registrosPermisos);
        if (errPerms) throw new AppError(errPerms.message, 400);
      }

      return res.status(201).json({ ok: true, mensaje: 'Rol creado con éxito', data: rol });
    })
  );

  router.put(
    '/:id/permisos',
    autenticarUsuario,
    verificarPermiso('USUARIOS_ABM'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { modulos } = rolPermisosUpdateSchema.parse(req.body || {});

      // Sincronización diferencial para evitar ventana vacía si el insert falla
      const nuevosModulos = [...new Set(modulos)];
      const { data: existentes } = await supabase
        .from('rol_permisos')
        .select('modulo_id')
        .eq('rol_id', id);

      const existentesSet = new Set((existentes || []).map((p) => p.modulo_id));
      const nuevosSet = new Set(nuevosModulos);

      const aAgregar = nuevosModulos.filter((mId) => !existentesSet.has(mId));
      const aQuitar = [...existentesSet].filter((mId) => !nuevosSet.has(mId));

      if (aAgregar.length > 0) {
        const { error: insErr } = await supabase
          .from('rol_permisos')
          .insert(aAgregar.map((mId) => ({ rol_id: id, modulo_id: mId })));
        if (insErr) throw new AppError(insErr.message, 400);
      }

      if (aQuitar.length > 0) {
        const { error: delErr } = await supabase
          .from('rol_permisos')
          .delete()
          .eq('rol_id', id)
          .in('modulo_id', aQuitar);
        if (delErr) throw new AppError(delErr.message, 400);
      }

      return res.json({ ok: true, mensaje: 'Permisos actualizados correctamente' });
    })
  );

  return router;
}
