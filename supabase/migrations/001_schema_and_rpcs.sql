-- =============================================================================
-- SuminiApp - Esquema de referencia, historial de recepciones y RPCs atómicas
-- Ejecutar en el SQL Editor de Supabase (operaciones idempotentes).
-- =============================================================================

-- 1. Asegurar columna stock en productos
ALTER TABLE IF EXISTS public.productos
  ADD COLUMN IF NOT EXISTS stock numeric NOT NULL DEFAULT 0;

-- 2. Asegurar columnas de recepción y anulación en ordenes_compra
ALTER TABLE IF EXISTS public.ordenes_compra
  ADD COLUMN IF NOT EXISTS fecha_recepcion timestamptz,
  ADD COLUMN IF NOT EXISTS recibido_por text,
  ADD COLUMN IF NOT EXISTS fecha_anulacion timestamptz,
  ADD COLUMN IF NOT EXISTS motivo_anulacion text;

-- 3. Tabla de historial de recepciones (remitos y auditoría de ingresos)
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

-- 4. Índices útiles para consultas de turnos, disponibilidad y OCs
CREATE INDEX IF NOT EXISTS idx_ordenes_compra_fecha_turno
  ON public.ordenes_compra (fecha_turno, hora_turno);

CREATE INDEX IF NOT EXISTS idx_turnos_fecha_hora
  ON public.turnos (fecha_turno, hora_inicio);

CREATE INDEX IF NOT EXISTS idx_orden_compra_items_oc
  ON public.orden_compra_items (orden_compra_id);

-- 5. Función RPC atómica para incrementar stock sin condiciones de carrera
CREATE OR REPLACE FUNCTION public.incrementar_stock_producto(
  p_producto_id uuid,
  p_cantidad numeric
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_nuevo_stock numeric;
BEGIN
  UPDATE public.productos
  SET stock = COALESCE(stock, 0) + p_cantidad
  WHERE id = p_producto_id
  RETURNING stock INTO v_nuevo_stock;

  RETURN v_nuevo_stock;
END;
$$;

-- 6. Función RPC transaccional para registrar recepción completa o parcial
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
AS $$
DECLARE
  v_item jsonb;
  v_item_id uuid;
  v_cant numeric;
  v_row record;
  v_total_solicitado numeric := 0;
  v_total_recibido numeric := 0;
  v_nuevo_estado text;
  v_detalle_aplicado jsonb := '[]'::jsonb;
BEGIN
  -- Bloquear la fila de OC para evitar recepciones simultáneas inconsistentes
  PERFORM 1 FROM public.ordenes_compra WHERE id = p_orden_compra_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden de Compra no encontrada';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_item_id := (v_item->>'item_id')::uuid;
    v_cant := COALESCE((v_item->>'cantidad_ingresada')::numeric, 0);

    IF v_cant <= 0 THEN
      CONTINUE;
    END IF;

    SELECT id, producto_id, cantidad_solicitada, COALESCE(cantidad_recibida, 0) AS cantidad_recibida
    INTO v_row
    FROM public.orden_compra_items
    WHERE id = v_item_id AND orden_compra_id = p_orden_compra_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    UPDATE public.orden_compra_items
    SET cantidad_recibida = v_row.cantidad_recibida + v_cant
    WHERE id = v_item_id;

    IF v_row.producto_id IS NOT NULL THEN
      UPDATE public.productos
      SET stock = COALESCE(stock, 0) + v_cant
      WHERE id = v_row.producto_id;
    END IF;

    v_detalle_aplicado := v_detalle_aplicado || jsonb_build_object(
      'item_id', v_item_id,
      'producto_id', v_row.producto_id,
      'cantidad_ingresada', v_cant
    );
  END LOOP;

  SELECT
    COALESCE(SUM(cantidad_solicitada), 0),
    COALESCE(SUM(COALESCE(cantidad_recibida, 0)), 0)
  INTO v_total_solicitado, v_total_recibido
  FROM public.orden_compra_items
  WHERE orden_compra_id = p_orden_compra_id;

  IF v_total_recibido >= v_total_solicitado AND v_total_solicitado > 0 THEN
    v_nuevo_estado := 'ENTREGADO_TOTAL';
  ELSIF v_total_recibido > 0 THEN
    v_nuevo_estado := 'ENTREGADO_PARCIAL';
  ELSE
    SELECT estado INTO v_nuevo_estado FROM public.ordenes_compra WHERE id = p_orden_compra_id;
  END IF;

  UPDATE public.ordenes_compra
  SET
    estado = v_nuevo_estado,
    fecha_recepcion = now(),
    recibido_por = p_recibido_por
  WHERE id = p_orden_compra_id;

  IF v_nuevo_estado = 'ENTREGADO_TOTAL' THEN
    UPDATE public.turnos
    SET estado = 'COMPLETADO'
    WHERE orden_compra_id = p_orden_compra_id;
  END IF;

  INSERT INTO public.recepciones (
    orden_compra_id, numero_remito, observaciones, recibido_por, usuario_id, detalle
  ) VALUES (
    p_orden_compra_id, p_numero_remito, p_observaciones, p_recibido_por, p_usuario_id, v_detalle_aplicado
  );

  RETURN jsonb_build_object(
    'estado', v_nuevo_estado,
    'total_solicitado', v_total_solicitado,
    'total_recibido', v_total_recibido,
    'detalle', v_detalle_aplicado
  );
END;
$$;
