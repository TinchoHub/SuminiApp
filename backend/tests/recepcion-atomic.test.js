import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const OP_ID = '55555555-5555-4555-8555-555555555555';
const OC_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const PROD_ID = '33333333-3333-4333-8333-333333333333';

function buildRecepcionMock({ rpcImpl }) {
  const updateSpies = {
    orden_compra_items: vi.fn(),
    productos: vi.fn(),
    ordenes_compra: vi.fn()
  };

  const ocRow = {
    id: OC_ID,
    numero_oc: 'OC-2026-100',
    estado: 'TURNO_CONFIRMADO',
    orden_compra_items: [
      {
        id: ITEM_ID,
        orden_compra_id: OC_ID,
        producto_id: PROD_ID,
        cantidad_solicitada: 10,
        cantidad_recibida: 0
      }
    ]
  };

  const rpcSpy = vi.fn(rpcImpl);

  const supabase = {
    rpc: rpcSpy,
    auth: {
      async getUser(token) {
        if (token !== 'token-op') return { data: { user: null }, error: { message: 'Invalid' } };
        return { data: { user: { id: OP_ID, email: 'op@sumini.test' } }, error: null };
      }
    },
    from(table) {
      let op = 'select';
      const builder = {
        select() {
          return builder;
        },
        update(payload) {
          op = 'update';
          if (updateSpies[table]) updateSpies[table](payload);
          return builder;
        },
        insert() {
          op = 'insert';
          return builder;
        },
        eq() {
          return builder;
        },
        maybeSingle() {
          if (table === 'perfiles') {
            return Promise.resolve({ data: { nombre: 'Operador', rol: 'DEPOSITO' }, error: null });
          }
          if (table === 'rol_permisos') {
            return Promise.resolve({ data: { modulo_id: 'RECEPCION_MERCADERIA' }, error: null });
          }
          if (table === 'ordenes_compra') {
            return Promise.resolve({ data: ocRow, error: null });
          }
          if (table === 'productos') {
            return Promise.resolve({ data: { stock: 10 }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single() {
          if (table === 'ordenes_compra') {
            return Promise.resolve({ data: { ...ocRow, estado: 'ENTREGADO_TOTAL' }, error: null });
          }
          return Promise.resolve({ data: {}, error: null });
        },
        then(resolve, reject) {
          if (table === 'orden_compra_items' && op === 'select') {
            return Promise.resolve({
              data: [{ cantidad_solicitada: 10, cantidad_recibida: 10 }],
              error: null
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return builder;
    }
  };

  const app = createApp({ supabaseClient: supabase, enableRateLimit: false });
  return { app, rpcSpy, updateSpies };
}

describe('POST /api/ordenes-compra/:id/recibir — estrictamente atómico vía RPC (sin fallback)', () => {
  it('falla con 503 si la RPC registrar_recepcion_oc no existe y NO ejecuta writes parciales de fallback', async () => {
    const { app, updateSpies } = buildRecepcionMock({
      rpcImpl: async () => ({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.registrar_recepcion_oc' }
      })
    });

    const res = await request(app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-op')
      .send({
        numero_remito: 'REM-01',
        items: [{ item_id: ITEM_ID, cantidad_ingresada: 5 }]
      });

    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
    expect(updateSpies.orden_compra_items).not.toHaveBeenCalled();
    expect(updateSpies.productos).not.toHaveBeenCalled();
    expect(updateSpies.ordenes_compra).not.toHaveBeenCalled();
  });

  it('mapea errores de negocio de la RPC: P0001 -> 409, P0002 -> 404, 22023 -> 400', async () => {
    const cerr = buildRecepcionMock({
      rpcImpl: async () => ({
        data: null,
        error: { code: 'P0001', message: 'La Orden de Compra ya está entregada totalmente o anulada' }
      })
    });
    const res409 = await request(cerr.app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-op')
      .send({ items: [{ item_id: ITEM_ID, cantidad_ingresada: 5 }] });
    expect(res409.status).toBe(409);

    const notFound = buildRecepcionMock({
      rpcImpl: async () => ({
        data: null,
        error: { code: 'P0002', message: 'Orden de Compra no encontrada' }
      })
    });
    const res404 = await request(notFound.app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-op')
      .send({ items: [{ item_id: ITEM_ID, cantidad_ingresada: 5 }] });
    expect(res404.status).toBe(404);

    const badInput = buildRecepcionMock({
      rpcImpl: async () => ({
        data: null,
        error: { code: '22023', message: 'El ítem no pertenece a la Orden de Compra' }
      })
    });
    const res400 = await request(badInput.app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-op')
      .send({ items: [{ item_id: ITEM_ID, cantidad_ingresada: 5 }] });
    expect(res400.status).toBe(400);
  });

  it('rechaza cantidades decimales no enteras con 400 antes de invocar la RPC', async () => {
    const { app, rpcSpy } = buildRecepcionMock({
      rpcImpl: async () => ({ data: { estado: 'ENTREGADO_PARCIAL' }, error: null })
    });

    const res = await request(app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-op')
      .send({ items: [{ item_id: ITEM_ID, cantidad_ingresada: 2.5 }] });

    expect(res.status).toBe(400);
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('cuando la RPC tiene éxito, actualiza únicamente vía registrar_recepcion_oc y devuelve 200', async () => {
    const { app, rpcSpy, updateSpies } = buildRecepcionMock({
      rpcImpl: async () => ({
        data: { estado: 'ENTREGADO_TOTAL', total_solicitado: 10, total_recibido: 10, detalle: [] },
        error: null
      })
    });

    const res = await request(app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-op')
      .send({
        numero_remito: 'REM-100',
        observaciones: 'Conforme',
        items: [{ item_id: ITEM_ID, cantidad_ingresada: 10 }]
      });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.estado).toBe('ENTREGADO_TOTAL');
    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(rpcSpy).toHaveBeenCalledWith('registrar_recepcion_oc', {
      p_orden_compra_id: OC_ID,
      p_items: [{ item_id: ITEM_ID, cantidad_ingresada: 10 }],
      p_recibido_por: 'Operador',
      p_usuario_id: OP_ID,
      p_numero_remito: 'REM-100',
      p_observaciones: 'Conforme'
    });
    expect(updateSpies.orden_compra_items).not.toHaveBeenCalled();
    expect(updateSpies.productos).not.toHaveBeenCalled();
    expect(updateSpies.ordenes_compra).not.toHaveBeenCalled();
  });
});
