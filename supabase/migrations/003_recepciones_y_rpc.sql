-- =============================================================================
-- 003_recepciones_y_rpc.sql
--
-- Crea la tabla public.recepciones (con RLS y sin permisos para anon/authenticated)
-- y la RPC atómica public.registrar_recepcion_oc adaptada al esquema real:
--   - productos.stock es integer -> se exigen cantidades enteras (> 0) y cast ::integer
--   - orden_compra_items.cantidad_* es numeric
--   - ordenes_compra.estado es text
--   - turnos.estado es ENUM public.status_turno ('SOLICITADO','CONFIRMADO','COMPLETADO','CANCELADO')
--
-- SEGURIDAD:
--   - RLS habilitado en public.recepciones, sin políticas públicas, solo service_role.
--   - registrar_recepcion_oc: SECURITY DEFINER, SET search_path = public,
--     EXECUTE revocado a PUBLIC/anon/authenticated y otorgado solo a service_role.
-- =============================================================================

BEGIN;

-- 1. Asegurar columnas de trazabilidad en ordenes_compra (idempotente)
ALTER TABLE public.ordenes_compra
  ADD COLUMN IF NOT EXISTS fecha_recepcion timestamptz,
  ADD COLUMN IF NOT EXISTS recibido_por text,
  ADD COLUMN IF NOT EXISTS fecha_anulacion timestamptz,
  ADD COLUMN IF NOT EXISTS motivo_anulacion text;

-- 2. Tabla de historial de recepciones / remitos
CREATE TABLE IF NOT EXISTS public.recepciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden_compra_id uuid NOT NULL REFERENCES public.ordenes_compra(id) ON DELETE CASCADE,
  numero_remito text,
  observaciones text,
  recibido_por text NOT NULL,
  usuario_id uuid,
  detalle jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_recepciones_oc_id
  ON public.recepciones (orden_compra_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orden_compra_items_oc
  ON public.orden_compra_items (orden_compra_id);

CREATE INDEX IF NOT EXISTS idx_turnos_fecha_hora
  ON public.turnos (fecha_turno, hora_inicio);

-- 3. RLS y privilegios estrictos sobre public.recepciones (solo service_role)
ALTER TABLE public.recepciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.recepciones FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.recepciones TO service_role;

-- 4. RPC atómica para registrar recepción parcial o total de mercadería
CREATE OR REPLACE FUNCTION public.registrar_recepcion_oc(
  p_orden_compra_id uuid,
  p_items jsonb,
  p_recibido_por text,
  p_usuario_id uuid DEFAULT NULL,
  p_numero_remito text DEFAULT NULL,
  p_observaciones text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_estado_actual text;
  v_item jsonb;
  v_item_id uuid;
  v_cant numeric;
  v_row record;
  v_items_aplicados integer := 0;
  v_total_solicitado numeric := 0;
  v_total_recibido numeric := 0;
  v_count_items integer := 0;
  v_todos_completos boolean := false;
  v_nuevo_estado text;
  v_detalle_aplicado jsonb := '[]'::jsonb;
  v_recibido_por_limpio text;
BEGIN
  -- Validar estructura de p_items antes de bloquear filas
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Debés enviar al menos un ítem para registrar la recepción'
      USING ERRCODE = '22023';
  END IF;

  -- Bloquear la cabecera de la OC para serializar recepciones simultáneas
  SELECT estado
  INTO v_estado_actual
  FROM public.ordenes_compra
  WHERE id = p_orden_compra_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden de Compra no encontrada'
      USING ERRCODE = 'P0002';
  END IF;

  -- Validar estado BAJO el bloqueo FOR UPDATE (impide doble recepción concurrente)
  IF v_estado_actual IN ('ANULADA', 'ENTREGADO_TOTAL', 'ENTREGADO', 'RECIBIDA') THEN
    RAISE EXCEPTION 'La Orden de Compra ya está entregada totalmente o anulada'
      USING ERRCODE = 'P0001';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF v_item->>'item_id' IS NULL OR trim(v_item->>'item_id') = '' THEN
      RAISE EXCEPTION 'Falta item_id en uno de los renglones recibidos'
        USING ERRCODE = '22023';
    END IF;

    v_item_id := (v_item->>'item_id')::uuid;

    IF v_item->>'cantidad_ingresada' IS NULL THEN
      RAISE EXCEPTION 'La cantidad ingresada es obligatoria'
        USING ERRCODE = '22023';
    END IF;

    v_cant := (v_item->>'cantidad_ingresada')::numeric;

    IF v_cant < 0 THEN
      RAISE EXCEPTION 'La cantidad ingresada no puede ser negativa'
        USING ERRCODE = '22023';
    END IF;

    -- productos.stock es integer: rechazar decimales para evitar redondeo silencioso y desfase
    IF v_cant <> trunc(v_cant) THEN
      RAISE EXCEPTION 'La cantidad ingresada debe ser un número entero'
        USING ERRCODE = '22023';
    END IF;

    IF v_cant = 0 THEN
      CONTINUE;
    END IF;

    SELECT id, producto_id, cantidad_solicitada, COALESCE(cantidad_recibida, 0) AS cantidad_recibida
    INTO v_row
    FROM public.orden_compra_items
    WHERE id = v_item_id AND orden_compra_id = p_orden_compra_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'El ítem % no pertenece a la Orden de Compra', v_item_id
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.orden_compra_items
    SET cantidad_recibida = v_row.cantidad_recibida + v_cant
    WHERE id = v_item_id;

    IF v_row.producto_id IS NOT NULL THEN
      UPDATE public.productos
      SET stock = COALESCE(stock, 0) + v_cant::integer
      WHERE id = v_row.producto_id;
    END IF;

    v_items_aplicados := v_items_aplicados + 1;
    v_detalle_aplicado := v_detalle_aplicado || jsonb_build_object(
      'item_id', v_item_id,
      'producto_id', v_row.producto_id,
      'cantidad_ingresada', v_cant
    );
  END LOOP;

  IF v_items_aplicados = 0 THEN
    RAISE EXCEPTION 'Debés ingresar al menos una cantidad mayor a 0'
      USING ERRCODE = '22023';
  END IF;

  -- Calcular estado ítem por ítem (BOOL_AND), nunca por suma global
  SELECT
    COALESCE(SUM(cantidad_solicitada), 0),
    COALESCE(SUM(COALESCE(cantidad_recibida, 0)), 0),
    COUNT(*)::integer,
    COALESCE(BOOL_AND(COALESCE(cantidad_recibida, 0) >= cantidad_solicitada), false)
  INTO v_total_solicitado, v_total_recibido, v_count_items, v_todos_completos
  FROM public.orden_compra_items
  WHERE orden_compra_id = p_orden_compra_id;

  IF v_count_items > 0 AND v_todos_completos THEN
    v_nuevo_estado := 'ENTREGADO_TOTAL';
  ELSIF v_total_recibido > 0 THEN
    v_nuevo_estado := 'ENTREGADO_PARCIAL';
  ELSE
    v_nuevo_estado := v_estado_actual;
  END IF;

  v_recibido_por_limpio := COALESCE(NULLIF(trim(p_recibido_por), ''), 'Sistema');

  UPDATE public.ordenes_compra
  SET
    estado = v_nuevo_estado,
    fecha_recepcion = now(),
    recibido_por = v_recibido_por_limpio
  WHERE id = p_orden_compra_id;

  IF v_nuevo_estado = 'ENTREGADO_TOTAL' THEN
    UPDATE public.turnos
    SET estado = 'COMPLETADO'::public.status_turno
    WHERE orden_compra_id = p_orden_compra_id;
  END IF;

  INSERT INTO public.recepciones (
    orden_compra_id,
    numero_remito,
    observaciones,
    recibido_por,
    usuario_id,
    detalle
  ) VALUES (
    p_orden_compra_id,
    p_numero_remito,
    p_observaciones,
    v_recibido_por_limpio,
    p_usuario_id,
    v_detalle_aplicado
  );

  RETURN jsonb_build_object(
    'estado', v_nuevo_estado,
    'total_solicitado', v_total_solicitado,
    'total_recibido', v_total_recibido,
    'detalle', v_detalle_aplicado
  );
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_recepcion_oc(uuid, jsonb, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_recepcion_oc(uuid, jsonb, text, uuid, text, text)
  TO service_role;

COMMIT;
