import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { productoCreateSchema, productoUpdateSchema } from '../utils/validators.js';

export function createProductosRouter({ supabase, autenticarUsuario, verificarPermiso }) {
  const router = Router();

  // GET: Listar productos (incluye stock)
  router.get(
    '/',
    autenticarUsuario,
    asyncHandler(async (_req, res) => {
      const { data, error } = await supabase
        .from('productos')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw new AppError(error.message || 'Error al obtener productos.', 500);
      return res.json({ ok: true, data: data || [] });
    })
  );

  // POST: Crear producto (requiere CATALOGOS_GESTION)
  router.post(
    '/',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_GESTION'),
    asyncHandler(async (req, res) => {
      const parsed = productoCreateSchema.parse(req.body || {});
      const descFinal = parsed.descripcion || parsed.nombre;
      const skuFinal = parsed.sku ? parsed.sku.trim().toUpperCase() : `SKU-${Date.now()}`;

      const { data, error } = await supabase
        .from('productos')
        .insert([
          {
            sku: skuFinal,
            descripcion: descFinal,
            unidad_medida: parsed.unidad_medida || 'UNIDAD',
            stock: 0
          }
        ])
        .select();

      if (error) throw new AppError(error.message, 400);

      const productoCreado = Array.isArray(data) ? data[0] : data;
      return res.status(201).json({ ok: true, data: productoCreado });
    })
  );

  // PUT: Actualizar producto (requiere CATALOGOS_GESTION)
  router.put(
    '/:id',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_GESTION'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const parsed = productoUpdateSchema.parse(req.body || {});
      const descFinal = parsed.descripcion || parsed.nombre;

      const updateFields = {};
      if (parsed.sku !== undefined) updateFields.sku = parsed.sku.trim().toUpperCase();
      if (descFinal !== undefined) updateFields.descripcion = descFinal;
      if (parsed.unidad_medida !== undefined) updateFields.unidad_medida = parsed.unidad_medida;

      const { data, error } = await supabase
        .from('productos')
        .update(updateFields)
        .eq('id', id)
        .select();

      if (error) throw new AppError(error.message, 400);

      const productoActualizado = Array.isArray(data) ? data[0] : data;
      if (!productoActualizado) {
        throw new AppError('Producto no encontrado.', 404);
      }
      return res.json({ ok: true, data: productoActualizado });
    })
  );

  return router;
}
