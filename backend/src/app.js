import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createAuthMiddlewares } from './middlewares/auth.js';
import { errorHandler } from './utils/errors.js';
import { createProveedoresRouter } from './routes/proveedores.routes.js';
import { createProductosRouter } from './routes/productos.routes.js';
import { createOrdenesRouter } from './routes/ordenes.routes.js';
import { createDisponibilidadRouter } from './routes/disponibilidad.routes.js';
import { createPortalRouter } from './routes/portal.routes.js';
import { createUsuariosRouter } from './routes/usuarios.routes.js';
import { createRolesRouter } from './routes/roles.routes.js';
import { createMeRouter } from './routes/me.routes.js';

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://sumini-app.vercel.app'
];

function normalizeOrigin(origin) {
  return String(origin || '').trim().replace(/\/+$/, '');
}

function parseAllowedOrigins(raw) {
  if (!raw) return DEFAULT_ALLOWED_ORIGINS;
  const parsed = String(raw)
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_ORIGINS;
}

export function parseTrustProxy(explicitValue, env = process.env) {
  const raw = explicitValue !== undefined ? explicitValue : env.TRUST_PROXY;

  if (raw === undefined || raw === null || String(raw).trim() === '') {
    const isProdOrRender =
      String(env.NODE_ENV || '').toLowerCase() === 'production' ||
      String(env.RENDER || '').toLowerCase() === 'true';
    return isProdOrRender ? 1 : false;
  }

  if (raw === true || String(raw).trim().toLowerCase() === 'true') {
    throw new Error(
      'TRUST_PROXY=true no está permitido porque permite falsificar X-Forwarded-For y evadir rate-limit. Usá un entero positivo (ej. 1 en Render directo) o false.'
    );
  }

  if (raw === false) return false;

  const trimmed = String(raw).trim().toLowerCase();
  if (trimmed === 'false' || trimmed === '0') return false;

  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (hops >= 1) return hops;
  }

  throw new Error(
    `Valor inválido para TRUST_PROXY ("${raw}"). Usá false o un número entero positivo de hops (ej. 1 en Render).`
  );
}

export function createApp({
  supabaseClient,
  allowedOrigins,
  enableRateLimit = true,
  trustProxy,
  rateLimitConfig = {}
} = {}) {
  const app = express();
  const origins = Array.isArray(allowedOrigins)
    ? allowedOrigins.map(normalizeOrigin)
    : parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

  app.set('trust proxy', parseTrustProxy(trustProxy));
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Permitir peticiones sin Origin (healthchecks, curl, supertest) o desde orígenes configurados
        const norm = normalizeOrigin(origin);
        if (!norm || origins.includes('*') || origins.includes(norm)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // Healthcheck fuera de rate-limit para que Render y monitores nunca reciban 429
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'up' });
  });

  if (enableRateLimit) {
    const windowMs = rateLimitConfig.windowMs ?? 15 * 60 * 1000;
    const apiMax = rateLimitConfig.apiMax ?? 300;
    const portalMax = rateLimitConfig.portalMax ?? 60;
    const agendarTurnoMax = rateLimitConfig.agendarTurnoMax ?? 15;
    const importarProductosMax = rateLimitConfig.importarProductosMax ?? 10;

    const apiLimiter = rateLimit({
      windowMs,
      max: apiMax,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) =>
        req.method === 'OPTIONS' ||
        req.path.startsWith('/portal') ||
        req.path.startsWith('/public') ||
        req.path.startsWith('/productos/importar'),
      message: { ok: false, error: 'Demasiadas solicitudes. Intentá nuevamente más tarde.' }
    });

    const importarProductosLimiter = rateLimit({
      windowMs,
      max: importarProductosMax,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.method === 'OPTIONS',
      message: {
        ok: false,
        error: 'Demasiados intentos de importación de materiales. Esperá unos minutos antes de reintentar.'
      }
    });

    const portalLimiter = rateLimit({
      windowMs,
      max: portalMax,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) =>
        req.method === 'OPTIONS' ||
        (req.method === 'POST' && req.baseUrl === '/api/portal' && req.path === '/agendar-turno'),
      message: {
        ok: false,
        error: 'Demasiados intentos en el portal público. Esperá unos minutos.'
      }
    });

    const agendarTurnoLimiter = rateLimit({
      windowMs,
      max: agendarTurnoMax,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.method === 'OPTIONS',
      message: {
        ok: false,
        error: 'Demasiados intentos de agendamiento. Esperá unos minutos antes de reintentar.'
      }
    });

    app.use('/api', apiLimiter);
    app.use('/api/productos/importar', importarProductosLimiter);
    app.use('/api/portal', portalLimiter);
    app.use('/api/public', portalLimiter);
    app.post('/api/portal/agendar-turno', agendarTurnoLimiter);
  }

  const { autenticarUsuario, verificarPermiso, tienePermisoUsuario } =
    createAuthMiddlewares(supabaseClient);

  const deps = {
    supabase: supabaseClient,
    autenticarUsuario,
    verificarPermiso,
    tienePermisoUsuario
  };

  app.use('/api/me', createMeRouter(deps));
  app.use('/api/proveedores', createProveedoresRouter(deps));
  app.use('/api/productos', createProductosRouter(deps));
  app.use('/api/ordenes-compra', createOrdenesRouter(deps));
  app.use('/api', createDisponibilidadRouter(deps));
  app.use('/api', createPortalRouter(deps));
  app.use('/api/usuarios', createUsuariosRouter(deps));
  app.use('/api/roles', createRolesRouter(deps));

  app.use(errorHandler);

  return app;
}
