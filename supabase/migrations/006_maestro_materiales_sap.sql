-- ============================================================================
-- SuminiApp - Migración 006: Maestro de materiales SAP e importación atómica
-- Fecha: 2026-12-29
--
-- Objetivo:
--   1. Agregar material_antiguo (referencia SAP, no único) y updated_at a
--      public.productos sin alterar productos.stock ni registrar_recepcion_oc.
--   2. Registrar el permiso dedicado CATALOGOS_IMPORTAR en public.modulos.
--   3. Crear tabla de auditoría public.importaciones_productos con RLS activo
--      y acceso exclusivo para service_role.
--   4. Crear RPC atómica public.importar_maestro_productos con advisory lock,
--      validación completa en SQL (vacíos, largos, saltos de línea, duplicados),
--      cálculo de conteos dentro de la transacción tras el bloqueo, UPSERT
--      idempotente preservando unidad_medida y stock existentes, y auditoría
--      en la misma transacción (todo o nada).
-- ============================================================================

BEGIN;

-- 1) Columnas adicionales en public.productos
ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS material_antiguo text NULL;

ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_productos_material_antiguo
  ON public.productos (material_antiguo)
  WHERE material_antiguo IS NOT NULL;

-- 2) Permiso RBAC específico para importación masiva
INSERT INTO public.modulos (id, nombre, categoria)
VALUES ('CATALOGOS_IMPORTAR', 'Importar Maestro de Materiales', 'Catálogos')
ON CONFLICT (id) DO NOTHING;

-- 3) Tabla de auditoría de importaciones (RLS activo, solo service_role)
CREATE TABLE IF NOT EXISTS public.importaciones_productos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NULL REFERENCES public.perfiles(id) ON DELETE SET NULL,
  usuario_nombre text NOT NULL,
  nombre_archivo text NOT NULL,
  archivo_hash text NOT NULL,
  total_filas integer NOT NULL CHECK (total_filas >= 0),
  creados integer NOT NULL CHECK (creados >= 0),
  actualizados integer NOT NULL CHECK (actualizados >= 0),
  sin_cambios integer NOT NULL CHECK (sin_cambios >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_importaciones_nombre_no_vacio CHECK (length(trim(nombre_archivo)) > 0),
  CONSTRAINT chk_importaciones_hash_no_vacio CHECK (length(trim(archivo_hash)) > 0)
);

CREATE INDEX IF NOT EXISTS idx_importaciones_productos_created_at
  ON public.importaciones_productos (created_at DESC);

ALTER TABLE public.importaciones_productos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.importaciones_productos FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.importaciones_productos TO service_role;

-- 4) RPC atómica para importar maestro de materiales SAP (todo o nada)
CREATE OR REPLACE FUNCTION public.importar_maestro_productos(
  p_items jsonb,
  p_nombre_archivo text,
  p_archivo_hash text,
  p_usuario_id uuid DEFAULT NULL,
  p_usuario_nombre text DEFAULT 'Sistema'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_len integer;
  v_nombre_archivo text;
  v_archivo_hash text;
  v_usuario_nombre text;
  v_invalido record;
  v_dup_sku text;
  v_total integer := 0;
  v_creados integer := 0;
  v_actualizados integer := 0;
  v_sin_cambios integer := 0;
  v_now timestamptz := now();
  v_imp public.importaciones_productos%ROWTYPE;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Debe enviar una lista válida de materiales para importar.'
      USING ERRCODE = '22023';
  END IF;

  v_len := jsonb_array_length(p_items);
  IF v_len < 1 THEN
    RAISE EXCEPTION 'El archivo no contiene materiales válidos para importar.'
      USING ERRCODE = '22023';
  END IF;

  IF v_len > 20000 THEN
    RAISE EXCEPTION 'La importación supera el máximo permitido de 20.000 materiales.'
      USING ERRCODE = '22023';
  END IF;

  v_nombre_archivo := NULLIF(trim(COALESCE(p_nombre_archivo, '')), '');
  IF v_nombre_archivo IS NULL OR length(v_nombre_archivo) > 255 THEN
    RAISE EXCEPTION 'Nombre de archivo inválido para registrar la importación.'
      USING ERRCODE = '22023';
  END IF;

  v_archivo_hash := NULLIF(trim(COALESCE(p_archivo_hash, '')), '');
  IF v_archivo_hash IS NULL OR length(v_archivo_hash) > 128 THEN
    RAISE EXCEPTION 'Hash de archivo inválido para registrar la importación.'
      USING ERRCODE = '22023';
  END IF;

  v_usuario_nombre := COALESCE(NULLIF(trim(COALESCE(p_usuario_nombre, '')), ''), 'Sistema');

  -- Serializar importaciones concurrentes del maestro dentro de la transacción
  PERFORM pg_advisory_xact_lock(hashtext('suminiapp:importar_productos'));

  -- Validar vacíos, largos máximos, formato de código y ausencia de caracteres de control
  WITH parsed AS (
    SELECT
      ord::integer AS pos,
      upper(trim(COALESCE(elem->>'sku', ''))) AS sku,
      trim(COALESCE(elem->>'descripcion', '')) AS descripcion,
      (elem ? 'material_antiguo') AS has_material_antiguo,
      CASE
        WHEN elem ? 'material_antiguo' THEN NULLIF(trim(COALESCE(elem->>'material_antiguo', '')), '')
        ELSE NULL
      END AS material_antiguo
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
  )
  SELECT pos, sku, descripcion, material_antiguo
  INTO v_invalido
  FROM parsed
  WHERE sku = ''
     OR length(sku) > 60
     OR sku ~ '[[:cntrl:]]'
     OR sku !~ '^[A-Z0-9][A-Z0-9._/-]{0,59}$'
     OR descripcion = ''
     OR length(descripcion) > 250
     OR descripcion ~ '[[:cntrl:]]'
     OR (
       has_material_antiguo
       AND material_antiguo IS NOT NULL
       AND (length(material_antiguo) > 60 OR material_antiguo ~ '[[:cntrl:]]')
     )
  ORDER BY pos
  LIMIT 1;

  IF FOUND THEN
    IF v_invalido.sku = ''
       OR length(v_invalido.sku) > 60
       OR v_invalido.sku ~ '[[:cntrl:]]'
       OR v_invalido.sku !~ '^[A-Z0-9][A-Z0-9._/-]{0,59}$' THEN
      RAISE EXCEPTION 'Código de material inválido (solo letras, números y . _ / -, sin espacios ni control, máx. 60 caracteres) en el registro %.', v_invalido.pos
        USING ERRCODE = '22023';
    ELSIF v_invalido.descripcion = '' OR length(v_invalido.descripcion) > 250 OR v_invalido.descripcion ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'Descripción inválida (vacía, mayor a 250 caracteres o con caracteres de control) para el material %.', v_invalido.sku
        USING ERRCODE = '22023';
    ELSE
      RAISE EXCEPTION 'Material antiguo inválido (mayor a 60 caracteres o con caracteres de control) para el material %.', v_invalido.sku
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Validar ausencia de códigos duplicados dentro del lote recibido
  WITH parsed AS (
    SELECT upper(trim(COALESCE(elem->>'sku', ''))) AS sku
    FROM jsonb_array_elements(p_items) AS elem
  )
  SELECT sku
  INTO v_dup_sku
  FROM parsed
  GROUP BY sku
  HAVING COUNT(*) > 1
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'El lote contiene el código de material duplicado: %.', v_dup_sku
      USING ERRCODE = '22023';
  END IF;

  -- Calcular conteos exactos dentro de la transacción, DESPUÉS del bloqueo.
  -- Si la clave material_antiguo no viene en el item, se preserva el valor actual en base.
  WITH incoming AS (
    SELECT
      upper(trim(elem->>'sku')) AS sku,
      trim(elem->>'descripcion') AS descripcion,
      (elem ? 'material_antiguo') AS has_material_antiguo,
      CASE
        WHEN elem ? 'material_antiguo' THEN NULLIF(trim(COALESCE(elem->>'material_antiguo', '')), '')
        ELSE NULL
      END AS material_antiguo
    FROM jsonb_array_elements(p_items) AS elem
  ),
  classified AS (
    SELECT
      CASE
        WHEN p.id IS NULL THEN 'CREAR'
        WHEN p.descripcion IS DISTINCT FROM i.descripcion
          OR (i.has_material_antiguo AND p.material_antiguo IS DISTINCT FROM i.material_antiguo)
          THEN 'ACTUALIZAR'
        ELSE 'SIN_CAMBIOS'
      END AS accion
    FROM incoming i
    LEFT JOIN public.productos p ON p.sku = i.sku
  )
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE accion = 'CREAR')::integer,
    COUNT(*) FILTER (WHERE accion = 'ACTUALIZAR')::integer,
    COUNT(*) FILTER (WHERE accion = 'SIN_CAMBIOS')::integer
  INTO v_total, v_creados, v_actualizados, v_sin_cambios
  FROM classified;

  -- UPSERT masivo atómico:
  -- - Nuevos usan UNIDAD y stock 0 (y material_antiguo NULL si no vino mapeado).
  -- - Existentes conservan id, unidad_medida y stock; si material_antiguo no vino mapeado,
  --   conservan su material_antiguo actual; si vino mapeado vacío, se limpia a NULL.
  WITH incoming AS (
    SELECT
      upper(trim(elem->>'sku')) AS sku,
      trim(elem->>'descripcion') AS descripcion,
      (elem ? 'material_antiguo') AS has_material_antiguo,
      CASE
        WHEN elem ? 'material_antiguo' THEN NULLIF(trim(COALESCE(elem->>'material_antiguo', '')), '')
        ELSE NULL
      END AS material_antiguo
    FROM jsonb_array_elements(p_items) AS elem
  ),
  updated AS (
    UPDATE public.productos p
    SET descripcion = i.descripcion,
        material_antiguo = CASE
          WHEN i.has_material_antiguo THEN i.material_antiguo
          ELSE p.material_antiguo
        END,
        updated_at = v_now
    FROM incoming i
    WHERE p.sku = i.sku
      AND (
        p.descripcion IS DISTINCT FROM i.descripcion
        OR (i.has_material_antiguo AND p.material_antiguo IS DISTINCT FROM i.material_antiguo)
      )
    RETURNING p.sku
  )
  INSERT INTO public.productos (
    sku,
    descripcion,
    material_antiguo,
    unidad_medida,
    stock,
    updated_at
  )
  SELECT
    i.sku,
    i.descripcion,
    CASE WHEN i.has_material_antiguo THEN i.material_antiguo ELSE NULL END,
    'UNIDAD',
    0,
    v_now
  FROM incoming i
  WHERE NOT EXISTS (
    SELECT 1 FROM public.productos p WHERE p.sku = i.sku
  )
  ON CONFLICT (sku) DO UPDATE
    SET descripcion = EXCLUDED.descripcion,
        material_antiguo = CASE
          WHEN EXISTS (
            SELECT 1
            FROM jsonb_array_elements(p_items) AS e
            WHERE upper(trim(e->>'sku')) = EXCLUDED.sku
              AND (e ? 'material_antiguo')
          ) THEN EXCLUDED.material_antiguo
          ELSE public.productos.material_antiguo
        END,
        updated_at = v_now;

  -- Registrar auditoría en la misma transacción
  INSERT INTO public.importaciones_productos (
    usuario_id,
    usuario_nombre,
    nombre_archivo,
    archivo_hash,
    total_filas,
    creados,
    actualizados,
    sin_cambios,
    created_at
  )
  VALUES (
    p_usuario_id,
    v_usuario_nombre,
    v_nombre_archivo,
    v_archivo_hash,
    v_total,
    v_creados,
    v_actualizados,
    v_sin_cambios,
    v_now
  )
  RETURNING * INTO v_imp;

  RETURN jsonb_build_object(
    'importacion', to_jsonb(v_imp),
    'total_filas', v_total,
    'creados', v_creados,
    'actualizados', v_actualizados,
    'sin_cambios', v_sin_cambios
  );
END;
$$;

REVOKE ALL ON FUNCTION public.importar_maestro_productos(jsonb, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.importar_maestro_productos(jsonb, text, text, uuid, text)
  TO service_role;

COMMIT;
