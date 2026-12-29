// frontend/src/pages/AgendarTurno.jsx
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  validarTokenProveedor,
  agendarTurnoProveedor,
  getConfiguracionDisponibilidadPublica,
  getDisponibilidadHorariaPublica
} from '../services/api';
import {
  getTodayISO,
  getDayOfWeekFromISO,
  compareISODates,
  generateHourlySlots
} from '../utils/dates';
import { formatNumberAR } from '../utils/format';
import {
  IconTruck,
  IconPackage,
  IconClock,
  IconCalendar,
  IconAlert,
  IconCheck,
  IconUser,
  IconInfo
} from '../components/Icon';

const NOMBRES_DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const DEFAULT_SLOTS = [
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00'
].map((hora) => ({ hora, disponibles: 1, cupos_totales: 1, habilitado: true }));

export default function AgendarTurno() {
  const { token } = useParams();
  const [searchParams] = useSearchParams();
  const ocId = searchParams.get('oc') || searchParams.get('oc_id');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [proveedor, setProveedor] = useState(null);
  const [oc, setOc] = useState(null);

  const [configDisponibilidad, setConfigDisponibilidad] = useState([]);
  const [slotsDisponibles, setSlotsDisponibles] = useState(DEFAULT_SLOTS);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const [fechaTurno, setFechaTurno] = useState('');
  const [horaInicio, setHoraInicio] = useState('08:00');
  const [patenteVehiculo, setPatenteVehiculo] = useState('');
  const [datosChofer, setDatosChofer] = useState('');
  const [advertenciaFecha, setAdvertenciaFecha] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [confirmado, setConfirmado] = useState(false);

  useEffect(() => {
    let active = true;

    async function inicializar() {
      if (!token) {
        setError('El enlace de agendamiento es incompleto o inválido.');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);

        const resVal = await validarTokenProveedor(token, ocId);
        if (!active) return;

        if (resVal.ok) {
          setProveedor(resVal.proveedor);
          setOc(resVal.oc);
          if (resVal.oc?.turno_actual) {
            setPatenteVehiculo(resVal.oc.turno_actual.patente_vehiculo || '');
            setDatosChofer(resVal.oc.turno_actual.datos_chofer || '');
          }
        } else {
          setError(resVal.error || 'No se pudo validar el acceso.');
          return;
        }

        try {
          const resConfig = await getConfiguracionDisponibilidadPublica();
          if (active && resConfig.ok && Array.isArray(resConfig.data)) {
            setConfigDisponibilidad(resConfig.data);
          }
        } catch {
          // Usar horarios por defecto si no se puede leer la configuración pública
        }
      } catch (err) {
        if (active) {
          setError(err.response?.data?.error || 'El enlace ha expirado o no es válido.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    inicializar();
    return () => {
      active = false;
    };
  }, [token, ocId]);

  const hoyStr = getTodayISO();

  const handleFechaChange = async (e) => {
    const selectedDate = e.target.value;
    setAdvertenciaFecha(null);
    setFormError(null);

    if (!selectedDate) {
      setFechaTurno('');
      return;
    }

    if (compareISODates(selectedDate, hoyStr) < 0) {
      setAdvertenciaFecha('No se pueden agendar turnos en fechas pasadas.');
      setFechaTurno('');
      return;
    }

    if (oc?.fecha_limite_entrega && compareISODates(selectedDate, oc.fecha_limite_entrega) > 0) {
      setAdvertenciaFecha(
        `La fecha seleccionada supera la Fecha Límite de Entrega (${oc.fecha_limite_entrega}).`
      );
      setFechaTurno('');
      return;
    }

    const numDiaSemana = getDayOfWeekFromISO(selectedDate);
    if (numDiaSemana === null) {
      setAdvertenciaFecha('La fecha seleccionada no es válida.');
      setFechaTurno('');
      return;
    }

    setFechaTurno(selectedDate);
    setHoraInicio('');
    setSlotsDisponibles([]);

    // Consultar siempre la disponibilidad real en el servidor (aplica excepciones por fecha y cupos en vivo)
    try {
      setLoadingSlots(true);
      const resDisp = await getDisponibilidadHorariaPublica(selectedDate, oc?.id);
      if (resDisp.ok && resDisp.data) {
        const { dia_activo, cupo_diario_completo, slots } = resDisp.data;
        if (!dia_activo) {
          setAdvertenciaFecha('La fecha seleccionada no está disponible para recepciones.');
          setFechaTurno('');
          setSlotsDisponibles([]);
          setHoraInicio('');
          return;
        }
        if (cupo_diario_completo) {
          setAdvertenciaFecha(
            `El día ${selectedDate} alcanzó su capacidad máxima diaria. Elegí otra fecha.`
          );
          setSlotsDisponibles(slots || []);
          setHoraInicio('');
          return;
        }
        if (Array.isArray(slots) && slots.length > 0) {
          setSlotsDisponibles(slots);
          const primerLibre = slots.find((s) => s.habilitado);
          if (primerLibre) {
            setHoraInicio(primerLibre.hora);
          } else {
            setHoraInicio('');
            setAdvertenciaFecha(
              `Todos los horarios del día ${selectedDate} están completos. Por favor elegí otra fecha.`
            );
          }
        } else {
          setAdvertenciaFecha('La fecha seleccionada no tiene horarios disponibles.');
          setFechaTurno('');
          setSlotsDisponibles([]);
          setHoraInicio('');
        }
      }
    } catch {
      // Fallback solo si falla la red: usar la regla semanal (el backend igualmente valida al enviar)
      if (configDisponibilidad.length > 0) {
        const configDia = configDisponibilidad.find((c) => Number(c.dia_semana) === numDiaSemana);
        if (!configDia || !configDia.activo) {
          setAdvertenciaFecha(
            `Los días ${NOMBRES_DIAS[numDiaSemana]} no están habilitados para recepción.`
          );
          setFechaTurno('');
          setSlotsDisponibles([]);
          return;
        }
        const horasFallback = generateHourlySlots(configDia.hora_inicio, configDia.hora_fin).map(
          (hora) => ({
            hora,
            disponibles: configDia.cupos_por_hora || 1,
            cupos_totales: configDia.cupos_por_hora || 1,
            habilitado: true
          })
        );
        setSlotsDisponibles(horasFallback);
        if (horasFallback[0]) setHoraInicio(horasFallback[0].hora);
      } else {
        setSlotsDisponibles(DEFAULT_SLOTS);
        setHoraInicio(DEFAULT_SLOTS[0].hora);
      }
    } finally {
      setLoadingSlots(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setAdvertenciaFecha(null);
    setFormError(null);

    if (!fechaTurno || !horaInicio || !patenteVehiculo.trim()) {
      setFormError('Por favor, completá todos los campos requeridos (*).');
      return;
    }

    try {
      setSubmitting(true);
      const payload = {
        orden_compra_id: oc.id,
        token_acceso: token,
        fecha_turno: fechaTurno,
        hora_inicio: horaInicio,
        patente_vehiculo: patenteVehiculo.toUpperCase().trim(),
        datos_chofer: datosChofer.trim() || null
      };

      const res = await agendarTurnoProveedor(payload);
      if (res.ok) {
        setConfirmado(true);
      } else {
        setFormError(res.error || 'Ocurrió un error al agendar el turno.');
      }
    } catch (err) {
      setFormError(err.response?.data?.error || 'Error de conexión con el servidor.');
    } finally {
      setSubmitting(false);
    }
  };

  const hayHorariosDisponibles = slotsDisponibles.some((s) => s.habilitado);

  return (
    <div style={styles.page}>
      <div style={styles.card}>
        {/* Cabecera corporativa OCASA en la tarjeta central */}
        <div style={styles.brandHeader}>
          <div style={styles.logoWrap}>
            <img
              src="/ocasa-logo.svg"
              alt="OCASA"
              style={{ height: '28px', width: 'auto', objectFit: 'contain', display: 'block' }}
            />
          </div>
          <span style={styles.kicker}>Portal del Proveedor</span>
        </div>

        {loading && (
          <div style={styles.centerState}>
            <div className="dep-spinner" role="status" aria-label="Cargando" />
            <p style={styles.mutedText}>Verificando enlace de agendamiento…</p>
          </div>
        )}

        {!loading && error && (
          <div style={styles.centerState}>
            <div
              style={{
                ...styles.stateIcon,
                background: 'var(--danger-tint)',
                color: 'var(--danger)'
              }}
            >
              <IconAlert size={26} />
            </div>
            <h2 style={styles.stateTitle}>Acceso inválido</h2>
            <p style={styles.mutedText}>{error}</p>
          </div>
        )}

        {!loading && !error && confirmado && (
          <>
            <div style={styles.centerState}>
              <div
                style={{
                  ...styles.stateIcon,
                  background: 'var(--success-tint)',
                  color: 'var(--success)'
                }}
              >
                <IconCheck size={28} />
              </div>
              <h2 style={styles.stateTitle}>Turno solicitado con éxito</h2>
              <p style={styles.mutedText}>
                Registramos tu solicitud de entrega para la Orden de Compra{' '}
                <strong style={{ color: 'var(--calypso-d)' }}>{oc?.numero_oc}</strong>.
              </p>
            </div>

            <div style={styles.summaryBox}>
              <ResumenItem icon={<IconCalendar size={16} />} label="Fecha" value={fechaTurno} />
              <ResumenItem icon={<IconClock size={16} />} label="Franja horaria" value={`${horaInicio} hs`} />
              <ResumenItem
                icon={<IconTruck size={16} />}
                label="Patente"
                value={patenteVehiculo.toUpperCase()}
              />
              {datosChofer && (
                <ResumenItem icon={<IconUser size={16} />} label="Chofer" value={datosChofer} />
              )}
            </div>

            <p style={{ ...styles.mutedText, fontSize: 13, marginTop: 20, textAlign: 'center' }}>
              El equipo de depósito confirmará la recepción a la brevedad. Podés cerrar esta ventana.
            </p>
          </>
        )}

        {!loading && !error && !confirmado && (
          <>
            <div style={styles.header}>
              <h1 style={styles.title}>Agendar turno de entrega</h1>
              <p style={styles.mutedText}>
                Proveedor: <strong style={{ color: 'var(--ink)' }}>{proveedor?.nombre}</strong>
              </p>
            </div>

            {oc?.turno_actual && (
              <div style={styles.infoBanner}>
                <IconInfo size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  Ya existe un turno registrado para el{' '}
                  <strong>
                    {oc.turno_actual.fecha_turno} a las {oc.turno_actual.hora_inicio?.slice(0, 5)} hs
                  </strong>{' '}
                  ({oc.turno_actual.estado}). Si enviás el formulario, se reprogramará ese turno.
                </span>
              </div>
            )}

            {/* Resumen de la Orden de Compra */}
            <div style={styles.ocBox}>
              <div style={styles.ocHead}>
                <span style={styles.ocNumber}>
                  <IconPackage size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  OC {oc?.numero_oc}
                </span>
                <span style={styles.ocLimit}>
                  <IconClock size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  Entrega límite: {oc?.fecha_limite_entrega || 'No especificada'}
                </span>
              </div>

              <p style={styles.ocSubtitle}>Detalle de insumos solicitados</p>
              <ul style={styles.ocList}>
                {oc?.orden_compra_items?.map((item) => (
                  <li key={item.id} style={styles.ocListItem}>
                    <span style={styles.sku}>{item.productos?.sku}</span>{' '}
                    {item.productos?.descripcion}
                    <span style={styles.qty}>
                      {formatNumberAR(item.cantidad_solicitada)}{' '}
                      {item.productos?.unidad_medida || 'UNIDADES'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {advertenciaFecha && (
              <div style={styles.warning} role="alert">
                <IconAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{advertenciaFecha}</span>
              </div>
            )}

            {formError && (
              <div style={styles.errorBanner} role="alert">
                <IconAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit}>
              <div style={{ marginBottom: 16 }}>
                <label htmlFor="portal-fecha" style={styles.label}>
                  Fecha de entrega *
                </label>
                <input
                  id="portal-fecha"
                  type="date"
                  min={hoyStr}
                  max={oc?.fecha_limite_entrega || undefined}
                  value={fechaTurno}
                  onChange={handleFechaChange}
                  required
                  style={styles.input}
                />
              </div>

              <div style={{ marginBottom: 18 }}>
                <label style={styles.label}>
                  Franja horaria *{' '}
                  {loadingSlots && (
                    <small style={{ color: 'var(--calypso-d)', fontWeight: 600 }}>
                      (consultando cupos…)
                    </small>
                  )}
                </label>

                {!fechaTurno ? (
                  <div style={styles.slotPlaceholder}>
                    Seleccioná primero una fecha de entrega para ver las franjas horarias disponibles.
                  </div>
                ) : (
                  <div style={styles.slotsGrid} role="radiogroup" aria-label="Franja horaria">
                    {slotsDisponibles.map((slot) => {
                      const isSelected = horaInicio === slot.hora && slot.habilitado;
                      const isDisabled = loadingSlots || !slot.habilitado;
                      return (
                        <button
                          key={slot.hora}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          disabled={isDisabled}
                          onClick={() => setHoraInicio(slot.hora)}
                          style={{
                            ...styles.slotBtn,
                            ...(isSelected ? styles.slotBtnSelected : {}),
                            ...(isDisabled && !isSelected ? styles.slotBtnDisabled : {})
                          }}
                        >
                          <span style={{ fontWeight: 700, fontSize: 14 }}>{slot.hora} hs</span>
                          <span
                            style={{
                              fontSize: isSelected ? 14 : 11.5,
                              fontWeight: isSelected ? 700 : 500,
                              color: isSelected
                                ? '#FFFFFF'
                                : slot.habilitado
                                  ? 'var(--soft)'
                                  : '#5A6E73'
                            }}
                          >
                            {slot.habilitado
                              ? `${formatNumberAR(slot.disponibles)} ${slot.disponibles === 1 ? 'cupo' : 'cupos'}`
                              : 'Completo'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div style={{ marginBottom: 14 }}>
                <label htmlFor="portal-patente" style={styles.label}>
                  Patente del vehículo / camión *
                </label>
                <input
                  id="portal-patente"
                  type="text"
                  placeholder="Ej: AA123CD o AB123CD"
                  value={patenteVehiculo}
                  onChange={(e) => setPatenteVehiculo(e.target.value)}
                  required
                  style={styles.input}
                />
              </div>

              <div style={{ marginBottom: 22 }}>
                <label htmlFor="portal-chofer" style={styles.label}>
                  Nombre y DNI del chofer (opcional)
                </label>
                <input
                  id="portal-chofer"
                  type="text"
                  placeholder="Ej: Juan Pérez - DNI 35.123.456"
                  value={datosChofer}
                  onChange={(e) => setDatosChofer(e.target.value)}
                  style={styles.input}
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !fechaTurno || !horaInicio || !hayHorariosDisponibles}
                className="dep-btn dep-btn-primary"
                style={{ width: '100%', padding: '12px 16px', fontSize: 14.5 }}
              >
                <IconCalendar size={17} />
                {submitting ? 'Reservando turno…' : 'Confirmar y agendar turno'}
              </button>
            </form>
          </>
        )}

        <div style={styles.cardFooter}>
          <div style={styles.logoWrap}>
            <img
              src="/ocasa-logo.svg"
              alt="OCASA"
              style={{ height: '28px', width: 'auto', objectFit: 'contain', display: 'block' }}
            />
          </div>
          <span>SuminiApp · Control de Depósito</span>
        </div>
      </div>
    </div>
  );
}

function ResumenItem({ icon, label, value }) {
  return (
    <div style={styles.resumenItem}>
      <span style={styles.resumenIcon}>{icon}</span>
      <span style={styles.resumenLabel}>{label}</span>
      <span style={styles.resumenValue}>{value}</span>
    </div>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    background: 'var(--calypso-t2)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'flex-start',
    padding: '36px 16px',
    fontFamily: 'var(--font)',
    color: 'var(--ink)'
  },
  card: {
    background: '#FFFFFF',
    borderRadius: 9,
    maxWidth: 600,
    width: '100%',
    padding: '28px 28px 20px',
    border: '1px solid var(--line)',
    boxShadow: 'var(--shadow-sm)'
  },
  brandHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
    paddingBottom: 8,
    marginBottom: 20,
    borderBottom: '1px solid var(--line)'
  },
  logoWrap: {
    display: 'inline-flex',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 28,
    flexShrink: 0
  },
  kicker: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '3px 10px',
    borderRadius: 12,
    background: 'var(--calypso-t)',
    color: 'var(--calypso-d)',
    border: '1px solid var(--accent-border)',
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.05em'
  },
  header: { marginBottom: 18 },
  title: {
    margin: '0 0 6px',
    fontSize: 22,
    fontWeight: 700,
    letterSpacing: '-0.02em',
    color: 'var(--calypso-d)'
  },
  mutedText: { margin: 0, color: 'var(--soft)', fontSize: 14, lineHeight: 1.5 },
  infoBanner: {
    display: 'flex',
    gap: 8,
    alignItems: 'flex-start',
    padding: '12px 14px',
    background: 'var(--calypso-t)',
    color: 'var(--calypso-d)',
    border: '1px solid var(--accent-border)',
    borderRadius: 8,
    marginBottom: 18,
    fontSize: 13,
    lineHeight: 1.45
  },
  ocBox: {
    background: 'var(--calypso-t2)',
    border: '1px solid var(--line)',
    borderRadius: 9,
    padding: 16,
    marginBottom: 18
  },
  ocHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    marginBottom: 12
  },
  ocNumber: { fontWeight: 700, fontSize: 15, color: 'var(--calypso-d)' },
  ocLimit: {
    fontSize: 11.5,
    fontWeight: 700,
    color: 'var(--calypso-d)',
    background: 'var(--calypso-t)',
    border: '1px solid var(--accent-border)',
    padding: '3px 10px',
    borderRadius: 12
  },
  ocSubtitle: {
    margin: '0 0 8px',
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    color: 'var(--soft)'
  },
  ocList: { margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 },
  ocListItem: {
    fontSize: 13,
    color: 'var(--ink)',
    lineHeight: 1.5,
    paddingLeft: 10,
    borderLeft: '2.5px solid var(--calypso)'
  },
  sku: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontWeight: 700,
    color: 'var(--calypso-d)',
    fontSize: 12
  },
  qty: { color: 'var(--soft)', fontWeight: 600, marginLeft: 6 },
  warning: {
    display: 'flex',
    gap: 8,
    alignItems: 'flex-start',
    padding: '12px 14px',
    background: '#FFF5E6',
    color: '#8A5200',
    border: '1px solid #FFE0B2',
    borderRadius: 8,
    marginBottom: 16,
    fontSize: 13,
    fontWeight: 600,
    lineHeight: 1.45
  },
  errorBanner: {
    display: 'flex',
    gap: 8,
    alignItems: 'flex-start',
    padding: '12px 14px',
    background: 'var(--danger-tint)',
    color: 'var(--danger)',
    border: '1px solid var(--danger-border)',
    borderRadius: 8,
    marginBottom: 16,
    fontSize: 13,
    fontWeight: 600,
    lineHeight: 1.45
  },
  label: {
    display: 'block',
    fontSize: 12.5,
    fontWeight: 600,
    color: 'var(--ink)',
    marginBottom: 6
  },
  input: {
    width: '100%',
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid var(--line)',
    fontSize: 14,
    boxSizing: 'border-box',
    fontFamily: 'var(--font)',
    color: 'var(--ink)',
    background: '#FFFFFF',
    outline: 'none'
  },
  slotPlaceholder: {
    padding: '12px 14px',
    borderRadius: 8,
    border: '1px dashed var(--line)',
    background: 'var(--calypso-t2)',
    color: 'var(--soft)',
    fontSize: 13
  },
  slotsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))',
    gap: 8
  },
  slotBtn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    padding: '9px 8px',
    borderRadius: 8,
    border: '1px solid var(--line)',
    background: '#FFFFFF',
    color: 'var(--ink)',
    cursor: 'pointer',
    fontFamily: 'var(--font)',
    transition: 'background 0.15s, border-color 0.15s, color 0.15s'
  },
  slotBtnSelected: {
    background: '#0099A8',
    borderColor: '#0099A8',
    color: '#FFFFFF'
  },
  slotBtnDisabled: {
    background: 'var(--gray)',
    borderColor: 'var(--line)',
    color: 'var(--soft)',
    cursor: 'not-allowed',
    opacity: 0.7
  },
  centerState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: 12,
    padding: '16px 0'
  },
  stateIcon: {
    width: 54,
    height: 54,
    borderRadius: 9,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  stateTitle: {
    margin: 0,
    fontSize: 20,
    fontWeight: 700,
    letterSpacing: '-0.02em',
    color: 'var(--calypso-d)'
  },
  summaryBox: {
    background: 'var(--calypso-t2)',
    padding: 16,
    borderRadius: 9,
    border: '1px solid var(--line)',
    display: 'grid',
    gap: 10,
    marginTop: 18
  },
  resumenItem: { display: 'flex', alignItems: 'center', gap: 10, fontSize: 14 },
  resumenIcon: { color: 'var(--calypso)', display: 'flex' },
  resumenLabel: { color: 'var(--soft)', fontWeight: 600, minWidth: 105 },
  resumenValue: { color: 'var(--ink)', fontWeight: 700 },
  cardFooter: {
    marginTop: 24,
    paddingTop: 14,
    borderTop: '1px solid var(--line)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    fontSize: 12,
    color: 'var(--soft)'
  }
};
