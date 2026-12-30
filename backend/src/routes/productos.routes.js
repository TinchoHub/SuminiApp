import { Router } from 'express';
import multer from 'multer';
import { asyncHandler, AppError } from '../utils/errors.js';
import { productoCreateSchema, productoUpdateSchema } from '../utils/validators.js';
import {
  MAX_IMPORT_FILE_BYTES,
  computeBufferSha256,
  parsearArchivoMaestroProductos
} from '../utils/importarProductosParser.js';

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const SKU_QUERY_BATCH_SIZE = 500;
export const PRODUCTOS_PAGE_SIZE = 1000;
export const MAX_PRODUCTOS_FETCH = 25000;
const PREVIEW_SAMPLE_LIMIT = 50;
const ERROR_LIST_LIMIT = 100;

const uploadMemoria = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMPORT_FILE_BYTES,
    files: 1
  }
});

function handleSingleFileUpload(req, res, next) {
  uploadMemoria.single('archivo')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(
          new AppError(
            `El archivo supera el tamaño máximo permitido (${Math.round(
              MAX_IMPORT_FILE_BYTES / (1024 * 1024)
            )} MB).`,
            400
          )
        );
      }
      return next(new AppError(`Error al recibir el archivo: ${err.message}`, 400));
    }
    return next(err);
  });
}

function mapImportRpcError(rpcError) {
  const msg = rpcError?.message || 'Error al ejecutar la importación del maestro de materiales.';
  const code = rpcError?.code;
  if (code === 'PGRST202' || /could not find the function/i.test(msg)) {
    return new AppError(
      'La función de importación (importar_maestro_productos) no está instalada. Ejecutá la migración 006_maestro_materiales_sap.sql.',
      503
    );
  }
  if (code === '22023' || code === '22P02' || code === '23514') {
    return new AppError(msg, 400);
  }
  if (code === '23505' || code === 'P0001') {
    return new AppError(msg, 409);
  }
  return new AppError(msg, 500);
}

function parseMapeoField(rawMapeo) {
  if (rawMapeo === undefined || rawMapeo === null || String(rawMapeo).trim() === '') {
    return null;
  }
  if (typeof rawMapeo === 'object') return rawMapeo;
  try {
    return JSON.parse(String(rawMapeo));
  } catch {
    throw new AppError('El parámetro "mapeo" debe ser un JSON válido.', 400);
  }
}

async function fetchProductosPorSkus(supabase, skus) {
  const bySku = new Map();
  if (!Array.isArray(skus) || skus.length === 0) return bySku;

  for (let i = 0; i < skus.length; i += SKU_QUERY_BATCH_SIZE) {
    const batch = skus.slice(i, i + SKU_QUERY_BATCH_SIZE);
    const { data, error } = await supabase
      .from('productos')
      .select('id, sku, descripcion, material_antiguo')
      .in('sku', batch);

    if (error) {
      throw new AppError(error.message || 'Error al consultar productos existentes.', 500);
    }

    for (const row of data || []) {
      bySku.set(String(row.sku).trim().toUpperCase(), row);
    }
  }
  return bySku;
}

export async function fetchTodosLosProductos(supabase) {
  const todos = [];
  let offset = 0;

  while (offset < MAX_PRODUCTOS_FETCH) {
    const to = Math.min(offset + PRODUCTOS_PAGE_SIZE - 1, MAX_PRODUCTOS_FETCH - 1);
    const expectedSize = to - offset + 1;

    const { data, error } = await supabase
      .from('productos')
      .select('*')
      .order('sku', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, to);

    if (error) {
      throw new AppError(error.message || 'Error al obtener productos.', 500);
    }

    const batch = Array.isArray(data) ? data : [];
    todos.push(...batch);

    if (batch.length === 0 || batch.length < expectedSize) {
      break;
    }

    offset += batch.length;
  }

  return todos;
}

export function createProductosRouter({ supabase, autenticarUsuario, verificarPermiso }) {
  const router = Router();

  // GET: Listar todo el maestro de productos por rangos (evita el tope de 1.000 filas de PostgREST)
  router.get(
    '/',
    autenticarUsuario,
    asyncHandler(async (_req, res) => {
      const data = await fetchTodosLosProductos(supabase);
      return res.json({ ok: true, data });
    })
  );

  // GET: Historial de importaciones del maestro de materiales
  router.get(
    '/importaciones',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_IMPORTAR'),
    asyncHandler(async (_req, res) => {
      const { data, error } = await supabase
        .from('importaciones_productos')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) throw new AppError(error.message || 'Error al obtener el historial de importaciones.', 500);
      return res.json({ ok: true, data: data || [] });
    })
  );

  // POST: Vista previa de importación de maestro SAP (no guarda archivos ni escribe en DB)
  router.post(
    '/importar/preview',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_IMPORTAR'),
    handleSingleFileUpload,
    asyncHandler(async (req, res) => {
      if (!req.file?.buffer) {
        throw new AppError('Debés adjuntar un archivo .xlsx o .csv en el campo "archivo".', 400);
      }

      const mapeoSolicitado = parseMapeoField(req.body?.mapeo);
      const parsed = await parsearArchivoMaestroProductos(req.file.buffer, req.file.originalname, {
        mapeo: mapeoSolicitado
      });

      // Si el layout es ambiguo y el usuario aún no confirmó el mapeo, devolver encabezados + muestra cruda
      if (parsed.requiere_confirmacion_mapeo) {
        return res.json({
          ok: true,
          data: {
            nombre_archivo: parsed.nombre_archivo,
            archivo_hash: parsed.archivo_hash,
            encabezados: parsed.encabezados,
            layout_detectado: null,
            requiere_confirmacion_mapeo: true,
            mapeo_sugerido: parsed.mapeo_sugerido,
            mapeo_aplicado: null,
            ejemplos_mapeo: [],
            muestra_cruda: parsed.muestra_cruda,
            total_filas_leidas: 0,
            filas_validas: 0,
            filas_ignoradas: 0,
            duplicados_deduplicados: 0,
            a_crear: 0,
            a_actualizar: 0,
            sin_cambios: 0,
            total_errores: 0,
            errores: [],
            advertencias: [],
            muestra_crear: [],
            muestra_actualizar: []
          }
        });
      }

      const skus = parsed.items.map((it) => it.sku);
      const existentesPorSku = await fetchProductosPorSkus(supabase, skus);

      let aCrear = 0;
      let aActualizar = 0;
      let sinCambios = 0;
      const muestraCrear = [];
      const muestraActualizar = [];

      for (const item of parsed.items) {
        const exist = existentesPorSku.get(item.sku);
        if (!exist) {
          aCrear += 1;
          if (muestraCrear.length < PREVIEW_SAMPLE_LIMIT) {
            muestraCrear.push(item);
          }
        } else {
          const hasOld = Object.prototype.hasOwnProperty.call(item, 'material_antiguo');
          const existAnt = exist.material_antiguo ? String(exist.material_antiguo).trim() : null;
          const cambioDesc = exist.descripcion !== item.descripcion;
          const cambioAnt = hasOld && existAnt !== item.material_antiguo;
          if (cambioDesc || cambioAnt) {
            aActualizar += 1;
            if (muestraActualizar.length < PREVIEW_SAMPLE_LIMIT) {
              muestraActualizar.push({
                ...item,
                material_antiguo: hasOld ? item.material_antiguo : existAnt,
                descripcion_anterior: exist.descripcion,
                material_antiguo_anterior: existAnt
              });
            }
          } else {
            sinCambios += 1;
          }
        }
      }

      // Advertencia opcional: si algún material_antiguo coincide con un SKU existente en base
      const advertencias = [];
      const antiguosCandidatos = [
        ...new Set(
          parsed.items
            .map((it) => it.material_antiguo?.toUpperCase())
            .filter((val) => val && !existentesPorSku.has(val))
        )
      ];
      if (antiguosCandidatos.length > 0 && antiguosCandidatos.length <= 2000) {
        const coincidenciasAntiguas = await fetchProductosPorSkus(supabase, antiguosCandidatos);
        if (coincidenciasAntiguas.size > 0) {
          advertencias.push(
            `Hay ${coincidenciasAntiguas.size} código(s) de material antiguo que coinciden con SKUs ya existentes en el catálogo. No se fusionan automáticamente.`
          );
        }
      }

      return res.json({
        ok: true,
        data: {
          nombre_archivo: parsed.nombre_archivo,
          archivo_hash: parsed.archivo_hash,
          encabezados: parsed.encabezados,
          layout_detectado: parsed.layout_detectado,
          requiere_confirmacion_mapeo: false,
          mapeo_sugerido: parsed.mapeo_sugerido,
          mapeo_aplicado: parsed.mapeo_aplicado,
          ejemplos_mapeo: parsed.ejemplos_mapeo,
          muestra_cruda: [],
          total_filas_leidas: parsed.total_filas_leidas,
          filas_validas: parsed.filas_validas,
          filas_ignoradas: parsed.filas_ignoradas,
          duplicados_deduplicados: parsed.duplicados_deduplicados,
          a_crear: aCrear,
          a_actualizar: aActualizar,
          sin_cambios: sinCambios,
          total_errores: parsed.errores.length,
          errores: parsed.errores.slice(0, ERROR_LIST_LIMIT),
          advertencias,
          muestra_crear: muestraCrear,
          muestra_actualizar: muestraActualizar
        }
      });
    })
  );

  // POST: Confirmar importación (el cliente reenvía el archivo, archivo_hash y mapeo)
  router.post(
    '/importar/confirmar',
    autenticarUsuario,
    verificarPermiso('CATALOGOS_IMPORTAR'),
    handleSingleFileUpload,
    asyncHandler(async (req, res) => {
      if (!req.file?.buffer) {
        throw new AppError('Debés reenviar el archivo .xlsx o .csv para confirmar la importación.', 400);
      }

      const hashEnviado = String(req.body?.archivo_hash || '').trim().toLowerCase();
      if (!SHA256_HEX_RE.test(hashEnviado)) {
        throw new AppError('Falta el hash de verificación (archivo_hash) de la vista previa.', 400);
      }

      const hashActual = computeBufferSha256(req.file.buffer);
      if (hashActual !== hashEnviado) {
        throw new AppError(
          'El archivo enviado no coincide con la vista previa revisada. Volvé a previsualizarlo antes de confirmar.',
          409
        );
      }

      const mapeoSolicitado = parseMapeoField(req.body?.mapeo);
      const parsed = await parsearArchivoMaestroProductos(req.file.buffer, req.file.originalname, {
        mapeo: mapeoSolicitado
      });

      if (parsed.requiere_confirmacion_mapeo) {
        throw new AppError(
          'Los encabezados del archivo son ambiguos. Confirmá el mapeo de columnas en la vista previa antes de importar.',
          400
        );
      }

      if (parsed.errores.length > 0) {
        throw new AppError(
          `La importación fue cancelada porque el archivo contiene ${parsed.errores.length} error(es). Corregilos y volvé a intentar.`,
          400,
          parsed.errores.slice(0, ERROR_LIST_LIMIT)
        );
      }

      if (typeof supabase.rpc !== 'function') {
        throw new AppError(
          'La función de importación (importar_maestro_productos) no está disponible. Ejecutá la migración 006_maestro_materiales_sap.sql.',
          503
        );
      }

      const { data: rpcData, error: rpcError } = await supabase.rpc('importar_maestro_productos', {
        p_items: parsed.items,
        p_nombre_archivo: parsed.nombre_archivo,
        p_archivo_hash: hashActual,
        p_usuario_id: req.user?.id || null,
        p_usuario_nombre: req.user?.nombre || req.user?.email || 'Sistema'
      });

      if (rpcError) {
        throw mapImportRpcError(rpcError);
      }

      return res.status(201).json({
        ok: true,
        data: rpcData
      });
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
      const materialAntiguoFinal = parsed.material_antiguo
        ? parsed.material_antiguo.trim() || null
        : null;

      const insertRow = {
        sku: skuFinal,
        descripcion: descFinal,
        unidad_medida: parsed.unidad_medida || 'UNIDAD',
        stock: 0
      };
      if (materialAntiguoFinal !== null) {
        insertRow.material_antiguo = materialAntiguoFinal;
      }

      const { data, error } = await supabase.from('productos').insert([insertRow]).select();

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
      if (parsed.material_antiguo !== undefined) {
        updateFields.material_antiguo = parsed.material_antiguo
          ? parsed.material_antiguo.trim() || null
          : null;
      }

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
