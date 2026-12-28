import { describe, it, expect, afterAll } from 'vitest';
import { createTestDbPool } from '../helpers/testDb.js';

const EXPECTED_BASE_TABLES = [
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

describe('Conexión a Supabase/Postgres de prueba (smoke test)', () => {
  let pool;

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it('pasa el guard anti-producción, conecta y verifica el esquema base 000', async () => {
    pool = createTestDbPool();

    const ping = await pool.query('SELECT 1 AS ok');
    expect(ping.rows[0].ok).toBe(1);

    const tablesRes = await pool.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    const actualTables = tablesRes.rows.map((r) => r.tablename);

    for (const table of EXPECTED_BASE_TABLES) {
      expect(actualTables).toContain(table);
    }
  });
});
