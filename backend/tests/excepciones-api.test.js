import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const OP_ID = '55555555-5555-4555-8555-555555555555';
const OC_1 = '11111111-1111-4111-8111-111111111111';
const EXC_1 = '66666666-6666-4666-8666-666666666666';

function buildExcepcionesMock({
  excepciones = [],
  configDia = {
    dia_semana: 1,
    nombre_dia: 'Lunes',
    hora_inicio: '08:00:00',
    hora_fin: '16:00:00',
    cupos_por_hora: 2,
    activo: true
  },
  turnos = [],
  rpcImpl
} = {}) {
  const rpcSpy = vi.fn(
    rpcImpl ||
      (async (fnName, params) => {
        if (fnName === 'guardar_excepcion_disponibilidad') {
          return {
            data: {
              excepcion: {
                id: params.p_excepcion_id || EXC_1,
                fecha: params.p_fecha,
                tipo: params.p_tipo,
                hora_inicio: params.p_hora_inicio,
                hora_fin: params.p_hora_fin,
                cupos_por_hora: params.p_cupos_por_hora,
                motivo: params.p_motivo,
                creado_por: params.p_creado_por,
                updated_at: params.p_updated_at
              },
              turnos_afectados: [],
              excedentes_por_hora: []
            },
            error: null
          };
        }
        return { data: null, error: { code: 'PGRST202', message: 'Not found' } };
      })
  );

  const supabase = {
    rpc: rpcSpy,
    auth: {
      async getUser(token) {
        if (token === 'token-admin') return { data: { user: { id: ADMIN_ID, email: 'admin@test' } }, error: null };
        if (token === 'token-operador') return { data: { user: { id: OP_ID, email: 'op@test' } }, error: null };
        return { data: { user: null }, error: { message: 'Invalid token' } };
      }
    },
    from(table) {
      const filters = [];
      let op = 'select';
      const builder = {
        select() {
          return builder;
        },
        delete() {
          op = 'delete';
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
        gte(col, val) {
          filters.push({ op: 'gte', col, val });
          return builder;
        },
        lte(col, val) {
          filters.push({ op: 'lte', col, val });
          return builder;
        },
        order() {
          return builder;
        },
        maybeSingle() {
          if (table === 'perfiles') {
            const idF = filters.find((f) => f.col === 'id');
            if (idF?.val === ADMIN_ID) {
              return Promise.resolve({ data: { id: ADMIN_ID, nombre: 'Admin', rol: 'ADMIN' }, error: null });
            }
            return Promise.resolve({ data: { id: OP_ID, nombre: 'Operador', rol: 'DEPOSITO' }, error: null });
          }
          if (table === 'configuracion_excepciones') {
            const fechaF = filters.find((f) => f.col === 'fecha');
            const idF = filters.find((f) => f.col === 'id');
            const found = excepciones.find((e) =>
              fechaF ? e.fecha === fechaF.val : idF ? e.id === idF.val : false
            );
            return Promise.resolve({ data: found || null, error: null });
          }
          if (table === 'configuracion_disponibilidad') {
            return Promise.resolve({ data: configDia, error: null });
          }
          if (table === 'ordenes_compra') {
            return Promise.resolve({
              data: { id: OC_1, token_acceso: 'secret-token-123456' },
              error: null
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          if (table === 'rol_permisos') {
            return Promise.resolve({
              data: [{ rol_id: 'DEPOSITO', modulo_id: 'ORDENES_VER' }],
              error: null
            }).then(resolve, reject);
          }
          if (table === 'configuracion_excepciones') {
            if (op === 'delete') {
              return Promise.resolve({ data: [{ id: EXC_1 }], error: null }).then(resolve, reject);
            }
            const filtered = excepciones.filter((row) =>
              filters.every((f) => {
                if (f.op === 'eq') return row[f.col] === f.val;
                if (f.op === 'gte') return row[f.col] >= f.val;
                if (f.op === 'lte') return row[f.col] <= f.val;
                return true;
              })
            );
            return Promise.resolve({ data: filtered, error: null }).then(resolve, reject);
          }
          if (table === 'turnos') {
            return Promise.resolve({ data: turnos, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return builder;
    }
  };

  const app = createApp({ supabaseClient: supabase, enableRateLimit: false });
  return { app, rpcSpy };
}

describe('Excepciones de disponibilidad — endpoints admin y portal público', () => {
  it('GET /api/public/disponibilidad-horaria respeta CERRADO sin exponer el motivo interno al proveedor', async () => {
    const { app } = buildExcepcionesMock({
      excepciones: [
        {
          id: EXC_1,
          fecha: '2099-11-02',
          tipo: 'CERRADO',
          hora_inicio: null,
          hora_fin: null,
          cupos_por_hora: null,
          motivo: 'Auditoría interna confidencial'
        }
      ]
    });

    const res = await request(app).get('/api/public/disponibilidad-horaria?fecha=2099-11-02');
    expect(res.status).toBe(200);
    expect(res.body.data.dia_activo).toBe(false);
    expect(res.body.data.slots).toEqual([]);
    expect(JSON.stringify(res.body)).not.toMatch(/Auditoría interna confidencial/i);
  });

  it('GET /api/public/disponibilidad-horaria respeta HORARIO_ESPECIAL y CUPOS_ESPECIALES', async () => {
    const { app } = buildExcepcionesMock({
      excepciones: [
        {
          id: EXC_1,
          fecha: '2099-11-02',
          tipo: 'HORARIO_ESPECIAL',
          hora_inicio: '09:00:00',
          hora_fin: '12:00:00',
          cupos_por_hora: 1,
          motivo: 'Horario de verano'
        }
      ],
      turnos: [
        {
          orden_compra_id: '22222222-2222-4222-8222-222222222222',
          hora_inicio: '10:00:00',
          estado: 'CONFIRMADO',
          ordenes_compra: { estado: 'TURNO_CONFIRMADO' }
        }
      ]
    });

    const res = await request(app).get('/api/public/disponibilidad-horaria?fecha=2099-11-02');
    expect(res.status).toBe(200);
    expect(res.body.data.dia_activo).toBe(true);
    expect(res.body.data.slots.map((s) => s.hora)).toEqual(['09:00', '10:00', '11:00']);
    const slot10 = res.body.data.slots.find((s) => s.hora === '10:00');
    expect(slot10.disponibles).toBe(0);
    expect(slot10.habilitado).toBe(false);
    expect(JSON.stringify(res.body)).not.toMatch(/Horario de verano/i);
  });

  it('POST /api/portal/agendar-turno traduce error 22023 (fecha cerrada) a HTTP 400 con mensaje claro', async () => {
    const { app } = buildExcepcionesMock({
      rpcImpl: async () => ({
        data: null,
        error: { code: '22023', message: 'La fecha seleccionada no está disponible para recepciones.' }
      })
    });

    const res = await request(app).post('/api/portal/agendar-turno').send({
      orden_compra_id: OC_1,
      token_acceso: 'secret-token-123456',
      fecha_turno: '2099-11-02',
      hora_inicio: '09:00',
      patente_vehiculo: 'AA123BB'
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no está disponible/i);
  });

  it('endpoints de administración exigen permiso CONFIGURACION_CUPOS, validan payload y envían updated_at', async () => {
    const { app, rpcSpy } = buildExcepcionesMock({
      excepciones: [
        {
          id: EXC_1,
          fecha: '2099-11-02',
          tipo: 'CERRADO',
          motivo: 'Feriado'
        }
      ]
    });

    // Operador sin CONFIGURACION_CUPOS -> 403
    const resForbidden = await request(app)
      .get('/api/configuracion-excepciones?desde=2099-11-01&hasta=2099-11-30')
      .set('Authorization', 'Bearer token-operador');
    expect(resForbidden.status).toBe(403);

    // Admin lista por rango -> 200
    const resList = await request(app)
      .get('/api/configuracion-excepciones?desde=2099-11-01&hasta=2099-11-30')
      .set('Authorization', 'Bearer token-admin');
    expect(resList.status).toBe(200);
    expect(resList.body.data.length).toBe(1);

    // Validación de horas no en punto (09:30) -> 400
    const resBadHour = await request(app)
      .post('/api/configuracion-excepciones')
      .set('Authorization', 'Bearer token-admin')
      .send({
        fecha: '2099-11-05',
        tipo: 'HORARIO_ESPECIAL',
        hora_inicio: '09:30',
        hora_fin: '12:00'
      });
    expect(resBadHour.status).toBe(400);

    // Alta por rango de fechas (2 días) delega en guardar_excepcion_disponibilidad con updated_at
    const resRange = await request(app)
      .post('/api/configuracion-excepciones')
      .set('Authorization', 'Bearer token-admin')
      .send({
        fecha_desde: '2099-11-05',
        fecha_hasta: '2099-11-06',
        tipo: 'CERRADO',
        motivo: 'Inventario anual'
      });
    expect(resRange.status).toBe(201);
    expect(rpcSpy).toHaveBeenCalledTimes(2);
    expect(rpcSpy).toHaveBeenCalledWith(
      'guardar_excepcion_disponibilidad',
      expect.objectContaining({
        p_fecha: '2099-11-05',
        p_tipo: 'CERRADO',
        p_updated_at: expect.any(String)
      })
    );

    // PUT actualiza pasando p_excepcion_id y p_updated_at
    const resPut = await request(app)
      .put(`/api/configuracion-excepciones/${EXC_1}`)
      .set('Authorization', 'Bearer token-admin')
      .send({
        fecha: '2099-11-02',
        tipo: 'HORARIO_ESPECIAL',
        hora_inicio: '09:00',
        hora_fin: '13:00',
        cupos_por_hora: 1,
        motivo: 'Medio día'
      });
    expect(resPut.status).toBe(200);
    expect(rpcSpy).toHaveBeenLastCalledWith(
      'guardar_excepcion_disponibilidad',
      expect.objectContaining({
        p_excepcion_id: EXC_1,
        p_updated_at: expect.any(String)
      })
    );

    // DELETE borra la excepción
    const resDel = await request(app)
      .delete(`/api/configuracion-excepciones/${EXC_1}`)
      .set('Authorization', 'Bearer token-admin');
    expect(resDel.status).toBe(200);
  });

  it('PUT /api/configuracion-excepciones/:id convierte error de duplicado 23505 en 409 con mensaje claro', async () => {
    const { app } = buildExcepcionesMock({
      rpcImpl: async () => ({
        data: null,
        error: {
          code: '23505',
          message:
            'duplicate key value violates unique constraint "configuracion_excepciones_fecha_key"'
        }
      })
    });

    const res = await request(app)
      .put(`/api/configuracion-excepciones/${EXC_1}`)
      .set('Authorization', 'Bearer token-admin')
      .send({
        fecha: '2099-11-10',
        tipo: 'CERRADO',
        motivo: 'Cambio de fecha a día ocupado'
      });

    expect(res.status).toBe(409);
    expect(res.body.ok).toBe(false);
    expect(res.body.error).toMatch(/ya existe una excepción/i);
    expect(res.body.error).toContain('2099-11-10');
    expect(res.body.error).not.toMatch(/duplicate key|unique constraint/i);
  });

  it('POST /api/configuracion-excepciones exige confirmación explícita (sobrescribir: true) si ya existe una excepción en la fecha o rango', async () => {
    const { app, rpcSpy } = buildExcepcionesMock({
      excepciones: [
        {
          id: EXC_1,
          fecha: '2099-11-02',
          tipo: 'CERRADO',
          motivo: 'Feriado'
        }
      ]
    });

    // 1) Alta en fecha única ya ocupada sin sobrescribir -> 409 y no invoca RPC
    const resSingleConflict = await request(app)
      .post('/api/configuracion-excepciones')
      .set('Authorization', 'Bearer token-admin')
      .send({
        fecha: '2099-11-02',
        tipo: 'HORARIO_ESPECIAL',
        hora_inicio: '09:00',
        hora_fin: '12:00'
      });

    expect(resSingleConflict.status).toBe(409);
    expect(resSingleConflict.body.ok).toBe(false);
    expect(resSingleConflict.body.requiere_confirmacion).toBe(true);
    expect(resSingleConflict.body.fechas_existentes).toEqual(['2099-11-02']);
    expect(resSingleConflict.body.error).toMatch(/ya existe una excepción/i);
    expect(rpcSpy).not.toHaveBeenCalled();

    // 2) Alta por rango que pisa la fecha existente sin sobrescribir -> 409 y no invoca RPC
    const resRangeConflict = await request(app)
      .post('/api/configuracion-excepciones')
      .set('Authorization', 'Bearer token-admin')
      .send({
        fecha_desde: '2099-11-01',
        fecha_hasta: '2099-11-03',
        tipo: 'CERRADO',
        motivo: 'Cierre extendido'
      });

    expect(resRangeConflict.status).toBe(409);
    expect(resRangeConflict.body.requiere_confirmacion).toBe(true);
    expect(resRangeConflict.body.fechas_existentes).toEqual(['2099-11-02']);
    expect(rpcSpy).not.toHaveBeenCalled();

    // 3) Alta con sobrescribir: true -> 201 y ejecuta RPC
    const resConfirmed = await request(app)
      .post('/api/configuracion-excepciones')
      .set('Authorization', 'Bearer token-admin')
      .send({
        fecha: '2099-11-02',
        tipo: 'HORARIO_ESPECIAL',
        hora_inicio: '09:00',
        hora_fin: '12:00',
        sobrescribir: true
      });

    expect(resConfirmed.status).toBe(201);
    expect(resConfirmed.body.ok).toBe(true);
    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(rpcSpy).toHaveBeenCalledWith(
      'guardar_excepcion_disponibilidad',
      expect.objectContaining({
        p_fecha: '2099-11-02',
        p_tipo: 'HORARIO_ESPECIAL'
      })
    );
  });
});
