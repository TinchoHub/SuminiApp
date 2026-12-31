import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const POSTGREST_MAX_ROWS = 1000;

function makeUuid(prefix, n) {
  return `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function buildRangeMock({ proveedores = [], turnos = [], excepciones = [], infiniteTable = null } = {}) {
  const rangeCalls = { proveedores: [], turnos: [] };

  const supabase = {
    auth: {
      async getUser(token) {
        if (token === 'token-admin') {
          return { data: { user: { id: USER_ID, email: 'admin@test.local' } }, error: null };
        }
        return { data: { user: null }, error: { message: 'Invalid token' } };
      }
    },
    from(table) {
      if (table === 'perfiles') {
        const res = {
          data: { id: USER_ID, nombre: 'Admin Demo', rol: 'ADMIN', activo: true },
          error: null
        };
        return {
          select() { return this; },
          eq() { return this; },
          async single() { return res; },
          async maybeSingle() { return res; }
        };
      }

      if (table === 'configuracion_excepciones') {
        let gteFecha = null;
        let lteFecha = null;
        const builder = {
          select() { return builder; },
          order() { return builder; },
          gte(col, val) {
            if (col === 'fecha') gteFecha = val;
            return builder;
          },
          lte(col, val) {
            if (col === 'fecha') lteFecha = val;
            return builder;
          },
          then(resolve, reject) {
            let list = [...excepciones];
            if (gteFecha) list = list.filter((e) => e.fecha >= gteFecha);
            if (lteFecha) list = list.filter((e) => e.fecha <= lteFecha);
            return Promise.resolve({ data: list, error: null }).then(resolve, reject);
          }
        };
        return builder;
      }

      if (table === 'proveedores' || table === 'turnos') {
        const orders = [];
        let rangeWindow = null;
        let gteFecha = null;
        let lteFecha = null;

        const builder = {
          select() { return builder; },
          order(column, { ascending = true } = {}) {
            orders.push({ column, ascending });
            return builder;
          },
          gte(col, val) {
            if (col === 'fecha_turno') gteFecha = val;
            return builder;
          },
          lte(col, val) {
            if (col === 'fecha_turno') lteFecha = val;
            return builder;
          },
          range(from, to) {
            rangeWindow = { from, to };
            rangeCalls[table].push({ from, to });
            return builder;
          },
          then(resolve, reject) {
            if (infiniteTable === table) {
              const from = rangeWindow ? rangeWindow.from : 0;
              const to = rangeWindow ? rangeWindow.to : POSTGREST_MAX_ROWS - 1;
              const size = Math.min(POSTGREST_MAX_ROWS, to - from + 1);
              const batch = Array.from({ length: size }, (_, i) =>
                table === 'proveedores'
                  ? {
                      id: makeUuid('11111111', from + i + 1),
                      nombre: `Prov ${from + i + 1}`,
                      email_contacto: `p${from + i + 1}@demo.test`,
                      created_at: '2026-01-01T00:00:00Z'
                    }
                  : {
                      id: makeUuid('22222222', from + i + 1),
                      fecha_turno: '2026-05-10',
                      hora_inicio: '09:00:00',
                      estado: 'CONFIRMADO',
                      ordenes_compra: { id: 'oc-1', numero_oc: 'OC-1', estado: 'TURNO_CONFIRMADO' }
                    }
              );
              return Promise.resolve({ data: batch, error: null }).then(resolve, reject);
            }

            let list = [...(table === 'proveedores' ? proveedores : turnos)];
            if (table === 'turnos') {
              if (gteFecha) list = list.filter((t) => t.fecha_turno >= gteFecha);
              if (lteFecha) list = list.filter((t) => t.fecha_turno <= lteFecha);
            }

            if (orders.length > 0) {
              list.sort((a, b) => {
                for (const { column, ascending } of orders) {
                  const va = String(a[column] ?? '');
                  const vb = String(b[column] ?? '');
                  if (va < vb) return ascending ? -1 : 1;
                  if (va > vb) return ascending ? 1 : -1;
                }
                return 0;
              });
            }

            let sliced;
            if (rangeWindow) {
              const cappedTo = Math.min(rangeWindow.to, rangeWindow.from + POSTGREST_MAX_ROWS - 1);
              sliced = list.slice(rangeWindow.from, cappedTo + 1);
            } else {
              sliced = list.slice(0, POSTGREST_MAX_ROWS);
            }

            return Promise.resolve({ data: sliced, error: null }).then(resolve, reject);
          }
        };
        return builder;
      }

      throw new Error(`Tabla inesperada en mock: ${table}`);
    }
  };

  const app = createApp({ supabaseClient: supabase, enableRateLimit: false });
  return { app, rangeCalls };
}

describe('Punto 3 — GET /api/proveedores y GET /api/turnos/calendario por rangos con tope de seguridad', () => {
  it('GET /api/proveedores lee más de 1.000 proveedores inventados por rangos sin truncar', async () => {
    const TOTAL = 1250;
    const proveedores = Array.from({ length: TOTAL }, (_, idx) => {
      const n = idx + 1;
      return {
        id: makeUuid('11111111', n),
        nombre: `Proveedor Inventado ${n}`,
        cuit: `30-${String(10000000 + n)}-9`,
        email_contacto: `prov${n}@demo.test`,
        created_at: `2026-01-${String((idx % 28) + 1).padStart(2, '0')}T10:00:00Z`
      };
    });

    const { app, rangeCalls } = buildRangeMock({ proveedores });
    const res = await request(app)
      .get('/api/proveedores')
      .set('Authorization', 'Bearer token-admin');

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.length).toBe(TOTAL);
    expect(rangeCalls.proveedores).toEqual([
      { from: 0, to: 999 },
      { from: 1000, to: 1999 }
    ]);
  });

  it('GET /api/proveedores falla con error claro si se supera el tope máximo de seguridad', async () => {
    const { app } = buildRangeMock({ infiniteTable: 'proveedores' });
    const res = await request(app)
      .get('/api/proveedores')
      .set('Authorization', 'Bearer token-admin');

    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/límite máximo|incompleta/i);
  });

  it('GET /api/turnos/calendario lee más de 1.000 turnos inventados por rangos, filtra anulados/cancelados y respeta desde/hasta', async () => {
    const TOTAL = 1250;
    const turnos = Array.from({ length: TOTAL }, (_, idx) => {
      const n = idx + 1;
      const esCancelado = n % 50 === 0; // 25 cancelados
      const esAnulada = !esCancelado && n % 40 === 0; // otros excluidos por OC ANULADA
      return {
        id: makeUuid('22222222', n),
        fecha_turno: n <= 1240 ? '2026-06-15' : '2026-07-01',
        hora_inicio: `${String(8 + (idx % 9)).padStart(2, '0')}:00:00`,
        estado: esCancelado ? 'CANCELADO' : 'CONFIRMADO',
        ordenes_compra: {
          id: makeUuid('33333333', n),
          numero_oc: `OC-${n}`,
          estado: esAnulada ? 'ANULADA' : 'TURNO_CONFIRMADO',
          proveedores: { id: makeUuid('11111111', 1), nombre: 'Prov Demo' }
        }
      };
    });

    const excepciones = [
      { id: 'exc-1', fecha: '2026-06-15', tipo: 'HORARIO_ESPECIAL', hora_inicio: '09:00', hora_fin: '13:00' }
    ];

    const { app, rangeCalls } = buildRangeMock({ turnos, excepciones });

    const res = await request(app)
      .get('/api/turnos/calendario?desde=2026-06-01&hasta=2026-06-30')
      .set('Authorization', 'Bearer token-admin');

    const esperadosActivosJunio = turnos.filter(
      (t) =>
        t.fecha_turno >= '2026-06-01' &&
        t.fecha_turno <= '2026-06-30' &&
        t.estado !== 'CANCELADO' &&
        t.ordenes_compra.estado !== 'ANULADA'
    ).length;

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.length).toBe(esperadosActivosJunio);
    expect(res.body.data.length).toBeGreaterThan(1000);
    expect(res.body.excepciones).toHaveLength(1);
    expect(rangeCalls.turnos).toEqual([
      { from: 0, to: 999 },
      { from: 1000, to: 1999 }
    ]);
  });

  it('GET /api/turnos/calendario falla con error claro si se supera el tope máximo de seguridad', async () => {
    const { app } = buildRangeMock({ infiniteTable: 'turnos' });
    const res = await request(app)
      .get('/api/turnos/calendario')
      .set('Authorization', 'Bearer token-admin');

    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/límite máximo|incompleta/i);
  });
});
