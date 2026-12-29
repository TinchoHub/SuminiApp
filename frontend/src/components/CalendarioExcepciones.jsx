// frontend/src/components/CalendarioExcepciones.jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getExcepcionesDisponibilidad,
  createExcepcionDisponibilidad,
  updateExcepcionDisponibilidad,
  deleteExcepcionDisponibilidad
} from '../services/api';
import { getTodayPlainDate, getDayOfWeekFromISO, compareISODates } from '../utils/dates';
import { formatNumberAR } from '../utils/format';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './toastContext';
import {
  IconCalendar,
  IconChevronLeft,
  IconChevronRight,
  IconAlert,
  IconSave,
  IconTrash,
  IconClose
} from './Icon';

const DIAS_CABECERA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MESES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre'
];
const HORAS_EN_PUNTO = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);

const MOTIVO_AFECTACION_LABEL = {
  DIA_CERRADO: 'Día cerrado',
  FUERA_DE_HORARIO: 'Fuera de horario',
  EXCEDE_CUPO: 'Excede cupo'
};

function buildMonthGrid(year, month) {
  const firstDay = globalThis.Temporal.PlainDate.from({ year, month, day: 1 });
  const daysInMonth = firstDay.daysInMonth;
  const leadingBlanks = firstDay.dayOfWeek - 1;
  const cells = [];

  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(globalThis.Temporal.PlainDate.from({ year, month, day }));
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  return {
    cells,
    desdeISO: firstDay.toString(),
    hastaISO: globalThis.Temporal.PlainDate.from({ year, month, day: daysInMonth }).toString()
  };
}

function getExceptionPillText(exc) {
  if (!exc) return '';
  if (exc.tipo === 'CERRADO') return 'Cerrado';
  if (exc.tipo === 'HORARIO_ESPECIAL') {
    const ini = exc.hora_inicio?.slice(0, 2) || '';
    const fin = exc.hora_fin?.slice(0, 2) || '';
    return `${ini}–${fin}h`;
  }
  if (exc.tipo === 'CUPOS_ESPECIALES') {
    return `${formatNumberAR(exc.cupos_por_hora)}/h`;
  }
  return exc.tipo;
}

function ExcepcionEditorPanel({
  selectedISO,
  selectedExc,
  esFechaPasada,
  reglaSemanalDia,
  excepcionesPorFecha,
  onSaved,
  onDeleted
}) {
  const { notify } = useToast();

  const [tipo, setTipo] = useState(() => selectedExc?.tipo || 'CERRADO');
  const [horaInicio, setHoraInicio] = useState(() =>
    selectedExc?.hora_inicio
      ? selectedExc.hora_inicio.slice(0, 5)
      : reglaSemanalDia?.hora_inicio
        ? reglaSemanalDia.hora_inicio.slice(0, 5)
        : '08:00'
  );
  const [horaFin, setHoraFin] = useState(() =>
    selectedExc?.hora_fin
      ? selectedExc.hora_fin.slice(0, 5)
      : reglaSemanalDia?.hora_fin
        ? reglaSemanalDia.hora_fin.slice(0, 5)
        : '12:00'
  );
  const [cuposPorHora, setCuposPorHora] = useState(() => {
    if (selectedExc) {
      return selectedExc.cupos_por_hora !== null && selectedExc.cupos_por_hora !== undefined
        ? String(selectedExc.cupos_por_hora)
        : '';
    }
    return reglaSemanalDia?.cupos_por_hora ? String(reglaSemanalDia.cupos_por_hora) : '1';
  });
  const [motivo, setMotivo] = useState(() => selectedExc?.motivo || '');
  const [usarRango, setUsarRango] = useState(false);
  const [fechaHasta, setFechaHasta] = useState(selectedISO);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [overwritePrompt, setOverwritePrompt] = useState(null);

  const diaSemanalInactivo = Boolean(reglaSemanalDia && reglaSemanalDia.activo === false);
  const cuposSobreInactivo = tipo === 'CUPOS_ESPECIALES' && !usarRango && diaSemanalInactivo;

  const fechasExistentesEnRango = useMemo(() => {
    if (selectedExc || !usarRango || !fechaHasta || fechaHasta < selectedISO || !excepcionesPorFecha) {
      return [];
    }
    const found = [];
    for (const fecha of excepcionesPorFecha.keys()) {
      if (fecha >= selectedISO && fecha <= fechaHasta) {
        found.push(fecha);
      }
    }
    return found.sort();
  }, [selectedExc, usarRango, fechaHasta, selectedISO, excepcionesPorFecha]);

  const notificarYRefrescar = async (res, { esEdicion, esRango, fechaLabel }) => {
    if (!res?.ok) return;
    notify(
      esEdicion
        ? 'Excepción actualizada con éxito.'
        : esRango
          ? `Excepciones guardadas del ${selectedISO} al ${fechaHasta}.`
          : `Excepción guardada para el ${selectedISO}.`,
      { type: 'success' }
    );
    await onSaved({
      fechaLabel,
      turnosAfectados: Array.isArray(res.turnos_afectados) ? res.turnos_afectados : [],
      excedentesPorHora: Array.isArray(res.excedentes_por_hora) ? res.excedentes_por_hora : []
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedISO || esFechaPasada) return;
    setFormError(null);

    if (tipo === 'HORARIO_ESPECIAL' && horaInicio >= horaFin) {
      setFormError('La hora de inicio debe ser menor a la hora de fin.');
      return;
    }

    if (tipo === 'CUPOS_ESPECIALES') {
      const c = Number(cuposPorHora);
      if (!Number.isInteger(c) || c < 1 || c > 50) {
        setFormError('Indicá un número entero de cupos por hora entre 1 y 50.');
        return;
      }
      if (!usarRango && diaSemanalInactivo) {
        setFormError(
          'No se pueden configurar cupos especiales sobre un día semanal inactivo. Usá Horario Especial si querés habilitar esta fecha.'
        );
        return;
      }
    }

    const payload = {
      tipo,
      hora_inicio: tipo === 'HORARIO_ESPECIAL' ? horaInicio : null,
      hora_fin: tipo === 'HORARIO_ESPECIAL' ? horaFin : null,
      cupos_por_hora:
        tipo === 'CERRADO'
          ? null
          : tipo === 'CUPOS_ESPECIALES'
            ? Number(cuposPorHora)
            : cuposPorHora.trim() !== ''
              ? Number(cuposPorHora)
              : null,
      motivo: motivo.trim() || null
    };

    const esEdicion = Boolean(selectedExc && !usarRango);
    const esRango = Boolean(!esEdicion && usarRango && fechaHasta && fechaHasta > selectedISO);
    const fechaLabel = esRango ? `${selectedISO} al ${fechaHasta}` : selectedISO;
    const createPayload = esRango
      ? { fecha_desde: selectedISO, fecha_hasta: fechaHasta, ...payload }
      : { fecha: selectedISO, ...payload };

    try {
      setSaving(true);
      const res = esEdicion
        ? await updateExcepcionDisponibilidad(selectedExc.id, {
            fecha: selectedISO,
            ...payload
          })
        : await createExcepcionDisponibilidad(createPayload);

      await notificarYRefrescar(res, { esEdicion, esRango, fechaLabel });
    } catch (err) {
      if (
        !esEdicion &&
        err.response?.status === 409 &&
        err.response?.data?.requiere_confirmacion
      ) {
        setOverwritePrompt({
          payload: createPayload,
          esRango,
          fechaLabel,
          fechasExistentes: Array.isArray(err.response.data.fechas_existentes)
            ? err.response.data.fechas_existentes
            : [selectedISO]
        });
        return;
      }
      setFormError(err.response?.data?.error || 'Error al guardar la excepción.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmOverwrite = async () => {
    if (!overwritePrompt) return;
    const { payload: createPayload, esRango, fechaLabel } = overwritePrompt;
    setOverwritePrompt(null);
    setFormError(null);
    try {
      setSaving(true);
      const res = await createExcepcionDisponibilidad({
        ...createPayload,
        sobrescribir: true
      });
      await notificarYRefrescar(res, { esEdicion: false, esRango, fechaLabel });
    } catch (err) {
      setFormError(err.response?.data?.error || 'Error al sobrescribir la excepción.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedExc) return;
    setConfirmDeleteOpen(false);
    setFormError(null);
    try {
      setSaving(true);
      const res = await deleteExcepcionDisponibilidad(selectedExc.id);
      if (res.ok) {
        notify(`Excepción del ${selectedExc.fecha} eliminada.`, { type: 'info' });
        await onDeleted();
      }
    } catch (err) {
      setFormError(err.response?.data?.error || 'No se pudo eliminar la excepción.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="dep-exc-card">
      <div
        style={{
          borderBottom: '1px solid var(--line)',
          paddingBottom: '12px',
          marginBottom: '14px'
        }}
      >
        <div
          style={{
            fontSize: '11.5px',
            fontWeight: 700,
            color: 'var(--calypso-d)',
            textTransform: 'uppercase',
            letterSpacing: '0.04em'
          }}
        >
          {selectedExc ? 'Excepción configurada' : 'Fecha seleccionada'}
        </div>
        <h4 style={{ margin: '4px 0 4px', fontSize: '17px', fontWeight: 700, color: 'var(--ink)' }}>
          {selectedISO}
        </h4>
        <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--soft)' }}>
          {reglaSemanalDia
            ? reglaSemanalDia.activo
              ? `Regla semanal (${reglaSemanalDia.nombre_dia}): ${reglaSemanalDia.hora_inicio?.slice(0, 5)} a ${reglaSemanalDia.hora_fin?.slice(0, 5)} hs · ${formatNumberAR(reglaSemanalDia.cupos_por_hora)} cupos/h`
              : `Regla semanal (${reglaSemanalDia.nombre_dia}): Día cerrado`
            : 'Sin regla semanal cargada'}
        </p>
      </div>

      {esFechaPasada ? (
        <div>
          <p style={{ fontSize: '13.5px', color: 'var(--soft)', marginTop: 0 }}>
            Las fechas pasadas son de solo lectura y no pueden crearse ni modificarse.
          </p>
          {selectedExc && (
            <div style={readonlyBoxStyle}>
              <div>
                <strong>Tipo:</strong> {selectedExc.tipo}
              </div>
              {selectedExc.hora_inicio && (
                <div>
                  <strong>Horario:</strong> {selectedExc.hora_inicio.slice(0, 5)} a{' '}
                  {selectedExc.hora_fin?.slice(0, 5)} hs
                </div>
              )}
              {selectedExc.cupos_por_hora && (
                <div>
                  <strong>Cupos/hora:</strong> {formatNumberAR(selectedExc.cupos_por_hora)}
                </div>
              )}
              {selectedExc.motivo && (
                <div>
                  <strong>Motivo:</strong> {selectedExc.motivo}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit}>
          {formError && (
            <div className="dep-alert" role="alert" style={{ marginBottom: '12px' }}>
              <IconAlert size={16} />
              <span>{formError}</span>
            </div>
          )}

          <div style={fieldStyle}>
            <label htmlFor="exc-tipo" style={labelStyle}>
              Tipo de excepción
            </label>
            <select
              id="exc-tipo"
              value={tipo}
              onChange={(e) => {
                setTipo(e.target.value);
                setFormError(null);
              }}
              style={inputStyle}
            >
              <option value="CERRADO">Cerrado (sin recepciones)</option>
              <option value="HORARIO_ESPECIAL">
                Horario especial (franja y cupos opcionales)
              </option>
              <option value="CUPOS_ESPECIALES">
                Cupos especiales (mantiene horario semanal)
              </option>
            </select>
          </div>

          {cuposSobreInactivo && (
            <div className="dep-exc-warn-inline" role="alert">
              <IconAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Este día semanal está inactivo. Para habilitar recepciones en esta fecha usá{' '}
                <strong>Horario especial</strong>.
              </span>
            </div>
          )}

          {!selectedExc && (
            <div style={{ marginBottom: '12px' }}>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                  cursor: 'pointer'
                }}
              >
                <input
                  type="checkbox"
                  checked={usarRango}
                  onChange={(e) => {
                    setUsarRango(e.target.checked);
                    if (e.target.checked && (!fechaHasta || fechaHasta < selectedISO)) {
                      setFechaHasta(selectedISO);
                    }
                  }}
                  style={{ accentColor: 'var(--calypso)' }}
                />
                Aplicar a un rango de fechas
              </label>

              {usarRango && (
                <div style={{ marginTop: '8px' }}>
                  <label htmlFor="exc-hasta" style={labelStyle}>
                    Hasta fecha (inclusive)
                  </label>
                  <input
                    id="exc-hasta"
                    type="date"
                    min={selectedISO}
                    value={fechaHasta}
                    onChange={(e) => setFechaHasta(e.target.value)}
                    required={usarRango}
                    style={inputStyle}
                  />
                  {fechasExistentesEnRango.length > 0 && (
                    <div
                      className="dep-exc-warn-inline"
                      role="status"
                      style={{ marginTop: '8px', marginBottom: 0 }}
                    >
                      <IconAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>
                        El rango incluye{' '}
                        {fechasExistentesEnRango.length === 1
                          ? `1 fecha que ya tiene excepción (${fechasExistentesEnRango[0]})`
                          : `${fechasExistentesEnRango.length} fechas que ya tienen excepción (${fechasExistentesEnRango.join(', ')})`}
                        . Al guardar te pediremos confirmación antes de sobrescribir.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tipo === 'HORARIO_ESPECIAL' && (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '10px',
                  marginBottom: '12px'
                }}
              >
                <div>
                  <label htmlFor="exc-hora-ini" style={labelStyle}>
                    Hora inicio
                  </label>
                  <select
                    id="exc-hora-ini"
                    value={horaInicio}
                    onChange={(e) => setHoraInicio(e.target.value)}
                    style={inputStyle}
                  >
                    {HORAS_EN_PUNTO.map((h) => (
                      <option key={h} value={h}>
                        {h} hs
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="exc-hora-fin" style={labelStyle}>
                    Hora fin
                  </label>
                  <select
                    id="exc-hora-fin"
                    value={horaFin}
                    onChange={(e) => setHoraFin(e.target.value)}
                    style={inputStyle}
                  >
                    {HORAS_EN_PUNTO.map((h) => (
                      <option key={h} value={h}>
                        {h} hs
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={fieldStyle}>
                <label htmlFor="exc-cupos-opt" style={labelStyle}>
                  Cupos por hora (opcional)
                </label>
                <input
                  id="exc-cupos-opt"
                  type="number"
                  min="1"
                  max="50"
                  step="1"
                  placeholder={
                    reglaSemanalDia?.cupos_por_hora
                      ? `Vacío hereda ${reglaSemanalDia.cupos_por_hora}/h`
                      : 'Vacío hereda 1/h'
                  }
                  value={cuposPorHora}
                  onChange={(e) => setCuposPorHora(e.target.value)}
                  style={inputStyle}
                />
              </div>
            </>
          )}

          {tipo === 'CUPOS_ESPECIALES' && (
            <div style={fieldStyle}>
              <label htmlFor="exc-cupos-req" style={labelStyle}>
                Cupos por hora *
              </label>
              <input
                id="exc-cupos-req"
                type="number"
                min="1"
                max="50"
                step="1"
                required
                value={cuposPorHora}
                onChange={(e) => setCuposPorHora(e.target.value)}
                style={inputStyle}
              />
            </div>
          )}

          <div style={fieldStyle}>
            <label htmlFor="exc-motivo" style={labelStyle}>
              Motivo interno (opcional)
            </label>
            <input
              id="exc-motivo"
              type="text"
              maxLength={200}
              placeholder="Ej: Feriado nacional, Inventario anual..."
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              style={inputStyle}
            />
            <small
              style={{ display: 'block', marginTop: '4px', color: 'var(--soft)', fontSize: '11.5px' }}
            >
              Uso interno de depósito; no se muestra en el portal del proveedor.
            </small>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px' }}>
            <button
              type="submit"
              disabled={saving || cuposSobreInactivo}
              className="dep-btn dep-btn-primary"
              style={{ flex: 1 }}
            >
              <IconSave size={15} />
              {saving
                ? 'Guardando...'
                : selectedExc && !usarRango
                  ? 'Actualizar excepción'
                  : 'Guardar excepción'}
            </button>

            {selectedExc && (
              <button
                type="button"
                disabled={saving}
                className="dep-btn dep-btn-danger"
                onClick={() => setConfirmDeleteOpen(true)}
              >
                <IconTrash size={15} /> Eliminar
              </button>
            )}
          </div>
        </form>
      )}

      <ConfirmDialog
        isOpen={confirmDeleteOpen}
        title="Eliminar excepción"
        message={`¿Seguro que deseás eliminar la excepción del ${selectedExc?.fecha || ''}? Esa fecha volverá a regirse por la configuración semanal.`}
        confirmLabel="Sí, eliminar"
        cancelLabel="Cancelar"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ConfirmDialog
        isOpen={Boolean(overwritePrompt)}
        title="Sobrescribir excepción existente"
        message={
          overwritePrompt
            ? overwritePrompt.fechasExistentes.length === 1
              ? `Ya existe una excepción configurada para el ${overwritePrompt.fechasExistentes[0]}. ¿Confirmás que deseás sobrescribirla con la nueva configuración?`
              : `Ya existen ${overwritePrompt.fechasExistentes.length} excepciones configuradas en el rango seleccionado (${overwritePrompt.fechasExistentes.join(', ')}). ¿Confirmás que deseás sobrescribirlas?`
            : ''
        }
        confirmLabel="Sí, sobrescribir"
        cancelLabel="Cancelar"
        variant="primary"
        onConfirm={handleConfirmOverwrite}
        onCancel={() => setOverwritePrompt(null)}
      />
    </div>
  );
}

export function CalendarioExcepciones({ disponibilidadSemanal = [] }) {
  const hoyPlain = useMemo(() => getTodayPlainDate(), []);
  const hoyISO = hoyPlain.toString();

  const [viewYear, setViewYear] = useState(hoyPlain.year);
  const [viewMonth, setViewMonth] = useState(hoyPlain.month);
  const [excepciones, setExcepciones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [selectedISO, setSelectedISO] = useState(hoyISO);
  const [impactoGuardado, setImpactoGuardado] = useState(null);

  const { cells, desdeISO, hastaISO } = useMemo(
    () => buildMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const excepcionesPorFecha = useMemo(() => {
    const map = new Map();
    for (const exc of excepciones) {
      map.set(exc.fecha, exc);
    }
    return map;
  }, [excepciones]);

  const semanalPorDia = useMemo(() => {
    const map = new Map();
    for (const d of disponibilidadSemanal) {
      map.set(Number(d.dia_semana), d);
    }
    return map;
  }, [disponibilidadSemanal]);

  const recargarMes = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getExcepcionesDisponibilidad({ desde: desdeISO, hasta: hastaISO });
      if (res.ok) {
        setExcepciones(res.data || []);
      } else {
        setLoadError('No se pudieron cargar las excepciones del mes.');
      }
    } catch (err) {
      setLoadError(
        err.response?.data?.error || 'No se pudo conectar con el servidor de excepciones.'
      );
    } finally {
      setLoading(false);
    }
  }, [desdeISO, hastaISO]);

  useEffect(() => {
    let active = true;
    async function init() {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await getExcepcionesDisponibilidad({ desde: desdeISO, hasta: hastaISO });
        if (!active) return;
        if (res.ok) {
          setExcepciones(res.data || []);
        } else {
          setLoadError('No se pudieron cargar las excepciones del mes.');
        }
      } catch (err) {
        if (active) {
          setLoadError(
            err.response?.data?.error || 'No se pudo conectar con el servidor de excepciones.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [desdeISO, hastaISO]);

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleGoToday = () => {
    setViewYear(hoyPlain.year);
    setViewMonth(hoyPlain.month);
    setSelectedISO(hoyISO);
  };

  const selectedExc = selectedISO ? excepcionesPorFecha.get(selectedISO) || null : null;
  const esFechaPasada = selectedISO ? compareISODates(selectedISO, hoyISO) < 0 : false;
  const selectedDow = selectedISO ? getDayOfWeekFromISO(selectedISO) : null;
  const reglaSemanalDia = selectedDow !== null ? semanalPorDia.get(selectedDow) || null : null;

  return (
    <section style={{ marginTop: '28px' }} aria-label="Calendario de excepciones">
      <div style={{ marginBottom: '14px' }}>
        <h3 style={sectionTitleStyle}>
          <IconCalendar size={20} /> Calendario de Excepciones
        </h3>
        <p style={sectionSubStyle}>
          Cargá feriados, cierres por inventario, horarios reducidos o cupos especiales para fechas
          puntuales. Estas reglas prevalecen sobre la configuración semanal.
        </p>
      </div>

      {loadError && (
        <div className="dep-alert" role="alert">
          <IconAlert size={16} />
          <span>{loadError}</span>
        </div>
      )}

      {/* Aviso de turnos vigentes afectados al guardar (sin cancelarlos) */}
      {impactoGuardado && (
        <div className="dep-exc-impact" role="status">
          <div className="dep-exc-impact-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <IconAlert size={18} />
              <strong>
                Atención ({impactoGuardado.fechaLabel}): hay{' '}
                {formatNumberAR(impactoGuardado.turnosAfectados.length)}{' '}
                {impactoGuardado.turnosAfectados.length === 1
                  ? 'turno vigente afectado'
                  : 'turnos vigentes afectados'}
              </strong>
            </div>
            <button
              type="button"
              className="dep-abtn"
              onClick={() => setImpactoGuardado(null)}
              aria-label="Cerrar aviso de turnos afectados"
            >
              <IconClose size={14} /> Cerrar
            </button>
          </div>
          <p style={{ margin: '6px 0 10px', fontSize: '13px', color: 'var(--ink)' }}>
            Los turnos existentes <strong>no fueron cancelados</strong>. Revisá los proveedores
            involucrados para coordinar una reprogramación si corresponde:
          </p>

          {impactoGuardado.excedentesPorHora.length > 0 && (
            <div className="dep-exc-excedentes">
              {impactoGuardado.excedentesPorHora.map((ex, idx) => (
                <span key={idx} className="dep-exc-excedente-chip">
                  {ex.fecha ? `${ex.fecha} · ` : ''}
                  {ex.hora} hs: {formatNumberAR(ex.turnos_vigentes)} vigentes / cupo{' '}
                  {formatNumberAR(ex.cupo_nuevo)} (excede en {formatNumberAR(ex.excedente)})
                </span>
              ))}
            </div>
          )}

          {impactoGuardado.turnosAfectados.length > 0 && (
            <ul className="dep-exc-impact-list">
              {impactoGuardado.turnosAfectados.map((t) => (
                <li key={t.turno_id}>
                  <strong>{t.numero_oc}</strong> · {t.proveedor} · {t.fecha_turno} {t.hora_inicio}{' '}
                  hs ({t.patente_vehiculo || 'Sin patente'} · {t.estado}){' '}
                  <span className="dep-exc-reason-tag">
                    {MOTIVO_AFECTACION_LABEL[t.motivo_afectacion] || t.motivo_afectacion}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="dep-exc-layout">
        {/* Calendario mensual propio */}
        <div className="dep-exc-card">
          <div className="dep-cal-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                className="dep-btn"
                onClick={handlePrevMonth}
                aria-label="Mes anterior"
                style={{ padding: '7px 9px' }}
              >
                <IconChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="dep-btn dep-btn-primary"
                onClick={handleGoToday}
                style={{ padding: '7px 12px' }}
              >
                Hoy
              </button>
              <button
                type="button"
                className="dep-btn"
                onClick={handleNextMonth}
                aria-label="Mes siguiente"
                style={{ padding: '7px 9px' }}
              >
                <IconChevronRight size={16} />
              </button>
            </div>
            <h4 className="dep-cal-month-title">
              {MESES_ES[viewMonth - 1]} {viewYear}
            </h4>
          </div>

          <div className="dep-cal-legend" aria-label="Leyenda de excepciones">
            <span className="dep-cal-legend-item">
              <span className="dep-cal-swatch dep-cal-swatch--cerrado" /> Cerrado
            </span>
            <span className="dep-cal-legend-item">
              <span className="dep-cal-swatch dep-cal-swatch--horario" /> Horario especial
            </span>
            <span className="dep-cal-legend-item">
              <span className="dep-cal-swatch dep-cal-swatch--cupos" /> Cupos especiales
            </span>
          </div>

          <div className="dep-cal-weekdays" aria-hidden="true">
            {DIAS_CABECERA.map((d) => (
              <div key={d} className="dep-cal-weekday">
                {d}
              </div>
            ))}
          </div>

          {loading ? (
            <p
              style={{
                color: 'var(--soft)',
                fontSize: '13.5px',
                padding: '24px 0',
                textAlign: 'center'
              }}
            >
              Cargando excepciones del mes...
            </p>
          ) : (
            <div className="dep-cal-grid">
              {cells.map((dayPlain, idx) => {
                if (!dayPlain) {
                  return <div key={`blank-${idx}`} className="dep-cal-cell dep-cal-cell--empty" />;
                }
                const iso = dayPlain.toString();
                const exc = excepcionesPorFecha.get(iso);
                const isToday = iso === hoyISO;
                const isPast = compareISODates(iso, hoyISO) < 0;
                const isSelected = iso === selectedISO;

                let tipoClass = '';
                if (exc?.tipo === 'CERRADO') tipoClass = 'dep-cal-cell--cerrado';
                else if (exc?.tipo === 'HORARIO_ESPECIAL') tipoClass = 'dep-cal-cell--horario';
                else if (exc?.tipo === 'CUPOS_ESPECIALES') tipoClass = 'dep-cal-cell--cupos';

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => {
                      setSelectedISO(iso);
                      setImpactoGuardado(null);
                    }}
                    className={`dep-cal-cell ${tipoClass} ${isToday ? 'dep-cal-cell--today' : ''} ${isPast ? 'dep-cal-cell--past' : ''} ${isSelected ? 'dep-cal-cell--selected' : ''}`}
                    title={
                      exc
                        ? `${iso} · ${getExceptionPillText(exc)}${exc.motivo ? ` — ${exc.motivo}` : ''}`
                        : iso
                    }
                    aria-pressed={isSelected}
                  >
                    <span className="dep-cal-daynum">{dayPlain.day}</span>
                    {exc && <span className="dep-cal-pill">{getExceptionPillText(exc)}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Panel lateral/inferior de edición (reinicializado por key al cambiar fecha o excepción) */}
        <ExcepcionEditorPanel
          key={`${selectedISO}:${selectedExc?.id || 'new'}:${selectedExc?.updated_at || ''}`}
          selectedISO={selectedISO}
          selectedExc={selectedExc}
          esFechaPasada={esFechaPasada}
          reglaSemanalDia={reglaSemanalDia}
          excepcionesPorFecha={excepcionesPorFecha}
          onSaved={async (impacto) => {
            if (impacto.turnosAfectados.length > 0 || impacto.excedentesPorHora.length > 0) {
              setImpactoGuardado(impacto);
            } else {
              setImpactoGuardado(null);
            }
            await recargarMes();
          }}
          onDeleted={async () => {
            setImpactoGuardado(null);
            await recargarMes();
          }}
        />
      </div>
    </section>
  );
}

const sectionTitleStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  margin: 0,
  color: 'var(--calypso-d)',
  fontSize: '18px',
  fontWeight: 700,
  letterSpacing: '-0.01em'
};
const sectionSubStyle = { margin: '6px 0 0', color: 'var(--soft)', fontSize: '13.5px' };
const fieldStyle = { marginBottom: '12px' };
const labelStyle = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 600,
  color: 'var(--ink)',
  marginBottom: '5px'
};
const inputStyle = {
  width: '100%',
  padding: '8px 10px',
  borderRadius: '8px',
  border: '1px solid var(--line)',
  fontSize: '14px',
  fontFamily: 'var(--font)',
  color: 'var(--ink)',
  backgroundColor: 'var(--bg-surface)',
  outline: 'none'
};
const readonlyBoxStyle = {
  background: 'var(--bg-surface-alt)',
  border: '1px solid var(--line)',
  borderRadius: '8px',
  padding: '12px',
  fontSize: '13px',
  color: 'var(--ink)',
  display: 'grid',
  gap: '6px'
};
