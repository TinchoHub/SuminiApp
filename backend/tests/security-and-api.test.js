import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

/**
 * Crea un cliente Supabase simulado encadenable en memoria para probar middlewares y rutas.
 */
function createMockSupabase({
  usersByToken = {},
  perfiles = [],
  rolPermisos = [],
  ordenesCompra = [],
  ordenCompraItems = [],
  turnos = [],
  configDisponibilidad = [],
  productos = []
} = {}) {
  const db = {
    perfiles: [...perfiles],
    rol_permisos: [...rolPermisos],
    ordenes_compra: [...ordenesCompra],
    orden_compra_items: [...ordenCompraItems],
    turnos: [...turnos],
    configuracion_disponibilidad: [...configDisponibilidad],
    productos: [...productos],
    recepciones: []
  };

  function makeBuilder(table) {
    const state = {
      op: 'select',
      filters: [],
      payload: null,
      singleMode: null,
      countMode: null,
      head: false
    };

    const applyFilters = (rows) =>
      rows.filter((row) =>
        state.filters.every((f) => {
          const val = row[f.col];
          if (f.type === 'eq') return val === f.val;
          if (f.type === 'neq') return val !== f.val;
          if (f.type === 'ilike') return String(val || '').toLowerCase() === String(f.val).toLowerCase();
          if (f.type === 'in') return f.val.includes(val);
          if (f.type === 'gte') return String(val || '') >= String(f.val);
          if (f.type === 'lte') return String(val || '') <= String(f.val);
          return true;
        })
      );

    const exec = () => {
      const tableRows = db[table] || [];
      if (state.op === 'select') {
        let matched = applyFilters(tableRows).map((r) => {
          const copy = { ...r };
          if (table === 'ordenes_compra') {
            copy.orden_compra_items = db.orden_compra_items.filter(
              (it) => it.orden_compra_id === r.id
            );
            copy.turnos = db.turnos.filter((t) => t.orden_compra_id === r.id);
          }
          return copy;
        });

        if (state.head) {
          return { data: null, count: matched.length, error: null };
        }
        if (state.singleMode === 'single') {
          if (matched.length === 0) return { data: null, error: { message: 'Not found' } };
          return { data: matched[0], error: null };
        }
        if (state.singleMode === 'maybeSingle') {
          return { data: matched[0] || null, error: null };
        }
        return { data: matched, count: matched.length, error: null };
      }

      if (state.op === 'insert') {
        const rows = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = rows.map((r, idx) => ({
          id: r.id || `gen-${table}-${Date.now()}-${idx}`,
          ...r
        }));
        db[table] = [...tableRows, ...inserted];
        if (state.singleMode) return { data: inserted[0], error: null };
        return { data: inserted, error: null };
      }

      if (state.op === 'update') {
        const matched = applyFilters(tableRows);
        const updated = matched.map((row) => Object.assign(row, state.payload));
        if (state.singleMode) return { data: updated[0] || null, error: null };
        return { data: updated, error: null };
      }

      if (state.op === 'delete') {
        const matchedSet = new Set(applyFilters(tableRows));
        db[table] = tableRows.filter((r) => !matchedSet.has(r));
        return { data: [...matchedSet], error: null };
      }

      return { data: [], error: null };
    };

    const builder = {
      select(_cols, opts) {
        if (opts?.count) state.countMode = opts.count;
        if (opts?.head) state.head = true;
        return builder;
      },
      insert(payload) {
        state.op = 'insert';
        state.payload = payload;
        return builder;
      },
      update(payload) {
        state.op = 'update';
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push({ type: 'eq', col, val });
        return builder;
      },
      neq(col, val) {
        state.filters.push({ type: 'neq', col, val });
        return builder;
      },
      ilike(col, val) {
        state.filters.push({ type: 'ilike', col, val });
        return builder;
      },
      in(col, val) {
        state.filters.push({ type: 'in', col, val });
        return builder;
      },
      gte(col, val) {
        state.filters.push({ type: 'gte', col, val });
        return builder;
      },
      lte(col, val) {
        state.filters.push({ type: 'lte', col, val });
        return builder;
      },
      order() {
        return builder;
      },
      single() {
        state.singleMode = 'single';
        return Promise.resolve(exec());
      },
      maybeSingle() {
        state.singleMode = 'maybeSingle';
        return Promise.resolve(exec());
      },
      then(resolve, reject) {
        return Promise.resolve(exec()).then(resolve, reject);
      }
    };

    return builder;
  }

  return {
    db,
    auth: {
      async getUser(token) {
        const user = usersByToken[token];
        if (!user) return { data: { user: null }, error: { message: 'Invalid token' } };
        return { data: { user }, error: null };
      },
      admin: {
        async deleteUser() {
          return { data: {}, error: null };
        }
      }
    },
    from(table) {
      return makeBuilder(table);
    },
    async rpc(fnName, params) {
      if (fnName === 'registrar_recepcion_oc') {
        const oc = db.ordenes_compra.find((o) => o.id === params.p_orden_compra_id);
        if (!oc) return { data: null, error: { code: 'P0002', message: 'Orden de Compra no encontrada' } };
        if (['ANULADA', 'ENTREGADO_TOTAL'].includes(oc.estado)) {
          return { data: null, error: { code: 'P0001', message: 'OC cerrada' } };
        }
        for (const it of params.p_items) {
          const row = db.orden_compra_items.find(
            (r) => r.id === it.item_id && r.orden_compra_id === oc.id
          );
          if (!row) return { data: null, error: { code: '22023', message: 'Ítem no pertenece a la OC' } };
          row.cantidad_recibida = Number(row.cantidad_recibida || 0) + Number(it.cantidad_ingresada);
          const prod = db.productos.find((p) => p.id === row.producto_id);
          if (prod) prod.stock = Number(prod.stock || 0) + Number(it.cantidad_ingresada);
        }
        const ocItems = db.orden_compra_items.filter((r) => r.orden_compra_id === oc.id);
        const todosCompletos = ocItems.every((r) => Number(r.cantidad_recibida || 0) >= Number(r.cantidad_solicitada));
        oc.estado = todosCompletos ? 'ENTREGADO_TOTAL' : 'ENTREGADO_PARCIAL';
        return { data: { estado: oc.estado }, error: null };
      }
      if (fnName === 'agendar_turno_oc') {
        const oc = db.ordenes_compra.find((o) => o.id === params.p_orden_compra_id);
        if (!oc) return { data: null, error: { code: 'P0002', message: 'Orden de Compra no encontrada.' } };
        if (['ANULADA', 'ENTREGADO_TOTAL', 'ENTREGADO', 'RECIBIDA'].includes(oc.estado)) {
          return { data: null, error: { code: 'P0001', message: 'OC cerrada' } };
        }
        const turnoExistente = db.turnos.find((t) => t.orden_compra_id === oc.id);
        const turno = {
          id: turnoExistente?.id || `gen-turno-${Date.now()}`,
          orden_compra_id: oc.id,
          fecha_turno: params.p_fecha_turno,
          hora_inicio: `${params.p_hora_inicio}:00`,
          hora_fin: `${String(Number(params.p_hora_inicio.slice(0, 2)) + 1).padStart(2, '0')}:00:00`,
          patente_vehiculo: String(params.p_patente_vehiculo || '').toUpperCase().trim(),
          datos_chofer: params.p_datos_chofer || null,
          estado: 'SOLICITADO'
        };
        if (turnoExistente) {
          Object.assign(turnoExistente, turno);
        } else {
          db.turnos.push(turno);
        }
        oc.estado = 'TURNO_SOLICITADO';
        return { data: { oc_id: oc.id, estado: 'TURNO_SOLICITADO', turno }, error: null };
      }
      return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    }
  };
}

const OC_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const PROD_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const OP_ID = '55555555-5555-4555-8555-555555555555';

function buildFixture() {
  const supabase = createMockSupabase({
    usersByToken: {
      'token-admin': { id: ADMIN_ID, email: 'admin@sumini.test' },
      'token-operador': { id: OP_ID, email: 'operador@sumini.test' }
    },
    perfiles: [
      { id: ADMIN_ID, nombre: 'Admin Principal', rol: 'ADMIN' },
      { id: OP_ID, nombre: 'Operador Depósito', rol: 'DEPOSITO' }
    ],
    rolPermisos: [
      { rol_id: 'DEPOSITO', modulo_id: 'ORDENES_VER' },
      { rol_id: 'DEPOSITO', modulo_id: 'RECEPCION_MERCADERIA' }
    ],
    productos: [{ id: PROD_ID, sku: 'VALV-01', descripcion: 'Válvula', stock: 10 }],
    ordenesCompra: [
      {
        id: OC_ID,
        numero_oc: 'OC-2026-001',
        estado: 'TURNO_CONFIRMADO',
        token_acceso: 'secret-token-123456',
        fecha_emision: '2026-11-20',
        fecha_limite_entrega: '2099-12-31'
      }
    ],
    ordenCompraItems: [
      {
        id: ITEM_ID,
        orden_compra_id: OC_ID,
        producto_id: PROD_ID,
        cantidad_solicitada: 10,
        cantidad_recibida: 0
      }
    ],
    configDisponibilidad: [
      {
        dia_semana: 1,
        nombre_dia: 'Lunes',
        hora_inicio: '08:00',
        hora_fin: '16:00',
        cupos_por_hora: 2,
        capacidad_maxima: 10,
        activo: true
      }
    ]
  });

  const app = createApp({ supabaseClient: supabase, enableRateLimit: false });
  return { app, supabase };
}

describe('Seguridad y reglas críticas del backend', () => {
  it('rechaza acceso sin token incluso si se envía el header spoofed x-user-rol: ADMIN', async () => {
    const { app } = buildFixture();
    const res = await request(app).get('/api/ordenes-compra').set('x-user-rol', 'ADMIN');
    expect(res.status).toBe(401);
    expect(res.body.ok).toBe(false);
  });

  it('bloquea creación de proveedores/productos a usuarios sin permiso CATALOGOS_GESTION', async () => {
    const { app } = buildFixture();
    const resProv = await request(app)
      .post('/api/proveedores')
      .set('Authorization', 'Bearer token-operador')
      .send({ nombre: 'Proveedor No Autorizado' });
    expect(resProv.status).toBe(403);

    const resProd = await request(app)
      .post('/api/productos')
      .set('Authorization', 'Bearer token-operador')
      .send({ sku: 'TEST-1', descripcion: 'Producto' });
    expect(resProd.status).toBe(403);
  });

  it('permite recibir mercadería con RECEPCION_MERCADERIA, actualiza orden_compra_items, stock y estado ENTREGADO_PARCIAL / ENTREGADO_TOTAL', async () => {
    const { app, supabase } = buildFixture();

    const resParcial = await request(app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-operador')
      .send({
        numero_remito: 'REM-001',
        items: [{ item_id: ITEM_ID, cantidad_ingresada: 4 }]
      });

    expect(resParcial.status).toBe(200);
    expect(resParcial.body.estado).toBe('ENTREGADO_PARCIAL');
    expect(supabase.db.orden_compra_items[0].cantidad_recibida).toBe(4);
    expect(supabase.db.productos[0].stock).toBe(14);

    // Impedir borrado físico de una OC con mercadería ya recibida
    const resDel = await request(app)
      .delete(`/api/ordenes-compra/${OC_ID}`)
      .set('Authorization', 'Bearer token-admin');
    expect(resDel.status).toBe(409);

    // Completar la recepción restante
    const resTotal = await request(app)
      .post(`/api/ordenes-compra/${OC_ID}/recibir`)
      .set('Authorization', 'Bearer token-operador')
      .send([{ item_id: ITEM_ID, cantidad_ingresada: 6 }]);

    expect(resTotal.status).toBe(200);
    expect(resTotal.body.estado).toBe('ENTREGADO_TOTAL');
    expect(supabase.db.productos[0].stock).toBe(20);
  });

  it('exige token_acceso válido al agendar turno en el portal público', async () => {
    const { app } = buildFixture();

    // Sin token_acceso -> 400 validación
    const resSinToken = await request(app).post('/api/portal/agendar-turno').send({
      orden_compra_id: OC_ID,
      fecha_turno: '2099-12-07',
      hora_inicio: '09:00',
      patente_vehiculo: 'AA123BB'
    });
    expect(resSinToken.status).toBe(400);

    // Con token incorrecto -> 403
    const resTokenMalo = await request(app).post('/api/portal/agendar-turno').send({
      orden_compra_id: OC_ID,
      token_acceso: 'token-falso-123456',
      fecha_turno: '2099-12-07',
      hora_inicio: '09:00',
      patente_vehiculo: 'AA123BB'
    });
    expect(resTokenMalo.status).toBe(403);

    // Con token correcto en fecha válida (2099-12-07 es Lunes) -> 200
    const resOk = await request(app).post('/api/portal/agendar-turno').send({
      orden_compra_id: OC_ID,
      token_acceso: 'secret-token-123456',
      fecha_turno: '2099-12-07',
      hora_inicio: '09:00',
      patente_vehiculo: 'aa123bb'
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.estado).toBe('TURNO_SOLICITADO');
    expect(resOk.body.data.turno.patente_vehiculo).toBe('AA123BB');
  });

  it('impide que un admin elimine su propia cuenta o cambie su propio rol', async () => {
    const { app } = buildFixture();

    const resSelfDel = await request(app)
      .delete(`/api/usuarios/${ADMIN_ID}`)
      .set('Authorization', 'Bearer token-admin');
    expect(resSelfDel.status).toBe(400);

    const resDemote = await request(app)
      .put(`/api/usuarios/${ADMIN_ID}`)
      .set('Authorization', 'Bearer token-admin')
      .send({ nombre: 'Admin Principal', rol: 'DEPOSITO' });
    expect(resDemote.status).toBe(403);
  });

  it('oculta token_acceso en GET /api/ordenes-compra a roles sin permiso ORDENES_CREAR', async () => {
    const { app } = buildFixture();
    const resOp = await request(app)
      .get('/api/ordenes-compra')
      .set('Authorization', 'Bearer token-operador');
    expect(resOp.status).toBe(200);
    expect(resOp.body.data[0].token_acceso).toBeUndefined();

    const resAdmin = await request(app)
      .get('/api/ordenes-compra')
      .set('Authorization', 'Bearer token-admin');
    expect(resAdmin.status).toBe(200);
    expect(resAdmin.body.data[0].token_acceso).toBe('secret-token-123456');
  });
});
