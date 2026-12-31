import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { fetchAllByRange } from '../utils/supabaseRange.js';
import {
  disponibilidadUpdateSchema,
  isoDateSchema,
  uuidSchema,
  excepcionCreateSchema,
  excepcionUpdateSchema
} from '../utils/validators.js';
import { getTodayLocalISO, normalizeHourHHMM } from '../utils/dates.js';

const MAX_EXCEPCION_RANGE_DAYS = 60;

function expandDateRangeISO(desdeISO, hastaISO) {
  const [y1, m1, d1] = desdeISO.split('-').map(Number);
  const [y2, m2, d2] = hastaISO.split('-').map(Number);
  const start = new Date(Date.UTC(y1, m1 - 1, d1));
  const end = new Date(Date.UTC(y2, m2 - 1, d2));

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    throw new AppError('El rango de fechas indicado es inválido.', 400);
  }

  const diffDays = Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (diffDays > MAX_EXCEPCION_RANGE_DAYS) {
    throw new AppError(
      `El rango máximo permitido por operación es de ${MAX_EXCEPCION_RANGE_DAYS} días.`,
      400
    );
  }

  const dates = [];
  for (let i = 0; i < diffDays; i += 1) {
    const cur = new Date(start.getTime() + i * 24 * 60 * 60 * 1000);
    dates.push(cur.toISOString().slice(0, 10));
  }
  return dates;
}

function mapExcepcionRpcError(rpcError, { fecha } = {}) {
  const msg = rpcError?.message || 'Error al guardar la excepción de disponibilidad.';
  const code = rpcError?.code;

  if (code === 'PGRST202' || /could not find the function/i.test(msg)) {
    return new AppError(
      'La función de excepciones (guardar_excepcion_disponibilidad) no está instalada. Ejecutá la migración 005_excepciones_disponibilidad.sql.',
      503
    );
  }
  if (code === 'P0002') {
    return new AppError(msg, 404);
  }
  if (code === '23505') {
    return new AppError(
      fecha
        ? `Ya existe una excepción configurada para el ${fecha}.`
        : 'Ya existe una excepción configurada para esa fecha.',
      409
    );
  }
  if (code === 'P0001') {
    return new AppError(msg, 409);
  }
  if (code === '22023' || code === '22P02' || code === '22007' || code === '23514') {
    return new AppError(msg, 400);
  }
  return new AppError(msg, 500);
}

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

  // ============================================================================
  // EXCEPCIONES POR FECHA PUNTUAL (protegidas con CONFIGURACION_CUPOS)
  // ============================================================================

  // GET: Listar excepciones (soporta filtrado por rango ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD)
  router.get(
    '/configuracion-excepciones',
    autenticarUsuario,
    verificarPermiso('CONFIGURACION_CUPOS'),
    asyncHandler(async (req, res) => {
      const { desde, hasta } = req.query;

      let query = supabase
        .from('configuracion_excepciones')
        .select('*')
        .order('fecha', { ascending: true });

      if (desde) {
        const parsedDesde = isoDateSchema.parse(String(desde));
        query = query.gte('fecha', parsedDesde);
      }

      if (hasta) {
        const parsedHasta = isoDateSchema.parse(String(hasta));
        query = query.lte('fecha', parsedHasta);
      }

      const { data, error } = await query;
      if (error) throw new AppError(error.message, 500);
      return res.json({ ok: true, data: data || [] });
    })
  );

  // POST: Crear excepción para una fecha puntual o un rango de fechas (fecha_desde..fecha_hasta)
  router.post(
    '/configuracion-excepciones',
    autenticarUsuario,
    verificarPermiso('CONFIGURACION_CUPOS'),
    asyncHandler(async (req, res) => {
      const parsed = excepcionCreateSchema.parse(req.body || {});
      const hoyLocal = getTodayLocalISO();
      const nowISO = new Date().toISOString();

      const fechasObjetivo = parsed.fecha
        ? [parsed.fecha]
        : expandDateRangeISO(parsed.fecha_desde, parsed.fecha_hasta);

      if (fechasObjetivo[0] < hoyLocal) {
        throw new AppError('No se pueden crear excepciones en fechas pasadas.', 400);
      }

      if (typeof supabase.rpc !== 'function') {
        throw new AppError(
          'La función de excepciones (guardar_excepcion_disponibilidad) no está disponible. Ejecutá la migración 005_excepciones_disponibilidad.sql.',
          503
        );
      }

      if (!parsed.sobrescribir) {
        const fechaMin = fechasObjetivo[0];
        const fechaMax = fechasObjetivo[fechasObjetivo.length - 1];
        const { data: existentes, error: errExistentes } = await supabase
          .from('configuracion_excepciones')
          .select('id, fecha, tipo, hora_inicio, hora_fin, cupos_por_hora, motivo')
          .gte('fecha', fechaMin)
          .lte('fecha', fechaMax)
          .order('fecha', { ascending: true });

        if (errExistentes) {
          throw new AppError(errExistentes.message, 500);
        }

        if (Array.isArray(existentes) && existentes.length > 0) {
          const fechasExistentes = existentes.map((e) => e.fecha);
          return res.status(409).json({
            ok: false,
            code: 'EXCEPCION_EXISTENTE',
            requiere_confirmacion: true,
            error:
              fechasExistentes.length === 1
                ? `Ya existe una excepción configurada para el ${fechasExistentes[0]}. Confirmá si deseás sobrescribirla.`
                : `Ya existen ${fechasExistentes.length} excepciones configuradas en el rango seleccionado (${fechasExistentes.join(', ')}). Confirmá si deseás sobrescribirlas.`,
            fechas_existentes: fechasExistentes,
            excepciones_existentes: existentes
          });
        }
      }

      const horaInicioNorm =
        parsed.tipo === 'HORARIO_ESPECIAL' ? normalizeHourHHMM(parsed.hora_inicio) : null;
      const horaFinNorm =
        parsed.tipo === 'HORARIO_ESPECIAL' ? normalizeHourHHMM(parsed.hora_fin) : null;
      const cuposNorm =
        parsed.tipo === 'CERRADO'
          ? null
          : parsed.cupos_por_hora !== undefined && parsed.cupos_por_hora !== null
            ? Number(parsed.cupos_por_hora)
            : null;
      const motivoNorm = parsed.motivo ? parsed.motivo.trim() : null;

      const excepcionesGuardadas = [];
      const turnosAfectados = [];
      const excedentesPorHora = [];

      for (const fechaItem of fechasObjetivo) {
        const { data: rpcData, error: rpcError } = await supabase.rpc(
          'guardar_excepcion_disponibilidad',
          {
            p_fecha: fechaItem,
            p_tipo: parsed.tipo,
            p_hora_inicio: horaInicioNorm,
            p_hora_fin: horaFinNorm,
            p_cupos_por_hora: cuposNorm,
            p_motivo: motivoNorm,
            p_creado_por: req.user?.id || null,
            p_excepcion_id: null,
            p_hoy_local: hoyLocal,
            p_updated_at: nowISO
          }
        );

        if (rpcError) {
          throw mapExcepcionRpcError(rpcError, { fecha: fechaItem });
        }

        if (rpcData?.excepcion) excepcionesGuardadas.push(rpcData.excepcion);
        if (Array.isArray(rpcData?.turnos_afectados)) {
          turnosAfectados.push(...rpcData.turnos_afectados);
        }
        if (Array.isArray(rpcData?.excedentes_por_hora)) {
          excedentesPorHora.push(
            ...rpcData.excedentes_por_hora.map((ex) => ({ fecha: fechaItem, ...ex }))
          );
        }
      }

      return res.status(201).json({
        ok: true,
        data: excepcionesGuardadas.length === 1 ? excepcionesGuardadas[0] : excepcionesGuardadas,
        excepciones: excepcionesGuardadas,
        turnos_afectados: turnosAfectados,
        excedentes_por_hora: excedentesPorHora
      });
    })
  );

  // PUT: Modificar excepción existente (toma advisory lock por fecha y actualiza updated_at)
  router.put(
    '/configuracion-excepciones/:id',
    autenticarUsuario,
    verificarPermiso('CONFIGURACION_CUPOS'),
    asyncHandler(async (req, res) => {
      const id = uuidSchema.parse(req.params.id);
      const parsed = excepcionUpdateSchema.parse(req.body || {});
      const hoyLocal = getTodayLocalISO();
      const nowISO = new Date().toISOString();

      if (parsed.fecha < hoyLocal) {
        throw new AppError('No se pueden modificar excepciones en fechas pasadas.', 400);
      }

      if (typeof supabase.rpc !== 'function') {
        throw new AppError(
          'La función de excepciones (guardar_excepcion_disponibilidad) no está disponible. Ejecutá la migración 005_excepciones_disponibilidad.sql.',
          503
        );
      }

      const horaInicioNorm =
        parsed.tipo === 'HORARIO_ESPECIAL' ? normalizeHourHHMM(parsed.hora_inicio) : null;
      const horaFinNorm =
        parsed.tipo === 'HORARIO_ESPECIAL' ? normalizeHourHHMM(parsed.hora_fin) : null;
      const cuposNorm =
        parsed.tipo === 'CERRADO'
          ? null
          : parsed.cupos_por_hora !== undefined && parsed.cupos_por_hora !== null
            ? Number(parsed.cupos_por_hora)
            : null;
      const motivoNorm = parsed.motivo ? parsed.motivo.trim() : null;

      const { data: rpcData, error: rpcError } = await supabase.rpc(
        'guardar_excepcion_disponibilidad',
        {
          p_fecha: parsed.fecha,
          p_tipo: parsed.tipo,
          p_hora_inicio: horaInicioNorm,
          p_hora_fin: horaFinNorm,
          p_cupos_por_hora: cuposNorm,
          p_motivo: motivoNorm,
          p_creado_por: req.user?.id || null,
          p_excepcion_id: id,
          p_hoy_local: hoyLocal,
          p_updated_at: nowISO
        }
      );

      if (rpcError) {
        throw mapExcepcionRpcError(rpcError, { fecha: parsed.fecha });
      }

      return res.json({
        ok: true,
        data: rpcData?.excepcion || null,
        turnos_afectados: rpcData?.turnos_afectados || [],
        excedentes_por_hora: (rpcData?.excedentes_por_hora || []).map((ex) => ({
          fecha: parsed.fecha,
          ...ex
        }))
      });
    })
  );

  // DELETE: Eliminar excepción futura/vigente
  router.delete(
    '/configuracion-excepciones/:id',
    autenticarUsuario,
    verificarPermiso('CONFIGURACION_CUPOS'),
    asyncHandler(async (req, res) => {
      const id = uuidSchema.parse(req.params.id);
      const hoyLocal = getTodayLocalISO();

      const { data: existente, error: errBuscar } = await supabase
        .from('configuracion_excepciones')
        .select('id, fecha')
        .eq('id', id)
        .maybeSingle();

      if (errBuscar) throw new AppError(errBuscar.message, 500);
      if (!existente) {
        throw new AppError('Excepción no encontrada.', 404);
      }
      if (existente.fecha < hoyLocal) {
        throw new AppError('No se pueden eliminar excepciones de fechas pasadas.', 400);
      }

      const { error: errDel } = await supabase
        .from('configuracion_excepciones')
        .delete()
        .eq('id', id);

      if (errDel) throw new AppError(errDel.message, 500);
      return res.json({ ok: true, id });
    })
  );

  // GET: Turnos del calendario (soporta filtrado por rango ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD)
  router.get(
    '/turnos/calendario',
    autenticarUsuario,
    verificarPermiso('ORDENES_VER'),
    asyncHandler(async (req, res) => {
      const { desde, hasta } = req.query;
      const parsedDesde = desde ? isoDateSchema.parse(String(desde)) : null;
      const parsedHasta = hasta ? isoDateSchema.parse(String(hasta)) : null;

      const buildTurnosQuery = (selectExpr) => {
        let query = supabase
          .from('turnos')
          .select(selectExpr)
          .order('fecha_turno', { ascending: true })
          .order('hora_inicio', { ascending: true })
          .order('id', { ascending: true });

        if (parsedDesde) {
          query = query.gte('fecha_turno', parsedDesde);
        }

        if (parsedHasta) {
          query = query.lte('fecha_turno', parsedHasta);
        }
        return query;
      };

      const MAX_TURNOS_FETCH = 10000;
      const data = await fetchAllByRange({
        buildQuery: () =>
          buildTurnosQuery(`
          *,
          ordenes_compra (
            id,
            numero_oc,
            estado,
            proveedores (id, nombre)
          )
        `),
        buildProbeQuery: () => buildTurnosQuery('id'),
        maxRows: MAX_TURNOS_FETCH,
        errorMessage: 'Error al obtener turnos del calendario.',
        overflowMessage: `El listado de turnos supera el límite máximo soportado (${MAX_TURNOS_FETCH.toLocaleString('es-AR')}). Acotá el rango de fechas para evitar una lista incompleta.`
      });

      // Excluir turnos pertenecientes a OCs anuladas
      const turnosActivos = data.filter(
        (t) => t.estado !== 'CANCELADO' && t.ordenes_compra?.estado !== 'ANULADA'
      );

      // Incluir excepciones del mismo rango para que la vista de Calendario las muestre
      let excQuery = supabase
        .from('configuracion_excepciones')
        .select('id, fecha, tipo, hora_inicio, hora_fin, cupos_por_hora, motivo')
        .order('fecha', { ascending: true });

      if (parsedDesde) {
        excQuery = excQuery.gte('fecha', parsedDesde);
      }
      if (parsedHasta) {
        excQuery = excQuery.lte('fecha', parsedHasta);
      }

      const { data: excepciones } = await excQuery;

      return res.json({
        ok: true,
        data: turnosActivos,
        excepciones: excepciones || []
      });
    })
  );

  return router;
}
