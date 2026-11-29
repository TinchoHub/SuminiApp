import crypto from 'crypto';
import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import {
  ocCreateSchema,
  ocUpdateSchema,
  recepcionBodySchema,
  anularOcSchema,
  isoDateSchema
} from '../utils/validators.js';
import { getTodayLocalISO } from '../utils/dates.js';
import { ESTADOS_OC, normalizarEstadoOC, esEstadoCerrado } from '../constants/estados.js';

const OC_SELECT_WITH_RELATIONS = `
  *,
  proveedores (id, nombre, email_contacto, email, telefono),
  orden_compra_items (id, producto_id, cantidad_solicitada, cantidad_recibida, productos (id, sku, descripcion, unidad_medida)),
  turnos (id, fecha_turno, hora_inicio, hora_fin, patente_vehiculo, datos_chofer, estado)
`;

function sanitizarOCParaRol(oc, puedeVerToken) {
  if (!oc) return oc;
  const copia = {
    ...oc,
    estado: normalizarEstadoOC(oc.estado)
  };
  if (!puedeVerToken) {
    delete copia.token_acceso;
  }
  return copia;
}

export function createOrdenesRouter({
  supabase,
  autenticarUsuario,
  verificarPermiso,
  tienePermisoUsuario
}) {
  const router = Router();

  // GET: Listar Órdenes de Compra (soporta ?estado=...&q=...&desde=...&hasta=...&page=...&limit=...)
  router.get(
    '/',
    autenticarUsuario,
    verificarPermiso('ORDENES_VER'),
    asyncHandler(async (req, res) => {
      const puedeVerToken = await tienePermisoUsuario(req.user, 'ORDENES_CREAR');

      const { estado, q, desde, hasta } = req.query;
      const page = req.query.page ? Math.max(1, parseInt(String(req.query.page), 10) || 1) : null;
      const limit = req.query.limit
        ? Math.min(200, Math.max(1, parseInt(String(req.query.limit), 10) || 25))
        : null;

      let query = supabase
        .from('ordenes_compra')
        .select(OC_SELECT_WITH_RELATIONS)
        .order('created_at', { ascending: false });

      if (desde) {
        const parsedDesde = isoDateSchema.parse(String(desde));
        query = query.gte('fecha_emision', parsedDesde);
      }
      if (hasta) {
        const parsedHasta = isoDateSchema.parse(String(hasta));
        query = query.lte('fecha_emision', parsedHasta);
      }

      const { data, error } = await query;
      if (error) throw new AppError(error.message, 500);

      let lista = (data || []).map((oc) => sanitizarOCParaRol(oc, puedeVerToken));

      // Filtrado por estados normalizados
      if (estado) {
        const estadosSolicitados = String(estado)
          .split(',')
          .map((e) => normalizarEstadoOC(e.trim()))
          .filter(Boolean);
        if (estadosSolicitados.length > 0) {
          lista = lista.filter((oc) => estadosSolicitados.includes(oc.estado));
        }
      }

      // Búsqueda por N° OC, proveedor o SKU/descripción de producto
      if (q && String(q).trim() !== '') {
        const term = String(q).trim().toLowerCase();
        lista = lista.filter((oc) => {
          const numeroMatch = oc.numero_oc?.toLowerCase().includes(term);
          const provMatch = oc.proveedores?.nombre?.toLowerCase().includes(term);
          const itemMatch = oc.orden_compra_items?.some(
            (i) =>
              i.productos?.sku?.toLowerCase().includes(term) ||
              i.productos?.descripcion?.toLowerCase().includes(term)
          );
          return numeroMatch || provMatch || itemMatch;
        });
      }

      const total = lista.length;
      if (page && limit) {
        const start = (page - 1) * limit;
        const paginadas = lista.slice(start, start + limit);
        return res.json({
          ok: true,
          data: paginadas,
          meta: {
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit))
          }
        });
      }

      return res.json({
        ok: true,
        data: lista,
        meta: { total, page: 1, limit: total || 1, totalPages: 1 }
      });
    })
  );

  // GET: Obtener OC por ID
  router.get(
    '/:id',
    autenticarUsuario,
    verificarPermiso('ORDENES_VER'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const puedeVerToken = await tienePermisoUsuario(req.user, 'ORDENES_CREAR');

      const { data, error } = await supabase
        .from('ordenes_compra')
        .select(OC_SELECT_WITH_RELATIONS)
        .eq('id', id)
        .maybeSingle();

      if (error) throw new AppError(error.message, 500);
      if (!data) throw new AppError('Orden de Compra no encontrada.', 404);

      return res.json({ ok: true, data: sanitizarOCParaRol(data, puedeVerToken) });
    })
  );

  // POST: Crear OC en tabla orden_compra_items
  router.post(
    '/',
    autenticarUsuario,
    verificarPermiso('ORDENES_CREAR'),
    asyncHandler(async (req, res) => {
      const parsed = ocCreateSchema.parse(req.body || {});
      const observacionesFinal =
        parsed.observaciones !== undefined ? parsed.observaciones : parsed.observacion || null;
      const fEmisionFinal = parsed.fecha_emision || getTodayLocalISO();
      const tokenAcceso = crypto.randomUUID();

      const { data: oc, error: errOc } = await supabase
        .from('ordenes_compra')
        .insert([
          {
            numero_oc: parsed.numero_oc,
            proveedor_id: parsed.proveedor_id,
            fecha_emision: fEmisionFinal,
            fecha_limite_entrega: parsed.fecha_limite_entrega,
            observaciones: observacionesFinal,
            token_acceso: tokenAcceso,
            estado: ESTADOS_OC.PENDIENTE_TURNO
          }
        ])
        .select()
        .single();

      if (errOc) throw new AppError(errOc.message, 400);

      const itemsFormatted = parsed.items.map((i) => ({
        orden_compra_id: oc.id,
        producto_id: i.producto_id,
        cantidad_solicitada: Number(i.cantidad_solicitada),
        cantidad_recibida: 0
      }));

      const { error: errItems } = await supabase.from('orden_compra_items').insert(itemsFormatted);
      if (errItems) {
        // Limpiar cabecera huérfana si falla la inserción de ítems
        await supabase.from('ordenes_compra').delete().eq('id', oc.id);
        throw new AppError(errItems.message, 400);
      }

      return res.status(201).json({ ok: true, data: oc });
    })
  );

  // PUT: Actualizar OC preservando siempre cantidad_recibida en orden_compra_items
  router.put(
    '/:id',
    autenticarUsuario,
    verificarPermiso('ORDENES_CREAR'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const parsed = ocUpdateSchema.parse(req.body || {});

      const { data: ocActual, error: errActual } = await supabase
        .from('ordenes_compra')
        .select('id, estado, orden_compra_items(id, producto_id, cantidad_solicitada, cantidad_recibida)')
        .eq('id', id)
        .maybeSingle();

      if (errActual) throw new AppError(errActual.message, 500);
      if (!ocActual) throw new AppError('Orden de Compra no encontrada.', 404);

      if (esEstadoCerrado(ocActual.estado)) {
        throw new AppError('No se puede editar una Orden de Compra entregada o anulada.', 409);
      }

      const itemsExistentes = ocActual.orden_compra_items || [];
      const existentesPorId = new Map(itemsExistentes.map((it) => [it.id, it]));
      const existentesPorProd = new Map(itemsExistentes.map((it) => [it.producto_id, it]));

      if (Array.isArray(parsed.items)) {
        const idsConservados = new Set();
        const actualizaciones = [];
        const inserciones = [];

        for (const item of parsed.items) {
          const existente =
            (item.id && existentesPorId.get(item.id)) || existentesPorProd.get(item.producto_id);

          if (existente) {
            const yaRecibido = Number(existente.cantidad_recibida || 0);
            if (Number(item.cantidad_solicitada) < yaRecibido) {
              throw new AppError(
                `La cantidad solicitada no puede ser menor a la ya recibida (${yaRecibido}).`,
                400
              );
            }
            if (yaRecibido > 0 && existente.producto_id !== item.producto_id) {
              throw new AppError(
                'No se puede cambiar el producto de un renglón que ya tiene recepciones.',
                400
              );
            }
            idsConservados.add(existente.id);
            actualizaciones.push({
              id: existente.id,
              producto_id: item.producto_id,
              cantidad_solicitada: Number(item.cantidad_solicitada),
              cantidad_recibida: yaRecibido
            });
          } else {
            inserciones.push({
              orden_compra_id: id,
              producto_id: item.producto_id,
              cantidad_solicitada: Number(item.cantidad_solicitada),
              cantidad_recibida: 0
            });
          }
        }

        // Impedir eliminar ítems que ya recibieron mercadería
        const aEliminar = itemsExistentes.filter((it) => !idsConservados.has(it.id));
        const bloqueado = aEliminar.find((it) => Number(it.cantidad_recibida || 0) > 0);
        if (bloqueado) {
          throw new AppError(
            'No podés eliminar un renglón que ya registra mercadería recibida.',
            409
          );
        }

        for (const upd of actualizaciones) {
          const { error: uErr } = await supabase
            .from('orden_compra_items')
            .update({
              producto_id: upd.producto_id,
              cantidad_solicitada: upd.cantidad_solicitada
            })
            .eq('id', upd.id);
          if (uErr) throw new AppError(uErr.message, 400);
        }

        if (aEliminar.length > 0) {
          const { error: dErr } = await supabase
            .from('orden_compra_items')
            .delete()
            .in(
              'id',
              aEliminar.map((it) => it.id)
            );
          if (dErr) throw new AppError(dErr.message, 400);
        }

        if (inserciones.length > 0) {
          const { error: iErr } = await supabase.from('orden_compra_items').insert(inserciones);
          if (iErr) throw new AppError(iErr.message, 400);
        }
      }

      const updateHeader = {};
      if (parsed.proveedor_id !== undefined) updateHeader.proveedor_id = parsed.proveedor_id;
      if (parsed.numero_oc !== undefined) updateHeader.numero_oc = parsed.numero_oc;
      if (parsed.fecha_emision !== undefined) updateHeader.fecha_emision = parsed.fecha_emision;
      if (parsed.fecha_limite_entrega !== undefined) {
        updateHeader.fecha_limite_entrega = parsed.fecha_limite_entrega;
      }
      if (parsed.observaciones !== undefined) updateHeader.observaciones = parsed.observaciones;

      const { data: ocUpd, error: ocErr } = await supabase
        .from('ordenes_compra')
        .update(updateHeader)
        .eq('id', id)
        .select();

      if (ocErr) throw new AppError(ocErr.message, 400);

      const ocActualizada = Array.isArray(ocUpd) ? ocUpd[0] : ocUpd;
      return res.json({ ok: true, data: ocActualizada });
    })
  );

  // PUT: Anulación lógica de Orden de Compra (libera turnos, mantiene trazabilidad)
  router.put(
    '/:id/anular',
    autenticarUsuario,
    verificarPermiso('ORDENES_CREAR'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { motivo } = anularOcSchema.parse(req.body || {});

      const { data: ocActual, error: errActual } = await supabase
        .from('ordenes_compra')
        .select('id, estado, orden_compra_items(cantidad_recibida)')
        .eq('id', id)
        .maybeSingle();

      if (errActual) throw new AppError(errActual.message, 500);
      if (!ocActual) throw new AppError('Orden de Compra no encontrada.', 404);

      const estadoNorm = normalizarEstadoOC(ocActual.estado);
      if (estadoNorm === ESTADOS_OC.ANULADA) {
        throw new AppError('La Orden de Compra ya se encuentra anulada.', 409);
      }
      if (estadoNorm === ESTADOS_OC.ENTREGADO_TOTAL) {
        throw new AppError('No se puede anular una Orden de Compra entregada totalmente.', 409);
      }

      // Intentar guardar motivo y fecha_anulacion; si las columnas aún no existen, actualizar solo estado
      let updateRes = await supabase
        .from('ordenes_compra')
        .update({
          estado: ESTADOS_OC.ANULADA,
          fecha_anulacion: new Date().toISOString(),
          motivo_anulacion: motivo || null
        })
        .eq('id', id)
        .select()
        .single();

      if (updateRes.error && /column .* does not exist/i.test(updateRes.error.message || '')) {
        updateRes = await supabase
          .from('ordenes_compra')
          .update({ estado: ESTADOS_OC.ANULADA })
          .eq('id', id)
          .select()
          .single();
      }

      if (updateRes.error) throw new AppError(updateRes.error.message, 400);

      // Liberar el turno asociado para recuperar cupo horario
      await supabase.from('turnos').delete().eq('orden_compra_id', id);

      return res.json({
        ok: true,
        mensaje: 'Orden de Compra anulada con éxito.',
        data: updateRes.data
      });
    })
  );

  // DELETE: Eliminar físicamente solo si no tiene mercadería recibida
  router.delete(
    '/:id',
    autenticarUsuario,
    verificarPermiso('ORDENES_CREAR'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;

      const { data: ocActual, error: errOc } = await supabase
        .from('ordenes_compra')
        .select('id, estado, orden_compra_items(cantidad_recibida)')
        .eq('id', id)
        .maybeSingle();

      if (errOc) throw new AppError(errOc.message, 500);
      if (!ocActual) throw new AppError('Orden de Compra no encontrada.', 404);

      const tieneRecepciones = (ocActual.orden_compra_items || []).some(
        (it) => Number(it.cantidad_recibida || 0) > 0
      );
      const estadoNorm = normalizarEstadoOC(ocActual.estado);

      if (
        tieneRecepciones ||
        estadoNorm === ESTADOS_OC.ENTREGADO_PARCIAL ||
        estadoNorm === ESTADOS_OC.ENTREGADO_TOTAL
      ) {
        throw new AppError(
          'No se puede eliminar una Orden de Compra con mercadería ya recibida (afectaría el stock). Usá la opción "Anular" si querés cerrarla.',
          409
        );
      }

      await supabase.from('turnos').delete().eq('orden_compra_id', id);
      await supabase.from('orden_compra_items').delete().eq('orden_compra_id', id);

      const { error } = await supabase.from('ordenes_compra').delete().eq('id', id);
      if (error) throw new AppError(error.message, 400);

      return res.json({ ok: true, mensaje: 'Orden de Compra eliminada con éxito.' });
    })
  );

  // PUT: Confirmar Turno
  router.put(
    '/:id/confirmar-turno',
    autenticarUsuario,
    verificarPermiso('TURNO_CONFIRMAR'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;

      const { data: ocActual, error: errActual } = await supabase
        .from('ordenes_compra')
        .select('id, estado')
        .eq('id', id)
        .maybeSingle();

      if (errActual) throw new AppError(errActual.message, 500);
      if (!ocActual) throw new AppError('Orden de Compra no encontrada.', 404);
      if (esEstadoCerrado(ocActual.estado)) {
        throw new AppError('No se puede confirmar un turno en una OC cerrada o anulada.', 409);
      }

      const { error: errTurno } = await supabase
        .from('turnos')
        .update({ estado: 'CONFIRMADO' })
        .eq('orden_compra_id', id);
      if (errTurno) throw new AppError(errTurno.message, 400);

      const { data: ocActualizada, error } = await supabase
        .from('ordenes_compra')
        .update({ estado: ESTADOS_OC.TURNO_CONFIRMADO })
        .eq('id', id)
        .select()
        .single();

      if (error) throw new AppError(error.message, 400);
      return res.json({ ok: true, mensaje: 'Turno confirmado con éxito', data: ocActualizada });
    })
  );

  // POST: Registrar Recepción de Mercadería (unificado: permiso RECEPCION_MERCADERIA, tabla orden_compra_items, estados ENTREGADO_*)
  router.post(
    '/:id/recibir',
    autenticarUsuario,
    verificarPermiso('RECEPCION_MERCADERIA'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const parsed = recepcionBodySchema.parse(req.body);

      const itemsIngresados = Array.isArray(parsed) ? parsed : parsed.items;
      const numeroRemito = Array.isArray(parsed) ? null : parsed.numero_remito || null;
      const observaciones = Array.isArray(parsed) ? null : parsed.observaciones || null;

      const itemsPositivos = itemsIngresados.filter((i) => Number(i.cantidad_ingresada) > 0);
      if (itemsPositivos.length === 0) {
        throw new AppError('Debés ingresar al menos una cantidad mayor a 0.', 400);
      }

      const recibidoPor = req.user?.nombre || req.user?.email || 'Sistema';

      // Verificar existencia y estado de la OC
      const { data: oc, error: ocErr } = await supabase
        .from('ordenes_compra')
        .select('*, orden_compra_items(*)')
        .eq('id', id)
        .maybeSingle();

      if (ocErr) throw new AppError(ocErr.message, 500);
      if (!oc) throw new AppError('Orden de Compra no encontrada.', 404);
      if (esEstadoCerrado(oc.estado)) {
        throw new AppError('La Orden de Compra ya está entregada totalmente o anulada.', 409);
      }

      // 1. Intentar vía RPC transaccional (si la migración 001 ya fue aplicada en Supabase)
      if (typeof supabase.rpc === 'function') {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('registrar_recepcion_oc', {
          p_orden_compra_id: id,
          p_items: itemsPositivos,
          p_recibido_por: recibidoPor,
          p_usuario_id: req.user?.id || null,
          p_numero_remito: numeroRemito,
          p_observaciones: observaciones
        });

        if (!rpcErr && rpcData) {
          const { data: ocFinal } = await supabase
            .from('ordenes_compra')
            .select(OC_SELECT_WITH_RELATIONS)
            .eq('id', id)
            .single();
          return res.json({
            ok: true,
            data: ocFinal,
            estado: rpcData.estado,
            mensaje: 'Recepción registrada con éxito.'
          });
        }

        // Si el error NO es "función inexistente", propagar el error real
        const isMissingFn =
          rpcErr?.code === 'PGRST202' ||
          /Could not find the function|does not exist/i.test(rpcErr?.message || '');
        if (rpcErr && !isMissingFn) {
          throw new AppError(rpcErr.message, 400);
        }
      }

      // 2. Fallback seguro sobre orden_compra_items cuando la RPC aún no está instalada
      const detalleAplicado = [];
      for (const itemIngreso of itemsPositivos) {
        const cantNumber = Number(itemIngreso.cantidad_ingresada);
        const detalleActual = (oc.orden_compra_items || []).find(
          (d) => d.id === itemIngreso.item_id
        );
        if (!detalleActual) continue;

        const cantRecibidaPrevia = Number(detalleActual.cantidad_recibida || 0);
        const nuevaCantRecibida = cantRecibidaPrevia + cantNumber;

        const { error: updItemErr } = await supabase
          .from('orden_compra_items')
          .update({ cantidad_recibida: nuevaCantRecibida })
          .eq('id', itemIngreso.item_id);

        if (updItemErr) throw new AppError(updItemErr.message, 400);

        if (detalleActual.producto_id) {
          let stockActualizado = false;
          if (typeof supabase.rpc === 'function') {
            const { error: stockRpcErr } = await supabase.rpc('incrementar_stock_producto', {
              p_producto_id: detalleActual.producto_id,
              p_cantidad: cantNumber
            });
            if (!stockRpcErr) stockActualizado = true;
          }

          if (!stockActualizado) {
            const { data: prod } = await supabase
              .from('productos')
              .select('stock')
              .eq('id', detalleActual.producto_id)
              .maybeSingle();

            const stockActual = Number(prod?.stock || 0);
            await supabase
              .from('productos')
              .update({ stock: stockActual + cantNumber })
              .eq('id', detalleActual.producto_id);
          }
        }

        detalleAplicado.push({
          item_id: itemIngreso.item_id,
          producto_id: detalleActual.producto_id,
          cantidad_ingresada: cantNumber
        });
      }

      const { data: detallesActualizados } = await supabase
        .from('orden_compra_items')
        .select('cantidad_solicitada, cantidad_recibida')
        .eq('orden_compra_id', id);

      let totalSolicitado = 0;
      let totalRecibido = 0;
      let todoEntregado = (detallesActualizados || []).length > 0;

      for (const d of detallesActualizados || []) {
        const sol = Number(d.cantidad_solicitada || 0);
        const rec = Number(d.cantidad_recibida || 0);
        totalSolicitado += sol;
        totalRecibido += rec;
        if (rec < sol) todoEntregado = false;
      }

      let nuevoEstado = normalizarEstadoOC(oc.estado);
      if (todoEntregado && totalSolicitado > 0) {
        nuevoEstado = ESTADOS_OC.ENTREGADO_TOTAL;
      } else if (totalRecibido > 0) {
        nuevoEstado = ESTADOS_OC.ENTREGADO_PARCIAL;
      }

      let updateRes = await supabase
        .from('ordenes_compra')
        .update({
          estado: nuevoEstado,
          fecha_recepcion: new Date().toISOString(),
          recibido_por: recibidoPor
        })
        .eq('id', id)
        .select()
        .single();

      if (updateRes.error && /column .* does not exist/i.test(updateRes.error.message || '')) {
        updateRes = await supabase
          .from('ordenes_compra')
          .update({ estado: nuevoEstado })
          .eq('id', id)
          .select()
          .single();
      }

      if (updateRes.error) throw new AppError(updateRes.error.message, 400);

      if (nuevoEstado === ESTADOS_OC.ENTREGADO_TOTAL) {
        await supabase
          .from('turnos')
          .update({ estado: 'COMPLETADO' })
          .eq('orden_compra_id', id);
      }

      // Intentar registrar historial en tabla recepciones (si existe)
      await supabase
        .from('recepciones')
        .insert([
          {
            orden_compra_id: id,
            numero_remito: numeroRemito,
            observaciones,
            recibido_por: recibidoPor,
            usuario_id: req.user?.id || null,
            detalle: detalleAplicado
          }
        ])
        .then(() => null)
        .catch(() => null);

      return res.json({
        ok: true,
        data: updateRes.data,
        estado: nuevoEstado,
        mensaje: 'Recepción registrada con éxito.'
      });
    })
  );

  // GET: Historial de recepciones / remitos de una OC
  router.get(
    '/:id/recepciones',
    autenticarUsuario,
    verificarPermiso('ORDENES_VER'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data, error } = await supabase
        .from('recepciones')
        .select('*')
        .eq('orden_compra_id', id)
        .order('created_at', { ascending: false });

      if (error) {
        const tablaInexistente =
          error.code === '42P01' ||
          error.code === 'PGRST205' ||
          /Could not find the table|does not exist/i.test(error.message || '');
        if (tablaInexistente) {
          return res.json({ ok: true, data: [], tablaPendiente: true });
        }
        throw new AppError(error.message, 500);
      }

      return res.json({ ok: true, data: data || [] });
    })
  );

  return router;
}
