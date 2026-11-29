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
  '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'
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

    if (configDisponibilidad.length > 0) {
      const configDia = configDisponibilidad.find((c) => Number(c.dia_semana) === numDiaSemana);
      if (!configDia || !configDia.activo) {
        setAdvertenciaFecha(
          `Los días ${NOMBRES_DIAS[numDiaSemana]} no están habilitados para recepción de mercadería.`
        );
        setFechaTurno('');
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
    }

    setFechaTurno(selectedDate);

    // Consultar disponibilidad real en tiempo real por franja horaria
    try {
      setLoadingSlots(true);
      const resDisp = await getDisponibilidadHorariaPublica(selectedDate, oc?.id);
      if (resDisp.ok && resDisp.data) {
        const { dia_activo, cupo_diario_completo, slots } = resDisp.data;
        if (!dia_activo) {
          setAdvertenciaFecha(
            `Los días ${NOMBRES_DIAS[numDiaSemana]} no están habilitados para recepción.`
          );
          setFechaTurno('');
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
        }
      }
    } catch {
      // Si falla la consulta de cupos en vivo, la validación del backend igualmente protege al enviar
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
      {loading && (
        <div style={styles.card}>
          <div style={styles.centerState}>
            <div className="dep-spinner" role="status" aria-label="Cargando" />
            <p style={styles.mutedText}>Verificando enlace de agendamiento…</p>
          </div>
        </div>
      )}

      {!loading && error && (
        <div style={styles.card}>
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
        </div>
      )}

      {!loading && !error && confirmado && (
        <div style={styles.card}>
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
              <strong>{oc?.numero_oc}</strong>.
            </p>
          </div>

          <div style={styles.summaryBox}>
            <ResumenItem icon={<IconCalendar size={16} />} label="Fecha" value={fechaTurno} />
            <ResumenItem icon={<IconClock size={16} />} label="Hora estimada" value={`${horaInicio} hs`} />
            <ResumenItem
              icon={<IconTruck size={16} />}
              label="Patente"
              value={patenteVehiculo.toUpperCase()}
            />
            {datosChofer && (
              <ResumenItem icon={<IconUser size={16} />} label="Chofer" value={datosChofer} />
            )}
          </div>

          <p style={{ ...styles.mutedText, fontSize: 13, marginTop: 20 }}>
            El equipo de depósito confirmará la recepción a la brevedad. Podés cerrar esta ventana.
          </p>
        </div>
      )}

      {!loading && !error && !confirmado && (
        <div style={styles.card}>
          <div style={styles.header}>
            <div style={styles.brandRow}>
              <div style={styles.brandMark}>
                <IconTruck size={20} />
              </div>
              <span style={styles.kicker}>Portal de Proveedores</span>
            </div>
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
                  <span style={styles.sku}>{item.productos?.sku}</span> {item.productos?.descripcion}
                  <span style={styles.qty}>
                    {item.cantidad_solicitada} {item.productos?.unidad_medida || 'UNIDADES'}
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
            <div style={styles.grid2}>
              <div style={{ flex: '1 1 200px' }}>
                <label style={styles.label}>Fecha de entrega *</label>
                <input
                  type="date"
                  min={hoyStr}
                  max={oc?.fecha_limite_entrega || undefined}
                  value={fechaTurno}
                  onChange={handleFechaChange}
                  required
                  style={styles.input}
                />
              </div>

              <div style={{ flex: '1 1 200px' }}>
                <label style={styles.label}>
                  Horario estimado * {loadingSlots && <small>(consultando cupos...)</small>}
                </label>
                <select
                  value={horaInicio}
                  onChange={(e) => setHoraInicio(e.target.value)}
                  required
                  style={{ ...styles.input, opacity: fechaTurno && !loadingSlots ? 1 : 0.55 }}
                  disabled={!fechaTurno || loadingSlots || !hayHorariosDisponibles}
                >
                  {slotsDisponibles.map((slot) => (
                    <option key={slot.hora} value={slot.hora} disabled={!slot.habilitado}>
                      {slot.hora} hs{' '}
                      {slot.habilitado
                        ? `(${slot.disponibles} ${slot.disponibles === 1 ? 'cupo' : 'cupos'})`
                        : '— Completo'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={styles.label}>Patente del vehículo / camión *</label>
              <input
                type="text"
                placeholder="Ej: AA123CD o AB123CD"
                value={patenteVehiculo}
                onChange={(e) => setPatenteVehiculo(e.target.value)}
                required
                style={styles.input}
              />
            </div>

            <div style={{ marginBottom: 22 }}>
              <label style={styles.label}>Nombre y DNI del chofer (opcional)</label>
              <input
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
              style={{
                ...styles.button,
                opacity:
                  submitting || !fechaTurno || !horaInicio || !hayHorariosDisponibles ? 0.6 : 1,
                cursor:
                  submitting || !fechaTurno || !horaInicio || !hayHorariosDisponibles
                    ? 'not-allowed'
                    : 'pointer'
              }}
            >
              <IconCalendar size={18} />
              {submitting ? 'Reservando turno…' : 'Confirmar y agendar turno'}
            </button>
          </form>
        </div>
      )}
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
    background: 'var(--bg)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'flex-start',
    padding: '48px 16px',
    fontFamily: "'Inter', system-ui, sans-serif",
    color: 'var(--ink)'
  },
  card: {
    background: 'var(--surface)',
    borderRadius: 7,
    maxWidth: 580,
    width: '100%',
    padding: 32,
    border: '1px solid var(--line)',
    boxShadow: '0 1px 2px rgba(26,29,36,0.04), 0 24px 48px -24px rgba(26,29,36,0.18)'
  },
  header: { borderBottom: '1px solid var(--line)', paddingBottom: 20, marginBottom: 22 },
  brandRow: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 },
  brandMark: {
    width: 40,
    height: 40,
    borderRadius: 7,
    background: 'var(--ink)',
    color: 'var(--bg)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  kicker: {
    fontSize: 11,
    fontWeight: 700,
    color: 'var(--accent)',
    textTransform: 'uppercase',
    letterSpacing: '1px'
  },
  title: { margin: '0 0 6px', fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' },
  mutedText: { margin: 0, color: 'var(--muted)', fontSize: 14, lineHeight: 1.5 },
  infoBanner: {
    display: 'flex',
    gap: 8,
    alignItems: 'flex-start',
    padding: '12px 14px',
    background: 'var(--info-tint)',
    color: 'var(--info)',
    border: '1px solid var(--info-border)',
    borderRadius: 7,
    marginBottom: 18,
    fontSize: 13,
    lineHeight: 1.45
  },
  ocBox: {
    background: 'var(--bg)',
    border: '1px solid var(--line)',
    borderRadius: 8,
    padding: 16,
    marginBottom: 20
  },
  ocHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    marginBottom: 12
  },
  ocNumber: { fontWeight: 700, fontSize: 15, color: 'var(--ink)' },
  ocLimit: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--danger)',
    background: 'var(--danger-tint)',
    padding: '4px 10px',
    borderRadius: 4
  },
  ocSubtitle: {
    margin: '0 0 8px',
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    color: 'var(--muted)'
  },
  ocList: { margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 },
  ocListItem: {
    fontSize: 13,
    color: 'var(--ink-2)',
    lineHeight: 1.5,
    paddingLeft: 12,
    borderLeft: '2px solid var(--accent)'
  },
  sku: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontWeight: 700,
    color: 'var(--ink)',
    fontSize: 12
  },
  qty: { color: 'var(--muted)', fontWeight: 600, marginLeft: 4 },
  warning: {
    display: 'flex',
    gap: 8,
    alignItems: 'flex-start',
    padding: '12px 14px',
    background: 'var(--accent-tint)',
    color: 'var(--accent-strong)',
    borderRadius: 7,
    marginBottom: 18,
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
    borderRadius: 7,
    marginBottom: 18,
    fontSize: 13,
    fontWeight: 600,
    lineHeight: 1.45
  },
  grid2: { display: 'flex', gap: 12, marginBottom: 14, flexWrap: 'wrap' },
  label: { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 6 },
  input: {
    width: '100%',
    padding: '11px 12px',
    borderRadius: 6,
    border: '1px solid var(--line)',
    fontSize: 14,
    boxSizing: 'border-box',
    fontFamily: 'inherit',
    color: 'var(--ink)',
    background: 'var(--surface)',
    outline: 'none'
  },
  button: {
    width: '100%',
    padding: '13px',
    borderRadius: 7,
    border: 'none',
    background: 'var(--accent)',
    color: '#fff',
    fontSize: 15,
    fontWeight: 700,
    fontFamily: 'inherit',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  centerState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: 12,
    padding: '12px 0'
  },
  stateIcon: {
    width: 56,
    height: 56,
    borderRadius: 6,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  stateTitle: { margin: 0, fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--ink)' },
  summaryBox: {
    background: 'var(--bg)',
    padding: 16,
    borderRadius: 8,
    border: '1px solid var(--line)',
    display: 'grid',
    gap: 10,
    marginTop: 20
  },
  resumenItem: { display: 'flex', alignItems: 'center', gap: 10, fontSize: 14 },
  resumenIcon: { color: 'var(--accent)', display: 'flex' },
  resumenLabel: { color: 'var(--muted)', fontWeight: 600, minWidth: 96 },
  resumenValue: { color: 'var(--ink)', fontWeight: 700 }
};
