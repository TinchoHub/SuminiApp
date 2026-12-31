import { AppError } from './errors.js';

export const DEFAULT_RANGE_PAGE_SIZE = 1000;

/**
 * Lee todos los registros de una consulta de Supabase/PostgREST por rangos (.range),
 * evitando el truncado silencioso en 1.000 filas.
 *
 * `buildQuery` debe devolver un builder con orden determinista (incluyendo desempate único, ej. `id`).
 * Si se alcanza `maxRows` con un lote completo, realiza un sondeo de 1 fila adicional y lanza error
 * claro si todavía existen registros, para nunca devolver una lista truncada en silencio.
 */
export async function fetchAllByRange({
  buildQuery,
  buildProbeQuery = buildQuery,
  pageSize = DEFAULT_RANGE_PAGE_SIZE,
  maxRows = 10000,
  errorMessage = 'Error al obtener registros.',
  overflowMessage
}) {
  const todos = [];
  let offset = 0;
  let alcanzoTopeConLoteCompleto = false;

  while (offset < maxRows) {
    const to = Math.min(offset + pageSize - 1, maxRows - 1);
    const expectedSize = to - offset + 1;

    const { data, error } = await buildQuery().range(offset, to);
    if (error) {
      throw new AppError(error.message || errorMessage, 500);
    }

    const batch = Array.isArray(data) ? data : [];
    todos.push(...batch);

    if (batch.length === 0 || batch.length < expectedSize) {
      alcanzoTopeConLoteCompleto = false;
      break;
    }

    offset += batch.length;
    if (offset >= maxRows) {
      alcanzoTopeConLoteCompleto = true;
    }
  }

  if (alcanzoTopeConLoteCompleto) {
    const { data: extra, error: extraErr } = await buildProbeQuery().range(maxRows, maxRows);
    if (extraErr) {
      throw new AppError(extraErr.message || errorMessage, 500);
    }
    if (Array.isArray(extra) && extra.length > 0) {
      throw new AppError(
        overflowMessage ||
          `El listado supera el límite máximo de seguridad (${maxRows.toLocaleString('es-AR')} registros). No se puede devolver una lista incompleta.`,
        500
      );
    }
  }

  return todos;
}
