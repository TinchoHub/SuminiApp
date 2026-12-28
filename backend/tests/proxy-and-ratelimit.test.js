import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

function createMinimalSupabase() {
  return {
    auth: {
      async getUser() {
        return { data: { user: null }, error: { message: 'Invalid token' } };
      }
    },
    from() {
      const builder = {
        select() {
          return builder;
        },
        eq() {
          return builder;
        },
        order() {
          return builder;
        },
        maybeSingle() {
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return builder;
    },
    async rpc() {
      return { data: null, error: { code: 'PGRST202', message: 'Not implemented in minimal mock' } };
    }
  };
}

describe('Express en Render — trust proxy y rate limit', () => {
  it('trust proxy queda en false fuera de producción/Render, en 1 en Render/producción y rechaza TRUST_PROXY=true', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevRender = process.env.RENDER;
    const prevTrust = process.env.TRUST_PROXY;

    try {
      delete process.env.TRUST_PROXY;
      delete process.env.RENDER;
      process.env.NODE_ENV = 'test';
      const appLocal = createApp({ supabaseClient: createMinimalSupabase(), enableRateLimit: false });
      expect(appLocal.get('trust proxy')).toBe(false);

      process.env.RENDER = 'true';
      const appRender = createApp({ supabaseClient: createMinimalSupabase(), enableRateLimit: false });
      expect(appRender.get('trust proxy')).toBe(1);

      process.env.TRUST_PROXY = '2';
      const appTwoHops = createApp({ supabaseClient: createMinimalSupabase(), enableRateLimit: false });
      expect(appTwoHops.get('trust proxy')).toBe(2);

      process.env.TRUST_PROXY = 'true';
      expect(() =>
        createApp({ supabaseClient: createMinimalSupabase(), enableRateLimit: false })
      ).toThrow(/TRUST_PROXY/i);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevRender === undefined) delete process.env.RENDER;
      else process.env.RENDER = prevRender;
      if (prevTrust === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prevTrust;
    }
  });

  it('con trust proxy = 1 (Render), falsificar el primer IP en X-Forwarded-For no evade el rate limit', async () => {
    const app = createApp({
      supabaseClient: createMinimalSupabase(),
      enableRateLimit: true,
      trustProxy: 1,
      rateLimitConfig: {
        apiMax: 100,
        portalMax: 100,
        agendarTurnoMax: 2
      }
    });

    const payload = {
      orden_compra_id: '11111111-1111-4111-8111-111111111111',
      token_acceso: 'token-invalido-12345',
      fecha_turno: '2099-12-07',
      hora_inicio: '09:00',
      patente_vehiculo: 'AA123BB'
    };

    // Render agrega el IP real del cliente al final de X-Forwarded-For; un atacante puede
    // inyectar IPs falsos a la izquierda, pero con trust proxy = 1 todos caen en 203.0.113.10.
    const r1 = await request(app)
      .post('/api/portal/agendar-turno')
      .set('X-Forwarded-For', '1.1.1.1, 203.0.113.10')
      .send(payload);
    expect(r1.status).toBe(403);

    const r2 = await request(app)
      .post('/api/portal/agendar-turno')
      .set('X-Forwarded-For', '2.2.2.2, 203.0.113.10')
      .send(payload);
    expect(r2.status).toBe(403);

    // 3er intento del mismo cliente real (aunque vuelva a cambiar el IP falso izquierdo) -> 429
    const r3 = await request(app)
      .post('/api/portal/agendar-turno')
      .set('X-Forwarded-For', '3.3.3.3, 203.0.113.10')
      .send(payload);
    expect(r3.status).toBe(429);

    // Otro cliente real distinto (203.0.113.20) mantiene su propio cupo
    const rOtroCliente = await request(app)
      .post('/api/portal/agendar-turno')
      .set('X-Forwarded-For', '203.0.113.20')
      .send(payload);
    expect(rOtroCliente.status).toBe(403);
  });

  it('GET /api/health queda fuera de todos los rate limiters y nunca responde 429', async () => {
    const app = createApp({
      supabaseClient: createMinimalSupabase(),
      enableRateLimit: true,
      trustProxy: 1,
      rateLimitConfig: { apiMax: 2, portalMax: 2, agendarTurnoMax: 2 }
    });

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app).get('/api/health').set('X-Forwarded-For', '198.51.100.5');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, status: 'up' });
      expect(res.headers['ratelimit-limit']).toBeUndefined();
    }
  });

  it('las rutas /api/public y /api/portal no descuentan doblemente sobre apiLimiter', async () => {
    const app = createApp({
      supabaseClient: createMinimalSupabase(),
      enableRateLimit: true,
      trustProxy: 1,
      rateLimitConfig: { apiMax: 2, portalMax: 5, agendarTurnoMax: 2 }
    });

    // Consumir 3 requests en /api/public (más que apiMax=2) NO debe agotar apiLimiter
    for (let i = 0; i < 3; i += 1) {
      const resPub = await request(app)
        .get('/api/public/configuracion-disponibilidad')
        .set('X-Forwarded-For', '198.51.100.9');
      expect(resPub.status).toBe(200);
      expect(resPub.headers['ratelimit-limit']).toBe('5');
    }

    // Ahora /api/me (protegido por apiLimiter, apiMax=2) debe seguir teniendo sus 2 intentos intactos
    const resApi1 = await request(app).get('/api/me').set('X-Forwarded-For', '198.51.100.9');
    expect(resApi1.status).toBe(401);
    expect(resApi1.headers['ratelimit-limit']).toBe('2');
    expect(resApi1.headers['ratelimit-remaining']).toBe('1');
  });

  it('POST /api/portal/agendar-turno tiene un límite más estricto independiente de las lecturas del portal', async () => {
    const app = createApp({
      supabaseClient: createMinimalSupabase(),
      enableRateLimit: true,
      trustProxy: 1
    });

    const resLectura = await request(app)
      .get('/api/public/configuracion-disponibilidad')
      .set('X-Forwarded-For', '198.51.100.42');
    expect(resLectura.status).toBe(200);
    const limitLectura = Number(resLectura.headers['ratelimit-limit']);

    const resAgendar = await request(app)
      .post('/api/portal/agendar-turno')
      .set('X-Forwarded-For', '198.51.100.42')
      .send({
        orden_compra_id: '11111111-1111-4111-8111-111111111111',
        token_acceso: 'token-invalido-12345',
        fecha_turno: '2099-12-07',
        hora_inicio: '09:00',
        patente_vehiculo: 'AA123BB'
      });
    expect(resAgendar.status).toBe(403);
    const limitAgendar = Number(resAgendar.headers['ratelimit-limit']);

    expect(limitLectura).toBe(60);
    expect(limitAgendar).toBeLessThan(limitLectura);
    expect(limitAgendar).toBe(15);
  });
});
