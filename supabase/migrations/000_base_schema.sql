-- =============================================================================
-- 000_base_schema.sql
-- Esquema base exacto reconstruido a partir de la exportación de producción
-- (consultas A-G, definición de handle_new_user y ENUMs).
--
-- USO:
--   - Ejecutar en el proyecto de Supabase DE PRUEBA para replicar la base
--     antes de aplicar las migraciones de endurecimiento (001, 002, ...).
--   - NO ejecutar contra producción (las tablas ya existen allí).
-- =============================================================================

-- 1. Tipos ENUM existentes en producción
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'status_oc'
  ) THEN
    CREATE TYPE public.status_oc AS ENUM (
      'PENDIENTE_TURNO',
      'TURNO_SOLICITADO',
      'TURNO_CONFIRMADO',
      'ENTREGADO',
      'DEMORADO',
      'ENTREGADO_PARCIAL',
      'ENTREGADO_TOTAL'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'status_turno'
  ) THEN
    CREATE TYPE public.status_turno AS ENUM (
      'SOLICITADO',
      'CONFIRMADO',
      'COMPLETADO',
      'CANCELADO'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'user_role'
  ) THEN
    CREATE TYPE public.user_role AS ENUM (
      'ADMIN',
      'COMPRAS',
      'DEPOSITO',
      'REPORTES'
    );
  END IF;
END
$$;

-- 2. Tablas de RBAC y perfiles
CREATE TABLE IF NOT EXISTS public.roles (
  id text PRIMARY KEY,
  nombre text NOT NULL,
  descripcion text,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.modulos (
  id text PRIMARY KEY,
  nombre text NOT NULL,
  categoria text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.rol_permisos (
  rol_id text NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  modulo_id text NOT NULL REFERENCES public.modulos(id) ON DELETE CASCADE,
  PRIMARY KEY (rol_id, modulo_id)
);

CREATE TABLE IF NOT EXISTS public.perfiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nombre text,
  rol text NOT NULL DEFAULT ('DEPOSITO'::public.user_role)::text,
  created_at timestamptz DEFAULT now()
);

-- 3. Catálogos: proveedores, productos y relación N:M
CREATE TABLE IF NOT EXISTS public.proveedores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre character varying,
  email_contacto character varying NOT NULL,
  telefono character varying,
  token_acceso uuid UNIQUE DEFAULT gen_random_uuid(),
  created_at timestamptz DEFAULT now(),
  cuit text,
  razon_social text,
  email text
);

CREATE TABLE IF NOT EXISTS public.productos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku character varying NOT NULL UNIQUE,
  descripcion text NOT NULL,
  created_at timestamptz DEFAULT now(),
  unidad_medida character varying DEFAULT 'UNIDAD'::character varying,
  stock integer DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.proveedor_productos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proveedor_id uuid REFERENCES public.proveedores(id) ON DELETE CASCADE,
  producto_id uuid REFERENCES public.productos(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (proveedor_id, producto_id)
);

-- 4. Órdenes de compra, ítems y turnos
CREATE TABLE IF NOT EXISTS public.ordenes_compra (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  numero_oc character varying NOT NULL UNIQUE,
  proveedor_id uuid NOT NULL REFERENCES public.proveedores(id),
  fecha_emision date NOT NULL DEFAULT CURRENT_DATE,
  fecha_limite_entrega date NOT NULL,
  estado text DEFAULT ('PENDIENTE_TURNO'::public.status_oc)::text,
  created_at timestamptz DEFAULT now(),
  observaciones text,
  token_acceso text,
  datos_chofer text,
  patente_vehiculo text,
  fecha_turno date,
  hora_turno text,
  fecha_recepcion timestamptz,
  recibido_por text
);

CREATE TABLE IF NOT EXISTS public.orden_compra_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden_compra_id uuid REFERENCES public.ordenes_compra(id) ON DELETE CASCADE,
  producto_id uuid REFERENCES public.productos(id),
  cantidad_solicitada numeric NOT NULL,
  cantidad_recibida numeric DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

-- Tabla heredada existente en producción (sin uso activo en backend actual)
CREATE TABLE IF NOT EXISTS public.ordenes_compra_detalles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden_compra_id uuid REFERENCES public.ordenes_compra(id) ON DELETE CASCADE,
  producto_id uuid REFERENCES public.productos(id),
  cantidad_solicitada numeric NOT NULL DEFAULT 0,
  cantidad_recibida numeric NOT NULL DEFAULT 0,
  precio_unitario numeric DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.turnos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden_compra_id uuid NOT NULL UNIQUE REFERENCES public.ordenes_compra(id) ON DELETE CASCADE,
  fecha_turno date NOT NULL,
  hora_inicio time without time zone NOT NULL,
  hora_fin time without time zone NOT NULL,
  muelle integer DEFAULT 1,
  patente_vehiculo character varying,
  datos_chofer text,
  estado public.status_turno DEFAULT 'SOLICITADO'::public.status_turno,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.configuracion_disponibilidad (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dia_semana integer NOT NULL UNIQUE,
  hora_inicio time without time zone NOT NULL,
  hora_fin time without time zone NOT NULL,
  cupos_por_hora integer NOT NULL DEFAULT 2,
  activo boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  nombre_dia text UNIQUE
);

-- 5. Función y trigger originales (tal como existen hoy en producción;
--    se endurecen en la migración 002)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
BEGIN
  INSERT INTO public.perfiles (id, nombre, rol)
  VALUES (
    new.id,
    COALESCE(new.raw_user_meta_data->>'nombre', new.email),
    COALESCE(new.raw_user_meta_data->>'rol', 'DEPOSITO')
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 6. Datos semilla mínimos de roles y módulos (idempotentes, para entorno de prueba)
INSERT INTO public.roles (id, nombre, descripcion) VALUES
  ('ADMIN', 'Administrador', 'Acceso total al sistema'),
  ('COMPRAS', 'Compras', 'Gestión de órdenes de compra y catálogos'),
  ('DEPOSITO', 'Depósito', 'Confirmación de turnos y recepción de mercadería'),
  ('REPORTES', 'Reportes', 'Consulta de órdenes y reportes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.modulos (id, nombre, categoria) VALUES
  ('ORDENES_VER', 'Ver Órdenes de Compra', 'Órdenes'),
  ('ORDENES_CREAR', 'Crear y Editar Órdenes', 'Órdenes'),
  ('TURNO_CONFIRMAR', 'Confirmar Turnos', 'Turnos'),
  ('RECEPCION_MERCADERIA', 'Recepción de Mercadería', 'Depósito'),
  ('CATALOGOS_GESTION', 'Gestión de Catálogos', 'Catálogos'),
  ('CONFIGURACION_CUPOS', 'Configurar Horarios y Cupos', 'Configuración'),
  ('USUARIOS_ABM', 'Administración de Usuarios y Roles', 'Seguridad'),
  ('REPORTES_VER', 'Ver Reportes', 'Reportes')
ON CONFLICT (id) DO NOTHING;
