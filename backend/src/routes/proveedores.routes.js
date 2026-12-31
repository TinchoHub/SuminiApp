import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { proveedorSchema, proveedorUpdateSchema } from '../utils/validators.js';
import { fetchAllByRange } from '../utils/supabaseRange.js';

export const PROVEEDORES_PAGE_SIZE = 1000;
export const MAX_PROVEEDORES_FETCH = 10000;
export const VINCULOS_PAGE_SIZE = 1000;
export const MAX_VINCULOS_FETCH = 25000;
export const VINCULOS_MUTATION_BATCH_SIZE = 500;

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function fetchProductosDeProveedor(supabase, proveedorId) {
  const filas = [];
  let offset = 0;
  let alcanzoTopeConLoteCompleto = false;

  while (offset < MAX_VINCULOS_FETCH) {
    const to = Math.min(offset + VINCULOS_PAGE_SIZE - 1, MAX_VINCULOS_FETCH - 1);
    const expectedSize = to - offset + 1;

    const { data, error } = await supabase
      .from('proveedor_productos')
      .select('producto_id, productos(*)')
      .eq('proveedor_id', proveedorId)
      .order('producto_id', { ascending: true })
      .range(offset, to);

    if (error) {
      throw new AppError(error.message || 'Error al obtener productos del proveedor.', 500);
    }

    const batch = Array.isArray(data) ? data : [];
    filas.push(...batch);

    if (batch.length === 0 || batch.length < expectedSize) {
      alcanzoTopeConLoteCompleto = false;
      break;
    }

    offset += batch.length;
    if (offset >= MAX_VINCULOS_FETCH) {
      alcanzoTopeConLoteCompleto = true;
    }
  }

  // Si llegamos al tope con lote completo, comprobamos si queda al menos 1 fila adicional
  // para no devolver nunca una lista truncada en silencio.
  if (alcanzoTopeConLoteCompleto) {
    const { data: extra, error: extraErr } = await supabase
      .from('proveedor_productos')
      .select('producto_id')
      .eq('proveedor_id', proveedorId)
      .order('producto_id', { ascending: true })
      .range(MAX_VINCULOS_FETCH, MAX_VINCULOS_FETCH);

    if (extraErr) {
      throw new AppError(extraErr.message || 'Error al verificar vínculos del proveedor.', 500);
    }
    if (Array.isArray(extra) && extra.length > 0) {
      throw new AppError(
        `El proveedor supera el límite máximo de vínculos soportado (${MAX_VINCULOS_FETCH.toLocaleString('es-AR')}). No se puede devolver una lista incompleta.`,
        500
      );
    }
  }

  return filas
    .map((row) => row.productos)
    .filter(Boolean)
    .sort((a, b) => {
      const sa = String(a.sku ?? '');
      const sb = String(b.sku ?? '');
      if (sa < sb) return -1;
      if (sa > sb) return 1;
      return 0;
    });
}

async function insertarVinculosEnLotes(supabase, proveedorId, productoIds) {
  const unicos = [...new Set(productoIds.filter(Boolean))];
  if (unicos.length === 0) return;

  for (const batch of chunkArray(unicos, VINCULOS_MUTATION_BATCH_SIZE)) {
    const rows = batch.map((prodId) => ({ proveedor_id: proveedorId, producto_id: prodId }));
    const builder = supabase.from('proveedor_productos');
    const { error } =
      typeof builder.upsert === 'function'
        ? await builder.upsert(rows, {
            onConflict: 'proveedor_id,producto_id',
            ignoreDuplicates: true
          })
        : await builder.insert(rows);

    if (error) {
      throw new AppError(error.message || 'Error al vincular productos al proveedor.', 400);
    }
  }
}

async function quitarVinculosEnLotes(supabase, proveedorId, productoIds) {
  const unicos = [...new Set(productoIds.filter(Boolean))];
  if (unicos.length === 0) return;

  for (const batch of chunkArray(unicos, VINCULOS_MUTATION_BATCH_SIZE)) {
    const { error } = await supabase
      .from('proveedor_productos')
      .delete()
      .eq('proveedor_id', proveedorId)
      .in('producto_id', batch);

    if (error) {
      throw new AppError(error.message || 'Error al desvincular productos del proveedor.', 400);
    }
  }
}

export function createProveedoresRouter({ supabase, autenticarUsuario, verificarPermiso }) {
  const router = Router();

  // GET: Listar proveedores por rangos (evita truncado de PostgREST en 1.000 filas)
  router.get(
    '/',
    autenticarUsuario,
    asyncHandler(async (_req, res) => {
      const data = await fetchAllByRange({
        buildQuery: () =>
          supabase
            .from('proveedores')
            .select('*')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true }),
        buildProbeQuery: () =>
          supabase
            .from('proveedores')
            .select('id')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true }),
        pageSize: PROVEEDORES_PAGE_SIZE,
        maxRows: MAX_PROVEEDORES_FETCH,
        errorMessage: 'Error al obtener proveedores.',
        overflowMessage: `El listado de proveedores supera el límite máximo soportado (${MAX_PROVEEDORES_FETCH.toLocaleString('es-AR')}). No se puede devolver una lista incompleta.`
      });

      const proveedoresNormalizados = data.map((p) => ({
        ...p,
        nombre: p.nombre || p.razon_social || 'Sin nombre',
        razon_social: p.razon_social || p.nombre || 'Sin nombre',
        email_contacto: p.email_contacto || p.email || '',
        email: p.email || p.email_contacto || '',
        cuit: p.cuit || '',
        telefono: p.telefono || ''
      }));

      return res.json({ ok: true, data: proveedoresNormalizados });
    })
  );

  // GET: Productos asociados a un proveedor (lectura completa por rangos con orden estable y tope)
  router.get(
    '/:id/productos',
    autenticarUsuario,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const productos = await fetchProductosDeProveedor(supabase, id);
      return res.json({ ok: true, data: productos });
    })
  );

  // POST: Crear proveedor (requiere permiso CATALOGOS_GESTION)
  router.post(
    '/',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_GESTION'),
    asyncHandler(async (req, res) => {
      const parsed = proveedorSchema.parse(req.body || {});
      const nombreValido = parsed.nombre || parsed.razon_social;
      const emailValido = parsed.email || parsed.email_contacto || null;

      const { data: prov, error: provErr } = await supabase
        .from('proveedores')
        .insert([
          {
            nombre: nombreValido,
            razon_social: nombreValido,
            cuit: parsed.cuit || null,
            email: emailValido,
            email_contacto: emailValido,
            telefono: parsed.telefono || null
          }
        ])
        .select();

      if (provErr) throw new AppError(provErr.message, 400);

      const proveedorCreado = Array.isArray(prov) ? prov[0] : prov;

      if (proveedorCreado && Array.isArray(parsed.producto_ids) && parsed.producto_ids.length > 0) {
        await insertarVinculosEnLotes(supabase, proveedorCreado.id, parsed.producto_ids);
      }

      return res.status(201).json({ ok: true, data: proveedorCreado });
    })
  );

  // PUT: Actualizar proveedor (datos generales + deltas explícitos vinculos_agregar / vinculos_quitar)
  // El servidor NUNCA deduce borrados desde una lista completa.
  router.put(
    '/:id',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_GESTION'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const body = req.body || {};

      if (Object.prototype.hasOwnProperty.call(body, 'producto_ids')) {
        throw new AppError(
          'Al actualizar un proveedor no se acepta la lista completa "producto_ids". Enviá únicamente "vinculos_agregar" y/o "vinculos_quitar".',
          400
        );
      }

      const parsed = proveedorUpdateSchema.parse(body);
      const nombreValido = parsed.nombre || parsed.razon_social;
      const emailValido = parsed.email || parsed.email_contacto || null;

      const { data: prov, error: updateErr } = await supabase
        .from('proveedores')
        .update({
          nombre: nombreValido,
          razon_social: nombreValido,
          cuit: parsed.cuit || null,
          email: emailValido,
          email_contacto: emailValido,
          telefono: parsed.telefono || null
        })
        .eq('id', id)
        .select();

      if (updateErr) throw new AppError(updateErr.message, 400);

      const proveedorActualizado = Array.isArray(prov) ? prov[0] : prov;
      if (!proveedorActualizado) {
        throw new AppError('Proveedor no encontrado.', 404);
      }

      if (Array.isArray(parsed.vinculos_agregar) && parsed.vinculos_agregar.length > 0) {
        await insertarVinculosEnLotes(supabase, id, parsed.vinculos_agregar);
      }

      if (Array.isArray(parsed.vinculos_quitar) && parsed.vinculos_quitar.length > 0) {
        await quitarVinculosEnLotes(supabase, id, parsed.vinculos_quitar);
      }

      return res.json({ ok: true, data: proveedorActualizado });
    })
  );

  return router;
}
