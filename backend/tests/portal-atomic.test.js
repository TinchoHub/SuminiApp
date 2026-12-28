import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const OC_1 = '11111111-1111-4111-8111-111111111111';
const OC_2 = '22222222-2222-4222-8222-222222222222';

function buildPortalMock({ turnosRows = [], rpcImpl } = {}) {
  const ocUpdateSpy = vi.fn();
  const rpcSpy = vi.fn(
    rpcImpl ||
      (async () => ({
        data: {
          oc_id: OC_1,
          estado: 'TURNO_SOLICITADO',
          turno: {
            id: '99999999-9999-4999-8999-999999999999',
            orden_compra_id: OC_1,
            fecha_turno: '2099-12-07',
            hora_inicio: '09:00:00',
            hora_fin: '10:00:00',
            patente_vehiculo: 'AA123BB',
            datos_chofer: null,
            estado: 'SOLICITADO'
          }
        },
        error: null
      }))
  );

  const supabase = {
    rpc: rpcSpy,
    from(table) {
      const filters = [];
      const builder = {
        select() {
          return builder;
        },
        update(payload) {
          if (table === 'ordenes_compra') ocUpdateSpy(payload);
          return builder;
        },
        insert() {
          return builder;
        },
        eq(col, val) {
          filters.push({ op: 'eq', col, val });
          return builder;
        },
        neq(col, val) {
          filters.push({ op: 'neq', col, val });
          return builder;
        },
        order() {
          return builder;
        },
        maybeSingle() {
          if (table === 'configuracion_disponibilidad') {
            return Promise.resolve({
              data: {
                dia_semana: 1,
                nombre_dia: 'Lunes',
                hora_inicio: '08:00',
                hora_fin: '11:00',
                cupos_por_hora: 1,
                activo: true
              },
              error: null
            });
          }
          if (table === 'ordenes_compra') {
            return Promise.resolve({
              data: {
                id: OC_1,
                numero_oc: 'OC-1',
                estado: 'PENDIENTE_TURNO',
                token_acceso: 'secret-token-123456',
                fecha_limite_entrega: '2099-12-31'
              },
              error: null
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single() {
          return Promise.resolve({
            data: { id: OC_1, numero_oc: 'OC-1', estado: 'TURNO_SOLICITADO' },
            error: null
          });
        },
        then(resolve, reject) {
          if (table === 'turnos') {
            const filtered = turnosRows.filter((row) =>
              filters.every((f) =>
                f.op === 'eq' ? row[f.col] === f.val : row[f.col] !== f.val
              )
            );
            return Promise.resolve({ data: filtered, error: null }).then(resolve, reject);
          }
          // ordenes_compra NO debe ser fuente de cupos (devolvemos [] intencionalmente)
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return builder;
    }
  };

  const app = createApp({ supabaseClient: supabase, enableRateLimit: false });
  return { app, rpcSpy, ocUpdateSpy };
}

describe('Portal público — disponibilidad desde turnos y agendamiento vía RPC agendar_turno_oc', () => {
  it('GET /api/public/disponibilidad-horaria calcula cupos ocupados leyendo public.turnos (no ordenes_compra)', async () => {
    const { app } = buildPortalMock({
      turnosRows: [
        {
          orden_compra_id: OC_2,
          fecha_turno: '2099-12-07',
          hora_inicio: '09:00:00',
          estado: 'CONFIRMADO',
          ordenes_compra: { estado: 'TURNO_CONFIRMADO' }
        }
      ]
    });

    const res = await request(app).get('/api/public/disponibilidad-horaria?fecha=2099-12-07');
    expect(res.status).toBe(200);
    const slot09 = res.body.data.slots.find((s) => s.hora === '09:00');
    const slot10 = res.body.data.slots.find((s) => s.hora === '10:00');
    expect(slot09.ocupados).toBe(1);
    expect(slot09.disponibles).toBe(0);
    expect(slot09.habilitado).toBe(false);
    expect(slot10.disponibles).toBe(1);
    expect(slot10.habilitado).toBe(true);
  });

  it('POST /api/portal/agendar-turno delega en agendar_turno_oc y NO actualiza columnas duplicadas en ordenes_compra', async () => {
    const { app, rpcSpy, ocUpdateSpy } = buildPortalMock();

    const res = await request(app).post('/api/portal/agendar-turno').send({
      orden_compra_id: OC_1,
      token_acceso: 'secret-token-123456',
      fecha_turno: '2099-12-07',
      hora_inicio: '09:00',
      patente_vehiculo: 'aa123bb'
    });

    expect(res.status).toBe(200);
    expect(rpcSpy).toHaveBeenCalledWith(
      'agendar_turno_oc',
      expect.objectContaining({
        p_orden_compra_id: OC_1,
        p_fecha_turno: '2099-12-07',
        p_hora_inicio: '09:00',
        p_patente_vehiculo: 'AA123BB'
      })
    );
    expect(ocUpdateSpy).not.toHaveBeenCalled();
  });

  it('POST /api/portal/agendar-turno devuelve 503 si falta la RPC y 409 ante conflicto de cupo (P0001)', async () => {
    const missing = buildPortalMock({
      rpcImpl: async () => ({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.agendar_turno_oc' }
      })
    });
    const res503 = await request(missing.app).post('/api/portal/agendar-turno').send({
      orden_compra_id: OC_1,
      token_acceso: 'secret-token-123456',
      fecha_turno: '2099-12-07',
      hora_inicio: '09:00',
      patente_vehiculo: 'AA123BB'
    });
    expect(res503.status).toBe(503);

    const conflict = buildPortalMock({
      rpcImpl: async () => ({
        data: null,
        error: { code: 'P0001', message: 'El horario de las 09:00 hs ya se encuentra completo.' }
      })
    });
    const res409 = await request(conflict.app).post('/api/portal/agendar-turno').send({
      orden_compra_id: OC_1,
      token_acceso: 'secret-token-123456',
      fecha_turno: '2099-12-07',
      hora_inicio: '09:00',
      patente_vehiculo: 'AA123BB'
    });
    expect(res409.status).toBe(409);
  });
});
