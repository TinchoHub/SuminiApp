import crypto from 'crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { createTestDbPool } from '../helpers/testDb.js';

describe('Migracion 006 — importacion atomica de maestro de materiales en Postgres', () => {
  const pool = createTestDbPool();

  afterAll(async () => {
    await pool.end();
  });

  async function runImportRpc(
    executor,
    { items, nombreArchivo = 'planilla_demo.xlsx', hashArchivo, usuarioId = null, usuarioNombre = 'Operador Demo' }
  ) {
    const digest = hashArchivo || crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex');
    return executor.query(
      'SELECT public.importar_maestro_productos($1::jsonb, $2::text, $3::text, $4::uuid, $5::text) AS payload',
      [JSON.stringify(items), nombreArchivo, digest, usuarioId, usuarioNombre]
    );
  }

  async function borrarFixtures(codigos, hashes) {
    if (codigos?.length) {
      await pool.query('DELETE FROM public.productos WHERE sku = ANY($1::text[])', [codigos]).catch(() => {});
    }
    if (hashes?.length) {
      await pool
        .query('DELETE FROM public.importaciones_productos WHERE archivo_hash = ANY($1::text[])', [hashes])
        .catch(() => {});
    }
  }

  it('verifica columnas nuevas en productos, modulo CATALOGOS_IMPORTAR, RLS en importaciones_productos y permisos de la RPC', async () => {
    const cols = await pool.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'productos'
         AND column_name IN ('material_antiguo', 'updated_at')
       ORDER BY column_name`
    );
    expect(cols.rows.map((r) => r.column_name)).toEqual(['material_antiguo', 'updated_at']);

    const modulo = await pool.query(`SELECT id FROM public.modulos WHERE id = 'CATALOGOS_IMPORTAR'`);
    expect(modulo.rows.length).toBe(1);

    const tabla = await pool.query(
      `SELECT c.relrowsecurity AS rls_on,
              has_table_privilege('anon', c.oid, 'SELECT') AS anon_read,
              has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_read,
              has_table_privilege('service_role', c.oid, 'INSERT') AS srv_write
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'importaciones_productos'`
    );
    expect(tabla.rows.length).toBe(1);
    expect(tabla.rows[0].rls_on).toBe(true);
    expect(tabla.rows[0].anon_read).toBe(false);
    expect(tabla.rows[0].auth_read).toBe(false);
    expect(tabla.rows[0].srv_write).toBe(true);

    const rpc = await pool.query(
      `SELECT p.prosecdef AS secdef,
              p.proconfig AS cfg,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS srv_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'importar_maestro_productos'`
    );
    expect(rpc.rows.length).toBe(1);
    expect(rpc.rows[0].secdef).toBe(true);
    expect(rpc.rows[0].cfg).toEqual(expect.arrayContaining(['search_path=public']));
    expect(rpc.rows[0].anon_exec).toBe(false);
    expect(rpc.rows[0].auth_exec).toBe(false);
    expect(rpc.rows[0].srv_exec).toBe(true);
  }, 15000);

  it('conserva ceros iniciales, unidad_medida/stock previos, registra auditoria y reimporta sin duplicar', async () => {
    const tag = crypto.randomUUID().slice(0, 6).toUpperCase();
    const codA = `00010${tag}`;
    const codB = `00020${tag}`;
    const codC = `00030${tag}`;
    const h1 = crypto.createHash('sha256').update(`run1-${tag}`).digest('hex');
    const h2 = crypto.createHash('sha256').update(`run2-${tag}`).digest('hex');

    try {
      await pool.query(
        `INSERT INTO public.productos (sku, descripcion, unidad_medida, stock)
         VALUES ($1, 'Texto previo', 'METRO', 17)`,
        [codA]
      );

      const lote = [
        { sku: codA, descripcion: 'Cinta aislante azul', material_antiguo: '00991X' },
        { sku: codB, descripcion: 'Precinto plastico 20cm', material_antiguo: '00992Y' },
        { sku: codC, descripcion: 'Etiqueta termica rollo', material_antiguo: null }
      ];

      const primero = await runImportRpc(pool, {
        nombreArchivo: 'demo_1.xlsx',
        hashArchivo: h1,
        items: lote
      });
      const r1 = primero.rows[0].payload;
      expect(r1.total_filas).toBe(3);
      expect(r1.creados).toBe(2);
      expect(r1.actualizados).toBe(1);
      expect(r1.sin_cambios).toBe(0);
      expect(r1.importacion.archivo_hash).toBe(h1);

      const filas = await pool.query(
        `SELECT sku, descripcion, material_antiguo, unidad_medida, stock
         FROM public.productos
         WHERE sku = ANY($1::text[])
         ORDER BY sku`,
        [[codA, codB, codC]]
      );
      expect(filas.rows).toEqual([
        { sku: codA, descripcion: 'Cinta aislante azul', material_antiguo: '00991X', unidad_medida: 'METRO', stock: 17 },
        { sku: codB, descripcion: 'Precinto plastico 20cm', material_antiguo: '00992Y', unidad_medida: 'UNIDAD', stock: 0 },
        { sku: codC, descripcion: 'Etiqueta termica rollo', material_antiguo: null, unidad_medida: 'UNIDAD', stock: 0 }
      ]);

      const segundo = await runImportRpc(pool, {
        nombreArchivo: 'demo_1.xlsx',
        hashArchivo: h2,
        items: lote
      });
      const r2 = segundo.rows[0].payload;
      expect(r2.creados).toBe(0);
      expect(r2.actualizados).toBe(0);
      expect(r2.sin_cambios).toBe(3);
    } finally {
      await borrarFixtures([codA, codB, codC], [h1, h2]);
    }
  }, 15000);

  it('rechaza vacios, excesos de longitud y repetidos con rollback total', async () => {
    const tag = crypto.randomUUID().slice(0, 6).toUpperCase();
    const codOk = `00040${tag}`;
    const hFail = crypto.createHash('sha256').update(`err-${tag}`).digest('hex');

    try {
      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [
            { sku: codOk, descripcion: 'Item correcto', material_antiguo: null },
            { sku: `00041${tag}`, descripcion: '   ', material_antiguo: null }
          ]
        })
      ).rejects.toMatchObject({ code: '22023' });

      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [{ sku: 'X'.repeat(61), descripcion: 'Demasiado largo', material_antiguo: null }]
        })
      ).rejects.toMatchObject({ code: '22023' });

      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [{ sku: codOk, descripcion: 'Z'.repeat(251), material_antiguo: null }]
        })
      ).rejects.toMatchObject({ code: '22023' });

      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [{ sku: codOk, descripcion: 'Desc ok', material_antiguo: 'M'.repeat(61) }]
        })
      ).rejects.toMatchObject({ code: '22023' });

      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [
            { sku: codOk, descripcion: 'Primero', material_antiguo: null },
            { sku: codOk, descripcion: 'Segundo', material_antiguo: null }
          ]
        })
      ).rejects.toMatchObject({ code: '22023' });

      // Caracteres de control en descripcion o material_antiguo
      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [{ sku: codOk, descripcion: 'Texto con\ttab', material_antiguo: null }]
        })
      ).rejects.toMatchObject({ code: '22023' });

      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [{ sku: codOk, descripcion: 'Texto ok', material_antiguo: 'ANT\x07ERR' }]
        })
      ).rejects.toMatchObject({ code: '22023' });

      // Codigo restringido (sin espacios ni parentesis, evita mapear descripcion como codigo)
      await expect(
        runImportRpc(pool, {
          hashArchivo: hFail,
          items: [{ sku: '(DISC) TONER DEMO', descripcion: 'Desc ok', material_antiguo: null }]
        })
      ).rejects.toMatchObject({ code: '22023' });

      const checkProd = await pool.query('SELECT id FROM public.productos WHERE sku = $1', [codOk]);
      expect(checkProd.rows.length).toBe(0);
      const checkAudit = await pool.query(
        'SELECT id FROM public.importaciones_productos WHERE archivo_hash = $1',
        [hFail]
      );
      expect(checkAudit.rows.length).toBe(0);
    } finally {
      await borrarFixtures([codOk], [hFail]);
    }
  }, 15000);

  it('serializa importaciones paralelas con advisory lock y calcula conteos exactos dentro de la transaccion', async () => {
    const tag = crypto.randomUUID().slice(0, 6).toUpperCase();
    const cA = `00051${tag}`;
    const cB = `00052${tag}`;
    const hA = crypto.createHash('sha256').update(`pA-${tag}`).digest('hex');
    const hB = crypto.createHash('sha256').update(`pB-${tag}`).digest('hex');
    const conn1 = await pool.connect();
    const conn2 = await pool.connect();

    try {
      const items = [
        { sku: cA, descripcion: 'Caja carton mediana', material_antiguo: 'ANT-1' },
        { sku: cB, descripcion: 'Caja carton grande', material_antiguo: 'ANT-2' }
      ];

      const execTx = async (client, hashArchivo) => {
        try {
          await client.query('BEGIN');
          await client.query('SET LOCAL ROLE service_role');
          const res = await runImportRpc(client, { nombreArchivo: 'par.xlsx', hashArchivo, items });
          await client.query('COMMIT');
          return res.rows[0].payload;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        }
      };

      const [res1, res2] = await Promise.all([execTx(conn1, hA), execTx(conn2, hB)]);
      expect(res1.creados + res2.creados).toBe(2);
      expect(res1.sin_cambios + res2.sin_cambios).toBe(2);
      expect(res1.actualizados + res2.actualizados).toBe(0);
    } finally {
      conn1.release();
      conn2.release();
      await borrarFixtures([cA, cB], [hA, hB]);
    }
  }, 20000);

  it('distingue clave material_antiguo ausente (preserva existente) de valor vacio (limpia a NULL) en conteo y UPSERT', async () => {
    const tag = crypto.randomUUID().slice(0, 6).toUpperCase();
    const cod = `00061${tag}`;
    const h1 = crypto.createHash('sha256').update(`ma-1-${tag}`).digest('hex');
    const h2 = crypto.createHash('sha256').update(`ma-2-${tag}`).digest('hex');
    const h3 = crypto.createHash('sha256').update(`ma-3-${tag}`).digest('hex');
    const h4 = crypto.createHash('sha256').update(`ma-4-${tag}`).digest('hex');

    try {
      // Alta inicial con material_antiguo informado
      const r1 = await runImportRpc(pool, {
        nombreArchivo: 'alta.xlsx',
        hashArchivo: h1,
        items: [{ sku: cod, descripcion: 'Desc inicial', material_antiguo: 'ANT-PRESERVAR' }]
      });
      expect(r1.rows[0].payload.creados).toBe(1);

      // Reimportación SIN clave material_antiguo y misma descripción -> sin_cambios = 1, actualizados = 0, conserva ANT-PRESERVAR
      const r2 = await runImportRpc(pool, {
        nombreArchivo: 'sin_col_igual.xlsx',
        hashArchivo: h2,
        items: [{ sku: cod, descripcion: 'Desc inicial' }]
      });
      expect(r2.rows[0].payload.actualizados).toBe(0);
      expect(r2.rows[0].payload.sin_cambios).toBe(1);

      let row = (await pool.query('SELECT descripcion, material_antiguo FROM public.productos WHERE sku = $1', [cod])).rows[0];
      expect(row.material_antiguo).toBe('ANT-PRESERVAR');

      // Reimportación SIN clave material_antiguo y distinta descripción -> actualiza descripción pero conserva ANT-PRESERVAR
      const r3 = await runImportRpc(pool, {
        nombreArchivo: 'sin_col_cambio_desc.xlsx',
        hashArchivo: h3,
        items: [{ sku: cod, descripcion: 'Desc nueva' }]
      });
      expect(r3.rows[0].payload.actualizados).toBe(1);
      expect(r3.rows[0].payload.sin_cambios).toBe(0);

      row = (await pool.query('SELECT descripcion, material_antiguo FROM public.productos WHERE sku = $1', [cod])).rows[0];
      expect(row.descripcion).toBe('Desc nueva');
      expect(row.material_antiguo).toBe('ANT-PRESERVAR');

      // Reimportación CON clave material_antiguo mapeada y celda vacía (null) -> actualiza a NULL
      const r4 = await runImportRpc(pool, {
        nombreArchivo: 'con_col_vacia.xlsx',
        hashArchivo: h4,
        items: [{ sku: cod, descripcion: 'Desc nueva', material_antiguo: null }]
      });
      expect(r4.rows[0].payload.actualizados).toBe(1);
      expect(r4.rows[0].payload.sin_cambios).toBe(0);

      row = (await pool.query('SELECT descripcion, material_antiguo FROM public.productos WHERE sku = $1', [cod])).rows[0];
      expect(row.material_antiguo).toBeNull();
    } finally {
      await borrarFixtures([cod], [h1, h2, h3, h4]);
    }
  }, 15000);
});
