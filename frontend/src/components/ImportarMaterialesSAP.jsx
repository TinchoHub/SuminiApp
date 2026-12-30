// frontend/src/components/ImportarMaterialesSAP.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  previewImportarProductos,
  confirmarImportarProductos,
  getImportacionesProductos
} from '../services/api';
import { useToast } from './toastContext';
import { formatNumberAR } from '../utils/format';
import {
  IconUpload,
  IconCheck,
  IconAlert,
  IconInfo,
  IconRefresh,
  IconHistory,
  IconClose
} from './Icon';

const LAYOUT_LABELS = {
  ZWM004: 'Layout sugerido: SAP ZWM004',
  mm_sumi: 'Layout sugerido: SAP mm_sumi',
  GENERICO: 'Layout sugerido: Genérico',
  MANUAL: 'Mapeo confirmado manualmente'
};

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

function formatDateTimeAR(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function normalizeMapeoState(mapeoObj) {
  if (!mapeoObj) return { sku: '', descripcion: '', material_antiguo: '' };
  return {
    sku: mapeoObj.sku === null || mapeoObj.sku === undefined ? '' : String(mapeoObj.sku),
    descripcion:
      mapeoObj.descripcion === null || mapeoObj.descripcion === undefined
        ? ''
        : String(mapeoObj.descripcion),
    material_antiguo:
      mapeoObj.material_antiguo === null || mapeoObj.material_antiguo === undefined
        ? ''
        : String(mapeoObj.material_antiguo)
  };
}

function buildMapeoPayload(mapeoForm) {
  return {
    sku: Number(mapeoForm.sku),
    descripcion: Number(mapeoForm.descripcion),
    material_antiguo: mapeoForm.material_antiguo === '' ? null : Number(mapeoForm.material_antiguo)
  };
}

export function ImportarMaterialesSAP({ onImportSuccess }) {
  const { notify } = useToast();
  const fileInputRef = useRef(null);

  const [archivo, setArchivo] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mapeoForm, setMapeoForm] = useState({ sku: '', descripcion: '', material_antiguo: '' });
  const [mapeoConfirmadoCheck, setMapeoConfirmadoCheck] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState(null);
  const [resultadoFinal, setResultadoFinal] = useState(null);

  const [historial, setHistorial] = useState([]);
  const [loadingHistorial, setLoadingHistorial] = useState(true);

  const cargarHistorial = useCallback(async () => {
    setLoadingHistorial(true);
    try {
      const res = await getImportacionesProductos();
      if (res.ok) setHistorial(res.data || []);
    } catch {
      // Historial no bloquea la pantalla principal
    } finally {
      setLoadingHistorial(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function initHistorial() {
      try {
        const res = await getImportacionesProductos();
        if (active && res.ok) setHistorial(res.data || []);
      } catch {
        // Historial no bloquea la pantalla principal
      } finally {
        if (active) setLoadingHistorial(false);
      }
    }
    initHistorial();
    return () => {
      active = false;
    };
  }, []);

  const handleReset = () => {
    setArchivo(null);
    setPreview(null);
    setMapeoForm({ sku: '', descripcion: '', material_antiguo: '' });
    setMapeoConfirmadoCheck(false);
    setError(null);
    setResultadoFinal(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const ejecutarPreview = async (fileToRead, mapeoExplicito = null) => {
    if (!fileToRead) {
      setError('Seleccioná un archivo .xlsx o .csv primero.');
      return;
    }
    setLoadingPreview(true);
    setError(null);
    setResultadoFinal(null);
    setMapeoConfirmadoCheck(false);

    try {
      const res = await previewImportarProductos(fileToRead, mapeoExplicito);
      if (res.ok && res.data) {
        setPreview(res.data);
        const baseMapeo = res.data.mapeo_aplicado || res.data.mapeo_sugerido;
        setMapeoForm(normalizeMapeoState(baseMapeo));
      } else {
        setError(res.error || 'No se pudo analizar el archivo.');
      }
    } catch (err) {
      const data = err.response?.data;
      setError(data?.error || 'Error al analizar el archivo en el servidor.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0] || null;
    setArchivo(selected);
    setPreview(null);
    setMapeoForm({ sku: '', descripcion: '', material_antiguo: '' });
    setMapeoConfirmadoCheck(false);
    setError(null);
    setResultadoFinal(null);
    if (selected) {
      ejecutarPreview(selected, null);
    }
  };

  const mapeoPendienteDeAplicar = useMemo(() => {
    if (!preview) return false;
    if (preview.requiere_confirmacion_mapeo) return true;
    const aplicado = normalizeMapeoState(preview.mapeo_aplicado);
    return (
      mapeoForm.sku !== aplicado.sku ||
      mapeoForm.descripcion !== aplicado.descripcion ||
      mapeoForm.material_antiguo !== aplicado.material_antiguo
    );
  }, [preview, mapeoForm]);

  const validacionMapeoError = useMemo(() => {
    if (!preview) return null;
    if (mapeoForm.sku === '' || mapeoForm.descripcion === '') {
      return 'Seleccioná al menos las columnas de Código y Descripción.';
    }
    if (mapeoForm.sku === mapeoForm.descripcion) {
      return 'Las columnas de Código y Descripción deben ser distintas.';
    }
    if (
      mapeoForm.material_antiguo !== '' &&
      (mapeoForm.material_antiguo === mapeoForm.sku ||
        mapeoForm.material_antiguo === mapeoForm.descripcion)
    ) {
      return 'La columna de Material antiguo debe ser distinta a Código y Descripción.';
    }
    return null;
  }, [preview, mapeoForm]);

  const handleAplicarMapeo = () => {
    if (validacionMapeoError) {
      setError(validacionMapeoError);
      return;
    }
    ejecutarPreview(archivo, buildMapeoPayload(mapeoForm));
  };

  const puedeConfirmar = Boolean(
    archivo &&
      preview &&
      !preview.requiere_confirmacion_mapeo &&
      !mapeoPendienteDeAplicar &&
      !validacionMapeoError &&
      preview.total_errores === 0 &&
      preview.filas_validas > 0 &&
      mapeoConfirmadoCheck &&
      !loadingPreview &&
      !confirming
  );

  const handleConfirmarImportacion = async () => {
    if (!puedeConfirmar) return;
    setConfirming(true);
    setError(null);

    try {
      const mapeoFinal = preview.mapeo_aplicado
        ? {
            sku: preview.mapeo_aplicado.sku,
            descripcion: preview.mapeo_aplicado.descripcion,
            material_antiguo: preview.mapeo_aplicado.material_antiguo ?? null
          }
        : buildMapeoPayload(mapeoForm);

      const res = await confirmarImportarProductos(archivo, preview.archivo_hash, mapeoFinal);
      if (res.ok && res.data) {
        setResultadoFinal(res.data);
        notify(
          `Importación completada: ${formatNumberAR(res.data.creados)} creados, ${formatNumberAR(
            res.data.actualizados
          )} actualizados, ${formatNumberAR(res.data.sin_cambios)} sin cambios.`,
          { type: 'success' }
        );
        setPreview(null);
        setArchivo(null);
        setMapeoConfirmadoCheck(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
        await cargarHistorial();
        if (typeof onImportSuccess === 'function') {
          await onImportSuccess();
        }
      } else {
        setError(res.error || 'No se pudo confirmar la importación.');
      }
    } catch (err) {
      const data = err.response?.data;
      setError(data?.error || 'Error al confirmar la importación en el servidor.');
    } finally {
      setConfirming(false);
    }
  };

  const materialAntiguoMapeado =
    preview?.mapeo_aplicado?.material_antiguo !== null &&
    preview?.mapeo_aplicado?.material_antiguo !== undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      {/* PASO 1: Carga del archivo */}
      <section style={cardStyle}>
        <div style={sectionHeaderStyle}>
          <div>
            <h3 style={titleStyle}>
              <IconUpload size={17} /> Importar Maestro de Materiales desde SAP
            </h3>
            <p style={subtitleStyle}>
              Subí un archivo <strong>.xlsx</strong> (primera hoja) o <strong>.csv</strong>. Solo se
              importan código, descripción y material antiguo (opcional); no se guarda stock ni
              ubicaciones. Si un material ya existe, conserva su unidad de medida y vínculos.
            </p>
          </div>
          {(archivo || preview || resultadoFinal) && (
            <button type="button" className="dep-btn" onClick={handleReset} disabled={loadingPreview || confirming}>
              <IconClose size={14} /> Reiniciar
            </button>
          )}
        </div>

        <div style={uploadRowStyle}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={handleFileChange}
            disabled={loadingPreview || confirming}
            aria-label="Seleccionar archivo de materiales (.xlsx o .csv)"
            style={fileInputStyle}
          />
          {archivo && (
            <span style={filePillStyle}>
              <strong>{archivo.name}</strong> ({formatFileSize(archivo.size)})
            </span>
          )}
          {archivo && (
            <button
              type="button"
              className="dep-btn"
              onClick={() => ejecutarPreview(archivo, null)}
              disabled={loadingPreview || confirming}
            >
              <IconRefresh size={14} /> {loadingPreview ? 'Analizando...' : 'Reanalizar'}
            </button>
          )}
        </div>

        {loadingPreview && (
          <p style={{ margin: '12px 0 0', fontSize: '14px', color: 'var(--calypso-d)', fontWeight: 600 }}>
            Leyendo encabezados y validando filas del archivo...
          </p>
        )}

        {error && (
          <div className="dep-alert" role="alert" style={{ marginTop: '14px', marginBottom: 0 }}>
            <IconAlert size={16} style={{ verticalAlign: 'text-bottom', marginRight: '6px' }} />
            {error}
          </div>
        )}

        {resultadoFinal && (
          <div style={successBannerStyle} role="status">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, fontSize: '14px' }}>
              <IconCheck size={17} /> Importación aplicada en una sola transacción
            </div>
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '8px', fontSize: '13.5px' }}>
              <span>
                Total procesados: <strong>{formatNumberAR(resultadoFinal.total_filas)}</strong>
              </span>
              <span>
                Creados: <strong>{formatNumberAR(resultadoFinal.creados)}</strong>
              </span>
              <span>
                Actualizados: <strong>{formatNumberAR(resultadoFinal.actualizados)}</strong>
              </span>
              <span>
                Sin cambios: <strong>{formatNumberAR(resultadoFinal.sin_cambios)}</strong>
              </span>
            </div>
          </div>
        )}
      </section>

      {/* PASO 2: Confirmación de mapeo de columnas */}
      {preview && (
        <section style={cardStyle}>
          <div style={sectionHeaderStyle}>
            <div>
              <h3 style={titleStyle}>Paso 1 · Confirmar mapeo de columnas</h3>
              <p style={subtitleStyle}>
                Verificá qué columna del archivo corresponde a cada campo. Ante cualquier ambigüedad
                el sistema no adivina y exige tu confirmación.
              </p>
            </div>
            <span
              style={
                preview.requiere_confirmacion_mapeo ? badgeWarnStyle : badgeInfoStyle
              }
            >
              {preview.requiere_confirmacion_mapeo
                ? 'Requiere confirmación de mapeo'
                : LAYOUT_LABELS[preview.layout_detectado] || 'Mapeo detectado'}
            </span>
          </div>

          {preview.requiere_confirmacion_mapeo && (
            <div style={warnBoxStyle} role="status">
              <IconAlert size={16} />
              <span>
                Los encabezados detectados son ambiguos o no coinciden con un formato único. Elegí
                manualmente cada columna ayudándote con la muestra cruda y presioná{' '}
                <strong>Aplicar mapeo y previsualizar</strong>.
              </span>
            </div>
          )}

          <div style={mappingGridStyle}>
            <div>
              <label htmlFor="map-sku" style={labelStyle}>
                Columna de Código / SKU *
              </label>
              <select
                id="map-sku"
                value={mapeoForm.sku}
                onChange={(e) => {
                  setMapeoForm((prev) => ({ ...prev, sku: e.target.value }));
                  setMapeoConfirmadoCheck(false);
                }}
                style={selectStyle}
              >
                <option value="">Seleccioná una columna...</option>
                {(preview.encabezados || []).map((col) => (
                  <option key={col.indice} value={String(col.indice)}>
                    Col. {col.indice + 1}: {col.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="map-desc" style={labelStyle}>
                Columna de Descripción *
              </label>
              <select
                id="map-desc"
                value={mapeoForm.descripcion}
                onChange={(e) => {
                  setMapeoForm((prev) => ({ ...prev, descripcion: e.target.value }));
                  setMapeoConfirmadoCheck(false);
                }}
                style={selectStyle}
              >
                <option value="">Seleccioná una columna...</option>
                {(preview.encabezados || []).map((col) => (
                  <option key={col.indice} value={String(col.indice)}>
                    Col. {col.indice + 1}: {col.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="map-old" style={labelStyle}>
                Columna de Material antiguo (opcional)
              </label>
              <select
                id="map-old"
                value={mapeoForm.material_antiguo}
                onChange={(e) => {
                  setMapeoForm((prev) => ({ ...prev, material_antiguo: e.target.value }));
                  setMapeoConfirmadoCheck(false);
                }}
                style={selectStyle}
              >
                <option value="">— No importar (conservar valor existente) —</option>
                {(preview.encabezados || []).map((col) => (
                  <option key={col.indice} value={String(col.indice)}>
                    Col. {col.indice + 1}: {col.nombre}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {validacionMapeoError && (
            <p style={{ margin: '10px 0 0', fontSize: '13px', color: 'var(--danger)', fontWeight: 600 }}>
              {validacionMapeoError}
            </p>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '14px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={mapeoPendienteDeAplicar ? 'dep-btn dep-btn-primary' : 'dep-btn'}
              onClick={handleAplicarMapeo}
              disabled={loadingPreview || confirming || Boolean(validacionMapeoError)}
            >
              <IconRefresh size={14} />
              {loadingPreview ? 'Previsualizando...' : 'Aplicar mapeo y previsualizar'}
            </button>
            {mapeoPendienteDeAplicar && !validacionMapeoError && (
              <span style={{ fontSize: '13px', color: 'var(--soft)' }}>
                Cambiaste el mapeo: aplicalo para recalcular las 5 filas de ejemplo y los conteos.
              </span>
            )}
          </div>

          {/* Muestra cruda cuando el archivo es ambiguo */}
          {preview.requiere_confirmacion_mapeo && Array.isArray(preview.muestra_cruda) && preview.muestra_cruda.length > 0 && (
            <div style={{ marginTop: '16px' }}>
              <h4 style={subHeadingStyle}>Primeras filas detectadas (sin mapear)</h4>
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={thStyle}>Fila</th>
                      {(preview.encabezados || []).map((col) => (
                        <th key={col.indice} style={thStyle}>
                          {col.nombre}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.muestra_cruda.map((row, idx) => (
                      <tr
                        key={row.fila}
                        style={{
                          ...trStyle,
                          backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                        }}
                      >
                        <td style={{ ...tdStyle, fontVariantNumeric: 'tabular-nums', color: 'var(--soft)' }}>
                          {row.fila}
                        </td>
                        {row.valores.map((val, cIdx) => (
                          <td key={cIdx} style={tdStyle}>
                            {val || '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* PASO 3: 5 filas de ejemplo + Conteos + Confirmación */}
      {preview && !preview.requiere_confirmacion_mapeo && (
        <section style={cardStyle}>
          <div style={sectionHeaderStyle}>
            <div>
              <h3 style={titleStyle}>Paso 2 · Verificar 5 filas de ejemplo e impacto</h3>
              <p style={subtitleStyle}>
                Controlá que los códigos (con ceros iniciales) y las descripciones coincidan con lo
                esperado antes de confirmar.
              </p>
            </div>
          </div>

          {/* 5 filas de ejemplo con el mapeo elegido */}
          <h4 style={subHeadingStyle}>
            Muestra de {formatNumberAR(preview.ejemplos_mapeo?.length || 0)} filas con el mapeo aplicado
          </h4>
          <div style={tableWrapStyle}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={{ ...thStyle, width: '70px' }}>Fila</th>
                  <th style={{ ...thStyle, width: '170px' }}>
                    Código ({preview.mapeo_aplicado?.nombres?.sku || 'SKU'})
                  </th>
                  <th style={thStyle}>
                    Descripción ({preview.mapeo_aplicado?.nombres?.descripcion || 'Descripción'})
                  </th>
                  <th style={{ ...thStyle, width: '190px' }}>
                    Material antiguo{' '}
                    {materialAntiguoMapeado
                      ? `(${preview.mapeo_aplicado?.nombres?.material_antiguo})`
                      : '(sin mapear)'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {(preview.ejemplos_mapeo || []).map((ej, idx) => (
                  <tr
                    key={`${ej.fila}-${idx}`}
                    style={{
                      ...trStyle,
                      backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                    }}
                  >
                    <td style={{ ...tdStyle, color: 'var(--soft)', fontVariantNumeric: 'tabular-nums' }}>
                      {ej.fila}
                    </td>
                    <td
                      style={{
                        ...tdStyle,
                        fontWeight: 700,
                        color: 'var(--calypso-d)',
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      {ej.sku || '—'}
                    </td>
                    <td style={tdStyle}>{ej.descripcion || '—'}</td>
                    <td style={{ ...tdStyle, color: materialAntiguoMapeado ? 'var(--ink)' : 'var(--soft)' }}>
                      {materialAntiguoMapeado
                        ? ej.material_antiguo || '— (vacío)'
                        : 'Se conserva el actual'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* KPIs de impacto */}
          <div style={kpiGridStyle}>
            <div style={kpiBoxStyle}>
              <span style={kpiLabelStyle}>A crear</span>
              <strong style={{ ...kpiValStyle, color: 'var(--calypso-d)' }}>
                {formatNumberAR(preview.a_crear)}
              </strong>
            </div>
            <div style={kpiBoxStyle}>
              <span style={kpiLabelStyle}>A actualizar</span>
              <strong style={{ ...kpiValStyle, color: 'var(--calypso-d)' }}>
                {formatNumberAR(preview.a_actualizar)}
              </strong>
            </div>
            <div style={kpiBoxStyle}>
              <span style={kpiLabelStyle}>Sin cambios</span>
              <strong style={{ ...kpiValStyle, color: 'var(--soft)' }}>
                {formatNumberAR(preview.sin_cambios)}
              </strong>
            </div>
            <div
              style={{
                ...kpiBoxStyle,
                borderColor: preview.total_errores > 0 ? 'var(--danger-border)' : 'var(--line)',
                backgroundColor: preview.total_errores > 0 ? 'var(--danger-tint)' : 'var(--bg-surface-alt)'
              }}
            >
              <span style={kpiLabelStyle}>Errores</span>
              <strong
                style={{
                  ...kpiValStyle,
                  color: preview.total_errores > 0 ? 'var(--danger)' : 'var(--success)'
                }}
              >
                {formatNumberAR(preview.total_errores)}
              </strong>
            </div>
          </div>

          <p style={{ margin: '10px 0 0', fontSize: '13px', color: 'var(--soft)' }}>
            Filas válidas únicas: <strong>{formatNumberAR(preview.filas_validas)}</strong> · Filas
            ignoradas (totales/vacías): <strong>{formatNumberAR(preview.filas_ignoradas)}</strong> ·
            Duplicados idénticos deduplicados:{' '}
            <strong>{formatNumberAR(preview.duplicados_deduplicados)}</strong>
          </p>

          {/* Advertencias */}
          {Array.isArray(preview.advertencias) && preview.advertencias.length > 0 && (
            <div style={{ ...infoBoxStyle, marginTop: '14px' }}>
              <IconInfo size={16} />
              <div>
                {preview.advertencias.map((adv, idx) => (
                  <div key={idx}>{adv}</div>
                ))}
              </div>
            </div>
          )}

          {/* Errores */}
          {preview.total_errores > 0 && (
            <div style={{ marginTop: '16px' }}>
              <div className="dep-alert" role="alert" style={{ marginBottom: '10px' }}>
                La importación es todo o nada: corregí los{' '}
                <strong>{formatNumberAR(preview.total_errores)}</strong> error(es) en el archivo (o
                revisá el mapeo de columnas) antes de confirmar.
              </div>
              <div style={tableWrapStyle}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th style={{ ...thStyle, width: '75px' }}>Fila</th>
                      <th style={{ ...thStyle, width: '160px' }}>Código</th>
                      <th style={thStyle}>Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(preview.errores || []).map((errItem, idx) => (
                      <tr
                        key={`${errItem.fila}-${idx}`}
                        style={{
                          ...trStyle,
                          backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                        }}
                      >
                        <td style={{ ...tdStyle, fontVariantNumeric: 'tabular-nums' }}>{errItem.fila}</td>
                        <td style={{ ...tdStyle, fontWeight: 700 }}>{errItem.sku || '—'}</td>
                        <td style={{ ...tdStyle, color: 'var(--danger)' }}>{errItem.motivo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Muestras detalladas expandibles */}
          {preview.total_errores === 0 && (preview.muestra_actualizar?.length > 0 || preview.muestra_crear?.length > 0) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '14px' }}>
              {preview.muestra_actualizar?.length > 0 && (
                <details style={detailsStyle}>
                  <summary style={summaryStyle}>
                    Ver detalle de materiales a actualizar ({formatNumberAR(preview.a_actualizar)})
                  </summary>
                  <div style={{ ...tableWrapStyle, marginTop: '10px' }}>
                    <table style={tableStyle}>
                      <thead>
                        <tr>
                          <th style={thStyle}>Código</th>
                          <th style={thStyle}>Descripción (antes → ahora)</th>
                          <th style={thStyle}>Material antiguo (antes → ahora)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.muestra_actualizar.map((item, idx) => (
                          <tr
                            key={item.sku}
                            style={{
                              ...trStyle,
                              backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                            }}
                          >
                            <td style={{ ...tdStyle, fontWeight: 700, color: 'var(--calypso-d)' }}>{item.sku}</td>
                            <td style={tdStyle}>
                              {item.descripcion_anterior !== item.descripcion ? (
                                <>
                                  <span style={{ color: 'var(--soft)', textDecoration: 'line-through' }}>
                                    {item.descripcion_anterior}
                                  </span>{' '}
                                  → <strong>{item.descripcion}</strong>
                                </>
                              ) : (
                                item.descripcion
                              )}
                            </td>
                            <td style={tdStyle}>
                              {item.material_antiguo_anterior !== item.material_antiguo ? (
                                <>
                                  <span style={{ color: 'var(--soft)' }}>
                                    {item.material_antiguo_anterior || '—'}
                                  </span>{' '}
                                  → <strong>{item.material_antiguo || '—'}</strong>
                                </>
                              ) : (
                                item.material_antiguo || '—'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}

              {preview.muestra_crear?.length > 0 && (
                <details style={detailsStyle}>
                  <summary style={summaryStyle}>
                    Ver primeros materiales a crear ({formatNumberAR(preview.a_crear)})
                  </summary>
                  <div style={{ ...tableWrapStyle, marginTop: '10px' }}>
                    <table style={tableStyle}>
                      <thead>
                        <tr>
                          <th style={thStyle}>Código</th>
                          <th style={thStyle}>Descripción</th>
                          <th style={thStyle}>Material antiguo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.muestra_crear.map((item, idx) => (
                          <tr
                            key={item.sku}
                            style={{
                              ...trStyle,
                              backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                            }}
                          >
                            <td style={{ ...tdStyle, fontWeight: 700, color: 'var(--calypso-d)' }}>{item.sku}</td>
                            <td style={tdStyle}>{item.descripcion}</td>
                            <td style={tdStyle}>{item.material_antiguo || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Confirmación final */}
          {preview.total_errores === 0 && (
            <div style={confirmFooterStyle}>
              <label style={confirmCheckLabelStyle}>
                <input
                  type="checkbox"
                  checked={mapeoConfirmadoCheck}
                  onChange={(e) => setMapeoConfirmadoCheck(e.target.checked)}
                  disabled={mapeoPendienteDeAplicar || confirming}
                  style={{ accentColor: 'var(--calypso)', width: '16px', height: '16px' }}
                />
                <span>
                  Confirmé el mapeo de columnas y verifiqué las {preview.ejemplos_mapeo?.length || 0} filas
                  de ejemplo antes de importar.
                </span>
              </label>

              <button
                type="button"
                className="dep-btn dep-btn-primary"
                onClick={handleConfirmarImportacion}
                disabled={!puedeConfirmar}
              >
                <IconCheck size={16} />
                {confirming
                  ? 'Importando materiales...'
                  : `Confirmar e importar ${formatNumberAR(preview.filas_validas)} materiales`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* HISTORIAL DE IMPORTACIONES */}
      <section style={cardStyle}>
        <div style={sectionHeaderStyle}>
          <h3 style={titleStyle}>
            <IconHistory size={16} /> Historial reciente de importaciones
          </h3>
          <button type="button" className="dep-btn" onClick={cargarHistorial} disabled={loadingHistorial}>
            <IconRefresh size={14} /> Actualizar
          </button>
        </div>

        <div style={tableWrapStyle}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Fecha</th>
                <th style={thStyle}>Archivo</th>
                <th style={thStyle}>Usuario</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Total</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Creados</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Actualizados</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Sin cambios</th>
              </tr>
            </thead>
            <tbody>
              {loadingHistorial && historial.length === 0 ? (
                <tr>
                  <td colSpan="7" style={{ ...tdStyle, textAlign: 'center', color: 'var(--soft)' }}>
                    Cargando historial...
                  </td>
                </tr>
              ) : historial.length === 0 ? (
                <tr>
                  <td colSpan="7" style={{ ...tdStyle, textAlign: 'center', color: 'var(--soft)' }}>
                    Todavía no se registraron importaciones del maestro.
                  </td>
                </tr>
              ) : (
                historial.map((imp, idx) => (
                  <tr
                    key={imp.id}
                    style={{
                      ...trStyle,
                      backgroundColor: idx % 2 === 1 ? 'var(--bg-surface-alt)' : 'var(--bg-surface)'
                    }}
                  >
                    <td style={{ ...tdStyle, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {formatDateTimeAR(imp.created_at)}
                    </td>
                    <td style={{ ...tdStyle, fontWeight: 600 }}>{imp.nombre_archivo}</td>
                    <td style={{ ...tdStyle, color: 'var(--soft)' }}>{imp.usuario_nombre}</td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatNumberAR(imp.total_filas)}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: 'var(--calypso-d)' }}>
                      {formatNumberAR(imp.creados)}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatNumberAR(imp.actualizados)}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--soft)' }}>
                      {formatNumberAR(imp.sin_cambios)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const FONT = 'var(--font)';
const cardStyle = {
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  padding: '20px',
  boxShadow: 'var(--shadow-sm)',
  fontFamily: FONT
};
const sectionHeaderStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: '12px',
  flexWrap: 'wrap',
  marginBottom: '14px'
};
const titleStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  margin: 0,
  fontSize: '15px',
  fontWeight: 700,
  color: 'var(--calypso-d)'
};
const subtitleStyle = {
  margin: '5px 0 0',
  fontSize: '13.5px',
  color: 'var(--soft)',
  lineHeight: 1.45
};
const subHeadingStyle = {
  margin: '0 0 8px',
  fontSize: '13.5px',
  fontWeight: 700,
  color: 'var(--ink)'
};
const uploadRowStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '12px',
  flexWrap: 'wrap',
  padding: '14px',
  borderRadius: '9px',
  border: '1px dashed var(--accent-border)',
  backgroundColor: 'var(--bg-surface-alt)'
};
const fileInputStyle = {
  fontSize: '14px',
  color: 'var(--ink)',
  fontFamily: FONT,
  maxWidth: '100%'
};
const filePillStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '5px 10px',
  borderRadius: '12px',
  fontSize: '13px',
  backgroundColor: 'var(--calypso-t)',
  color: 'var(--calypso-d)',
  border: '1px solid var(--accent-border)'
};
const badgeInfoStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '4px 10px',
  borderRadius: '12px',
  fontSize: '12.5px',
  fontWeight: 700,
  backgroundColor: 'var(--badge-ok-bg)',
  color: 'var(--badge-ok-ink)',
  border: '1px solid var(--badge-ok-border)'
};
const badgeWarnStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '4px 10px',
  borderRadius: '12px',
  fontSize: '12.5px',
  fontWeight: 700,
  backgroundColor: 'var(--badge-pend-bg)',
  color: 'var(--badge-pend-ink)',
  border: '1px solid var(--badge-pend-border)'
};
const warnBoxStyle = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '10px',
  padding: '12px 14px',
  borderRadius: '9px',
  backgroundColor: 'var(--badge-pend-bg)',
  color: 'var(--badge-pend-ink)',
  border: '1px solid var(--badge-pend-border)',
  fontSize: '13.5px',
  marginBottom: '14px'
};
const infoBoxStyle = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '10px',
  padding: '11px 14px',
  borderRadius: '9px',
  backgroundColor: 'var(--calypso-t)',
  color: 'var(--calypso-d)',
  border: '1px solid var(--accent-border)',
  fontSize: '13px'
};
const successBannerStyle = {
  marginTop: '14px',
  padding: '14px 16px',
  borderRadius: '9px',
  backgroundColor: 'var(--badge-done-bg)',
  color: 'var(--badge-done-ink)',
  border: '1px solid var(--badge-done-border)'
};
const mappingGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '12px'
};
const labelStyle = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 600,
  color: 'var(--ink)',
  marginBottom: '5px'
};
const selectStyle = {
  width: '100%',
  padding: '9px 11px',
  borderRadius: '8px',
  border: '1px solid var(--line)',
  backgroundColor: 'var(--bg-surface)',
  color: 'var(--ink)',
  fontSize: '14px',
  fontFamily: FONT,
  boxSizing: 'border-box'
};
const kpiGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
  gap: '10px',
  marginTop: '16px'
};
const kpiBoxStyle = {
  padding: '12px 14px',
  borderRadius: '9px',
  border: '1px solid var(--line)',
  backgroundColor: 'var(--bg-surface-alt)',
  display: 'flex',
  flexDirection: 'column',
  gap: '4px'
};
const kpiLabelStyle = {
  fontSize: '12.5px',
  fontWeight: 600,
  color: 'var(--soft)'
};
const kpiValStyle = {
  fontSize: '22px',
  fontWeight: 700,
  fontVariantNumeric: 'tabular-nums'
};
const tableWrapStyle = {
  border: '1px solid var(--line)',
  borderRadius: '9px',
  overflowX: 'auto'
};
const tableStyle = {
  width: '100%',
  borderCollapse: 'collapse',
  textAlign: 'left',
  fontSize: '13.5px'
};
const thStyle = {
  padding: '10px 12px',
  backgroundColor: 'var(--thead-bg)',
  color: 'var(--thead-ink)',
  fontSize: '13.5px',
  fontWeight: 700,
  borderBottom: '1px solid var(--thead-border)',
  whiteSpace: 'nowrap'
};
const trStyle = { borderBottom: '1px solid var(--line)' };
const tdStyle = { padding: '9px 12px', color: 'var(--ink)' };
const detailsStyle = {
  border: '1px solid var(--line)',
  borderRadius: '8px',
  padding: '10px 12px',
  backgroundColor: 'var(--bg-surface-alt)'
};
const summaryStyle = {
  cursor: 'pointer',
  fontWeight: 600,
  fontSize: '13.5px',
  color: 'var(--calypso-d)'
};
const confirmFooterStyle = {
  marginTop: '18px',
  paddingTop: '16px',
  borderTop: '1px solid var(--line)',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '14px',
  flexWrap: 'wrap'
};
const confirmCheckLabelStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  fontSize: '14px',
  fontWeight: 600,
  color: 'var(--ink)',
  cursor: 'pointer'
};
