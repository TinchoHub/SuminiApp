import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(message, statusCode = 400, details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

export function errorHandler(err, _req, res, _next) {
  if (err instanceof ZodError) {
    const firstIssue = err.issues?.[0];
    const message = firstIssue?.message || 'Datos de entrada inválidos.';
    return res.status(400).json({
      ok: false,
      error: message,
      detalles: err.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message }))
    });
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      ok: false,
      error: err.message,
      ...(err.details ? { detalles: err.details } : {})
    });
  }

  console.error('Error no controlado:', err);
  const statusCode = err?.statusCode || 500;
  return res.status(statusCode).json({
    ok: false,
    error: err?.message || 'Error interno del servidor.'
  });
}
