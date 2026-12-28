-- =============================================================================
-- 002_rls_and_security_hardening.sql
--
-- PRERREQUISITO OBLIGATORIO EN PRODUCCIÓN:
--   Commit 1 (GET /api/me en Render + App.jsx migrado en Vercel) DEBE estar
--   desplegado y verificado ANTES de ejecutar esta migración, ya que elimina
--   las políticas y lecturas temporales de perfiles y rol_permisos para
--   authenticated.
--
-- QUÉ HACE:
--   1. Habilita RLS en todas las tablas del esquema public.
--   2. Elimina todas las políticas permisivas y temporales en public.
--   3. Revoca todos los privilegios de PUBLIC, anon y authenticated sobre
--      tablas y secuencias en public (y default privileges futuros).
--   4. Garantiza privilegios completos para service_role (backend Express).
--   5. Endurece public.handle_new_user(): SET search_path = public, rol fijo
--      en 'DEPOSITO' (nunca desde raw_user_meta_data) y REVOKE EXECUTE público.
-- =============================================================================

BEGIN;

-- 1. Habilitar RLS en todas las tablas de public
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END
$$;

-- 2. Eliminar todas las políticas RLS anteriores y temporales en public
--    (con RLS activo y sin políticas, anon/authenticated no tienen acceso;
--     el backend opera exclusivamente vía service_role)
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END
$$;

-- 3. Revocar todos los permisos de tabla y secuencia a PUBLIC, anon y authenticated
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;

-- 4. Asegurar acceso completo para service_role (backend Express)
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON SEQUENCES TO service_role;

-- 5. Endurecer handle_new_user():
--    - SET search_path = public (previene hijacking en SECURITY DEFINER)
--    - Rol siempre 'DEPOSITO' (NUNCA desde raw_user_meta_data editable por el usuario)
--    - Revocar EXECUTE a PUBLIC, anon y authenticated (solo trigger interno)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  INSERT INTO public.perfiles (id, nombre, rol)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'nombre'), ''), NEW.email),
    'DEPOSITO'
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

COMMIT;
