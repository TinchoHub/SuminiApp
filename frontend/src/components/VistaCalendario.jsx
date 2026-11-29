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
            const hoyFlag = dateStr === hoyISO;

            return (
              <div
                key={dateStr}
                style={{
                  backgroundColor: '#fffdf9',
                  border: hoyFlag ? '1.5px solid #c2660a' : '1px solid #e6ded0',
                  borderRadius: '12px',
                  minHeight: '380px',
                  boxShadow: hoyFlag
                    ? '0 4px 16px rgba(217,119,6,0.12)'
                    : '0 1px 2px rgba(16,18,22,0.05)',
                  overflow: 'hidden'
                }}
              >
                <div
                  style={{
                    backgroundColor: hoyFlag ? '#211c17' : '#f5f0e6',
                    color: hoyFlag ? '#fffdf9' : '#4a4038',
                    padding: '10px',
                    textAlign: 'center',
                    fontWeight: 700,
                    fontSize: '12.5px',
                    textTransform: 'capitalize',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                >
                  {hoyFlag && <span style={{ color: '#c2660a' }}>●</span>}
                  {formatPlainDateShort(dayPlain)}
                </div>

                <div style={{ padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {turnosDelDia.length === 0 ? (
                    <span style={emptyDayStyle}>Sin turnos</span>
                  ) : (
                    turnosDelDia.map((t) => {
                      const ocNum = t.ordenes_compra?.numero_oc || 'OC N/A';
                      const provNom = t.ordenes_compra?.proveedores?.nombre || 'Proveedor N/A';
                      const hora = t.hora_inicio ? t.hora_inicio.slice(0, 5) : '00:00';
                      const estado = t.estado || 'SOLICITADO';

                      let borderColor = '#c2660a';
                      let bgColor = '#f6e6d0';
                      if (estado === 'CONFIRMADO') {
                        borderColor = '#3f6b1f';
                        bgColor = '#e9ecdd';
                      } else if (estado === 'COMPLETADO') {
                        borderColor = '#2d5016';
                        bgColor = '#e9ecdd';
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
                            border: `1px solid ${borderColor}22`,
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
                              color: '#211c17'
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
                            <span style={{ color: '#9a4508', fontFamily: 'monospace', fontSize: '11.5px' }}>
                              {t.patente_vehiculo}
                            </span>
                          </div>
                          <div
                            style={{
                              fontWeight: 600,
                              marginTop: '5px',
                              color: '#4a4038',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                            }}
                          >
                            {provNom}
                          </div>
                          <div style={{ color: '#8c8172', fontSize: '11px', marginTop: '2px' }}>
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
                valor={<span style={{ fontWeight: 700, color: '#9a4508' }}>{selectedTurno.estado}</span>}
              />
            </div>

            <div className="dep-dialog-footer">
              {puedeConfirmar && selectedTurno.estado === 'SOLICITADO' && (
                <button
                  type="button"
                  onClick={handleConfirmarDesdeModal}
                  disabled={confirmando}
                  className="dep-btn dep-btn-accent"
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
        borderBottom: '1px solid #f1ebe0',
        fontSize: '14px'
      }}
    >
      <span style={{ color: '#8c8172', fontWeight: 500 }}>{label}</span>
      <span style={{ color: '#211c17', fontWeight: 600, textAlign: 'right' }}>{valor}</span>
    </div>
  );
}

const FONT = "'Inter', system-ui, sans-serif";
const toolbarStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginBottom: '18px',
  backgroundColor: '#fffdf9',
  padding: '12px 14px',
  borderRadius: '12px',
  border: '1px solid #e6ded0',
  boxShadow: '0 1px 2px rgba(16,18,22,0.05)',
  flexWrap: 'wrap',
  gap: '12px'
};
const navBtnStyle = {
  display: 'grid',
  placeItems: 'center',
  width: '36px',
  height: '36px',
  borderRadius: '9px',
  border: '1px solid #e6ded0',
  backgroundColor: '#fffdf9',
  color: '#4a4038',
  cursor: 'pointer'
};
const todayBtnStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '8px 14px',
  borderRadius: '9px',
  border: 'none',
  backgroundColor: '#211c17',
  color: '#fffdf9',
  cursor: 'pointer',
  fontSize: '13px',
  fontWeight: 600,
  fontFamily: FONT
};
const weekRangeStyle = {
  fontWeight: 700,
  fontSize: '14px',
  marginLeft: '8px',
  color: '#211c17',
  textTransform: 'capitalize'
};
const searchIconStyle = {
  position: 'absolute',
  left: '11px',
  top: '50%',
  transform: 'translateY(-50%)',
  color: '#a89d8a',
  display: 'flex',
  pointerEvents: 'none'
};
const searchInputStyle = {
  padding: '9px 12px 9px 34px',
  borderRadius: '9px',
  border: '1px solid #e6ded0',
  fontSize: '13px',
  width: '230px',
  fontFamily: FONT,
  color: '#211c17',
  outline: 'none',
  boxSizing: 'border-box'
};
const loadingStyle = { color: '#8c8172', fontSize: '14px' };
const errorStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  padding: '12px 16px',
  backgroundColor: '#f3e0da',
  color: '#9c2b1f',
  border: '1px solid #e6c4b8',
  borderRadius: '10px',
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
  color: '#b6a996',
  fontStyle: 'italic',
  textAlign: 'center',
  display: 'block',
  marginTop: '14px'
};
const patenteStyle = {
  fontFamily: 'monospace',
  fontSize: '15px',
  fontWeight: 700,
  backgroundColor: '#f1ebe0',
  color: '#211c17',
  padding: '3px 8px',
  borderRadius: '6px'
};
