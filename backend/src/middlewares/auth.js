export function createAuthMiddlewares(supabase) {
  const tienePermisoUsuario = async (user, moduloId) => {
    const userRol = user?.rol;
    if (!userRol) return false;
    if (userRol.toUpperCase() === 'ADMIN') return true;

    const { data, error } = await supabase
      .from('rol_permisos')
      .select('modulo_id')
      .eq('rol_id', userRol)
      .eq('modulo_id', moduloId)
      .maybeSingle();

    return !error && Boolean(data);
  };

  // 1. Extraer y verificar usuario autenticado exclusivamente mediante Bearer JWT de Supabase
  const autenticarUsuario = async (req, res, next) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
          ok: false,
          error: 'No se proporcionó token de autenticación válido.'
        });
      }

      const token = authHeader.slice(7).trim();
      if (!token) {
        return res.status(401).json({
          ok: false,
          error: 'Token de autenticación vacío.'
        });
      }

      const { data: authData, error } = await supabase.auth.getUser(token);
      const user = authData?.user;

      if (error || !user) {
        return res.status(401).json({ ok: false, error: 'Token inválido o expirado.' });
      }

      const { data: perfil, error: perfilError } = await supabase
        .from('perfiles')
        .select('nombre, rol')
        .eq('id', user.id)
        .maybeSingle();

      if (perfilError || !perfil?.rol) {
        return res.status(403).json({
          ok: false,
          error: 'El usuario autenticado no posee un perfil o rol asignado.'
        });
      }

      req.user = {
        id: user.id,
        email: user.email,
        nombre: perfil.nombre || user.email,
        rol: perfil.rol
      };

      return next();
    } catch (err) {
      console.error('Error en autenticarUsuario:', err);
      return res.status(500).json({ ok: false, error: 'Error al verificar autenticación.' });
    }
  };

  // 2. Verificar permiso dinámico por módulo en rol_permisos
  const verificarPermiso = (moduloId) => {
    return async (req, res, next) => {
      try {
        const userRol = req.user?.rol;
        if (!userRol) {
          return res.status(403).json({ ok: false, error: 'Rol no especificado.' });
        }

        const permitido = await tienePermisoUsuario(req.user, moduloId);
        if (!permitido) {
          return res.status(403).json({
            ok: false,
            error: `Acceso denegado. El rol '${userRol}' no tiene el permiso '${moduloId}'.`
          });
        }

        return next();
      } catch (err) {
        console.error('Error en verificarPermiso:', err);
        return res.status(500).json({ ok: false, error: 'Error interno al verificar permisos.' });
      }
    };
  };

  return { autenticarUsuario, verificarPermiso, tienePermisoUsuario };
}
