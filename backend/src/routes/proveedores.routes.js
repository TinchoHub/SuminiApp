import { Router } from 'express';
import { asyncHandler, AppError } from '../utils/errors.js';
import { proveedorSchema } from '../utils/validators.js';

export function createProveedoresRouter({ supabase, autenticarUsuario, verificarPermiso }) {
  const router = Router();

  // GET: Listar proveedores (disponible para cualquier usuario autenticado que cree/vea OCs)
  router.get(
    '/',
    autenticarUsuario,
    asyncHandler(async (_req, res) => {
      const { data, error } = await supabase
        .from('proveedores')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw new AppError(error.message || 'Error al obtener proveedores.', 500);

      const proveedoresNormalizados = (data || []).map((p) => ({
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

  // GET: Productos asociados a un proveedor
  router.get(
    '/:id/productos',
    autenticarUsuario,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data, error } = await supabase
        .from('proveedor_productos')
        .select('producto_id, productos(*)')
        .eq('proveedor_id', id);

      if (error) throw new AppError(error.message, 500);

      const productos = (data || []).map((row) => row.productos).filter(Boolean);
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
        const relaciones = [...new Set(parsed.producto_ids)].map((prodId) => ({
          proveedor_id: proveedorCreado.id,
          producto_id: prodId
        }));

        const { error: relErr } = await supabase.from('proveedor_productos').insert(relaciones);
        if (relErr) {
          console.error('Error asociando productos al crear proveedor:', relErr);
        }
      }

      return res.status(201).json({ ok: true, data: proveedorCreado });
    })
  );

  // PUT: Actualizar proveedor y re-sincronizar productos (requiere CATALOGOS_GESTION)
  router.put(
    '/:id',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_GESTION'),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const parsed = proveedorSchema.parse(req.body || {});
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

      if (Array.isArray(parsed.producto_ids)) {
        // Sincronización diferencial: evitar borrar todo si no hace falta
        const nuevosIds = [...new Set(parsed.producto_ids)];
        const { data: existentes } = await supabase
          .from('proveedor_productos')
          .select('producto_id')
          .eq('proveedor_id', id);

        const existentesIds = new Set((existentes || []).map((r) => r.producto_id));
        const nuevosSet = new Set(nuevosIds);

        const aAgregar = nuevosIds.filter((prodId) => !existentesIds.has(prodId));
        const aQuitar = [...existentesIds].filter((prodId) => !nuevosSet.has(prodId));

        if (aAgregar.length > 0) {
          const { error: insErr } = await supabase
            .from('proveedor_productos')
            .insert(aAgregar.map((prodId) => ({ proveedor_id: id, producto_id: prodId })));
          if (insErr) throw new AppError(insErr.message, 400);
        }

        if (aQuitar.length > 0) {
          const { error: delErr } = await supabase
            .from('proveedor_productos')
            .delete()
            .eq('proveedor_id', id)
            .in('producto_id', aQuitar);
          if (delErr) throw new AppError(delErr.message, 400);
        }
      }

      return res.json({ ok: true, data: proveedorActualizado });
    })
  );

  return router;
}
