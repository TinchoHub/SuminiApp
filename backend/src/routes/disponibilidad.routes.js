import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { disponibilidadUpdateSchema, isoDateSchema } from '../utils/validators.js';

export function createDisponibilidadRouter({ supabase, autenticarUsuario, verificarPermiso }) {
  const router = Router();

  router.get(
    '/configuracion-disponibilidad',
    autenticarUsuario,
    verificarPermiso('CONFIGURACION_CUPOS'),
    asyncHandler(async (_req, res) => {
      const { data, error } = await supabase
        .from('configuracion_disponibilidad')
        .select('*')
        .order('dia_semana', { ascending: true });

      if (error) throw new AppError(error.message, 500);
      return res.json({ ok: true, data: data || [] });
    })
  );

  router.put(
    '/configuracion-disponibilidad',
    autenticarUsuario,
    verificarPermiso('CONFIGURACION_CUPOS'),
    asyncHandler(async (req, res) => {
      const { configuracion } = disponibilidadUpdateSchema.parse(req.body || {});

      for (const dia of configuracion) {
        if (dia.activo && dia.hora_inicio >= dia.hora_fin) {
          throw new AppError(
            `En ${dia.nombre_dia}, la hora de inicio debe ser menor a la hora de fin.`,
            400
          );
        }
      }

      const { data, error } = await supabase
        .from('configuracion_disponibilidad')
        .upsert(configuracion, { onConflict: 'nombre_dia' })
        .select();

      if (error) throw new AppError(error.message, 400);
      return res.json({ ok: true, data });
    })
  );

  // GET: Turnos del calendario (soporta filtrado por rango ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD)
  router.get(
    '/turnos/calendario',
    autenticarUsuario,
    verificarPermiso('ORDENES_VER'),
    asyncHandler(async (req, res) => {
      const { desde, hasta } = req.query;

      let query = supabase
        .from('turnos')
        .select(`
          *,
          ordenes_compra (
            id,
            numero_oc,
            estado,
            proveedores (id, nombre)
          )
        `)
        .order('fecha_turno', { ascending: true })
        .order('hora_inicio', { ascending: true });

      if (desde) {
        const parsedDesde = isoDateSchema.parse(String(desde));
        query = query.gte('fecha_turno', parsedDesde);
      }

      if (hasta) {
        const parsedHasta = isoDateSchema.parse(String(hasta));
        query = query.lte('fecha_turno', parsedHasta);
      }

      const { data, error } = await query;
      if (error) throw new AppError(error.message, 500);

      // Excluir turnos pertenecientes a OCs anuladas
      const turnosActivos = (data || []).filter(
        (t) => t.estado !== 'CANCELADO' && t.ordenes_compra?.estado !== 'ANULADA'
      );

      return res.json({ ok: true, data: turnosActivos });
    })
  );

  return router;
}
