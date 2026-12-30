import crypto from 'crypto';
import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import { readSheet } from 'read-excel-file/node';
import { AppError } from './errors.js';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_XLSX_DECOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB (anti zip-bomb)
export const MAX_XLSX_ZIP_ENTRIES = 300;
export const MAX_IMPORT_ROWS = 20000;
export const MAX_SKU_LEN = 60;
export const MAX_DESC_LEN = 250;
export const MAX_OLD_MAT_LEN = 60;
export const SAMPLE_PREVIEW_ROWS = 5;

const XLSX_STREAM_CHUNK_BYTES = 64 * 1024;

const OLD_MAT_HEADERS = new Set([
  'n antiguo de material',
  'no antiguo de material',
  'nro antiguo de material',
  'n material antiguo',
  'no material antiguo',
  'nro material antiguo',
  'numero de material antiguo',
  'material antiguo'
]);

const GENERIC_SKU_HEADERS = new Set(['sku', 'codigo', 'codigo material', 'codigo de material']);
const GENERIC_DESC_HEADERS = new Set(['descripcion', 'descripcion material', 'descripcion de material']);

const TOTALS_LABEL_RE = /^(total|totales|subtotal|suma|general)$/i;
// Rechaza caracteres de control ASCII C0 (0x00-0x1F), DEL (0x7F) y C1 (0x80-0x9F); permite NBSP (0xA0) y Unicode imprimible
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/;
// Restringe el código a alfanumérico + . _ / - (sin espacios ni paréntesis)
const SKU_FORMAT_RE = /^[A-Z0-9][A-Z0-9._/-]{0,59}$/;

export function computeBufferSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function normalizeHeader(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[º°]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function assertSafeXlsxZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    throw new AppError('El archivo .xlsx está vacío o dañado.', 400);
  }
  // Firma mágica ZIP: PK\x03\x04
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw new AppError('El archivo no tiene una firma .xlsx (ZIP) válida.', 400);
  }

  let entryCount = 0;
  let declaredBytes = 0;
  let actualBytes = 0;
  let zipError = null;
  const activeFiles = [];

  const abortAll = (appErr) => {
    if (!zipError) zipError = appErr;
    for (const f of activeFiles) {
      try {
        if (typeof f.terminate === 'function') f.terminate();
      } catch {
        // Ignorar errores al abortar entradas ya finalizadas
      }
    }
  };

  const unzipper = new Unzip((file) => {
    if (zipError) return;
    entryCount += 1;
    if (entryCount > MAX_XLSX_ZIP_ENTRIES) {
      abortAll(
        new AppError(
          'El archivo .xlsx contiene demasiadas entradas internas y fue rechazado por seguridad.',
          400
        )
      );
      return;
    }

    if (file.name.includes('..') || file.name.startsWith('/') || file.name.startsWith('\\')) {
      abortAll(new AppError('El archivo .xlsx contiene rutas internas inválidas.', 400));
      return;
    }

    if (typeof file.originalSize === 'number' && file.originalSize > 0) {
      declaredBytes += file.originalSize;
      if (declaredBytes > MAX_XLSX_DECOMPRESSED_BYTES) {
        abortAll(
          new AppError(
            `El tamaño descomprimido del archivo .xlsx supera el límite permitido (${Math.round(
              MAX_XLSX_DECOMPRESSED_BYTES / (1024 * 1024)
            )} MB).`,
            400
          )
        );
        return;
      }
    }

    activeFiles.push(file);

    file.ondata = (err, chunk) => {
      if (zipError) return;
      if (err) {
        abortAll(
          new AppError('No se pudo descomprimir el archivo .xlsx. Verificá que no esté dañado.', 400)
        );
        return;
      }
      if (chunk) {
        actualBytes += chunk.byteLength;
        if (actualBytes > MAX_XLSX_DECOMPRESSED_BYTES) {
          abortAll(
            new AppError(
              `El tamaño descomprimido del archivo .xlsx supera el límite permitido (${Math.round(
                MAX_XLSX_DECOMPRESSED_BYTES / (1024 * 1024)
              )} MB).`,
              400
            )
          );
        }
      }
    };

    try {
      file.start();
    } catch {
      abortAll(new AppError('El archivo .xlsx está corrupto o usa compresión no soportada.', 400));
    }
  });

  unzipper.register(UnzipInflate);
  unzipper.register(UnzipPassThrough);

  const u8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  try {
    for (let offset = 0; offset < u8.byteLength; offset += XLSX_STREAM_CHUNK_BYTES) {
      if (zipError) break;
      const end = Math.min(offset + XLSX_STREAM_CHUNK_BYTES, u8.byteLength);
      const isFinal = end === u8.byteLength;
      unzipper.push(u8.subarray(offset, end), isFinal);
    }
  } catch (err) {
    if (zipError) throw zipError;
    if (err instanceof AppError) throw err;
    throw new AppError('No se pudo leer la estructura ZIP del archivo .xlsx.', 400);
  }

  if (zipError) {
    throw zipError;
  }
  if (entryCount === 0) {
    throw new AppError('El archivo .xlsx no contiene hojas válidas.', 400);
  }
}

function decodeCsvText(buffer) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder('latin1').decode(buffer);
  }
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return text;
}

function detectCsvDelimiter(firstLine) {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
    }
  }
  return semicolons >= commas && semicolons > 0 ? ';' : ',';
}

function parseCsvRows(text) {
  const firstNewline = text.search(/\r?\n/);
  const firstLine = firstNewline === -1 ? text : text.slice(0, firstNewline);
  const delimiter = detectCsvDelimiter(firstLine);

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        field += '"';
      }
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function cellToRawText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

async function extractRawRows(buffer, filename) {
  const ext = String(filename || '')
    .trim()
    .toLowerCase()
    .split('.')
    .pop();

  if (ext === 'xlsx') {
    assertSafeXlsxZip(buffer);
    try {
      // Solo primera hoja (1) y valores crudos sin evaluar fórmulas ni convertir números
      const rows = await readSheet(buffer, 1, {
        trim: false,
        parseNumber: (raw) => raw
      });
      return Array.isArray(rows) ? rows : [];
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        'No se pudo leer la primera hoja del archivo .xlsx. Verificá que sea un Excel válido.',
        400
      );
    }
  }

  if (ext === 'csv') {
    const text = decodeCsvText(buffer);
    return parseCsvRows(text);
  }

  throw new AppError('Formato de archivo no soportado. Subí un archivo .xlsx o .csv.', 400);
}

function findUniqueIndex(encabezados, predicate) {
  const matches = encabezados.filter(predicate);
  if (matches.length === 1) return matches[0].indice;
  if (matches.length > 1) return 'AMBIGUOUS';
  return null;
}

/**
 * Detecta los layouts conocidos (ZWM004, mm_sumi o genérico sin ambigüedad).
 * Ante cualquier ambigüedad devuelve layout_detectado=null y requiere_confirmacion_mapeo=true.
 */
export function detectarLayoutYMapeo(encabezados) {
  const idxMaterial = findUniqueIndex(encabezados, (h) => h.normalizado === 'material');
  const idxNumeroMaterial = findUniqueIndex(
    encabezados,
    (h) => h.normalizado === 'numero de material'
  );
  const idxTextoBreve = findUniqueIndex(
    encabezados,
    (h) => h.normalizado === 'texto breve de material'
  );
  const idxAntiguo = findUniqueIndex(encabezados, (h) => OLD_MAT_HEADERS.has(h.normalizado));

  const antiguoValido = idxAntiguo === 'AMBIGUOUS' ? null : idxAntiguo;
  const hayAmbiguedadAntiguo = idxAntiguo === 'AMBIGUOUS';

  const matchZwm004 = typeof idxMaterial === 'number' && typeof idxNumeroMaterial === 'number';
  const matchMmSumi = typeof idxNumeroMaterial === 'number' && typeof idxTextoBreve === 'number';

  // Si coinciden ambos layouts a la vez (o hay encabezados duplicados) -> ambiguo, exigir confirmación
  if (
    (matchZwm004 && matchMmSumi) ||
    idxMaterial === 'AMBIGUOUS' ||
    idxNumeroMaterial === 'AMBIGUOUS' ||
    idxTextoBreve === 'AMBIGUOUS' ||
    hayAmbiguedadAntiguo
  ) {
    return {
      layout_detectado: null,
      requiere_confirmacion_mapeo: true,
      mapeo_sugerido: { sku: null, descripcion: null, material_antiguo: null }
    };
  }

  if (matchZwm004) {
    return {
      layout_detectado: 'ZWM004',
      requiere_confirmacion_mapeo: false,
      mapeo_sugerido: {
        sku: idxMaterial,
        descripcion: idxNumeroMaterial,
        material_antiguo: antiguoValido
      }
    };
  }

  if (matchMmSumi) {
    return {
      layout_detectado: 'mm_sumi',
      requiere_confirmacion_mapeo: false,
      mapeo_sugerido: {
        sku: idxNumeroMaterial,
        descripcion: idxTextoBreve,
        material_antiguo: antiguoValido
      }
    };
  }

  // Si existe "Número de material" sin "Material" ni "Texto breve de material", es ambiguo por definición
  if (typeof idxNumeroMaterial === 'number') {
    return {
      layout_detectado: null,
      requiere_confirmacion_mapeo: true,
      mapeo_sugerido: { sku: null, descripcion: null, material_antiguo: antiguoValido }
    };
  }

  // Layout genérico (sin "Número de material"): solo si SKU/Código y Descripción son únicos y claros
  const idxGenSku = findUniqueIndex(encabezados, (h) => GENERIC_SKU_HEADERS.has(h.normalizado));
  const idxGenDesc = findUniqueIndex(encabezados, (h) => GENERIC_DESC_HEADERS.has(h.normalizado));

  if (typeof idxGenSku === 'number' && typeof idxGenDesc === 'number') {
    return {
      layout_detectado: 'GENERICO',
      requiere_confirmacion_mapeo: false,
      mapeo_sugerido: {
        sku: idxGenSku,
        descripcion: idxGenDesc,
        material_antiguo: antiguoValido
      }
    };
  }

  return {
    layout_detectado: null,
    requiere_confirmacion_mapeo: true,
    mapeo_sugerido: {
      sku: typeof idxGenSku === 'number' ? idxGenSku : null,
      descripcion: typeof idxGenDesc === 'number' ? idxGenDesc : null,
      material_antiguo: antiguoValido
    }
  };
}

function validarMapeoExplicito(mapeo, encabezados) {
  if (!mapeo || typeof mapeo !== 'object') {
    throw new AppError('El mapeo de columnas enviado es inválido.', 400);
  }

  const indicesValidos = new Set(encabezados.map((h) => h.indice));
  const skuIdx = Number(mapeo.sku);
  const descIdx = Number(mapeo.descripcion);
  const hasOld = mapeo.material_antiguo !== null && mapeo.material_antiguo !== undefined && mapeo.material_antiguo !== '';
  const oldIdx = hasOld ? Number(mapeo.material_antiguo) : null;

  if (!Number.isInteger(skuIdx) || !indicesValidos.has(skuIdx)) {
    throw new AppError('Debés seleccionar una columna válida para el código de material.', 400);
  }
  if (!Number.isInteger(descIdx) || !indicesValidos.has(descIdx)) {
    throw new AppError('Debés seleccionar una columna válida para la descripción.', 400);
  }
  if (skuIdx === descIdx) {
    throw new AppError('Las columnas de código y descripción deben ser distintas.', 400);
  }
  if (oldIdx !== null) {
    if (!Number.isInteger(oldIdx) || !indicesValidos.has(oldIdx)) {
      throw new AppError('La columna seleccionada para material antiguo no es válida.', 400);
    }
    if (oldIdx === skuIdx || oldIdx === descIdx) {
      throw new AppError('La columna de material antiguo debe ser distinta a código y descripción.', 400);
    }
  }

  return { sku: skuIdx, descripcion: descIdx, material_antiguo: oldIdx };
}

/**
 * Parsea y valida un archivo .xlsx (primera hoja) o .csv de maestro de materiales SAP.
 * Soporta mapeo manual explícito (`options.mapeo`) o sugerencia automática solo sin ambigüedad.
 */
export async function parsearArchivoMaestroProductos(buffer, filename, { mapeo = null } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError('Debés adjuntar un archivo .xlsx o .csv válido.', 400);
  }

  if (buffer.length > MAX_IMPORT_FILE_BYTES) {
    throw new AppError(
      `El archivo supera el tamaño máximo permitido (${Math.round(
        MAX_IMPORT_FILE_BYTES / (1024 * 1024)
      )} MB).`,
      400
    );
  }

  const rawRows = await extractRawRows(buffer, filename);

  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rawRows.length, 20); i += 1) {
    const row = rawRows[i];
    if (Array.isArray(row) && row.some((c) => cellToRawText(c).trim() !== '')) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new AppError('El archivo está vacío o no contiene encabezados.', 400);
  }

  const headerRow = rawRows[headerRowIdx];
  const encabezados = [];
  for (let c = 0; c < headerRow.length; c += 1) {
    const nombre = cellToRawText(headerRow[c]).trim();
    if (nombre !== '') {
      encabezados.push({
        indice: c,
        nombre,
        normalizado: normalizeHeader(nombre)
      });
    }
  }

  if (encabezados.length < 2) {
    throw new AppError('El archivo debe contener al menos dos columnas (código y descripción).', 400);
  }

  const dataRowCount = rawRows.length - (headerRowIdx + 1);
  if (dataRowCount <= 0) {
    throw new AppError('El archivo no contiene filas de datos debajo de los encabezados.', 400);
  }

  if (dataRowCount > MAX_IMPORT_ROWS) {
    throw new AppError(
      `El archivo tiene ${dataRowCount.toLocaleString('es-AR')} filas y supera el máximo permitido de 20.000 filas por importación.`,
      400
    );
  }

  const archivoHash = computeBufferSha256(buffer);
  const nombreArchivo = String(filename || 'maestro').slice(0, 255);
  const deteccion = detectarLayoutYMapeo(encabezados);

  const encabezadosPublicos = encabezados.map(({ indice, nombre }) => ({ indice, nombre }));
  const encabezadoPorIndice = new Map(encabezados.map((h) => [h.indice, h.nombre]));

  // Si no se pasó mapeo explícito y el layout es ambiguo/desconocido -> pedir confirmación sin adivinar
  if (!mapeo && deteccion.requiere_confirmacion_mapeo) {
    const muestraCruda = [];
    for (let r = headerRowIdx + 1; r < rawRows.length && muestraCruda.length < SAMPLE_PREVIEW_ROWS; r += 1) {
      const row = Array.isArray(rawRows[r]) ? rawRows[r] : [];
      const valores = encabezados.map((h) => cellToRawText(row[h.indice]).trim());
      if (valores.some((v) => v !== '')) {
        muestraCruda.push({ fila: r + 1, valores });
      }
    }

    return {
      archivo_hash: archivoHash,
      nombre_archivo: nombreArchivo,
      encabezados: encabezadosPublicos,
      layout_detectado: null,
      requiere_confirmacion_mapeo: true,
      mapeo_sugerido: deteccion.mapeo_sugerido,
      mapeo_aplicado: null,
      ejemplos_mapeo: [],
      muestra_cruda: muestraCruda,
      total_filas_leidas: 0,
      filas_validas: 0,
      filas_ignoradas: 0,
      duplicados_deduplicados: 0,
      items: [],
      errores: []
    };
  }

  const mapeoFinal = mapeo ? validarMapeoExplicito(mapeo, encabezados) : deteccion.mapeo_sugerido;
  const idxSku = mapeoFinal.sku;
  const idxDesc = mapeoFinal.descripcion;
  const idxOld = mapeoFinal.material_antiguo;

  const itemsMap = new Map();
  const errores = [];
  const ejemplosMapeo = [];
  let filasLeidas = 0;
  let filasIgnoradas = 0;
  let duplicadosDeduplicados = 0;

  for (let r = headerRowIdx + 1; r < rawRows.length; r += 1) {
    const row = Array.isArray(rawRows[r]) ? rawRows[r] : [];
    const excelRowNum = r + 1;

    const rawSku = cellToRawText(row[idxSku]);
    const rawDesc = cellToRawText(row[idxDesc]);
    const rawOld = idxOld !== null ? cellToRawText(row[idxOld]) : '';

    const skuTrim = rawSku.trim();
    const descTrim = rawDesc.trim();
    const oldTrim = rawOld.trim();

    // Ignorar filas vacías y filas de totales (sin código y sin descripción real)
    if (
      skuTrim === '' &&
      (descTrim === '' || TOTALS_LABEL_RE.test(descTrim)) &&
      oldTrim === ''
    ) {
      filasIgnoradas += 1;
      continue;
    }

    filasLeidas += 1;

    if (ejemplosMapeo.length < SAMPLE_PREVIEW_ROWS) {
      ejemplosMapeo.push({
        fila: excelRowNum,
        sku: skuTrim.toUpperCase(),
        descripcion: descTrim,
        material_antiguo: oldTrim || null
      });
    }

    if (skuTrim === '') {
      errores.push({
        fila: excelRowNum,
        sku: '',
        motivo: `Falta el código de material (columna "${encabezadoPorIndice.get(idxSku) || 'Código'}").`
      });
      continue;
    }

    if (CONTROL_CHARS_RE.test(skuTrim)) {
      errores.push({
        fila: excelRowNum,
        sku: skuTrim.slice(0, 60),
        motivo: 'El código de material contiene caracteres de control no permitidos.'
      });
      continue;
    }

    const skuNorm = skuTrim.toUpperCase();
    if (skuNorm.length > MAX_SKU_LEN || !SKU_FORMAT_RE.test(skuNorm)) {
      errores.push({
        fila: excelRowNum,
        sku: skuNorm.slice(0, 60),
        motivo:
          'El código de material contiene caracteres no permitidos (solo letras, números y . _ / -, sin espacios, máx. 60 caracteres).'
      });
      continue;
    }

    if (descTrim === '') {
      errores.push({
        fila: excelRowNum,
        sku: skuNorm,
        motivo: `Falta la descripción (columna "${encabezadoPorIndice.get(idxDesc) || 'Descripción'}").`
      });
      continue;
    }

    if (CONTROL_CHARS_RE.test(descTrim)) {
      errores.push({
        fila: excelRowNum,
        sku: skuNorm,
        motivo: 'La descripción contiene caracteres de control no permitidos.'
      });
      continue;
    }

    if (descTrim.length > MAX_DESC_LEN) {
      errores.push({
        fila: excelRowNum,
        sku: skuNorm,
        motivo: `La descripción supera el máximo de ${MAX_DESC_LEN} caracteres.`
      });
      continue;
    }

    if (oldTrim !== '' && CONTROL_CHARS_RE.test(oldTrim)) {
      errores.push({
        fila: excelRowNum,
        sku: skuNorm,
        motivo: 'El material antiguo contiene caracteres de control no permitidos.'
      });
      continue;
    }

    if (oldTrim !== '' && oldTrim.length > MAX_OLD_MAT_LEN) {
      errores.push({
        fila: excelRowNum,
        sku: skuNorm,
        motivo: `El material antiguo supera el máximo de ${MAX_OLD_MAT_LEN} caracteres.`
      });
      continue;
    }

    const oldNorm = oldTrim !== '' ? oldTrim : null;
    const existente = itemsMap.get(skuNorm);
    if (existente) {
      if (existente.descripcion === descTrim && existente.material_antiguo === oldNorm) {
        duplicadosDeduplicados += 1;
      } else {
        errores.push({
          fila: excelRowNum,
          sku: skuNorm,
          motivo: `El código "${skuNorm}" está repetido (fila ${existente.primeraFila} y fila ${excelRowNum}) con distinta descripción o material antiguo.`
        });
      }
      continue;
    }

    itemsMap.set(skuNorm, {
      sku: skuNorm,
      descripcion: descTrim,
      material_antiguo: oldNorm,
      primeraFila: excelRowNum
    });
  }

  const incluyeMaterialAntiguo = idxOld !== null;
  const items = Array.from(itemsMap.values()).map(({ sku, descripcion, material_antiguo }) =>
    incluyeMaterialAntiguo
      ? { sku, descripcion, material_antiguo }
      : { sku, descripcion }
  );

  if (items.length === 0 && errores.length === 0) {
    throw new AppError('No se encontraron materiales válidos para importar en el archivo.', 400);
  }

  const coincideConSugerido =
    deteccion.layout_detectado !== null &&
    mapeoFinal.sku === deteccion.mapeo_sugerido.sku &&
    mapeoFinal.descripcion === deteccion.mapeo_sugerido.descripcion &&
    mapeoFinal.material_antiguo === deteccion.mapeo_sugerido.material_antiguo;

  return {
    archivo_hash: archivoHash,
    nombre_archivo: nombreArchivo,
    encabezados: encabezadosPublicos,
    layout_detectado: coincideConSugerido ? deteccion.layout_detectado : 'MANUAL',
    requiere_confirmacion_mapeo: false,
    mapeo_sugerido: deteccion.mapeo_sugerido,
    mapeo_aplicado: {
      ...mapeoFinal,
      nombres: {
        sku: encabezadoPorIndice.get(idxSku) || null,
        descripcion: encabezadoPorIndice.get(idxDesc) || null,
        material_antiguo: idxOld !== null ? encabezadoPorIndice.get(idxOld) || null : null
      }
    },
    ejemplos_mapeo: ejemplosMapeo,
    muestra_cruda: [],
    total_filas_leidas: filasLeidas,
    filas_validas: items.length,
    filas_ignoradas: filasIgnoradas,
    duplicados_deduplicados: duplicadosDeduplicados,
    items,
    errores
  };
}
