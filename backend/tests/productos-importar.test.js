import crypto from 'crypto';
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { zipSync, strToU8 } from 'fflate';
import { createApp } from '../src/app.js';

const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const OP_ID = '55555555-5555-4555-8555-555555555555';
const IMP_ID = '66666666-6666-4666-8666-666666666666';
const PROV_1 = '77777777-7777-4777-8777-777777777777';
const PROD_1 = '88888888-8888-4888-8888-888888888888';
const PROD_2 = '99999999-9999-4999-8999-999999999999';
const OC_1 = '11111111-1111-4111-8111-111111111111';

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetter(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Construye un .xlsx minimalista valido en memoria usando fflate (sin SheetJS).
 * Cada celda puede ser string, number, null o { formula: '1+1', cached: '2' }.
 */
function buildSyntheticXlsx(sheets) {
  const sheetEntries = Array.isArray(sheets[0]?.[0]) ? sheets : [sheets];
  const files = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        sheetEntries
          .map(
            (_, idx) =>
              `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
          )
          .join('') +
        `</Types>`
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>` +
        sheetEntries
          .map(
            (_, idx) =>
              `<sheet name="Hoja${idx + 1}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
          )
          .join('') +
        `</sheets>` +
        `</workbook>`
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheetEntries
          .map(
            (_, idx) =>
              `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
          )
          .join('') +
        `</Relationships>`
    )
  };

  sheetEntries.forEach((rows, sIdx) => {
    const rowsXml = rows
      .map((row, rIdx) => {
        const cellsXml = row
          .map((cell, cIdx) => {
            if (cell === null || cell === undefined) return '';
            const ref = `${colLetter(cIdx)}${rIdx + 1}`;
            if (typeof cell === 'object' && cell.formula) {
              const cachedPart =
                cell.cached !== undefined && cell.cached !== null
                  ? `<v>${escapeXml(cell.cached)}</v>`
                  : '';
              return `<c r="${ref}" t="str"><f>${escapeXml(cell.formula)}</f>${cachedPart}</c>`;
            }
            if (typeof cell === 'number') {
              return `<c r="${ref}"><v>${cell}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`;
          })
          .join('');
        return `<row r="${rIdx + 1}">${cellsXml}</row>`;
      })
      .join('');

    files[`xl/worksheets/sheet${sIdx + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<sheetData>${rowsXml}</sheetData>` +
        `</worksheet>`
    );
  });

  return Buffer.from(zipSync(files));
}

function buildImportMock({
  productos = [],
  importaciones = [],
  permisosExtra = [],
  enableRateLimit = false,
  rateLimitConfig = {}
} = {}) {
  const rpcSpy = vi.fn(async (fnName, params) => {
    if (fnName === 'importar_maestro_productos') {
      const items = params.p_items || [];
      return {
        data: {
          importacion: {
            id: IMP_ID,
            nombre_archivo: params.p_nombre_archivo,
            archivo_hash: params.p_archivo_hash,
            usuario_nombre: params.p_usuario_nombre,
            total_filas: items.length,
            creados: items.length,
            actualizados: 0,
            sin_cambios: 0,
            created_at: new Date().toISOString()
          },
          total_filas: items.length,
          creados: items.length,
          actualizados: 0,
          sin_cambios: 0
        },
        error: null
      };
    }
    return { data: null, error: { code: 'PGRST202', message: 'Function not found' } };
  });

  const provProdUpsertSpy = vi.fn(async () => ({ data: [], error: null }));

  const supabase = {
    rpc: rpcSpy,
    auth: {
      async getUser(token) {
        if (token === 'token-admin') return { data: { user: { id: ADMIN_ID, email: 'admin@demo' } }, error: null };
        if (token === 'token-op') return { data: { user: { id: OP_ID, email: 'op@demo' } }, error: null };
        return { data: { user: null }, error: { message: 'Invalid token' } };
      }
    },
    from(table) {
      const filters = [];
      let op = 'select';
      let insertPayload = null;
      const builder = {
        select() {
          return builder;
        },
        insert(payload) {
          op = 'insert';
          insertPayload = payload;
          return builder;
        },
        update() {
          op = 'update';
          return builder;
        },
        delete() {
          op = 'delete';
          return builder;
        },
        upsert(rows, opts) {
          if (table === 'proveedor_productos') {
            return provProdUpsertSpy(rows, opts);
          }
          return Promise.resolve({ data: rows, error: null });
        },
        eq(col, val) {
          filters.push({ op: 'eq', col, val });
          return builder;
        },
        in(col, vals) {
          filters.push({ op: 'in', col, vals });
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        single() {
          if (table === 'ordenes_compra' && op === 'insert') {
            return Promise.resolve({ data: { id: OC_1, ...insertPayload[0] }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        maybeSingle() {
          if (table === 'perfiles') {
            const idF = filters.find((f) => f.col === 'id');
            if (idF?.val === ADMIN_ID) {
              return Promise.resolve({ data: { id: ADMIN_ID, nombre: 'Admin Demo', rol: 'ADMIN' }, error: null });
            }
            return Promise.resolve({ data: { id: OP_ID, nombre: 'Operador Demo', rol: 'COMPRAS' }, error: null });
          }
          if (table === 'rol_permisos') {
            const modF = filters.find((f) => f.col === 'modulo_id');
            const allowed = permisosExtra.includes(modF?.val);
            return Promise.resolve({ data: allowed ? { modulo_id: modF.val } : null, error: null });
          }
          if (table === 'ordenes_compra') {
            return Promise.resolve({
              data: {
                id: OC_1,
                proveedor_id: PROV_1,
                estado: 'PENDIENTE_TURNO',
                orden_compra_items: []
              },
              error: null
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          if (table === 'productos') {
            const inF = filters.find((f) => f.op === 'in' && f.col === 'sku');
            const out = inF ? productos.filter((p) => inF.vals.includes(p.sku)) : productos;
            return Promise.resolve({ data: out, error: null }).then(resolve, reject);
          }
          if (table === 'importaciones_productos') {
            return Promise.resolve({ data: importaciones, error: null }).then(resolve, reject);
          }
          if (table === 'orden_compra_items') {
            return Promise.resolve({ data: [], error: null }).then(resolve, reject);
          }
          if (table === 'ordenes_compra') {
            return Promise.resolve({ data: { id: OC_1, proveedor_id: PROV_1 }, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return builder;
    }
  };

  const app = createApp({
    supabaseClient: supabase,
    enableRateLimit,
    rateLimitConfig
  });
  return { app, rpcSpy, provProdUpsertSpy };
}

describe('Importación de maestro de materiales SAP (.xlsx / .csv) y vínculos OC', () => {
  it('preview .xlsx lee solo primera hoja, conserva ceros, ignora totales y columnas extra, deduplica idénticos y no evalúa fórmulas', async () => {
    const hoja1 = [
      ['Centro', 'Material', 'Número de material', 'NºMaterial Antiguo', 'Stock libre'],
      ['1000', '00001001', 'Precinto de seguridad', '00050A', 120],
      ['1000', '00001001', 'Precinto de seguridad', '00050A', 30], // duplicado idéntico en otra ubicación -> deduplicar
      ['1000', '00001002', 'Film stretch 50cm', '', 50],
      ['1000', '00001003', { formula: '1+1', cached: 'Etiqueta autoadhesiva' }, 'OLD-3', 10],
      ['', '', '', '', 210] // fila de totales sin código -> ignorar
    ];
    const hoja2 = [
      ['Material', 'Número de material', 'NºMaterial Antiguo'],
      ['99999999', 'NO DEBE IMPORTARSE (HOJA 2)', 'X']
    ];
    const buf = buildSyntheticXlsx([hoja1, hoja2]);
    const expectedHash = crypto.createHash('sha256').update(buf).digest('hex');

    const { app, rpcSpy } = buildImportMock({
      productos: [
        { id: PROD_1, sku: '00001002', descripcion: 'Film stretch 50cm', material_antiguo: null }
      ]
    });

    const res = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', buf, { filename: 'maestro_demo.xlsx' });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.layout_detectado).toBe('ZWM004');
    expect(res.body.data.requiere_confirmacion_mapeo).toBe(false);
    expect(res.body.data.encabezados.map((h) => h.nombre)).toEqual([
      'Centro',
      'Material',
      'Número de material',
      'NºMaterial Antiguo',
      'Stock libre'
    ]);
    // 4 filas de datos leídas (la fila 3 es duplicada idéntica; la 6 es totales ignorada)
    expect(res.body.data.ejemplos_mapeo.length).toBe(4);
    expect(res.body.data.ejemplos_mapeo[0]).toMatchObject({
      sku: '00001001',
      descripcion: 'Precinto de seguridad',
      material_antiguo: '00050A'
    });
    expect(res.body.data.archivo_hash).toBe(expectedHash);
    expect(res.body.data.duplicados_deduplicados).toBe(1);
    expect(res.body.data.filas_ignoradas).toBe(1);
    expect(res.body.data.filas_validas).toBe(3);
    expect(res.body.data.a_crear).toBe(2);
    expect(res.body.data.a_actualizar).toBe(0);
    expect(res.body.data.sin_cambios).toBe(1);
    expect(res.body.data.errores).toEqual([]);
    // Confirmar que hoja 2 fue ignorada y se preservaron ceros iniciales
    const skusMuestra = res.body.data.muestra_crear.map((x) => x.sku);
    expect(skusMuestra).toEqual(['00001001', '00001003']);
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('rechaza código duplicado dentro del archivo si trae distinta descripción o material antiguo', async () => {
    const csv = [
      'Material;Número de material;NºMaterial Antiguo',
      '00002001;Guante nitrilo M;ANT-1',
      '00002001;Guante nitrilo L;ANT-1'
    ].join('\n');

    const { app } = buildImportMock();
    const res = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', Buffer.from(csv, 'utf8'), { filename: 'conflicto.csv' });

    expect(res.status).toBe(200);
    expect(res.body.data.errores.length).toBe(1);
    expect(res.body.data.errores[0].sku).toBe('00002001');
    expect(res.body.data.errores[0].motivo).toMatch(/repetido|distint/i);
  });

  it('soporta .csv con BOM UTF-8, separador punto y coma, acentos Latin-1 y preserva ceros', async () => {
    // Codificado en latin1 con ñ y tildes
    const csvLatin1 = Buffer.from(
      'Material;Número de material;NºMaterial Antiguo;Ubicación\r\n' +
        '00003001;Caño reforzado 2";0012A;A-01\r\n' +
        ';;;999\r\n',
      'latin1'
    );

    const { app } = buildImportMock();
    const res = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csvLatin1, { filename: 'latin1.csv' });

    expect(res.status).toBe(200);
    expect(res.body.data.errores).toEqual([]);
    expect(res.body.data.a_crear).toBe(1);
    expect(res.body.data.muestra_crear[0]).toMatchObject({
      sku: '00003001',
      descripcion: 'Caño reforzado 2"',
      material_antiguo: '0012A'
    });
  });

  it('bloquea zip bomb (.xlsx cuyo contenido descomprimido supera el límite permitido)', async () => {
    // Archivo altamente compresible (> 25 MB de ceros comprimido en pocos KB)
    const hugePayload = new Uint8Array(26 * 1024 * 1024);
    const bombZip = Buffer.from(
      zipSync({
        'xl/worksheets/sheet1.xml': hugePayload
      })
    );

    const { app } = buildImportMock();
    const res = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', bombZip, { filename: 'bomb.xlsx' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/descomprim|tamaño|límite/i);
  });

  it('rechaza archivo que supera el límite de 20.000 filas', async () => {
    const lines = ['Material,Número de material,NºMaterial Antiguo'];
    for (let i = 1; i <= 20001; i += 1) {
      lines.push(`00${i},Material ${i},`);
    }
    const { app } = buildImportMock();
    const res = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', Buffer.from(lines.join('\n'), 'utf8'), { filename: 'enorme.csv' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/20\.?000/i);
  });

  it('exige permiso CATALOGOS_IMPORTAR, valida archivo_hash al confirmar (409 si difiere) y ejecuta RPC al coincidir', async () => {
    const csv = Buffer.from('Material,Número de material,NºMaterial Antiguo\n00004001,Bolsa kraft,OLD-4\n', 'utf8');
    const hashCorrecto = crypto.createHash('sha256').update(csv).digest('hex');

    // Sin permiso CATALOGOS_IMPORTAR -> 403
    const { app: appNoPerm } = buildImportMock({ permisosExtra: ['CATALOGOS_GESTION'] });
    const res403 = await request(appNoPerm)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-op')
      .attach('archivo', csv, { filename: 'demo.csv' });
    expect(res403.status).toBe(403);

    // Con permiso CATALOGOS_IMPORTAR: confirmar con hash distinto -> 409
    const { app, rpcSpy } = buildImportMock({ permisosExtra: ['CATALOGOS_IMPORTAR'] });
    const res409 = await request(app)
      .post('/api/productos/importar/confirmar')
      .set('Authorization', 'Bearer token-op')
      .field('archivo_hash', '0'.repeat(64))
      .attach('archivo', csv, { filename: 'demo.csv' });
    expect(res409.status).toBe(409);
    expect(rpcSpy).not.toHaveBeenCalled();

    // Confirmar con archivo + hash coincidente -> 201 e invoca RPC
    const resOk = await request(app)
      .post('/api/productos/importar/confirmar')
      .set('Authorization', 'Bearer token-op')
      .field('archivo_hash', hashCorrecto)
      .attach('archivo', csv, { filename: 'demo.csv' });
    expect(resOk.status).toBe(201);
    expect(resOk.body.ok).toBe(true);
    expect(rpcSpy).toHaveBeenCalledWith(
      'importar_maestro_productos',
      expect.objectContaining({
        p_archivo_hash: hashCorrecto,
        p_nombre_archivo: 'demo.csv',
        p_items: [{ sku: '00004001', descripcion: 'Bolsa kraft', material_antiguo: 'OLD-4' }]
      })
    );

    // Historial de importaciones
    const resHist = await request(app)
      .get('/api/productos/importaciones')
      .set('Authorization', 'Bearer token-op');
    expect(resHist.status).toBe(200);
    expect(resHist.body.ok).toBe(true);
  });

  it('aplica rate limit propio en /api/productos/importar sin consumir el límite general', async () => {
    const csv = Buffer.from('Material,Número de material\n00005001,Item RL\n', 'utf8');
    const { app } = buildImportMock({
      enableRateLimit: true,
      rateLimitConfig: { apiMax: 100, importarProductosMax: 2 }
    });

    const r1 = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csv, { filename: 'rl.csv' });
    const r2 = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csv, { filename: 'rl.csv' });
    const r3 = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csv, { filename: 'rl.csv' });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
  });

  it('al guardar una OC manual (POST y PUT /api/ordenes-compra) crea automáticamente vínculos proveedor_productos', async () => {
    const { app, provProdUpsertSpy } = buildImportMock();

    const resPost = await request(app)
      .post('/api/ordenes-compra')
      .set('Authorization', 'Bearer token-admin')
      .send({
        numero_oc: 'OC-TEST-VINC-1',
        proveedor_id: PROV_1,
        fecha_emision: '2026-12-29',
        fecha_limite_entrega: '2027-01-15',
        items: [
          { producto_id: PROD_1, cantidad_solicitada: 5 },
          { producto_id: PROD_2, cantidad_solicitada: 3 }
        ]
      });

    expect(resPost.status).toBe(201);
    expect(provProdUpsertSpy).toHaveBeenCalledWith(
      [
        { proveedor_id: PROV_1, producto_id: PROD_1 },
        { proveedor_id: PROV_1, producto_id: PROD_2 }
      ],
      { onConflict: 'proveedor_id,producto_id', ignoreDuplicates: true }
    );

    provProdUpsertSpy.mockClear();

    const resPut = await request(app)
      .put(`/api/ordenes-compra/${OC_1}`)
      .set('Authorization', 'Bearer token-admin')
      .send({
        items: [{ producto_id: PROD_2, cantidad_solicitada: 8 }]
      });

    expect(resPut.status).toBe(200);
    expect(provProdUpsertSpy).toHaveBeenCalledWith(
      [{ proveedor_id: PROV_1, producto_id: PROD_2 }],
      { onConflict: 'proveedor_id,producto_id', ignoreDuplicates: true }
    );
  });

  it('reconoce layout mm_sumi con 758 materiales inventados -> 758 a crear, 0 errores y 5 filas de ejemplo', async () => {
    const rows = [['Número de material', 'Nº antiguo de material', 'Texto breve de material']];
    for (let i = 1; i <= 758; i += 1) {
      const code = `7000${String(i).padStart(4, '0')}`;
      const oldCode = i % 2 === 0 ? `   00${String(i).padStart(4, '0')}` : '';
      rows.push([code, oldCode, `Insumo sintético N° ${i} (+2 a +8°C)`]);
    }
    const buf = buildSyntheticXlsx(rows);
    const { app } = buildImportMock();

    const res = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', buf, { filename: 'mm_sumi_demo.xlsx' });

    expect(res.status).toBe(200);
    expect(res.body.data.layout_detectado).toBe('mm_sumi');
    expect(res.body.data.requiere_confirmacion_mapeo).toBe(false);
    expect(res.body.data.a_crear).toBe(758);
    expect(res.body.data.errores).toEqual([]);
    expect(res.body.data.ejemplos_mapeo.length).toBe(5);
    expect(res.body.data.ejemplos_mapeo[1]).toMatchObject({
      sku: '70000002',
      material_antiguo: '000002',
      descripcion: 'Insumo sintético N° 2 (+2 a +8°C)'
    });
  });

  it('ante encabezados ambiguos exige confirmación de mapeo (no adivina) y acepta mapeo manual en preview y confirmar', async () => {
    // Ambiguo: trae "Número de material" junto con "Material" y "Texto breve de material" (coinciden ZWM004 y mm_sumi)
    const csvAmbiguo = Buffer.from(
      'Material;Número de material;Texto breve de material;Ref Vieja\n' +
        '90001;90001;Etiqueta sintética 1;OLD-91\n' +
        '90002;90002;Etiqueta sintética 2;OLD-92\n',
      'utf8'
    );
    const hash = crypto.createHash('sha256').update(csvAmbiguo).digest('hex');
    const { app, rpcSpy } = buildImportMock();

    // 1) Preview sin mapeo -> pide confirmación y lista encabezados + 5 filas crudas sin adivinar
    const resAmbig = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csvAmbiguo, { filename: 'ambiguo.csv' });

    expect(resAmbig.status).toBe(200);
    expect(resAmbig.body.data.requiere_confirmacion_mapeo).toBe(true);
    expect(resAmbig.body.data.layout_detectado).toBeNull();
    expect(resAmbig.body.data.encabezados.map((h) => h.nombre)).toEqual([
      'Material',
      'Número de material',
      'Texto breve de material',
      'Ref Vieja'
    ]);
    expect(resAmbig.body.data.muestra_cruda.length).toBe(2);

    // 2) Confirmar sin mapeo explícito sobre archivo ambiguo -> 400
    const resConfirmSinMapeo = await request(app)
      .post('/api/productos/importar/confirmar')
      .set('Authorization', 'Bearer token-admin')
      .field('archivo_hash', hash)
      .attach('archivo', csvAmbiguo, { filename: 'ambiguo.csv' });
    expect(resConfirmSinMapeo.status).toBe(400);
    expect(rpcSpy).not.toHaveBeenCalled();

    // 3) Preview y confirmar con mapeo explícito confirmado por el usuario
    const mapeoManual = JSON.stringify({ sku: 0, descripcion: 2, material_antiguo: 3 });
    const resPrevManual = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .field('mapeo', mapeoManual)
      .attach('archivo', csvAmbiguo, { filename: 'ambiguo.csv' });

    expect(resPrevManual.status).toBe(200);
    expect(resPrevManual.body.data.requiere_confirmacion_mapeo).toBe(false);
    expect(resPrevManual.body.data.a_crear).toBe(2);
    expect(resPrevManual.body.data.ejemplos_mapeo[0]).toMatchObject({
      sku: '90001',
      descripcion: 'Etiqueta sintética 1',
      material_antiguo: 'OLD-91'
    });

    const resConfirmOk = await request(app)
      .post('/api/productos/importar/confirmar')
      .set('Authorization', 'Bearer token-admin')
      .field('archivo_hash', hash)
      .field('mapeo', mapeoManual)
      .attach('archivo', csvAmbiguo, { filename: 'ambiguo.csv' });

    expect(resConfirmOk.status).toBe(201);
    expect(rpcSpy).toHaveBeenCalledTimes(1);
  });

  it('no rechaza prefijos de fórmula (+, =, @) en descripciones, pero sí rechaza caracteres de control y códigos inválidos', async () => {
    const csv = Buffer.from(
      'Número de material;Nº antiguo de material;Texto breve de material\n' +
        '800001;+ANT1;+2 a +8 grados caja térmica\n' +
        '800002;=OLD2;=10mm abrazadera\n' +
        '800003;;Texto con\tcontrol\n' +
        '(DISC) CODIGO MALO;;Descripción normal\n',
      'utf8'
    );
    const { app } = buildImportMock();

    const res = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csv, { filename: 'validaciones.csv' });

    expect(res.status).toBe(200);
    expect(res.body.data.filas_validas).toBe(2);
    expect(res.body.data.errores.length).toBe(2);
    expect(res.body.data.errores[0].sku).toBe('800003');
    expect(res.body.data.errores[0].motivo).toMatch(/control/i);
    expect(res.body.data.errores[1].motivo).toMatch(/código|caracteres permitidos/i);
  });

  it('si material_antiguo no está mapeado omite la clave y no pisa valores existentes; si está mapeado vacío sí lo limpia', async () => {
    const csvSinColumnaAntiguo = Buffer.from(
      'Número de material;Texto breve de material\n' +
        '00077001;Precinto existente\n' +
        '00077002;Guante actualizado\n',
      'utf8'
    );
    const hashSinCol = crypto.createHash('sha256').update(csvSinColumnaAntiguo).digest('hex');

    const { app, rpcSpy } = buildImportMock({
      productos: [
        { id: PROD_1, sku: '00077001', descripcion: 'Precinto existente', material_antiguo: 'ANT-CONSERVAR' },
        { id: PROD_2, sku: '00077002', descripcion: 'Guante anterior', material_antiguo: 'ANT-KEEP-2' }
      ]
    });

    // 1) Sin columna material_antiguo: el 00077001 queda sin_cambios y 00077002 solo actualiza descripción
    const resPrevSin = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csvSinColumnaAntiguo, { filename: 'solo_cod_desc.csv' });

    expect(resPrevSin.status).toBe(200);
    expect(resPrevSin.body.data.mapeo_aplicado.material_antiguo).toBeNull();
    expect(resPrevSin.body.data.sin_cambios).toBe(1);
    expect(resPrevSin.body.data.a_actualizar).toBe(1);
    expect(resPrevSin.body.data.muestra_actualizar[0]).toMatchObject({
      sku: '00077002',
      descripcion: 'Guante actualizado',
      material_antiguo: 'ANT-KEEP-2',
      material_antiguo_anterior: 'ANT-KEEP-2'
    });

    // Confirmar: los items enviados a la RPC NO deben incluir la clave material_antiguo
    const resConfSin = await request(app)
      .post('/api/productos/importar/confirmar')
      .set('Authorization', 'Bearer token-admin')
      .field('archivo_hash', hashSinCol)
      .attach('archivo', csvSinColumnaAntiguo, { filename: 'solo_cod_desc.csv' });

    expect(resConfSin.status).toBe(201);
    expect(rpcSpy).toHaveBeenCalledTimes(1);
    const itemsSinCol = rpcSpy.mock.calls[0][1].p_items;
    expect(Object.prototype.hasOwnProperty.call(itemsSinCol[0], 'material_antiguo')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(itemsSinCol[1], 'material_antiguo')).toBe(false);

    // 2) Con columna material_antiguo mapeada y celda vacía: SÍ marca a_actualizar y envía material_antiguo: null
    const csvConColVacia = Buffer.from(
      'Número de material;Nº antiguo de material;Texto breve de material\n' +
        '00077001;;Precinto existente\n',
      'utf8'
    );
    const hashConCol = crypto.createHash('sha256').update(csvConColVacia).digest('hex');

    const resPrevCon = await request(app)
      .post('/api/productos/importar/preview')
      .set('Authorization', 'Bearer token-admin')
      .attach('archivo', csvConColVacia, { filename: 'con_antiguo_vacio.csv' });

    expect(resPrevCon.status).toBe(200);
    expect(resPrevCon.body.data.mapeo_aplicado.material_antiguo).toBe(1);
    expect(resPrevCon.body.data.a_actualizar).toBe(1);
    expect(resPrevCon.body.data.sin_cambios).toBe(0);

    const resConfCon = await request(app)
      .post('/api/productos/importar/confirmar')
      .set('Authorization', 'Bearer token-admin')
      .field('archivo_hash', hashConCol)
      .attach('archivo', csvConColVacia, { filename: 'con_antiguo_vacio.csv' });

    expect(resConfCon.status).toBe(201);
    const itemsConCol = rpcSpy.mock.calls[1][1].p_items;
    expect(Object.prototype.hasOwnProperty.call(itemsConCol[0], 'material_antiguo')).toBe(true);
    expect(itemsConCol[0].material_antiguo).toBeNull();
  });
});
