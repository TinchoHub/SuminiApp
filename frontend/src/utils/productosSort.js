// frontend/src/utils/productosSort.js
// Ordenamiento puro, estable y en español (numérico natural, sin distinguir mayúsculas ni acentos)
// para la tabla de materiales en Catálogos -> Productos.

const COLLATOR_ES = new Intl.Collator('es', {
  numeric: true,
  sensitivity: 'base'
});

export const PRODUCTO_SORT_FIELDS = new Set(['sku', 'descripcion', 'material_antiguo']);

/**
 * Alterna el estado de ordenamiento de una columna:
 * - otra columna o sin orden -> asc
 * - asc -> desc
 * - desc -> sin orden (vuelve al orden original)
 */
export function nextProductoSortState(current, field) {
  if (!PRODUCTO_SORT_FIELDS.has(field)) return { field: null, dir: null };
  if (current.field !== field) return { field, dir: 'asc' };
  if (current.dir === 'asc') return { field, dir: 'desc' };
  return { field: null, dir: null };
}

/**
 * Devuelve una copia ordenada de `productos` según `sort.field` y `sort.dir`.
 * - Si `sort.field` o `sort.dir` es nulo, preserva el orden original.
 * - Compara siempre como texto con Intl.Collator('es', { numeric: true, sensitivity: 'base' }).
 * - Valores vacíos de `material_antiguo` van siempre al final (asc y desc).
 * - Empates se desempatan por código (`sku`) ascendente, preservando estabilidad.
 */
export function ordenarProductos(productos, sort) {
  if (!Array.isArray(productos) || !sort?.field || !sort?.dir) {
    return productos || [];
  }
  if (!PRODUCTO_SORT_FIELDS.has(sort.field)) {
    return productos;
  }

  const { field, dir } = sort;
  const mult = dir === 'desc' ? -1 : 1;

  return [...productos].sort((a, b) => {
    const aVal = String(a?.[field] ?? '').trim();
    const bVal = String(b?.[field] ?? '').trim();

    if (field === 'material_antiguo') {
      const aEmpty = aVal === '';
      const bEmpty = bVal === '';
      if (aEmpty && !bEmpty) return 1;
      if (!aEmpty && bEmpty) return -1;
      if (!aEmpty && !bEmpty) {
        const cmp = COLLATOR_ES.compare(aVal, bVal);
        if (cmp !== 0) return cmp * mult;
      }
    } else {
      const cmp = COLLATOR_ES.compare(aVal, bVal);
      if (cmp !== 0) return cmp * mult;
    }

    // Desempate estable por código (texto, nunca convertido a Number)
    const aSku = String(a?.sku ?? '').trim();
    const bSku = String(b?.sku ?? '').trim();
    return COLLATOR_ES.compare(aSku, bSku);
  });
}
