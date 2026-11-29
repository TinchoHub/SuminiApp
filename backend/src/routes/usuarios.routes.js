import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { usuarioCreateSchema, usuarioUpdateSchema } from '../utils/validators.js';

export function createUsuariosRouter({ supabase, autenticarUsuario, verificarPermiso }) {
  const router = Router();

  router.get(
    '/',
    autenticarUsuario,
    verificarPermiso('USUARIOS_ABM'),
    asyncHandler(async (_req, res) => {
      const { data: perfiles, error } = await supabase
        .from('perfiles')
        .select('*')
        .order('nombre', { ascending: true });

      if (error) throw new AppError(error.message, 500);
      return res.json({ ok: true, data: perfiles || [] });
    })
  );

  router.post(
    '/',
    autenticarUsuario,
    verificarPermiso('USUARIOS_ABM'),
    asyncHandler(async (req, res) => {
      const { email, password, nombre, rol } = usuarioCreateSchema.parse(req.body || {});

      const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { nombre, rol }
      });

      if (authError) {
        throw new AppError(authError.message || 'Error al crear la cuenta en Auth.', 400);
      }

      const { data: perfil, error: perfilError } = await supabase
        .from('perfiles')
        .select('*')
        .eq('id', authUser.user.id)
        .single();

      if (perfilError) {
        return res.status(201).json({
          ok: true,
          data: { id: authUser.user.id, email, nombre, rol },
          advertencia: 'El usuario se creó, pero no se pudo confirmar su perfil automáticamente.'
        });
      }

      return res.status(201).json({ ok: true, data: perfil });
    })
  );

  router.put(
    '/:id',
    autenticarUsuario,
    verificarPermiso('USUARIOS_ABM'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { nombre, rol } = usuarioUpdateSchema.parse(req.body || {});

      // Evitar degradar al último ADMIN del sistema
      const { data: actual } = await supabase
        .from('perfiles')
        .select('id, rol')
        .eq('id', id)
        .maybeSingle();

      if (!actual) {
        throw new AppError('Usuario no encontrado.', 404);
      }

      if (actual.rol?.toUpperCase() === 'ADMIN' && rol.toUpperCase() !== 'ADMIN') {
        const { count: totalAdmins } = await supabase
          .from('perfiles')
          .select('id', { count: 'exact', head: true })
          .ilike('rol', 'ADMIN');

        if ((totalAdmins || 0) <= 1) {
          throw new AppError(
            'No podés quitar el rol ADMIN al único administrador del sistema.',
            409
          );
        }
      }

      const { data, error } = await supabase
        .from('perfiles')
        .update({ nombre, rol })
        .eq('id', id)
        .select()
        .single();

      if (error) throw new AppError(error.message, 400);
      return res.json({ ok: true, mensaje: 'Usuario actualizado correctamente', data });
    })
  );

  router.delete(
    '/:id',
    autenticarUsuario,
    verificarPermiso('USUARIOS_ABM'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;

      if (req.user?.id === id) {
        throw new AppError('No podés eliminar tu propia cuenta mientras tenés sesión activa.', 400);
      }

      const { data: target } = await supabase
        .from('perfiles')
        .select('id, rol')
        .eq('id', id)
        .maybeSingle();

      if (target?.rol?.toUpperCase() === 'ADMIN') {
        const { count: totalAdmins } = await supabase
          .from('perfiles')
          .select('id', { count: 'exact', head: true })
          .ilike('rol', 'ADMIN');

        if ((totalAdmins || 0) <= 1) {
          throw new AppError('No podés eliminar al último administrador del sistema.', 409);
        }
      }

      await supabase.from('perfiles').delete().eq('id', id);
      const { error: authError } = await supabase.auth.admin.deleteUser(id);
      if (authError) throw new AppError(authError.message, 500);

      return res.json({ ok: true, mensaje: 'Usuario eliminado correctamente' });
    })
  );

  return router;
}
