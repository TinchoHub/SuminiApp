-- ============================================================================
-- SuminiApp - Migración 004: Agendamiento atómico de turnos sin sobreventa
-- Fecha: 2026-12-28
--
-- Objetivo:
--   1. Backfill idempotente de turnos desde las columnas legacy de
--      public.ordenes_compra hacia public.turnos (fuente única de verdad).
--   2. Garantizar unicidad por orden_compra_id e índice por (fecha_turno, hora_inicio).
--   3. Crear la RPC atómica public.agendar_turno_oc con pg_advisory_xact_lock
--      por fecha + bloqueo FOR UPDATE sobre la OC, eliminando la condición de
--      carrera (sobreventa de cupos) y dejando de escribir las columnas
--      duplicadas en public.ordenes_compra.
--   4. Restringir EXECUTE de agendar_turno_oc exclusivamente a service_role.
--
-- Compatibilidad verificada con esquema real de producción (000_base_schema.sql):
--   - turnos.estado es ENUM public.status_turno ('SOLICITADO','CONFIRMADO','COMPLETADO','CANCELADO')
--   - turnos.hora_inicio / hora_fin son time without time zone
--   - turnos tiene UNIQUE (orden_compra_id) (turnos_orden_compra_id_key)
--   - configuracion_disponibilidad usa cupos_por_hora (NO existe capacidad_maxima)
--   - ordenes_compra.estado es text
-- ============================================================================

BEGIN;

-- 1) Backfill idempotente desde columnas legacy en ordenes_compra hacia public.turnos
--    Solo copia filas con fecha_turno y hora_turno con formato HH:MM válido que
--    aún no tengan registro en public.turnos y no estén ANULADA.
INSERT INTO public.turnos (
  orden_compra_id,
  fecha_turno,
  hora_inicio,
  hora_fin,
  patente_vehiculo,
  datos_chofer,
  estado
)
SELECT
  oc.id,
  oc.fecha_turno,
  TRIM(oc.hora_turno)::time,
  (TRIM(oc.hora_turno)::time + interval '1 hour'),
  NULLIF(UPPER(TRIM(COALESCE(oc.patente_vehiculo, ''))), ''),
  NULLIF(TRIM(COALESCE(oc.datos_chofer, '')), ''),
  CASE
    WHEN UPPER(TRIM(COALESCE(oc.estado, ''))) = 'TURNO_CONFIRMADO'
      THEN 'CONFIRMADO'::public.status_turno
    WHEN UPPER(TRIM(COALESCE(oc.estado, ''))) IN ('ENTREGADO_TOTAL', 'ENTREGADO', 'RECIBIDA')
      THEN 'COMPLETADO'::public.status_turno
    ELSE 'SOLICITADO'::public.status_turno
  END
FROM public.ordenes_compra oc
WHERE oc.fecha_turno IS NOT NULL
  AND oc.hora_turno IS NOT NULL
  AND TRIM(oc.hora_turno) ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
  AND UPPER(TRIM(COALESCE(oc.estado, ''))) <> 'ANULADA'
  AND NOT EXISTS (
    SELECT 1 FROM public.turnos t WHERE t.orden_compra_id = oc.id
  )
ON CONFLICT (orden_compra_id) DO NOTHING;

-- 2) Garantizar índice de consulta de cupos por fecha y hora en public.turnos
CREATE INDEX IF NOT EXISTS idx_turnos_fecha_hora
  ON public.turnos (fecha_turno, hora_inicio);

-- 3) RPC atómica para agendar o reprogramar turno sin sobreventa
CREATE OR REPLACE FUNCTION public.agendar_turno_oc(
  p_orden_compra_id uuid,
  p_fecha_turno date,
  p_hora_inicio time,
  p_patente_vehiculo text,
  p_datos_chofer text DEFAULT NULL,
  p_hoy_local date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_patente text;
  v_chofer text;
  v_hoy date;
  v_oc record;
  v_estado_oc text;
  v_dia_semana integer;
  v_cfg record;
  v_cupos_por_hora integer := 1;
  v_ocupados integer := 0;
  v_hora_fin time;
  v_turno public.turnos%ROWTYPE;
BEGIN
  IF p_orden_compra_id IS NULL THEN
    RAISE EXCEPTION 'Debe indicar la Orden de Compra.'
      USING ERRCODE = '22023';
  END IF;

  IF p_fecha_turno IS NULL OR p_hora_inicio IS NULL THEN
    RAISE EXCEPTION 'Debe indicar fecha y hora válidas para el turno.'
      USING ERRCODE = '22023';
  END IF;

  v_patente := UPPER(TRIM(COALESCE(p_patente_vehiculo, '')));
  IF length(v_patente) < 4 THEN
    RAISE EXCEPTION 'La patente del vehículo es obligatoria (mínimo 4 caracteres).'
      USING ERRCODE = '22023';
  END IF;

  v_chofer := NULLIF(TRIM(COALESCE(p_datos_chofer, '')), '');
  v_hoy := COALESCE(p_hoy_local, CURRENT_DATE);

  IF p_fecha_turno < v_hoy THEN
    RAISE EXCEPTION 'No se pueden agendar turnos en fechas pasadas.'
      USING ERRCODE = '22023';
  END IF;

  IF EXTRACT(MINUTE FROM p_hora_inicio) <> 0 OR EXTRACT(SECOND FROM p_hora_inicio) <> 0 THEN
    RAISE EXCEPTION 'Los turnos solo pueden agendarse en horarios en punto (HH:00).'
      USING ERRCODE = '22023';
  END IF;

  -- Serializar reservas concurrentes sobre la misma fecha dentro de la transacción.
  -- Se toma ANTES del conteo de cupos para que en READ COMMITTED la lectura posterior
  -- vea cualquier commit previo de otra transacción sobre la misma fecha.
  PERFORM pg_advisory_xact_lock(hashtext('suminiapp:turno:' || p_fecha_turno::text));

  -- Bloquear la OC para evitar carreras con anulaciones o entregas simultáneas
  SELECT id, estado, fecha_limite_entrega
  INTO v_oc
  FROM public.ordenes_compra
  WHERE id = p_orden_compra_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden de Compra no encontrada.'
      USING ERRCODE = 'P0002';
  END IF;

  v_estado_oc := UPPER(TRIM(COALESCE(v_oc.estado, 'PENDIENTE_TURNO')));
  IF v_estado_oc IN ('ANULADA', 'ENTREGADO_TOTAL', 'ENTREGADO', 'RECIBIDA') THEN
    RAISE EXCEPTION 'No se puede agendar un turno para una Orden de Compra entregada o anulada.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_oc.fecha_limite_entrega IS NOT NULL AND p_fecha_turno > v_oc.fecha_limite_entrega THEN
    RAISE EXCEPTION 'La fecha seleccionada supera la fecha límite de entrega (%).', v_oc.fecha_limite_entrega
      USING ERRCODE = '22023';
  END IF;

  -- Validar día habilitado y franja horaria según configuracion_disponibilidad
  v_dia_semana := EXTRACT(DOW FROM p_fecha_turno)::integer;
  SELECT activo, hora_inicio, hora_fin, cupos_por_hora
  INTO v_cfg
  FROM public.configuracion_disponibilidad
  WHERE dia_semana = v_dia_semana;

  IF FOUND THEN
    IF v_cfg.activo IS FALSE THEN
      RAISE EXCEPTION 'El día seleccionado no está habilitado para recepciones.'
        USING ERRCODE = '22023';
    END IF;

    IF v_cfg.hora_inicio IS NOT NULL AND v_cfg.hora_fin IS NOT NULL THEN
      IF p_hora_inicio < v_cfg.hora_inicio OR p_hora_inicio >= v_cfg.hora_fin THEN
        RAISE EXCEPTION 'El horario % hs está fuera de la franja habilitada (% a %).',
          to_char(p_hora_inicio, 'HH24:MI'),
          to_char(v_cfg.hora_inicio, 'HH24:MI'),
          to_char(v_cfg.hora_fin, 'HH24:MI')
          USING ERRCODE = '22023';
      END IF;
    END IF;

    v_cupos_por_hora := COALESCE(v_cfg.cupos_por_hora, 1);
  END IF;

  -- Contar cupos ocupados en public.turnos (fuente única de verdad),
  -- excluyendo la propia OC (permite reprogramar), turnos CANCELADO y OCs ANULADA.
  SELECT COUNT(*)::integer
  INTO v_ocupados
  FROM public.turnos t
  JOIN public.ordenes_compra oc ON oc.id = t.orden_compra_id
  WHERE t.fecha_turno = p_fecha_turno
    AND t.hora_inicio = p_hora_inicio
    AND t.orden_compra_id <> p_orden_compra_id
    AND t.estado <> 'CANCELADO'::public.status_turno
    AND UPPER(TRIM(COALESCE(oc.estado, 'PENDIENTE_TURNO'))) <> 'ANULADA';

  IF v_cupos_por_hora > 0 AND v_ocupados >= v_cupos_por_hora THEN
    RAISE EXCEPTION 'El horario de las % hs ya se encuentra completo para el día %. Por favor seleccioná otra hora.',
      to_char(p_hora_inicio, 'HH24:MI'),
      p_fecha_turno
      USING ERRCODE = 'P0001';
  END IF;

  v_hora_fin := p_hora_inicio + interval '1 hour';

  -- Upsert atómico sobre public.turnos (1 turno por OC)
  INSERT INTO public.turnos (
    orden_compra_id,
    fecha_turno,
    hora_inicio,
    hora_fin,
    patente_vehiculo,
    datos_chofer,
    estado
  )
  VALUES (
    p_orden_compra_id,
    p_fecha_turno,
    p_hora_inicio,
    v_hora_fin,
    v_patente,
    v_chofer,
    'SOLICITADO'::public.status_turno
  )
  ON CONFLICT (orden_compra_id) DO UPDATE
    SET fecha_turno = EXCLUDED.fecha_turno,
        hora_inicio = EXCLUDED.hora_inicio,
        hora_fin = EXCLUDED.hora_fin,
        patente_vehiculo = EXCLUDED.patente_vehiculo,
        datos_chofer = EXCLUDED.datos_chofer,
        estado = 'SOLICITADO'::public.status_turno
  RETURNING * INTO v_turno;

  -- Actualizar únicamente el estado de la OC (NO duplicar fecha/hora/patente/chofer en ordenes_compra)
  UPDATE public.ordenes_compra
  SET estado = 'TURNO_SOLICITADO'
  WHERE id = p_orden_compra_id;

  RETURN jsonb_build_object(
    'oc_id', p_orden_compra_id,
    'estado', 'TURNO_SOLICITADO',
    'turno', to_jsonb(v_turno)
  );
END;
$$;

-- 4) Privilegios: únicamente service_role puede ejecutar agendar_turno_oc
REVOKE ALL ON FUNCTION public.agendar_turno_oc(uuid, date, time, text, text, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agendar_turno_oc(uuid, date, time, text, text, date)
  TO service_role;

COMMIT;
