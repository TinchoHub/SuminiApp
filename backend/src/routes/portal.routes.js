import crypto from 'crypto';
import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { agendarTurnoSchema, isoDateSchema } from '../utils/validators.js';
import {
  getTodayLocalISO,
  getDayOfWeekFromISODate,
  generateHourlySlots,
  normalizeHourHHMM
} from '../utils/dates.js';
import { ESTADOS_OC, normalizarEstadoOC } from '../constants/estados.js';

function tokensCoinciden(tokenA, tokenB) {
  if (!tokenA || !tokenB) return false;
  const bufA = Buffer.from(String(tokenA));
  const bufB = Buffer.from(String(tokenB));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createPortalRouter({ supabase }) {
  const router = Router();

  // 1. Validar Token y obtener detalle de la Orden de Compra
  router.get(
    '/portal/validar-token/:token',
    asyncHandler(async (req, res) => {
      const { token } = req.params;
      const ocIdQuery = req.query.oc || req.query.oc_id;

      if (!token || token === 'null' || token === 'undefined') {
        throw new AppError('Enlace incompleto o token no válido.', 400);
      }

      let query = supabase.from('ordenes_compra').select('*').eq('token_acceso', token);
      if (ocIdQuery) {
        query = query.eq('id', String(ocIdQuery));
      }

      const { data: ocData, error: ocError } = await query.maybeSingle();
      if (ocError) throw new AppError(`Error DB: ${ocError.message}`, 500);

      if (!ocData) {
        throw new AppError('El enlace ha expirado o no es válido.', 404);
      }

      const estadoNorm = normalizarEstadoOC(ocData.estado);
      if (estadoNorm === ESTADOS_OC.ANULADA) {
        throw new AppError('Esta Orden de Compra fue anulada y ya no admite turnos.', 410);
      }
      if (estadoNorm === ESTADOS_OC.ENTREGADO_TOTAL) {
        throw new AppError('Esta Orden de Compra ya fue entregada en su totalidad.', 410);
      }

      let nombreProveedor = 'Proveedor';
      if (ocData.proveedor_id) {
        const { data: prov } = await supabase
          .from('proveedores')
          .select('nombre, razon_social')
          .eq('id', ocData.proveedor_id)
          .maybeSingle();
        if (prov) {
          nombreProveedor = prov.nombre || prov.razon_social || 'Proveedor';
        }
      }

      const { data: itemsData } = await supabase
        .from('orden_compra_items')
        .select('*, productos(*)')
        .eq('orden_compra_id', ocData.id);

      const { data: turnoActual } = await supabase
        .from('turnos')
        .select('id, fecha_turno, hora_inicio, hora_fin, patente_vehiculo, datos_chofer, estado')
        .eq('orden_compra_id', ocData.id)
        .maybeSingle();

      return res.json({
        ok: true,
        proveedor: { nombre: nombreProveedor },
        oc: {
          id: ocData.id,
          numero_oc: ocData.numero_oc || ocData.id.slice(0, 8).toUpperCase(),
          estado: estadoNorm,
          fecha_limite_entrega: ocData.fecha_limite_entrega || null,
          observaciones: ocData.observaciones || '',
          orden_compra_items: itemsData || [],
          turno_actual: turnoActual || null
        }
      });
    })
  );

  // 2. Configuración pública de disponibilidad (días activos y rangos horarios)
  router.get(
    '/public/configuracion-disponibilidad',
    asyncHandler(async (_req, res) => {
      const { data, error } = await supabase
        .from('configuracion_disponibilidad')
        .select('*')
        .eq('activo', true)
        .order('dia_semana', { ascending: true });

      if (error) throw new AppError(error.message, 500);
      return res.json({ ok: true, data: data || [] });
    })
  );

  // 3. Disponibilidad horaria en tiempo real para una fecha YYYY-MM-DD
  router.get(
    '/public/disponibilidad-horaria',
    asyncHandler(async (req, res) => {
      const fecha = isoDateSchema.parse(String(req.query.fecha || ''));
      const excludeOcId = req.query.oc_id ? String(req.query.oc_id) : null;

      const numDiaSemana = getDayOfWeekFromISODate(fecha);
      if (numDiaSemana === null) {
        throw new AppError('La fecha proporcionada no es válida.', 400);
      }

      // 1) Consultar primero si existe excepción puntual para la fecha (prevalece sobre la regla semanal)
      //    No exponemos el campo motivo al proveedor: solo disponibilidad.
      const { data: excepcionDia, error: excErr } = await supabase
        .from('configuracion_excepciones')
        .select('tipo, hora_inicio, hora_fin, cupos_por_hora')
        .eq('fecha', fecha)
        .maybeSingle();

      if (excErr) throw new AppError(excErr.message, 500);

      if (excepcionDia?.tipo === 'CERRADO') {
        return res.json({
          ok: true,
          data: {
            fecha,
            dia_activo: false,
            cupo_diario_completo: false,
            slots: []
          }
        });
      }

      const { data: configDia, error: cfgErr } = await supabase
        .from('configuracion_disponibilidad')
        .select('*')
        .eq('dia_semana', numDiaSemana)
        .maybeSingle();

      if (cfgErr) throw new AppError(cfgErr.message, 500);

      let horaInicioEfectiva;
      let horaFinEfectiva;
      let cuposPorHora;

      if (excepcionDia?.tipo === 'HORARIO_ESPECIAL') {
        horaInicioEfectiva = excepcionDia.hora_inicio;
        horaFinEfectiva = excepcionDia.hora_fin;
        cuposPorHora = Number(excepcionDia.cupos_por_hora || configDia?.cupos_por_hora || 1);
      } else {
        if (!configDia || configDia.activo === false) {
          return res.json({
            ok: true,
            data: {
              fecha,
              dia_activo: false,
              cupo_diario_completo: false,
              slots: []
            }
          });
        }
        horaInicioEfectiva = configDia.hora_inicio;
        horaFinEfectiva = configDia.hora_fin;
        cuposPorHora =
          excepcionDia?.tipo === 'CUPOS_ESPECIALES'
            ? Number(excepcionDia.cupos_por_hora)
            : Number(configDia.cupos_por_hora || 1);
      }

      let turnosQuery = supabase
        .from('turnos')
        .select('orden_compra_id, hora_inicio, estado, ordenes_compra(estado)')
        .eq('fecha_turno', fecha);

      if (excludeOcId) {
        turnosQuery = turnosQuery.neq('orden_compra_id', excludeOcId);
      }

      const { data: turnosDia, error: resErr } = await turnosQuery;
      if (resErr) throw new AppError(resErr.message, 500);

      const reservasActivas = (turnosDia || []).filter((t) => {
        if (String(t.estado || '').toUpperCase() === 'CANCELADO') return false;
        const estadoOc = Array.isArray(t.ordenes_compra)
          ? t.ordenes_compra[0]?.estado
          : t.ordenes_compra?.estado;
        return normalizarEstadoOC(estadoOc) !== ESTADOS_OC.ANULADA;
      });

      const conteoPorHora = new Map();
      for (const r of reservasActivas) {
        const h = normalizeHourHHMM(r.hora_inicio);
        if (h) conteoPorHora.set(h, (conteoPorHora.get(h) || 0) + 1);
      }

      const capacidadMaxima = Number(configDia?.capacidad_maxima || 0);
      const ocupadosDia = reservasActivas.length;
      const cupoDiarioCompleto = capacidadMaxima > 0 && ocupadosDia >= capacidadMaxima;

      const slots = generateHourlySlots(horaInicioEfectiva, horaFinEfectiva).map((hora) => {
        const ocupados = conteoPorHora.get(hora) || 0;
        const disponibles = cupoDiarioCompleto ? 0 : Math.max(0, cuposPorHora - ocupados);
        return {
          hora,
          cupos_totales: cuposPorHora,
          ocupados,
          disponibles,
          habilitado: disponibles > 0
        };
      });

      return res.json({
        ok: true,
        data: {
          fecha,
          dia_activo: true,
          capacidad_maxima: capacidadMaxima,
          ocupados_dia: ocupadosDia,
          cupo_diario_completo: cupoDiarioCompleto,
          slots
        }
      });
    })
  );

  // 4. Agendar turno (requiere token_acceso válido + transacción atómica en Postgres)
  router.post(
    '/portal/agendar-turno',
    asyncHandler(async (req, res) => {
      const parsed = agendarTurnoSchema.parse(req.body || {});
      const targetOcId = parsed.orden_compra_id || parsed.oc_id;
      const targetHora = normalizeHourHHMM(parsed.hora_inicio || parsed.hora_turno);

      if (!targetHora) {
        throw new AppError('El formato del horario seleccionado es inválido.', 400);
      }

      // 1. Verificar existencia de la OC y autenticidad del token_acceso (comparación en tiempo constante)
      const { data: ocExistente, error: errBuscar } = await supabase
        .from('ordenes_compra')
        .select('id, token_acceso')
        .eq('id', targetOcId)
        .maybeSingle();

      if (errBuscar) throw new AppError(errBuscar.message, 500);
      if (!ocExistente || !tokensCoinciden(ocExistente.token_acceso, parsed.token_acceso)) {
        throw new AppError('Token de acceso inválido para esta Orden de Compra.', 403);
      }

      if (typeof supabase.rpc !== 'function') {
        throw new AppError(
          'La función atómica de turnos (agendar_turno_oc) no está disponible. Ejecutá la migración 004_turnos_atomico.sql.',
          503
        );
      }

      const patenteNorm = parsed.patente_vehiculo.toUpperCase().trim();
      const choferNorm = parsed.datos_chofer ? parsed.datos_chofer.trim() : null;

      // 2. Validar cupos y persistir el turno en una única transacción atómica en Postgres
      const { data: rpcData, error: rpcError } = await supabase.rpc('agendar_turno_oc', {
        p_orden_compra_id: targetOcId,
        p_fecha_turno: parsed.fecha_turno,
        p_hora_inicio: targetHora,
        p_patente_vehiculo: patenteNorm,
        p_datos_chofer: choferNorm,
        p_hoy_local: getTodayLocalISO()
      });

      if (rpcError) {
        const msg = rpcError.message || 'Error al agendar el turno.';
        const code = rpcError.code;

        if (code === 'PGRST202' || /could not find the function/i.test(msg)) {
          throw new AppError(
            'La función atómica de turnos (agendar_turno_oc) no está instalada en la base de datos. Ejecutá la migración 004_turnos_atomico.sql.',
            503
          );
        }
        if (code === 'P0002') {
          throw new AppError(msg, 404);
        }
        if (code === 'P0001') {
          throw new AppError(msg, 409);
        }
        if (code === '22023' || code === '22P02' || code === '22007') {
          throw new AppError(msg, 400);
        }
        throw new AppError(msg, 500);
      }

      return res.json({
        ok: true,
        mensaje: 'Turno agendado con éxito.',
        data: {
          id: targetOcId,
          estado: rpcData?.estado || ESTADOS_OC.TURNO_SOLICITADO,
          turno: rpcData?.turno || null
        }
      });
    })
  );

  return router;
}
