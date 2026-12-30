import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  fetchTodosLosProductos,
  MAX_PRODUCTOS_FETCH,
  PRODUCTOS_PAGE_SIZE
} from '../src/routes/productos.routes.js';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const POSTGREST_MAX_ROWS = 1000;

function buildPostgrestProductosMock(productos) {
  const rangeCalls = [];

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

      if (table === 'productos') {
        const orders = [];
        let rangeWindow = null;

        const builder = {
          select() {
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
          then(resolve, reject) {
            const list = [...productos];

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
              // Comportamiento real de PostgREST sin .range(): trunca silenciosamente en 1.000 filas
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

describe('GET /api/productos — lectura completa por rangos (> 1.000 filas) y orden por código', () => {
  it('lee más de 1.000 productos inventados por rangos sin truncar y los devuelve ordenados por sku ascendente', async () => {
    const TOTAL = 1350;
    const productosInventados = Array.from({ length: TOTAL }, (_, idx) => {
      // Desordenados intencionalmente para validar orden estable por sku ASC
      const n = TOTAL - idx;
      return {
        id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
        sku: `MAT-${String(n).padStart(6, '0')}`,
        descripcion: `Material de prueba ${n}`,
        material_antiguo: n % 3 === 0 ? `OLD-${n}` : null,
        unidad_medida: 'UNIDAD',
        created_at: `2026-01-01T00:00:${String(idx % 60).padStart(2, '0')}Z`
      };
    });

    const { app, rangeCalls } = buildPostgrestProductosMock(productosInventados);

    const res = await request(app)
      .get('/api/productos')
      .set('Authorization', 'Bearer token-admin');

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.length).toBe(TOTAL);
    expect(res.body.data[0].sku).toBe('MAT-000001');
    expect(res.body.data[TOTAL - 1].sku).toBe('MAT-001350');
    // Verifica que hizo al menos 2 llamadas por rangos (0..999 y 1000..1999)
    expect(rangeCalls).toEqual([
      { from: 0, to: 999 },
      { from: 1000, to: 1999 }
    ]);
  });

  it('maneja un múltiplo exacto de 1.000 filas (2.000) terminando limpiamente en la página vacía', async () => {
    const TOTAL = 2000;
    const productosInventados = Array.from({ length: TOTAL }, (_, idx) => ({
      id: `10000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
      sku: `SKU-${String(idx + 1).padStart(5, '0')}`,
      descripcion: `Insumo ${idx + 1}`,
      material_antiguo: null,
      unidad_medida: 'UNIDAD'
    }));

    const { app, rangeCalls } = buildPostgrestProductosMock(productosInventados);

    const res = await request(app)
      .get('/api/productos')
      .set('Authorization', 'Bearer token-admin');

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(TOTAL);
    expect(rangeCalls).toEqual([
      { from: 0, to: 999 },
      { from: 1000, to: 1999 },
      { from: 2000, to: 2999 }
    ]);
  });

  it('corta en el tope máximo de seguridad sin entrar en bucle infinito', async () => {
    const rangeSpy = vi.fn();
    const supabase = {
      from(table) {
        expect(table).toBe('productos');
        return {
          select() { return this; },
          order() { return this; },
          range(from, to) {
            rangeSpy(from, to);
            const size = Math.min(POSTGREST_MAX_ROWS, to - from + 1);
            const batch = Array.from({ length: size }, (_, i) => ({
              id: `id-${from + i}`,
              sku: `CAP-${String(from + i).padStart(6, '0')}`,
              descripcion: `Item ${from + i}`
            }));
            return Promise.resolve({ data: batch, error: null });
          }
        };
      }
    };

    const data = await fetchTodosLosProductos(supabase);

    expect(data.length).toBe(MAX_PRODUCTOS_FETCH);
    expect(rangeSpy).toHaveBeenCalledTimes(MAX_PRODUCTOS_FETCH / PRODUCTOS_PAGE_SIZE);
  });
});
