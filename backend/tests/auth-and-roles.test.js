import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

function createRoleMockSupabase({
  usersByToken = {},
  perfiles = [],
  rolPermisos = [],
  modulos = []
} = {}) {
  const db = {
    perfiles: perfiles.map((p) => ({ ...p })),
    rol_permisos: rolPermisos.map((r) => ({ ...r })),
    modulos: modulos.map((m) => ({ ...m }))
  };

  const createUserSpy = vi.fn(async ({ email, user_metadata }) => {
    const newId = '99999999-9999-4999-8999-999999999999';
    // Simula el trigger seguro handle_new_user(): siempre inserta rol DEPOSITO ignorando user_metadata.rol
    db.perfiles.push({
      id: newId,
      nombre: user_metadata?.nombre || email,
      rol: 'DEPOSITO'
    });
    return { data: { user: { id: newId, email } }, error: null };
  });

  function makeBuilder(table) {
    const state = {
      op: 'select',
      filters: [],
      payload: null,
      singleMode: null,
      head: false
    };

    const applyFilters = (rows) =>
      rows.filter((row) =>
        state.filters.every((f) => {
          const val = row[f.col];
          if (f.type === 'eq') return val === f.val;
          if (f.type === 'ilike') {
            return String(val || '').toLowerCase() === String(f.val).toLowerCase();
          }
          return true;
        })
      );

    const exec = () => {
      const tableRows = db[table] || [];
      if (state.op === 'select') {
        const matched = applyFilters(tableRows).map((r) => ({ ...r }));
        if (state.head) return { data: null, count: matched.length, error: null };
        if (state.singleMode === 'single') {
          return matched[0]
            ? { data: matched[0], error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        if (state.singleMode === 'maybeSingle') {
          return { data: matched[0] || null, error: null };
        }
        return { data: matched, count: matched.length, error: null };
      }

      if (state.op === 'insert') {
        const rows = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = rows.map((r) => ({ ...r }));
        db[table] = [...tableRows, ...inserted];
        return state.singleMode
          ? { data: inserted[0], error: null }
          : { data: inserted, error: null };
      }

      if (state.op === 'update') {
        const matched = applyFilters(tableRows);
        const updated = matched.map((row) => Object.assign(row, state.payload));
        if (state.singleMode === 'single') {
          return updated[0]
            ? { data: updated[0], error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        if (state.singleMode === 'maybeSingle') {
          return { data: updated[0] || null, error: null };
        }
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
      ilike(col, val) {
        state.filters.push({ type: 'ilike', col, val });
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
    createUserSpy,
    auth: {
      async getUser(token) {
        const user = usersByToken[token];
        if (!user) return { data: { user: null }, error: { message: 'Invalid token' } };
        return { data: { user }, error: null };
      },
      admin: {
        createUser: createUserSpy,
        async deleteUser() {
          return { data: {}, error: null };
        }
      }
    },
    from(table) {
      return makeBuilder(table);
    }
  };
}

const ADMIN_1_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_2_ID = '22222222-2222-4222-8222-222222222222';
const GESTOR_ID = '33333333-3333-4333-8333-333333333333';
const OPERADOR_ID = '44444444-4444-4444-8444-444444444444';

function buildFixture() {
  const supabase = createRoleMockSupabase({
    usersByToken: {
      'token-admin-1': { id: ADMIN_1_ID, email: 'admin1@sumini.test' },
      'token-gestor': { id: GESTOR_ID, email: 'gestor@sumini.test' },
      'token-operador': { id: OPERADOR_ID, email: 'operador@sumini.test' }
    },
    perfiles: [
      { id: ADMIN_1_ID, nombre: 'Admin Uno', rol: 'ADMIN' },
      { id: ADMIN_2_ID, nombre: 'Admin Dos', rol: 'ADMIN' },
      { id: GESTOR_ID, nombre: 'Gestor RRHH', rol: 'GESTOR_USUARIOS' },
      { id: OPERADOR_ID, nombre: 'Operador Depósito', rol: 'DEPOSITO' }
    ],
    rolPermisos: [
      { rol_id: 'GESTOR_USUARIOS', modulo_id: 'USUARIOS_ABM' },
      { rol_id: 'GESTOR_USUARIOS', modulo_id: 'ORDENES_VER' },
      { rol_id: 'DEPOSITO', modulo_id: 'ORDENES_VER' },
      { rol_id: 'DEPOSITO', modulo_id: 'RECEPCION_MERCADERIA' }
    ],
    modulos: [
      { id: 'ORDENES_VER', nombre: 'Ver OCs', categoria: 'Órdenes' },
      { id: 'ORDENES_CREAR', nombre: 'Crear OCs', categoria: 'Órdenes' },
      { id: 'TURNO_CONFIRMAR', nombre: 'Confirmar Turnos', categoria: 'Turnos' },
      { id: 'RECEPCION_MERCADERIA', nombre: 'Recepción', categoria: 'Depósito' },
      { id: 'CATALOGOS_GESTION', nombre: 'Catálogos', categoria: 'Catálogos' },
      { id: 'CONFIGURACION_CUPOS', nombre: 'Cupos', categoria: 'Configuración' },
      { id: 'USUARIOS_ABM', nombre: 'Usuarios', categoria: 'Seguridad' },
      { id: 'REPORTES_VER', nombre: 'Reportes', categoria: 'Reportes' }
    ]
  });

  const app = createApp({ supabaseClient: supabase, enableRateLimit: false });
  return { app, supabase };
}

describe('GET /api/me y protección contra auto-escalada de rol', () => {
  it('GET /api/me rechaza sin token y devuelve perfil + permisos con service_role', async () => {
    const { app } = buildFixture();

    const resUnauth = await request(app).get('/api/me');
    expect(resUnauth.status).toBe(401);

    const resOp = await request(app)
      .get('/api/me')
      .set('Authorization', 'Bearer token-operador');
    expect(resOp.status).toBe(200);
    expect(resOp.body.ok).toBe(true);
    expect(resOp.body.data).toEqual({
      id: OPERADOR_ID,
      email: 'operador@sumini.test',
      nombre: 'Operador Depósito',
      rol: 'DEPOSITO',
      permisos: ['ORDENES_VER', 'RECEPCION_MERCADERIA']
    });

    const resAdmin = await request(app)
      .get('/api/me')
      .set('Authorization', 'Bearer token-admin-1');
    expect(resAdmin.status).toBe(200);
    expect(resAdmin.body.data.rol).toBe('ADMIN');
    expect(resAdmin.body.data.permisos).toEqual(
      expect.arrayContaining([
        'ORDENES_VER',
        'ORDENES_CREAR',
        'TURNO_CONFIRMAR',
        'RECEPCION_MERCADERIA',
        'CATALOGOS_GESTION',
        'CONFIGURACION_CUPOS',
        'USUARIOS_ABM'
      ])
    );
  });

  it('PUT /api/usuarios/:id impide que un usuario cambie su propio rol (incluso ADMIN o gestor)', async () => {
    const { app } = buildFixture();

    // Un gestor no-ADMIN con USUARIOS_ABM intenta auto-asignarse ADMIN
    const resGestorSelf = await request(app)
      .put(`/api/usuarios/${GESTOR_ID}`)
      .set('Authorization', 'Bearer token-gestor')
      .send({ nombre: 'Gestor RRHH', rol: 'ADMIN' });
    expect(resGestorSelf.status).toBe(403);

    // Incluso un ADMIN con otro ADMIN existente no puede cambiar su propio rol
    const resAdminSelf = await request(app)
      .put(`/api/usuarios/${ADMIN_1_ID}`)
      .set('Authorization', 'Bearer token-admin-1')
      .send({ nombre: 'Admin Uno', rol: 'COMPRAS' });
    expect(resAdminSelf.status).toBe(403);
  });

  it('PUT /api/usuarios/:id impide que un no-ADMIN asigne ADMIN a otro usuario o edite a un ADMIN', async () => {
    const { app } = buildFixture();

    // No-ADMIN intenta promover a un operador a ADMIN
    const resPromote = await request(app)
      .put(`/api/usuarios/${OPERADOR_ID}`)
      .set('Authorization', 'Bearer token-gestor')
      .send({ nombre: 'Operador Depósito', rol: 'ADMIN' });
    expect(resPromote.status).toBe(403);

    // No-ADMIN intenta editar el perfil/rol de un ADMIN existente
    const resEditAdmin = await request(app)
      .put(`/api/usuarios/${ADMIN_2_ID}`)
      .set('Authorization', 'Bearer token-gestor')
      .send({ nombre: 'Admin Hackeado', rol: 'DEPOSITO' });
    expect(resEditAdmin.status).toBe(403);

    // No-ADMIN SÍ puede editar a un usuario no-ADMIN asignándole otro rol no-ADMIN
    const resOk = await request(app)
      .put(`/api/usuarios/${OPERADOR_ID}`)
      .set('Authorization', 'Bearer token-gestor')
      .send({ nombre: 'Operador Compras', rol: 'COMPRAS' });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.rol).toBe('COMPRAS');
  });

  it('POST /api/usuarios no pasa rol en user_metadata, lo asigna explícitamente desde el backend y bloquea creación de ADMIN por no-ADMIN', async () => {
    const { app, supabase } = buildFixture();

    // Un no-ADMIN no puede crear usuarios con rol ADMIN
    const resNoAdminCreateAdmin = await request(app)
      .post('/api/usuarios')
      .set('Authorization', 'Bearer token-gestor')
      .send({
        email: 'nuevo-admin@sumini.test',
        password: 'password123',
        nombre: 'Intento Admin',
        rol: 'ADMIN'
      });
    expect(resNoAdminCreateAdmin.status).toBe(403);
    expect(supabase.createUserSpy).not.toHaveBeenCalled();

    // Un ADMIN crea un usuario COMPRAS: user_metadata NO debe incluir rol,
    // pero el perfil final en BD sí debe quedar con rol COMPRAS (no DEPOSITO)
    const resCreate = await request(app)
      .post('/api/usuarios')
      .set('Authorization', 'Bearer token-admin-1')
      .send({
        email: 'comprador@sumini.test',
        password: 'password123',
        nombre: 'Ana Compras',
        rol: 'COMPRAS'
      });

    expect(resCreate.status).toBe(201);
    expect(supabase.createUserSpy).toHaveBeenCalledTimes(1);
    const passedArgs = supabase.createUserSpy.mock.calls[0][0];
    expect(passedArgs.user_metadata).toEqual({ nombre: 'Ana Compras' });
    expect(passedArgs.user_metadata).not.toHaveProperty('rol');
    expect(resCreate.body.data.rol).toBe('COMPRAS');
  });
});
