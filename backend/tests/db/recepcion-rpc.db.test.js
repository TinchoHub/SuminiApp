import crypto from 'crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { createTestDbPool } from '../helpers/testDb.js';

describe('RPC registrar_recepcion_oc y tabla recepciones (Postgres real)', () => {
  const pool = createTestDbPool();

  afterAll(async () => {
    await pool.end();
  });

  async function seedOrdenFixture({ estadoOc = 'TURNO_CONFIRMADO', items = [{ solicitada: 10 }] } = {}) {
    const suffix = crypto.randomUUID().slice(0, 8);
    const provRes = await pool.query(
      `INSERT INTO public.proveedores (nombre, email_contacto)
       VALUES ($1, $2)
       RETURNING id`,
      [`Prov Test ${suffix}`, `prov-${suffix}@test.local`]
    );
    const proveedorId = provRes.rows[0].id;

    const ocRes = await pool.query(
      `INSERT INTO public.ordenes_compra (
         numero_oc, proveedor_id, fecha_emision, fecha_limite_entrega, estado, token_acceso
       )
       VALUES ($1, $2, CURRENT_DATE, CURRENT_DATE + 7, $3, $4)
       RETURNING id`,
      [`OC-TEST-${suffix}`, proveedorId, estadoOc, crypto.randomUUID()]
    );
    const ocId = ocRes.rows[0].id;

    const turnoRes = await pool.query(
      `INSERT INTO public.turnos (
         orden_compra_id, fecha_turno, hora_inicio, hora_fin, patente_vehiculo, estado
       )
       VALUES ($1, CURRENT_DATE + 1, '09:00', '10:00', 'AA123BB', 'CONFIRMADO'::public.status_turno)
       RETURNING id`,
      [ocId]
    );
    const turnoId = turnoRes.rows[0].id;

    const createdItems = [];
    for (let i = 0; i < items.length; i += 1) {
      const stockInicial = items[i].stockInicial ?? 10;
      const prodRes = await pool.query(
        `INSERT INTO public.productos (sku, descripcion, unidad_medida, stock)
         VALUES ($1, $2, 'UNIDAD', $3)
         RETURNING id, stock`,
        [`SKU-${suffix}-${i}`, `Producto ${suffix}-${i}`, stockInicial]
      );
      const productoId = prodRes.rows[0].id;

      const itemRes = await pool.query(
        `INSERT INTO public.orden_compra_items (
           orden_compra_id, producto_id, cantidad_solicitada, cantidad_recibida
         )
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [ocId, productoId, items[i].solicitada, items[i].recibida ?? 0]
      );

      createdItems.push({
        itemId: itemRes.rows[0].id,
        productoId,
        stockInicial,
        solicitada: items[i].solicitada
      });
    }

    const cleanup = async () => {
      await pool.query('DELETE FROM public.ordenes_compra WHERE id = $1', [ocId]);
      for (const it of createdItems) {
        await pool.query('DELETE FROM public.productos WHERE id = $1', [it.productoId]);
      }
      await pool.query('DELETE FROM public.proveedores WHERE id = $1', [proveedorId]);
    };

    return { proveedorId, ocId, turnoId, items: createdItems, cleanup };
  }

  async function callRecepcionRpc(clientOrPool, { ocId, items, remito = 'R-001', obs = null }) {
    return clientOrPool.query(
      `SELECT public.registrar_recepcion_oc($1::uuid, $2::jsonb, $3::text, $4::uuid, $5::text, $6::text) AS res`,
      [ocId, JSON.stringify(items), 'Operador Test', null, remito, obs]
    );
  }

  it('tabla recepciones tiene RLS sin grants públicos, y registrar_recepcion_oc solo es ejecutable por service_role con search_path=public', async () => {
    const tblRes = await pool.query(
      `SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'recepciones'`
    );
    expect(tblRes.rows.length).toBe(1);
    expect(tblRes.rows[0].rowsecurity).toBe(true);

    const grantsRes = await pool.query(
      `SELECT grantee, privilege_type
       FROM information_schema.role_table_grants
       WHERE table_schema = 'public'
         AND table_name = 'recepciones'
         AND grantee IN ('anon', 'authenticated', 'PUBLIC')`
    );
    expect(grantsRes.rows).toEqual([]);

    const fnRes = await pool.query(
      `SELECT p.prosecdef AS security_definer,
              p.proconfig AS config,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'registrar_recepcion_oc'`
    );
    expect(fnRes.rows.length).toBe(1);
    expect(fnRes.rows[0].security_definer).toBe(true);
    expect(fnRes.rows[0].config).toEqual(expect.arrayContaining(['search_path=public']));
    expect(fnRes.rows[0].anon_exec).toBe(false);
    expect(fnRes.rows[0].auth_exec).toBe(false);
    expect(fnRes.rows[0].service_exec).toBe(true);
  });

  it('doble recepción simultánea (concurrencia real): solo una se aplica, stock y recepciones no se duplican', async () => {
    const fx = await seedOrdenFixture({ items: [{ solicitada: 10, stockInicial: 10 }] });
    const c1 = await pool.connect();
    const c2 = await pool.connect();

    try {
      const payload = [{ item_id: fx.items[0].itemId, cantidad_ingresada: 10 }];

      const runAsServiceRole = async (client, remito) => {
        try {
          await client.query('BEGIN');
          await client.query('SET LOCAL ROLE service_role');
          const r = await callRecepcionRpc(client, { ocId: fx.ocId, items: payload, remito });
          await client.query('COMMIT');
          return r.rows[0].res;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        }
      };

      const [r1, r2] = await Promise.allSettled([
        runAsServiceRole(c1, 'REM-A'),
        runAsServiceRole(c2, 'REM-B')
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect(fulfilled[0].value.estado).toBe('ENTREGADO_TOTAL');

      const itemCheck = await pool.query(
        'SELECT cantidad_recibida FROM public.orden_compra_items WHERE id = $1',
        [fx.items[0].itemId]
      );
      expect(Number(itemCheck.rows[0].cantidad_recibida)).toBe(10);

      const prodCheck = await pool.query('SELECT stock FROM public.productos WHERE id = $1', [
        fx.items[0].productoId
      ]);
      expect(prodCheck.rows[0].stock).toBe(20);

      const recCheck = await pool.query(
        'SELECT count(*)::int AS n FROM public.recepciones WHERE orden_compra_id = $1',
        [fx.ocId]
      );
      expect(recCheck.rows[0].n).toBe(1);

      const turnoCheck = await pool.query('SELECT estado::text FROM public.turnos WHERE id = $1', [
        fx.turnoId
      ]);
      expect(turnoCheck.rows[0].estado).toBe('COMPLETADO');
    } finally {
      c1.release();
      c2.release();
      await fx.cleanup();
    }
  });

  it('rechaza recepciones en OC ANULADA o ya ENTREGADO_TOTAL', async () => {
    const fxAnulada = await seedOrdenFixture({ estadoOc: 'ANULADA', items: [{ solicitada: 5 }] });
    const fxCerrada = await seedOrdenFixture({
      estadoOc: 'ENTREGADO_TOTAL',
      items: [{ solicitada: 5, recibida: 5 }]
    });

    try {
      await expect(
        callRecepcionRpc(pool, {
          ocId: fxAnulada.ocId,
          items: [{ item_id: fxAnulada.items[0].itemId, cantidad_ingresada: 5 }]
        })
      ).rejects.toThrow(/anulada|entregada/i);

      await expect(
        callRecepcionRpc(pool, {
          ocId: fxCerrada.ocId,
          items: [{ item_id: fxCerrada.items[0].itemId, cantidad_ingresada: 1 }]
        })
      ).rejects.toThrow(/anulada|entregada/i);
    } finally {
      await fxAnulada.cleanup();
      await fxCerrada.cleanup();
    }
  });

  it('calcula ENTREGADO_TOTAL ítem por ítem (no por suma global)', async () => {
    const fx = await seedOrdenFixture({
      items: [
        { solicitada: 10, stockInicial: 0 },
        { solicitada: 10, stockInicial: 0 }
      ]
    });

    try {
      // Ítem 0 recibe de más (15) e Ítem 1 recibe parcial (5): suma 20 >= 20, pero falta Ítem 1
      const rParcial = await callRecepcionRpc(pool, {
        ocId: fx.ocId,
        items: [
          { item_id: fx.items[0].itemId, cantidad_ingresada: 15 },
          { item_id: fx.items[1].itemId, cantidad_ingresada: 5 }
        ],
        remito: 'REM-1'
      });
      expect(rParcial.rows[0].res.estado).toBe('ENTREGADO_PARCIAL');

      const turnoParcial = await pool.query('SELECT estado::text FROM public.turnos WHERE id = $1', [
        fx.turnoId
      ]);
      expect(turnoParcial.rows[0].estado).toBe('CONFIRMADO');

      // Completar las 5 unidades faltantes del Ítem 1 -> ahora sí ENTREGADO_TOTAL
      const rTotal = await callRecepcionRpc(pool, {
        ocId: fx.ocId,
        items: [{ item_id: fx.items[1].itemId, cantidad_ingresada: 5 }],
        remito: 'REM-2'
      });
      expect(rTotal.rows[0].res.estado).toBe('ENTREGADO_TOTAL');

      const turnoFinal = await pool.query('SELECT estado::text FROM public.turnos WHERE id = $1', [
        fx.turnoId
      ]);
      expect(turnoFinal.rows[0].estado).toBe('COMPLETADO');
    } finally {
      await fx.cleanup();
    }
  });

  it('rechaza item_id inexistente con rollback completo (no aplica cambios parciales)', async () => {
    const fx = await seedOrdenFixture({ items: [{ solicitada: 10, stockInicial: 10 }] });
    const fakeItemId = crypto.randomUUID();

    try {
      await expect(
        callRecepcionRpc(pool, {
          ocId: fx.ocId,
          items: [
            { item_id: fx.items[0].itemId, cantidad_ingresada: 4 },
            { item_id: fakeItemId, cantidad_ingresada: 2 }
          ]
        })
      ).rejects.toThrow(/ítem|item|pertenece/i);

      // Verificar atomicidad: el ítem válido tampoco debe haberse modificado
      const itemCheck = await pool.query(
        'SELECT cantidad_recibida FROM public.orden_compra_items WHERE id = $1',
        [fx.items[0].itemId]
      );
      expect(Number(itemCheck.rows[0].cantidad_recibida)).toBe(0);

      const prodCheck = await pool.query('SELECT stock FROM public.productos WHERE id = $1', [
        fx.items[0].productoId
      ]);
      expect(prodCheck.rows[0].stock).toBe(10);
    } finally {
      await fx.cleanup();
    }
  });

  it('rechaza recepción vacía, cantidades en cero, negativas y decimales no enteros', async () => {
    const fx = await seedOrdenFixture({ items: [{ solicitada: 10, stockInicial: 10 }] });

    try {
      // Vacía
      await expect(callRecepcionRpc(pool, { ocId: fx.ocId, items: [] })).rejects.toThrow();

      // Solo ceros
      await expect(
        callRecepcionRpc(pool, {
          ocId: fx.ocId,
          items: [{ item_id: fx.items[0].itemId, cantidad_ingresada: 0 }]
        })
      ).rejects.toThrow(/mayor a 0/i);

      // Negativa
      await expect(
        callRecepcionRpc(pool, {
          ocId: fx.ocId,
          items: [{ item_id: fx.items[0].itemId, cantidad_ingresada: -3 }]
        })
      ).rejects.toThrow(/negativa/i);

      // Decimal no entero (conflicto con productos.stock integer)
      await expect(
        callRecepcionRpc(pool, {
          ocId: fx.ocId,
          items: [{ item_id: fx.items[0].itemId, cantidad_ingresada: 2.5 }]
        })
      ).rejects.toThrow(/entero/i);
    } finally {
      await fx.cleanup();
    }
  }, 15000);
});
