import crypto from 'crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { createTestDbPool } from '../helpers/testDb.js';

const BASE_TABLES = [
  'configuracion_disponibilidad',
  'modulos',
  'orden_compra_items',
  'ordenes_compra',
  'ordenes_compra_detalles',
  'perfiles',
  'productos',
  'proveedor_productos',
  'proveedores',
  'rol_permisos',
  'roles',
  'turnos'
];

describe('Seguridad real en Postgres: RLS, permisos anon/authenticated y handle_new_user()', () => {
  const pool = createTestDbPool();

  afterAll(async () => {
    await pool.end();
  });

  it('todas las tablas de public tienen RLS habilitado y sin políticas permisivas/temporales', async () => {
    const rlsRes = await pool.query(
      `SELECT tablename, rowsecurity
       FROM pg_tables
       WHERE schemaname = 'public'
       ORDER BY tablename`
    );

    const rlsByTable = new Map(rlsRes.rows.map((r) => [r.tablename, r.rowsecurity]));
    for (const table of BASE_TABLES) {
      expect(rlsByTable.get(table), `RLS debería estar habilitado en public.${table}`).toBe(true);
    }

    const policiesRes = await pool.query(
      `SELECT tablename, policyname
       FROM pg_policies
       WHERE schemaname = 'public'`
    );
    expect(policiesRes.rows).toEqual([]);
  });

  it('anon y authenticated no tienen permisos sobre ninguna tabla de public ni pueden ejecutar queries directas', async () => {
    const grantsRes = await pool.query(
      `SELECT table_name, grantee, privilege_type
       FROM information_schema.role_table_grants
       WHERE table_schema = 'public'
         AND grantee IN ('anon', 'authenticated', 'PUBLIC')`
    );
    expect(grantsRes.rows).toEqual([]);

    // Intento real como anon sobre ordenes_compra -> debe fallar con permission denied (42501)
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE anon');
      await expect(client.query('SELECT * FROM public.ordenes_compra LIMIT 1')).rejects.toMatchObject(
        { code: '42501' }
      );
      await client.query('ROLLBACK');

      // Intento real como authenticated de leer o escalar rol en perfiles -> debe fallar con 42501
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await expect(client.query('SELECT * FROM public.perfiles LIMIT 1')).rejects.toMatchObject({
        code: '42501'
      });
      await client.query('ROLLBACK');

      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await expect(
        client.query(`UPDATE public.perfiles SET rol = 'ADMIN'`)
      ).rejects.toMatchObject({ code: '42501' });
      await client.query('ROLLBACK');
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  });

  it('service_role mantiene acceso completo para que el backend Express siga operando', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE service_role');
      const resPerfiles = await client.query('SELECT count(*)::int AS n FROM public.perfiles');
      const resOrdenes = await client.query('SELECT count(*)::int AS n FROM public.ordenes_compra');
      expect(resPerfiles.rows[0].n).toBeGreaterThanOrEqual(0);
      expect(resOrdenes.rows[0].n).toBeGreaterThanOrEqual(0);
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  });

  it('handle_new_user() tiene search_path=public, no es ejecutable por anon/authenticated e ignora rol en raw_user_meta_data', async () => {
    // 1. Verificar comportamiento real del trigger: inyectar rol='ADMIN' en raw_user_meta_data
    const client = await pool.connect();
    const fakeUserId = crypto.randomUUID();
    const fakeEmail = `atacante-${fakeUserId.slice(0, 8)}@test.local`;

    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO auth.users (
           instance_id, id, aud, role, email, encrypted_password,
           raw_app_meta_data, raw_user_meta_data, created_at, updated_at
         )
         VALUES (
           '00000000-0000-0000-0000-000000000000',
           $1::uuid,
           'authenticated',
           'authenticated',
           $2,
           'not-a-real-hash',
           '{"provider":"email","providers":["email"]}'::jsonb,
           '{"nombre":"Usuario Malicioso","rol":"ADMIN"}'::jsonb,
           now(),
           now()
         )`,
        [fakeUserId, fakeEmail]
      );

      const perfilRes = await client.query(
        `SELECT id, nombre, rol FROM public.perfiles WHERE id = $1::uuid`,
        [fakeUserId]
      );
      expect(perfilRes.rows.length).toBe(1);
      expect(perfilRes.rows[0].nombre).toBe('Usuario Malicioso');
      // NUNCA debe tomar rol='ADMIN' desde raw_user_meta_data
      expect(perfilRes.rows[0].rol).toBe('DEPOSITO');
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }

    // 2. Verificar metadatos de seguridad de la función (search_path y EXECUTE revocado)
    const fnRes = await pool.query(
      `SELECT p.prosecdef AS security_definer,
              p.proconfig AS config,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'handle_new_user'`
    );

    expect(fnRes.rows.length).toBe(1);
    const fn = fnRes.rows[0];
    expect(fn.security_definer).toBe(true);
    expect(fn.config).toEqual(expect.arrayContaining(['search_path=public']));
    expect(fn.anon_exec).toBe(false);
    expect(fn.auth_exec).toBe(false);
  });
});
