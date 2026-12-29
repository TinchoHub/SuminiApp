-- ============================================================================
-- SuminiApp - Migración 005: Calendario de excepciones de disponibilidad
-- Fecha: 2026-12-28
--
-- Objetivo:
--   1. Crear tabla public.configuracion_excepciones (DATE sin zona horaria,
--      restricciones CHECK coherentes, RLS activo y acceso solo service_role).
--   2. Crear RPC atómica public.guardar_excepcion_disponibilidad tomando el
--      mismo pg_advisory_xact_lock por fecha que agendar_turno_oc, impidiendo
--      CUPOS_ESPECIALES sobre días semanales inactivos y devolviendo los turnos
--      vigentes afectados y excedentes por hora SIN cancelar ningún turno.
--   3. Actualizar public.agendar_turno_oc para respetar excepciones por fecha
--      antes que la configuración semanal, sin exponer el motivo interno al
--      proveedor y conservando firma, search_path=public y EXECUTE solo para
--      service_role.
-- ============================================================================

BEGIN;

-- 1) Tabla de excepciones por fecha puntual
CREATE TABLE IF NOT EXISTS public.configuracion_excepciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha date NOT NULL UNIQUE,
  tipo text NOT NULL,
  hora_inicio time without time zone NULL,
  hora_fin time without time zone NULL,
  cupos_por_hora integer NULL,
  motivo text NULL,
  creado_por uuid NULL REFERENCES public.perfiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_excepciones_tipo
    CHECK (tipo IN ('CERRADO', 'HORARIO_ESPECIAL', 'CUPOS_ESPECIALES')),

  CONSTRAINT chk_excepciones_cupos_rango
    CHECK (cupos_por_hora IS NULL OR (cupos_por_hora >= 1 AND cupos_por_hora <= 50)),

  CONSTRAINT chk_excepciones_horas_en_punto
    CHECK (
      (hora_inicio IS NULL OR (EXTRACT(MINUTE FROM hora_inicio) = 0 AND EXTRACT(SECOND FROM hora_inicio) = 0))
      AND
      (hora_fin IS NULL OR (EXTRACT(MINUTE FROM hora_fin) = 0 AND EXTRACT(SECOND FROM hora_fin) = 0))
    ),

  CONSTRAINT chk_excepciones_motivo_largo
    CHECK (motivo IS NULL OR length(trim(motivo)) <= 200),

  CONSTRAINT chk_excepciones_coherencia_tipo
    CHECK (
      (tipo = 'CERRADO'
        AND hora_inicio IS NULL
        AND hora_fin IS NULL
        AND cupos_por_hora IS NULL)
      OR
      (tipo = 'HORARIO_ESPECIAL'
        AND hora_inicio IS NOT NULL
        AND hora_fin IS NOT NULL
        AND hora_inicio < hora_fin)
      OR
      (tipo = 'CUPOS_ESPECIALES'
        AND hora_inicio IS NULL
        AND hora_fin IS NULL
        AND cupos_por_hora IS NOT NULL)
    )
);

-- RLS y privilegios estrictos (solo service_role)
ALTER TABLE public.configuracion_excepciones ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.configuracion_excepciones FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.configuracion_excepciones TO service_role;

-- 2) RPC atómica para crear o modificar una excepción tomando el mismo advisory lock por fecha
CREATE OR REPLACE FUNCTION public.guardar_excepcion_disponibilidad(
  p_fecha date,
  p_tipo text,
  p_hora_inicio time DEFAULT NULL,
  p_hora_fin time DEFAULT NULL,
  p_cupos_por_hora integer DEFAULT NULL,
  p_motivo text DEFAULT NULL,
  p_creado_por uuid DEFAULT NULL,
  p_excepcion_id uuid DEFAULT NULL,
  p_hoy_local date DEFAULT CURRENT_DATE,
  p_updated_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hoy date;
  v_tipo text;
  v_motivo text;
  v_updated_at timestamptz;
  v_old_fecha date := NULL;
  v_dia_semana integer;
  v_cfg record;
  v_cfg_found boolean := false;
  v_exc public.configuracion_excepciones%ROWTYPE;
  v_cupos_efectivos integer := 0;
  v_turnos_afectados jsonb := '[]'::jsonb;
  v_excedentes_por_hora jsonb := '[]'::jsonb;
BEGIN
  IF p_fecha IS NULL THEN
    RAISE EXCEPTION 'Debe indicar una fecha válida para la excepción.'
      USING ERRCODE = '22023';
  END IF;

  v_hoy := COALESCE(p_hoy_local, CURRENT_DATE);
  IF p_fecha < v_hoy THEN
    RAISE EXCEPTION 'No se pueden crear ni modificar excepciones en fechas pasadas.'
      USING ERRCODE = '22023';
  END IF;

  v_tipo := UPPER(TRIM(COALESCE(p_tipo, '')));
  IF v_tipo NOT IN ('CERRADO', 'HORARIO_ESPECIAL', 'CUPOS_ESPECIALES') THEN
    RAISE EXCEPTION 'Tipo de excepción inválido. Valores permitidos: CERRADO, HORARIO_ESPECIAL, CUPOS_ESPECIALES.'
      USING ERRCODE = '22023';
  END IF;

  v_motivo := NULLIF(TRIM(COALESCE(p_motivo, '')), '');
  IF v_motivo IS NOT NULL AND length(v_motivo) > 200 THEN
    RAISE EXCEPTION 'El motivo no puede superar los 200 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  IF p_hora_inicio IS NOT NULL AND (EXTRACT(MINUTE FROM p_hora_inicio) <> 0 OR EXTRACT(SECOND FROM p_hora_inicio) <> 0) THEN
    RAISE EXCEPTION 'La hora de inicio debe ser una hora en punto (HH:00).'
      USING ERRCODE = '22023';
  END IF;

  IF p_hora_fin IS NOT NULL AND (EXTRACT(MINUTE FROM p_hora_fin) <> 0 OR EXTRACT(SECOND FROM p_hora_fin) <> 0) THEN
    RAISE EXCEPTION 'La hora de fin debe ser una hora en punto (HH:00).'
      USING ERRCODE = '22023';
  END IF;

  IF p_cupos_por_hora IS NOT NULL AND (p_cupos_por_hora < 1 OR p_cupos_por_hora > 50) THEN
    RAISE EXCEPTION 'Los cupos por hora deben estar entre 1 y 50.'
      USING ERRCODE = '22023';
  END IF;

  IF v_tipo = 'CERRADO' THEN
    IF p_hora_inicio IS NOT NULL OR p_hora_fin IS NOT NULL OR p_cupos_por_hora IS NOT NULL THEN
      RAISE EXCEPTION 'Una excepción CERRADO no debe especificar horarios ni cupos.'
        USING ERRCODE = '22023';
    END IF;
  ELSIF v_tipo = 'HORARIO_ESPECIAL' THEN
    IF p_hora_inicio IS NULL OR p_hora_fin IS NULL OR p_hora_inicio >= p_hora_fin THEN
      RAISE EXCEPTION 'En HORARIO_ESPECIAL, hora_inicio y hora_fin son obligatorias y hora_inicio debe ser menor a hora_fin.'
        USING ERRCODE = '22023';
    END IF;
  ELSIF v_tipo = 'CUPOS_ESPECIALES' THEN
    IF p_hora_inicio IS NOT NULL OR p_hora_fin IS NOT NULL OR p_cupos_por_hora IS NULL THEN
      RAISE EXCEPTION 'En CUPOS_ESPECIALES debés indicar cupos_por_hora sin definir horarios.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Si es edición, validar existencia y que la fecha previa tampoco sea pasada
  IF p_excepcion_id IS NOT NULL THEN
    SELECT fecha INTO v_old_fecha
    FROM public.configuracion_excepciones
    WHERE id = p_excepcion_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Excepción no encontrada.'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_old_fecha < v_hoy THEN
      RAISE EXCEPTION 'No se pueden modificar excepciones de fechas pasadas.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Tomar el mismo advisory lock por fecha que agendar_turno_oc (orden determinístico si cambia de fecha)
  IF v_old_fecha IS NOT NULL AND v_old_fecha <> p_fecha THEN
    PERFORM pg_advisory_xact_lock(hashtext('suminiapp:turno:' || LEAST(v_old_fecha, p_fecha)::text));
    PERFORM pg_advisory_xact_lock(hashtext('suminiapp:turno:' || GREATEST(v_old_fecha, p_fecha)::text));
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('suminiapp:turno:' || p_fecha::text));
  END IF;

  -- Consultar regla semanal del día
  v_dia_semana := EXTRACT(DOW FROM p_fecha)::integer;
  SELECT activo, hora_inicio, hora_fin, cupos_por_hora
  INTO v_cfg
  FROM public.configuracion_disponibilidad
  WHERE dia_semana = v_dia_semana;
  v_cfg_found := FOUND;

  -- Impedir CUPOS_ESPECIALES sobre un día semanal inactivo
  IF v_tipo = 'CUPOS_ESPECIALES' AND (NOT v_cfg_found OR v_cfg.activo IS FALSE) THEN
    RAISE EXCEPTION 'No se pueden configurar cupos especiales sobre un día semanal inactivo. Usá HORARIO_ESPECIAL si querés habilitar esa fecha.'
      USING ERRCODE = '22023';
  END IF;

  v_updated_at := COALESCE(p_updated_at, now());

  IF p_excepcion_id IS NULL THEN
    INSERT INTO public.configuracion_excepciones (
      fecha,
      tipo,
      hora_inicio,
      hora_fin,
      cupos_por_hora,
      motivo,
      creado_por,
      created_at,
      updated_at
    )
    VALUES (
      p_fecha,
      v_tipo,
      p_hora_inicio,
      p_hora_fin,
      p_cupos_por_hora,
      v_motivo,
      p_creado_por,
      v_updated_at,
      v_updated_at
    )
    ON CONFLICT (fecha) DO UPDATE
      SET tipo = EXCLUDED.tipo,
          hora_inicio = EXCLUDED.hora_inicio,
          hora_fin = EXCLUDED.hora_fin,
          cupos_por_hora = EXCLUDED.cupos_por_hora,
          motivo = EXCLUDED.motivo,
          updated_at = EXCLUDED.updated_at
    RETURNING * INTO v_exc;
  ELSE
    UPDATE public.configuracion_excepciones
    SET fecha = p_fecha,
        tipo = v_tipo,
        hora_inicio = p_hora_inicio,
        hora_fin = p_hora_fin,
        cupos_por_hora = p_cupos_por_hora,
        motivo = v_motivo,
        updated_at = v_updated_at
    WHERE id = p_excepcion_id
    RETURNING * INTO v_exc;
  END IF;

  -- Calcular cupo efectivo para detectar turnos vigentes afectados (SIN cancelar nada)
  IF v_tipo = 'CUPOS_ESPECIALES' THEN
    v_cupos_efectivos := p_cupos_por_hora;
  ELSIF v_tipo = 'HORARIO_ESPECIAL' THEN
    v_cupos_efectivos := COALESCE(p_cupos_por_hora, CASE WHEN v_cfg_found THEN v_cfg.cupos_por_hora ELSE NULL END, 1);
  ELSE
    v_cupos_efectivos := 0;
  END IF;

  -- Calcular excedentes por hora (solo turnos vigentes dentro de la franja activa cuando aplica)
  IF v_tipo IN ('HORARIO_ESPECIAL', 'CUPOS_ESPECIALES') AND v_cupos_efectivos > 0 THEN
    WITH turnos_vigentes AS (
      SELECT
        t.id AS turno_id,
        t.hora_inicio
      FROM public.turnos t
      JOIN public.ordenes_compra oc ON oc.id = t.orden_compra_id
      WHERE t.fecha_turno = p_fecha
        AND t.estado NOT IN ('CANCELADO'::public.status_turno, 'COMPLETADO'::public.status_turno)
        AND UPPER(TRIM(COALESCE(oc.estado, 'PENDIENTE_TURNO'))) NOT IN ('ANULADA', 'ENTREGADO_TOTAL', 'ENTREGADO', 'RECIBIDA')
        AND (
          v_tipo = 'CUPOS_ESPECIALES'
          OR (t.hora_inicio >= p_hora_inicio AND t.hora_inicio < p_hora_fin)
        )
    ),
    por_hora AS (
      SELECT
        hora_inicio,
        COUNT(*)::integer AS turnos_vigentes
      FROM turnos_vigentes
      GROUP BY hora_inicio
      HAVING COUNT(*) > v_cupos_efectivos
      ORDER BY hora_inicio ASC
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'hora', to_char(hora_inicio, 'HH24:MI'),
          'turnos_vigentes', turnos_vigentes,
          'cupo_nuevo', v_cupos_efectivos,
          'excedente', turnos_vigentes - v_cupos_efectivos
        )
      ),
      '[]'::jsonb
    )
    INTO v_excedentes_por_hora
    FROM por_hora;
  END IF;

  -- Construir lista de turnos vigentes afectados (sin cancelar ni modificar ninguno)
  WITH turnos_vigentes AS (
    SELECT
      t.id AS turno_id,
      t.orden_compra_id,
      oc.numero_oc,
      COALESCE(p.nombre, p.razon_social, 'Proveedor') AS proveedor,
      t.fecha_turno,
      t.hora_inicio,
      t.patente_vehiculo,
      t.estado::text AS estado,
      COUNT(*) OVER (PARTITION BY t.hora_inicio)::integer AS total_en_hora
    FROM public.turnos t
    JOIN public.ordenes_compra oc ON oc.id = t.orden_compra_id
    LEFT JOIN public.proveedores p ON p.id = oc.proveedor_id
    WHERE t.fecha_turno = p_fecha
      AND t.estado NOT IN ('CANCELADO'::public.status_turno, 'COMPLETADO'::public.status_turno)
      AND UPPER(TRIM(COALESCE(oc.estado, 'PENDIENTE_TURNO'))) NOT IN ('ANULADA', 'ENTREGADO_TOTAL', 'ENTREGADO', 'RECIBIDA')
  ),
  afectados AS (
    SELECT
      turno_id,
      orden_compra_id,
      numero_oc,
      proveedor,
      fecha_turno,
      to_char(hora_inicio, 'HH24:MI') AS hora_inicio,
      patente_vehiculo,
      estado,
      CASE
        WHEN v_tipo = 'CERRADO' THEN 'DIA_CERRADO'
        WHEN v_tipo = 'HORARIO_ESPECIAL' AND (hora_inicio < p_hora_inicio OR hora_inicio >= p_hora_fin) THEN 'FUERA_DE_HORARIO'
        ELSE 'EXCEDE_CUPO'
      END AS motivo_afectacion
    FROM turnos_vigentes
    WHERE v_tipo = 'CERRADO'
       OR (v_tipo = 'HORARIO_ESPECIAL' AND (hora_inicio < p_hora_inicio OR hora_inicio >= p_hora_fin))
       OR (v_tipo IN ('HORARIO_ESPECIAL', 'CUPOS_ESPECIALES') AND v_cupos_efectivos > 0 AND total_en_hora > v_cupos_efectivos)
    ORDER BY hora_inicio ASC, numero_oc ASC
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(afectados)), '[]'::jsonb)
  INTO v_turnos_afectados
  FROM afectados;

  RETURN jsonb_build_object(
    'excepcion', to_jsonb(v_exc),
    'turnos_afectados', v_turnos_afectados,
    'excedentes_por_hora', v_excedentes_por_hora
  );
END;
$$;

REVOKE ALL ON FUNCTION public.guardar_excepcion_disponibilidad(date, text, time, time, integer, text, uuid, uuid, date, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guardar_excepcion_disponibilidad(date, text, time, time, integer, text, uuid, uuid, date, timestamptz)
  TO service_role;

-- 3) Actualizar public.agendar_turno_oc conservando firma exacta, search_path=public y EXECUTE solo service_role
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
  v_cfg_found boolean := false;
  v_exc record;
  v_exc_found boolean := false;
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

  -- Serializar reservas y cambios de excepciones sobre la misma fecha dentro de la transacción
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

  -- 1) Consultar primero si existe excepción puntual para la fecha (prevalece sobre la regla semanal)
  SELECT tipo, hora_inicio, hora_fin, cupos_por_hora
  INTO v_exc
  FROM public.configuracion_excepciones
  WHERE fecha = p_fecha_turno;
  v_exc_found := FOUND;

  -- Mensaje genérico al proveedor: NO exponer el motivo interno
  IF v_exc_found AND v_exc.tipo = 'CERRADO' THEN
    RAISE EXCEPTION 'La fecha seleccionada no está disponible para recepciones.'
      USING ERRCODE = '22023';
  END IF;

  -- 2) Consultar configuración semanal base
  v_dia_semana := EXTRACT(DOW FROM p_fecha_turno)::integer;
  SELECT activo, hora_inicio, hora_fin, cupos_por_hora
  INTO v_cfg
  FROM public.configuracion_disponibilidad
  WHERE dia_semana = v_dia_semana;
  v_cfg_found := FOUND;

  IF v_exc_found AND v_exc.tipo = 'HORARIO_ESPECIAL' THEN
    IF p_hora_inicio < v_exc.hora_inicio OR p_hora_inicio >= v_exc.hora_fin THEN
      RAISE EXCEPTION 'El horario % hs está fuera de la franja habilitada (% a %).',
        to_char(p_hora_inicio, 'HH24:MI'),
        to_char(v_exc.hora_inicio, 'HH24:MI'),
        to_char(v_exc.hora_fin, 'HH24:MI')
        USING ERRCODE = '22023';
    END IF;

    v_cupos_por_hora := COALESCE(
      v_exc.cupos_por_hora,
      CASE WHEN v_cfg_found THEN v_cfg.cupos_por_hora ELSE NULL END,
      1
    );
  ELSE
    IF v_cfg_found THEN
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

    IF v_exc_found AND v_exc.tipo = 'CUPOS_ESPECIALES' THEN
      v_cupos_por_hora := v_exc.cupos_por_hora;
    END IF;
  END IF;

  -- Contar cupos ocupados en public.turnos (fuente única de verdad)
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

REVOKE ALL ON FUNCTION public.agendar_turno_oc(uuid, date, time, text, text, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agendar_turno_oc(uuid, date, time, text, text, date)
  TO service_role;

COMMIT;
