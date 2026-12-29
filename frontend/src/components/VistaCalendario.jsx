// frontend/src/components/VistaCalendario.jsx
import { useState, useEffect, useId, useMemo, useCallback } from 'react';
import { getTurnosCalendario, confirmarTurno } from '../services/api';
import {
  getTodayPlainDate,
  getWeekPlainDates,
  formatPlainDateShort
} from '../utils/dates';
import { ModalDialog } from './ModalDialog';
import { useToast } from './toastContext';
import {
  IconChevronLeft,
  IconChevronRight,
  IconCalendar,
  IconRefresh,
  IconSearch,
  IconClose,
  IconClock,
  IconTruck,
  IconAlert,
  IconCheck
} from './Icon';

export function VistaCalendario({ puedeConfirmar = false }) {
  const titleId = useId();
  const { notify } = useToast();

  const [turnos, setTurnos] = useState([]);
  const [excepcionesSemana, setExcepcionesSemana] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [baseDate, setBaseDate] = useState(() => getTodayPlainDate());
  const [selectedTurno, setSelectedTurno] = useState(null);
  const [confirmando, setConfirmando] = useState(false);
  const [filtroTexto, setFiltroTexto] = useState('');

  const weekDays = useMemo(() => getWeekPlainDates(baseDate), [baseDate]);
  const desdeISO = weekDays[0].toString();
  const hastaISO = weekDays[6].toString();
  const hoyISO = getTodayPlainDate().toString();

  const loadTurnosSemana = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getTurnosCalendario({ desde: desdeISO, hasta: hastaISO });
      if (res.ok) {
        setTurnos(res.data || []);
        setExcepcionesSemana(Array.isArray(res.excepciones) ? res.excepciones : []);
      } else {
        setError('Error al obtener la grilla de turnos.');
      }
    } catch {
      setError('No se pudo conectar con el servidor.');
    } finally {
      setLoading(false);
    }
  }, [desdeISO, hastaISO]);

  useEffect(() => {
    let active = true;
    async function init() {
      setLoading(true);
      setError(null);
      try {
        const res = await getTurnosCalendario({ desde: desdeISO, hasta: hastaISO });
        if (!active) return;
        if (res.ok) {
          setTurnos(res.data || []);
          setExcepcionesSemana(Array.isArray(res.excepciones) ? res.excepciones : []);
        } else {
          setError('Error al obtener la grilla de turnos.');
        }
      } catch {
        if (active) setError('No se pudo conectar con el servidor.');
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [desdeISO, hastaISO]);

  const excepcionesPorFecha = useMemo(() => {
    const map = {};
    for (const exc of excepcionesSemana) {
      map[exc.fecha] = exc;
    }
    return map;
  }, [excepcionesSemana]);

  // Turnos organizados por fecha YYYY-MM-DD y ordenados cronológicamente por hora_inicio
  const turnosPorFecha = useMemo(() => {
    const map = {};
    const q = filtroTexto.trim().toLowerCase();

    turnos.forEach((t) => {
      if (q) {
        const patenteMatch = t.patente_vehiculo?.toLowerCase().includes(q);
        const ocMatch = t.ordenes_compra?.numero_oc?.toLowerCase().includes(q);
        const provMatch = t.ordenes_compra?.proveedores?.nombre?.toLowerCase().includes(q);
        if (!patenteMatch && !ocMatch && !provMatch) return;
      }

      const f = t.fecha_turno;
      if (!map[f]) map[f] = [];
      map[f].push(t);
    });

    Object.values(map).forEach((lista) => {
      lista.sort((a, b) => String(a.hora_inicio || '').localeCompare(String(b.hora_inicio || '')));
    });

    return map;
  }, [turnos, filtroTexto]);

  const handleConfirmarDesdeModal = async () => {
    if (!selectedTurno?.orden_compra_id) return;
    try {
      setConfirmando(true);
      const res = await confirmarTurno(selectedTurno.orden_compra_id);
      if (res.ok) {
        setSelectedTurno(null);
        await loadTurnosSemana();
        notify('Turno confirmado con éxito.', { type: 'success' });
      }
    } catch (err) {
      notify(err.response?.data?.error || 'Error al confirmar el turno.', { type: 'error' });
    } finally {
      setConfirmando(false);
    }
  };

  return (
    <div style={{ fontFamily: FONT }}>
      {/* Controles Superiores */}
      <div style={toolbarStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setBaseDate((d) => d.subtract({ days: 7 }))}
            style={navBtnStyle}
            title="Semana anterior"
            aria-label="Semana anterior"
          >
            <IconChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={() => setBaseDate(getTodayPlainDate())}
            style={todayBtnStyle}
          >
            <IconCalendar size={15} /> Hoy
          </button>
          <button
            type="button"
            onClick={() => setBaseDate((d) => d.add({ days: 7 }))}
            style={navBtnStyle}
            title="Semana siguiente"
            aria-label="Semana siguiente"
          >
            <IconChevronRight size={16} />
          </button>
          <span style={weekRangeStyle}>
            {formatPlainDateShort(weekDays[0])} — {formatPlainDateShort(weekDays[6])}
          </span>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <div style={{ position: 'relative' }}>
            <span style={searchIconStyle}>
              <IconSearch size={16} />
            </span>
            <input
              type="text"
              placeholder="Patente, OC o Proveedor..."
              value={filtroTexto}
              onChange={(e) => setFiltroTexto(e.target.value)}
              style={searchInputStyle}
            />
          </div>
          <button
            type="button"
            onClick={loadTurnosSemana}
            style={navBtnStyle}
            title="Actualizar"
            aria-label="Actualizar"
          >
            <IconRefresh size={16} />
          </button>
        </div>
      </div>

      {loading && <p style={loadingStyle}>Cargando grilla de turnos...</p>}

      {error && (
        <div style={errorStyle} role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && (
        <div style={gridStyle}>
          {weekDays.map((dayPlain) => {
            const dateStr = dayPlain.toString();
            const turnosDelDia = turnosPorFecha[dateStr] || [];
            const excDia = excepcionesPorFecha[dateStr] || null;
            const hoyFlag = dateStr === hoyISO;

            let excBannerStyle = null;
            let excBannerLabel = '';
            if (excDia) {
              if (excDia.tipo === 'CERRADO') {
                excBannerLabel = 'Cerrado';
                excBannerStyle = {
                  backgroundColor: '#FEF2F2',
                  color: '#991B1B',
                  borderBottom: '1px solid #FECACA'
                };
              } else if (excDia.tipo === 'HORARIO_ESPECIAL') {
                excBannerLabel = `Especial ${excDia.hora_inicio?.slice(0, 5)}–${excDia.hora_fin?.slice(0, 5)} hs`;
                excBannerStyle = {
                  backgroundColor: '#E8F5F6',
                  color: '#056572',
                  borderBottom: '1px solid #C9E7EA'
                };
              } else if (excDia.tipo === 'CUPOS_ESPECIALES') {
                excBannerLabel = `Cupos: ${excDia.cupos_por_hora}/h`;
                excBannerStyle = {
                  backgroundColor: '#D5EEF1',
                  color: '#034B54',
                  borderBottom: '1px solid #B7E0E4'
                };
              }
            }

            return (
              <div
                key={dateStr}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: hoyFlag ? '1.5px solid #0099A8' : '1px solid #E2E9EA',
                  borderRadius: '9px',
                  minHeight: '380px',
                  boxShadow: hoyFlag
                    ? '0 4px 14px rgba(0, 153, 168, 0.14)'
                    : '0 1px 2px rgba(21, 39, 43, 0.04)',
                  overflow: 'hidden'
                }}
              >
                <div
                  style={{
                    backgroundColor: hoyFlag ? '#0099A8' : '#F4FAFB',
                    color: hoyFlag ? '#FFFFFF' : '#056572',
                    padding: '10px',
                    textAlign: 'center',
                    fontWeight: 700,
                    fontSize: '14px',
                    textTransform: 'capitalize',
                    borderBottom: hoyFlag ? '1px solid #056572' : '1px solid #E2E9EA',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                >
                  {hoyFlag && <span style={{ color: '#E8F5F6' }}>●</span>}
                  {formatPlainDateShort(dayPlain)}
                </div>

                {excDia && excBannerStyle && (
                  <div
                    style={{
                      ...excBannerStyle,
                      padding: '6px 8px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      textAlign: 'center'
                    }}
                    title={excDia.motivo || excBannerLabel}
                  >
                    <div>{excBannerLabel}</div>
                    {excDia.motivo && (
                      <div
                        style={{
                          fontWeight: 500,
                          fontSize: '11px',
                          marginTop: '2px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {excDia.motivo}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {turnosDelDia.length === 0 ? (
                    <span style={emptyDayStyle}>Sin turnos</span>
                  ) : (
                    turnosDelDia.map((t) => {
                      const ocNum = t.ordenes_compra?.numero_oc || 'OC N/A';
                      const provNom = t.ordenes_compra?.proveedores?.nombre || 'Proveedor N/A';
                      const hora = t.hora_inicio ? t.hora_inicio.slice(0, 5) : '00:00';
                      const estado = t.estado || 'SOLICITADO';

                      let borderColor = '#0099A8';
                      let bgColor = '#E8F5F6';
                      if (estado === 'CONFIRMADO') {
                        borderColor = '#056572';
                        bgColor = '#E8F5F6';
                      } else if (estado === 'COMPLETADO') {
                        borderColor = '#8FBF4C';
                        bgColor = '#F1F7E8';
                      }

                      return (
                        <button
                          type="button"
                          key={t.id}
                          onClick={() => setSelectedTurno(t)}
                          style={{
                            textAlign: 'left',
                            width: '100%',
                            fontFamily: FONT,
                            backgroundColor: bgColor,
                            border: '1px solid #E2E9EA',
                            borderLeft: `3px solid ${borderColor}`,
                            borderRadius: '8px',
                            padding: '9px',
                            cursor: 'pointer',
                            fontSize: '12px'
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              fontWeight: 700,
                              color: '#15272B'
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontVariantNumeric: 'tabular-nums'
                              }}
                            >
                              <IconClock size={12} /> {hora}
                            </span>
                            <span style={{ color: '#056572', fontFamily: 'monospace', fontSize: '11.5px' }}>
                              {t.patente_vehiculo}
                            </span>
                          </div>
                          <div
                            style={{
                              fontWeight: 600,
                              marginTop: '5px',
                              color: '#15272B',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                            }}
                          >
                            {provNom}
                          </div>
                          <div style={{ color: '#5A6E73', fontSize: '11px', marginTop: '2px' }}>
                            {ocNum}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal nativo <dialog> de Detalle del Turno */}
      <ModalDialog
        isOpen={Boolean(selectedTurno)}
        onClose={() => setSelectedTurno(null)}
        labelledBy={titleId}
        maxWidth="460px"
      >
        {selectedTurno && (
          <div className="dep-dialog-body">
            <div className="dep-dialog-header">
              <div className="dep-dialog-titlewrap">
                <span className="dep-dialog-icon">
                  <IconTruck size={18} />
                </span>
                <h1 id={titleId} className="dep-dialog-title">
                  Detalle del Turno
                </h1>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTurno(null)}
                className="dep-dialog-close"
                aria-label="Cerrar"
              >
                <IconClose size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '16px' }}>
              <DetalleFila
                label="Fecha y Hora"
                valor={`${selectedTurno.fecha_turno} · ${selectedTurno.hora_inicio?.slice(0, 5)} hs`}
              />
              <DetalleFila
                label="Patente Vehículo"
                valor={<span style={patenteStyle}>{selectedTurno.patente_vehiculo}</span>}
              />
              <DetalleFila label="Orden de Compra" valor={selectedTurno.ordenes_compra?.numero_oc || 'N/A'} />
              <DetalleFila
                label="Proveedor"
                valor={selectedTurno.ordenes_compra?.proveedores?.nombre || 'N/A'}
              />
              <DetalleFila
                label="Datos Chofer"
                valor={selectedTurno.datos_chofer || 'Sin registrar'}
              />
              <DetalleFila
                label="Estado"
                valor={<span style={{ fontWeight: 700, color: '#056572' }}>{selectedTurno.estado}</span>}
              />
            </div>

            <div className="dep-dialog-footer">
              {puedeConfirmar && selectedTurno.estado === 'SOLICITADO' && (
                <button
                  type="button"
                  onClick={handleConfirmarDesdeModal}
                  disabled={confirmando}
                  className="dep-btn dep-btn-primary"
                >
                  <IconCheck size={15} />
                  {confirmando ? 'Confirmando...' : 'Confirmar turno'}
                </button>
              )}
              <button type="button" onClick={() => setSelectedTurno(null)} className="dep-btn">
                Cerrar
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}

function DetalleFila({ label, valor }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: '16px',
        padding: '11px 0',
        borderBottom: '1px solid #E2E9EA',
        fontSize: '14px'
      }}
    >
      <span style={{ color: '#5A6E73', fontWeight: 500 }}>{label}</span>
      <span style={{ color: '#15272B', fontWeight: 600, textAlign: 'right' }}>{valor}</span>
    </div>
  );
}

const FONT = 'var(--font)';
const toolbarStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginBottom: '18px',
  backgroundColor: '#FFFFFF',
  padding: '12px 14px',
  borderRadius: '9px',
  border: '1px solid #E2E9EA',
  boxShadow: 'var(--shadow-sm)',
  flexWrap: 'wrap',
  gap: '12px'
};
const navBtnStyle = {
  display: 'grid',
  placeItems: 'center',
  width: '36px',
  height: '36px',
  borderRadius: '8px',
  border: '1px solid #E2E9EA',
  backgroundColor: '#FFFFFF',
  color: '#15272B',
  cursor: 'pointer'
};
const todayBtnStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '8px 14px',
  borderRadius: '8px',
  border: 'none',
  backgroundColor: '#0099A8',
  color: '#FFFFFF',
  cursor: 'pointer',
  fontSize: '14px',
  fontWeight: 700,
  fontFamily: FONT
};
const weekRangeStyle = {
  fontWeight: 700,
  fontSize: '14px',
  marginLeft: '8px',
  color: '#056572',
  textTransform: 'capitalize'
};
const searchIconStyle = {
  position: 'absolute',
  left: '11px',
  top: '50%',
  transform: 'translateY(-50%)',
  color: '#5A6E73',
  display: 'flex',
  pointerEvents: 'none'
};
const searchInputStyle = {
  padding: '9px 12px 9px 34px',
  borderRadius: '8px',
  border: '1px solid #E2E9EA',
  fontSize: '13px',
  width: '230px',
  fontFamily: FONT,
  color: '#15272B',
  backgroundColor: '#FFFFFF',
  outline: 'none',
  boxSizing: 'border-box'
};
const loadingStyle = { color: '#5A6E73', fontSize: '14px' };
const errorStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  padding: '12px 16px',
  backgroundColor: 'var(--danger-tint)',
  color: 'var(--danger)',
  border: '1px solid var(--danger-border)',
  borderRadius: '9px',
  marginBottom: '20px',
  fontSize: '13.5px',
  fontWeight: 500
};
const gridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
  gap: '10px',
  alignItems: 'start'
};
const emptyDayStyle = {
  fontSize: '12px',
  color: '#5A6E73',
  fontStyle: 'italic',
  textAlign: 'center',
  display: 'block',
  marginTop: '14px'
};
const patenteStyle = {
  fontFamily: 'monospace',
  fontSize: '14px',
  fontWeight: 700,
  backgroundColor: '#E8F5F6',
  color: '#056572',
  padding: '3px 8px',
  borderRadius: '6px'
};
