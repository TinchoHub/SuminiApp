import crypto from 'crypto';
import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { agendarTurnoSchema, isoDateSchema } from '../utils/validators.js';
import {
  getTodayLocalISO,
  getDayOfWeekFromISODate,
  generateHourlySlots,
  normalizeHourHHMM,
  addOneHour
} from '../utils/dates.js';
import { ESTADOS_OC, normalizarEstadoOC, esEstadoCerrado } from '../constants/estados.js';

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

      const { data: configDia, error: cfgErr } = await supabase
        .from('configuracion_disponibilidad')
        .select('*')
        .eq('dia_semana', numDiaSemana)
        .maybeSingle();

      if (cfgErr) throw new AppError(cfgErr.message, 500);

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

      let reservasQuery = supabase
        .from('ordenes_compra')
        .select('id, hora_turno, estado')
        .eq('fecha_turno', fecha);

      if (excludeOcId) {
        reservasQuery = reservasQuery.neq('id', excludeOcId);
      }

      const { data: reservas, error: resErr } = await reservasQuery;
      if (resErr) throw new AppError(resErr.message, 500);

      const reservasActivas = (reservas || []).filter(
        (r) => normalizarEstadoOC(r.estado) !== ESTADOS_OC.ANULADA
      );

      const conteoPorHora = new Map();
      for (const r of reservasActivas) {
        const h = normalizeHourHHMM(r.hora_turno);
        if (h) conteoPorHora.set(h, (conteoPorHora.get(h) || 0) + 1);
      }

      const cuposPorHora = Number(configDia.cupos_por_hora || 1);
      const capacidadMaxima = Number(configDia.capacidad_maxima || 0);
      const ocupadosDia = reservasActivas.length;
      const cupoDiarioCompleto = capacidadMaxima > 0 && ocupadosDia >= capacidadMaxima;

      const slots = generateHourlySlots(configDia.hora_inicio, configDia.hora_fin).map((hora) => {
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

  // 4. Agendar turno (requiere token_acceso válido + validaciones completas)
  router.post(
    '/portal/agendar-turno',
    asyncHandler(async (req, res) => {
      const parsed = agendarTurnoSchema.parse(req.body || {});
      const targetOcId = parsed.orden_compra_id || parsed.oc_id;
      const targetHora = normalizeHourHHMM(parsed.hora_inicio || parsed.hora_turno);

      if (!targetHora) {
        throw new AppError('El formato del horario seleccionado es inválido.', 400);
      }

      // 1. Verificar existencia de la OC y autenticidad del token_acceso
      const { data: ocExistente, error: errBuscar } = await supabase
        .from('ordenes_compra')
        .select('id, estado, token_acceso, fecha_limite_entrega')
        .eq('id', targetOcId)
        .maybeSingle();

      if (errBuscar) throw new AppError(errBuscar.message, 500);
      if (!ocExistente || !tokensCoinciden(ocExistente.token_acceso, parsed.token_acceso)) {
        throw new AppError('Token de acceso inválido para esta Orden de Compra.', 403);
      }

      if (esEstadoCerrado(ocExistente.estado)) {
        throw new AppError(
          'No se puede agendar un turno para una Orden de Compra entregada o anulada.',
          409
        );
      }

      // 2. Validar fecha >= hoy local (zona horaria configurada) y <= fecha límite de entrega
      const hoyStr = getTodayLocalISO();
      if (parsed.fecha_turno < hoyStr) {
        throw new AppError('No se pueden agendar turnos en fechas pasadas.', 400);
      }

      if (ocExistente.fecha_limite_entrega && parsed.fecha_turno > ocExistente.fecha_limite_entrega) {
        throw new AppError(
          `La fecha seleccionada supera la fecha límite de entrega (${ocExistente.fecha_limite_entrega}).`,
          400
        );
      }

      // 3. Validar día habilitado y franja horaria permitida
      const numDiaSemana = getDayOfWeekFromISODate(parsed.fecha_turno);
      if (numDiaSemana === null) {
        throw new AppError('La fecha seleccionada no es válida.', 400);
      }

      const { data: configDia } = await supabase
        .from('configuracion_disponibilidad')
        .select('*')
        .eq('dia_semana', numDiaSemana)
        .maybeSingle();

      if (configDia && configDia.activo === false) {
        throw new AppError('El día seleccionado no está habilitado para recepciones.', 400);
      }

      if (configDia?.hora_inicio && configDia?.hora_fin) {
        const slotsPermitidos = generateHourlySlots(configDia.hora_inicio, configDia.hora_fin);
        if (!slotsPermitidos.includes(targetHora)) {
          throw new AppError(
            `El horario ${targetHora} hs está fuera de la franja habilitada (${configDia.hora_inicio.slice(0, 5)} a ${configDia.hora_fin.slice(0, 5)}).`,
            400
          );
        }
      }

      // 4. Validar cupo horario y capacidad diaria (excluyendo OCs anuladas y la propia OC)
      const { data: reservasDia } = await supabase
        .from('ordenes_compra')
        .select('id, hora_turno, estado')
        .eq('fecha_turno', parsed.fecha_turno)
        .neq('id', targetOcId);

      const activas = (reservasDia || []).filter(
        (r) => normalizarEstadoOC(r.estado) !== ESTADOS_OC.ANULADA
      );

      const cuposPorHora = Number(configDia?.cupos_por_hora || 1);
      if (cuposPorHora > 0) {
        const turnosEnEsaHora = activas.filter(
          (r) => normalizeHourHHMM(r.hora_turno) === targetHora
        ).length;

        if (turnosEnEsaHora >= cuposPorHora) {
          throw new AppError(
            `El horario de las ${targetHora} hs ya se encuentra completo para el día ${parsed.fecha_turno}. Por favor seleccioná otra hora.`,
            409
          );
        }
      }

      if (configDia?.capacidad_maxima && configDia.capacidad_maxima > 0) {
        if (activas.length >= configDia.capacidad_maxima) {
          throw new AppError(
            `Se alcanzó el cupo máximo total de recepciones (${configDia.capacidad_maxima}) para la fecha ${parsed.fecha_turno}.`,
            409
          );
        }
      }

      // 5. Actualizar cabecera de la OC
      const patenteNorm = parsed.patente_vehiculo.toUpperCase().trim();
      const choferNorm = parsed.datos_chofer ? parsed.datos_chofer.trim() : null;

      const updateDataOC = {
        fecha_turno: parsed.fecha_turno,
        hora_turno: targetHora,
        estado: ESTADOS_OC.TURNO_SOLICITADO,
        patente_vehiculo: patenteNorm,
        datos_chofer: choferNorm
      };

      const { data: ocActualizada, error: errOC } = await supabase
        .from('ordenes_compra')
        .update(updateDataOC)
        .eq('id', targetOcId)
        .select()
        .single();

      if (errOC) throw new AppError(errOC.message, 400);

      // 6. Actualizar o insertar registro en tabla turnos (sin dejar hueco si falla)
      const horaFinStr = addOneHour(targetHora) || targetHora;
      const { data: turnoPrevio } = await supabase
        .from('turnos')
        .select('id')
        .eq('orden_compra_id', targetOcId)
        .maybeSingle();

      const datosTurno = {
        orden_compra_id: targetOcId,
        fecha_turno: parsed.fecha_turno,
        hora_inicio: targetHora,
        hora_fin: horaFinStr,
        patente_vehiculo: patenteNorm,
        datos_chofer: choferNorm,
        estado: 'SOLICITADO'
      };

      if (turnoPrevio?.id) {
        const { error: errUpdTurno } = await supabase
          .from('turnos')
          .update(datosTurno)
          .eq('id', turnoPrevio.id);
        if (errUpdTurno) throw new AppError(errUpdTurno.message, 500);
      } else {
        const { error: errInsTurno } = await supabase.from('turnos').insert([datosTurno]);
        if (errInsTurno) throw new AppError(errInsTurno.message, 500);
      }

      return res.json({
        ok: true,
        mensaje: 'Turno agendado con éxito.',
        data: ocActualizada
      });
    })
  );

  return router;
}
