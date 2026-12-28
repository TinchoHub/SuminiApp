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
      const actorEsAdmin = req.user?.rol?.toUpperCase() === 'ADMIN';

      if (rol.toUpperCase() === 'ADMIN' && !actorEsAdmin) {
        throw new AppError('Solo un administrador puede crear usuarios con rol ADMIN.', 403);
      }

      // Nunca enviar el rol en user_metadata: el rol se asigna explícitamente en public.perfiles con service_role
      const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { nombre }
      });

      if (authError) {
        throw new AppError(authError.message || 'Error al crear la cuenta en Auth.', 400);
      }

      const { data: updatedPerfil, error: updateErr } = await supabase
        .from('perfiles')
        .update({ nombre, rol })
        .eq('id', authUser.user.id)
        .select('*')
        .maybeSingle();

      if (updateErr) {
        throw new AppError(updateErr.message || 'Error al asignar el rol del nuevo usuario.', 500);
      }

      let perfil = updatedPerfil;
      if (!perfil) {
        const { data: insertedPerfil, error: insertErr } = await supabase
          .from('perfiles')
          .insert([{ id: authUser.user.id, nombre, rol }])
          .select('*')
          .single();

        if (insertErr) {
          throw new AppError(insertErr.message || 'Error al crear el perfil del nuevo usuario.', 500);
        }
        perfil = insertedPerfil;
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

      const { data: actual } = await supabase
        .from('perfiles')
        .select('id, rol')
        .eq('id', id)
        .maybeSingle();

      if (!actual) {
        throw new AppError('Usuario no encontrado.', 404);
      }

      const actorEsAdmin = req.user?.rol?.toUpperCase() === 'ADMIN';
      const objetivoEsAdmin = actual.rol?.toUpperCase() === 'ADMIN';
      const nuevoRolEsAdmin = rol.toUpperCase() === 'ADMIN';
      const cambiaRol = rol.toUpperCase() !== String(actual.rol || '').toUpperCase();

      // 1. Nadie puede cambiar su propio rol
      if (req.user?.id === id && cambiaRol) {
        throw new AppError('No podés cambiar tu propio rol.', 403);
      }

      // 2. Un usuario no-ADMIN no puede editar a un ADMIN
      if (objetivoEsAdmin && !actorEsAdmin) {
        throw new AppError(
          'Solo un administrador puede modificar la cuenta de un administrador.',
          403
        );
      }

      // 3. Nadie puede asignar ADMIN salvo un ADMIN
      if (nuevoRolEsAdmin && !actorEsAdmin) {
        throw new AppError('Solo un administrador puede asignar el rol ADMIN.', 403);
      }

      // 4. Evitar degradar al último ADMIN del sistema
      if (objetivoEsAdmin && !nuevoRolEsAdmin) {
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

      const actorEsAdmin = req.user?.rol?.toUpperCase() === 'ADMIN';
      if (target?.rol?.toUpperCase() === 'ADMIN' && !actorEsAdmin) {
        throw new AppError('Solo un administrador puede eliminar a un administrador.', 403);
      }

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
