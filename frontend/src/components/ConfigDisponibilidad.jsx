// frontend/src/components/ConfigDisponibilidad.jsx
import { useState, useEffect } from 'react';
import { getConfiguracionDisponibilidad, updateConfiguracionDisponibilidad } from '../services/api';
import { useToast } from './toastContext';
import { CalendarioExcepciones } from './CalendarioExcepciones';
import { IconClock, IconSave, IconAlert } from './Icon';

const DIAS_SEMANA_MAP = [
  { id: 1, nombre: 'Lunes' },
  { id: 2, nombre: 'Martes' },
  { id: 3, nombre: 'Miércoles' },
  { id: 4, nombre: 'Jueves' },
  { id: 5, nombre: 'Viernes' },
  { id: 6, nombre: 'Sábado' },
  { id: 0, nombre: 'Domingo' }
];

export function ConfigDisponibilidad() {
  const { notify } = useToast();
  const [disponibilidad, setDisponibilidad] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;

    async function cargar() {
      try {
        const res = await getConfiguracionDisponibilidad();
        if (!active) return;

        if (res.ok) {
          const dataMap = {};
          if (Array.isArray(res.data)) {
            res.data.forEach((item) => {
              dataMap[item.dia_semana] = item;
            });
          }

          const fullConfig = DIAS_SEMANA_MAP.map((dia) => {
            const exist = dataMap[dia.id];
            return {
              dia_semana: dia.id,
              nombre_dia: dia.nombre,
              hora_inicio: exist?.hora_inicio ? exist.hora_inicio.slice(0, 5) : '08:00',
              hora_fin: exist?.hora_fin ? exist.hora_fin.slice(0, 5) : '16:00',
              cupos_por_hora: exist?.cupos_por_hora ?? 2,
              activo: exist?.activo ?? (dia.id >= 1 && dia.id <= 5)
            };
          });

          setDisponibilidad(fullConfig);
        } else {
          setError('Error al cargar la configuración de disponibilidad.');
        }
      } catch {
        if (active) setError('No se pudo conectar con el servidor.');
      } finally {
        if (active) setLoading(false);
      }
    }

    cargar();
    return () => {
      active = false;
    };
  }, []);

  const handleChange = (diaId, field, value) => {
    setDisponibilidad((prev) =>
      prev.map((d) => (d.dia_semana === diaId ? { ...d, [field]: value } : d))
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    for (const item of disponibilidad) {
      if (item.activo && item.hora_inicio >= item.hora_fin) {
        setError(`En ${item.nombre_dia}, la hora de inicio debe ser menor a la hora de fin.`);
        return;
      }
    }

    try {
      setSubmitting(true);
      const res = await updateConfiguracionDisponibilidad(disponibilidad);
      if (res.ok) {
        notify('Configuración de disponibilidad guardada con éxito.', { type: 'success' });
      } else {
        setError(res.error || 'Ocurrió un error al guardar.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al conectar con el servidor.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ fontFamily: FONT, maxWidth: '1040px', margin: '0 auto' }}>
      <div style={{ marginBottom: '20px' }}>
        <h3 style={headingStyle}>
          <IconClock size={20} /> Días y Horarios de Atención
        </h3>
        <p style={subheadingStyle}>
          Definí los días hábiles, los rangos horarios de recepción y la capacidad de descarga por hora.
        </p>
      </div>

      {loading && <p style={loadingStyle}>Cargando configuración...</p>}

      {error && (
        <div style={alertErrorStyle} role="alert">
          <IconAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {!loading && (
        <form onSubmit={handleSubmit}>
          <div style={cardStyle}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={thStyle}>Habilitado</th>
                  <th style={thStyle}>Día de la Semana</th>
                  <th style={thStyle}>Hora Inicio</th>
                  <th style={thStyle}>Hora Fin</th>
                  <th style={{ ...thStyle, textAlign: 'center' }}>Cupos por Hora</th>
                </tr>
              </thead>
              <tbody>
                {disponibilidad.map((row) => (
                  <tr
                    key={row.dia_semana}
                    style={{
                      borderBottom: '1px solid var(--line)',
                      backgroundColor: row.activo ? 'var(--bg-surface)' : 'var(--gray)'
                    }}
                  >
                    <td style={tdStyle}>
                      <input
                        type="checkbox"
                        checked={row.activo}
                        onChange={(e) => handleChange(row.dia_semana, 'activo', e.target.checked)}
                        style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: 'var(--calypso)' }}
                      />
                    </td>
                    <td style={{ ...tdStyle, fontWeight: 700, color: row.activo ? 'var(--ink)' : 'var(--soft)' }}>
                      {row.nombre_dia}
                    </td>
                    <td style={tdStyle}>
                      <input
                        type="time"
                        value={row.hora_inicio}
                        disabled={!row.activo}
                        onChange={(e) => handleChange(row.dia_semana, 'hora_inicio', e.target.value)}
                        style={inputStyle}
                        required={row.activo}
                      />
                    </td>
                    <td style={tdStyle}>
                      <input
                        type="time"
                        value={row.hora_fin}
                        disabled={!row.activo}
                        onChange={(e) => handleChange(row.dia_semana, 'hora_fin', e.target.value)}
                        style={inputStyle}
                        required={row.activo}
                      />
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      <input
                        type="number"
                        min="1"
                        max="50"
                        value={row.cupos_por_hora}
                        disabled={!row.activo}
                        onChange={(e) =>
                          handleChange(row.dia_semana, 'cupos_por_hora', Number(e.target.value))
                        }
                        style={{ ...inputStyle, width: '72px', textAlign: 'center' }}
                        required={row.activo}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              disabled={submitting}
              style={{ ...submitBtnStyle, opacity: submitting ? 0.6 : 1 }}
            >
              <IconSave size={16} />
              {submitting ? 'Guardando...' : 'Guardar Configuración'}
            </button>
          </div>
        </form>
      )}

      {!loading && <CalendarioExcepciones disponibilidadSemanal={disponibilidad} />}
    </div>
  );
}

const FONT = 'var(--font)';
const headingStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '9px',
  margin: 0,
  color: 'var(--calypso-d)',
  fontSize: '18px',
  fontWeight: 700,
  letterSpacing: '-0.01em'
};
const subheadingStyle = { margin: '6px 0 0', color: 'var(--soft)', fontSize: '13.5px' };
const loadingStyle = { color: 'var(--soft)', fontSize: '14px' };
const alertErrorStyle = {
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
const cardStyle = {
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--line)',
  borderRadius: '9px',
  overflowX: 'auto',
  boxShadow: 'var(--shadow-sm)'
};
const thStyle = {
  padding: '12px 16px',
  backgroundColor: 'var(--thead-bg)',
  color: 'var(--thead-ink)',
  fontSize: '14px',
  fontWeight: 700,
  borderBottom: '1px solid var(--thead-border)'
};
const tdStyle = { padding: '13px 16px', fontSize: '14px', color: 'var(--ink)' };
const inputStyle = {
  padding: '8px 10px',
  borderRadius: '8px',
  border: '1px solid var(--line)',
  fontSize: '14px',
  fontFamily: FONT,
  color: 'var(--ink)',
  backgroundColor: 'var(--bg-surface)',
  outline: 'none'
};
const submitBtnStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '7px',
  backgroundColor: 'var(--btn-primary-bg)',
  color: 'var(--btn-primary-ink)',
  border: 'none',
  padding: '10px 18px',
  borderRadius: '8px',
  fontSize: '14px',
  fontWeight: 700,
  cursor: 'pointer',
  fontFamily: FONT
};
