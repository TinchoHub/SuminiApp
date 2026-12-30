import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROV_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const POSTGREST_MAX_ROWS = 1000;

function makeProdUuid(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function buildProveedoresMock({
  proveedores = [
    {
      id: PROV_ID,
      nombre: 'Proveedor Demo',
      razon_social: 'Proveedor Demo',
      cuit: '30-12345678-9',
      email: 'demo@prov.test',
      email_contacto: 'demo@prov.test',
      telefono: '11-5555-0000'
    }
  ],
  vinculosIniciales = [],
  productosPorId = new Map()
} = {}) {
  // vinculos: Set de producto_id vinculados a PROV_ID
  const vinculosSet = new Set(vinculosIniciales);
  const rangeCalls = [];
  const upsertBatches = [];
  const insertBatches = [];
  const deleteBatches = [];
  let vinculosSelectCalls = 0;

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

      if (table === 'proveedores') {
        let action = 'select';
        let updatePayload = null;
        let eqId = null;

        const builder = {
          select() { return builder; },
          update(payload) {
            action = 'update';
            updatePayload = payload;
            return builder;
          },
          eq(col, val) {
            if (col === 'id') eqId = val;
            return builder;
          },
          then(resolve, reject) {
            if (action === 'update') {
              const found = proveedores.find((p) => p.id === eqId);
              if (!found) {
                return Promise.resolve({ data: [], error: null }).then(resolve, reject);
              }
              Object.assign(found, updatePayload);
              return Promise.resolve({ data: [found], error: null }).then(resolve, reject);
            }
            return Promise.resolve({ data: proveedores, error: null }).then(resolve, reject);
          }
        };
        return builder;
      }

      if (table === 'proveedor_productos') {
        let action = 'select';
        let eqProvId = null;
        let inIds = null;
        let orders = [];
        let rangeWindow = null;

        const builder = {
          select() {
            action = 'select';
            return builder;
          },
          eq(col, val) {
            if (col === 'proveedor_id') eqProvId = val;
            return builder;
          },
          order(column, { ascending = true } = {}) {
            orders.push({ column, ascending });
            return builder;
          },
          range(from, to) {
            rangeWindow = { from, to };
            rangeCalls.push({ from, to });
            return builder;
          },
          upsert(rows) {
            action = 'upsert';
            upsertBatches.push(rows);
            for (const r of rows) {
              if (r.proveedor_id === PROV_ID) vinculosSet.add(r.producto_id);
            }
            return Promise.resolve({ data: rows, error: null });
          },
          insert(rows) {
            action = 'insert';
            insertBatches.push(rows);
            for (const r of rows) {
              if (r.proveedor_id === PROV_ID) vinculosSet.add(r.producto_id);
            }
            return Promise.resolve({ data: rows, error: null });
          },
          delete() {
            action = 'delete';
            return builder;
          },
          in(col, values) {
            if (col === 'producto_id') inIds = values;
            return builder;
          },
          then(resolve, reject) {
            if (action === 'delete') {
              deleteBatches.push(inIds || []);
              if (eqProvId === PROV_ID && Array.isArray(inIds)) {
                for (const pid of inIds) vinculosSet.delete(pid);
              }
              return Promise.resolve({ data: null, error: null }).then(resolve, reject);
            }

            vinculosSelectCalls += 1;
            const rows =
              eqProvId === PROV_ID
                ? [...vinculosSet].map((pid) => ({
                    producto_id: pid,
                    productos: productosPorId.get(pid) || {
                      id: pid,
                      sku: `SKU-${pid.slice(-6)}`,
                      descripcion: `Material ${pid.slice(-6)}`
                    }
                  }))
                : [];

            if (orders.length > 0) {
              rows.sort((a, b) => {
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
              sliced = rows.slice(rangeWindow.from, cappedTo + 1);
            } else {
              sliced = rows.slice(0, POSTGREST_MAX_ROWS);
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
  return {
    app,
    vinculosSet,
    rangeCalls,
    upsertBatches,
    insertBatches,
    deleteBatches,
    getVinculosSelectCalls: () => vinculosSelectCalls
  };
}

describe('Punto 1 — GET /api/proveedores/:id/productos por rangos y PUT con vinculos_agregar / vinculos_quitar', () => {
  it('GET /:id/productos lee más de 1.000 vínculos inventados por rangos con orden estable sin truncar', async () => {
    const TOTAL = 1350;
    const vinculosIniciales = [];
    const productosPorId = new Map();
    for (let i = TOTAL; i >= 1; i -= 1) {
      const pid = makeProdUuid(i);
      vinculosIniciales.push(pid);
      productosPorId.set(pid, {
        id: pid,
        sku: `MAT-${String(i).padStart(6, '0')}`,
        descripcion: `Insumo proveedor ${i}`,
        material_antiguo: null
      });
    }

    const { app, rangeCalls } = buildProveedoresMock({ vinculosIniciales, productosPorId });

    const res = await request(app)
      .get(`/api/proveedores/${PROV_ID}/productos`)
      .set('Authorization', 'Bearer token-admin');

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.length).toBe(TOTAL);
    expect(res.body.data[0].sku).toBe('MAT-000001');
    expect(res.body.data[TOTAL - 1].sku).toBe('MAT-001350');
    expect(rangeCalls).toEqual([
      { from: 0, to: 999 },
      { from: 1000, to: 1999 }
    ]);
  });

  it('PUT /:id al guardar datos generales sin vinculos_agregar/quitar NO toca ni lee proveedor_productos', async () => {
    const pid1 = makeProdUuid(1);
    const pid2 = makeProdUuid(2);
    const { app, vinculosSet, upsertBatches, insertBatches, deleteBatches, getVinculosSelectCalls } =
      buildProveedoresMock({ vinculosIniciales: [pid1, pid2] });

    const res = await request(app)
      .put(`/api/proveedores/${PROV_ID}`)
      .set('Authorization', 'Bearer token-admin')
      .send({
        nombre: 'Proveedor Actualizado S.A.',
        email: 'nuevo@prov.test',
        telefono: '11-9999-8888'
      });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.nombre).toBe('Proveedor Actualizado S.A.');
    expect(vinculosSet.size).toBe(2);
    expect(upsertBatches.length).toBe(0);
    expect(insertBatches.length).toBe(0);
    expect(deleteBatches.length).toBe(0);
    expect(getVinculosSelectCalls()).toBe(0);
  });

  it('PUT /:id rechaza con 400 el contrato viejo producto_ids para nunca deducir borrados', async () => {
    const pid1 = makeProdUuid(1);
    const pid2 = makeProdUuid(2);
    const { app, vinculosSet, deleteBatches } = buildProveedoresMock({
      vinculosIniciales: [pid1, pid2]
    });

    const res = await request(app)
      .put(`/api/proveedores/${PROV_ID}`)
      .set('Authorization', 'Bearer token-admin')
      .send({
        nombre: 'Proveedor Demo',
        email: 'demo@prov.test',
        producto_ids: [pid1]
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/vinculos_agregar|vinculos_quitar/i);
    // Ningún vínculo fue borrado
    expect(vinculosSet.size).toBe(2);
    expect(deleteBatches.length).toBe(0);
  });

  it('PUT /:id aplica solo vinculos_agregar y vinculos_quitar en lotes de 500 sin borrar vínculos no mencionados', async () => {
    // 1.100 vínculos existentes; quitamos 620 explícitos y agregamos 610 nuevos -> quedan 480 + 610 = 1.090
    const existentes = Array.from({ length: 1100 }, (_, i) => makeProdUuid(i + 1));
    const aQuitar = existentes.slice(0, 620);
    const aAgregar = Array.from({ length: 610 }, (_, i) => makeProdUuid(2000 + i + 1));

    const { app, vinculosSet, upsertBatches, insertBatches, deleteBatches, getVinculosSelectCalls } =
      buildProveedoresMock({ vinculosIniciales: existentes });

    const res = await request(app)
      .put(`/api/proveedores/${PROV_ID}`)
      .set('Authorization', 'Bearer token-admin')
      .send({
        nombre: 'Proveedor Demo',
        email: 'demo@prov.test',
        vinculos_agregar: aAgregar,
        vinculos_quitar: aQuitar
      });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    // Nunca consultó la tabla para deducir borrados
    expect(getVinculosSelectCalls()).toBe(0);
    // Lotes de máximo 500 en inserción/upsert y en borrado
    const addBatches = upsertBatches.length > 0 ? upsertBatches : insertBatches;
    expect(addBatches.map((b) => b.length)).toEqual([500, 110]);
    expect(deleteBatches.map((b) => b.length)).toEqual([500, 120]);
    // Los 480 vínculos no mencionados se conservaron intactos + 610 agregados = 1.090
    expect(vinculosSet.size).toBe(1090);
    expect(vinculosSet.has(makeProdUuid(1))).toBe(false);
    expect(vinculosSet.has(makeProdUuid(1100))).toBe(true);
    expect(vinculosSet.has(makeProdUuid(2001))).toBe(true);
  });

  it('PUT /:id rechaza con 400 si el mismo producto aparece en vinculos_agregar y vinculos_quitar', async () => {
    const pid = makeProdUuid(5);
    const { app, vinculosSet } = buildProveedoresMock({ vinculosIniciales: [pid] });

    const res = await request(app)
      .put(`/api/proveedores/${PROV_ID}`)
      .set('Authorization', 'Bearer token-admin')
      .send({
        nombre: 'Proveedor Demo',
        email: 'demo@prov.test',
        vinculos_agregar: [pid],
        vinculos_quitar: [pid]
      });

    expect(res.status).toBe(400);
    expect(vinculosSet.has(pid)).toBe(true);
  });

  it('GET /:id/productos falla con error claro si se supera el tope máximo de seguridad (no devuelve lista truncada)', async () => {
    const supabase = {
      auth: {
        async getUser() {
          return { data: { user: { id: USER_ID, email: 'admin@test.local' } }, error: null };
        }
      },
      from(table) {
        if (table === 'perfiles') {
          const res = { data: { id: USER_ID, nombre: 'Admin', rol: 'ADMIN', activo: true }, error: null };
          return {
            select() { return this; },
            eq() { return this; },
            async single() { return res; },
            async maybeSingle() { return res; }
          };
        }
        return {
          select() { return this; },
          eq() { return this; },
          order() { return this; },
          range(from, to) {
            const size = Math.min(POSTGREST_MAX_ROWS, to - from + 1);
            const batch = Array.from({ length: size }, (_, i) => ({
              producto_id: makeProdUuid(from + i + 1),
              productos: {
                id: makeProdUuid(from + i + 1),
                sku: `CAP-${String(from + i + 1).padStart(6, '0')}`,
                descripcion: `Item ${from + i + 1}`
              }
            }));
            return Promise.resolve({ data: batch, error: null });
          }
        };
      }
    };

    const app = createApp({ supabaseClient: supabase, enableRateLimit: false });
    const res = await request(app)
      .get(`/api/proveedores/${PROV_ID}/productos`)
      .set('Authorization', 'Bearer token-admin');

    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/límite máximo|incompleta/i);
  });
});
