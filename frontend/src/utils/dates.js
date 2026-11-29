/**
 * Utilidades de fechas y horarios sin corrimiento de zona horaria usando Temporal.PlainDate / PlainTime.
 * El polyfill condicional de Temporal se carga en main.jsx cuando el navegador no lo soporta nativamente.
 */

export function getTodayPlainDate() {
  return globalThis.Temporal.Now.plainDateISO();
}

export function getTodayISO() {
  return getTodayPlainDate().toString();
}

export function parsePlainDate(isoString) {
  if (!isoString) return null;
  try {
    return globalThis.Temporal.PlainDate.from(String(isoString).slice(0, 10));
  } catch {
    return null;
  }
}

/**
 * Devuelve el día de la semana estilo JS/DB (0 = Domingo, 1 = Lunes, ..., 6 = Sábado)
 * a partir de Temporal.PlainDate (donde dayOfWeek es 1 = Lunes ... 7 = Domingo).
 */
export function getDayOfWeekFromISO(isoString) {
  const pd = parsePlainDate(isoString);
  if (!pd) return null;
  return pd.dayOfWeek % 7;
}

export function compareISODates(isoA, isoB) {
  const a = parsePlainDate(isoA);
  const b = parsePlainDate(isoB);
  if (!a || !b) return 0;
  return globalThis.Temporal.PlainDate.compare(a, b);
}

/**
 * Genera los 7 Temporal.PlainDate (Lunes a Domingo) de la semana que contiene basePlainDate.
 */
export function getWeekPlainDates(basePlainDate) {
  const daysFromMonday = basePlainDate.dayOfWeek - 1;
  const monday = basePlainDate.subtract({ days: daysFromMonday });
  return Array.from({ length: 7 }, (_, i) => monday.add({ days: i }));
}

export function formatPlainDateShort(plainDate, locale = 'es-AR') {
  return plainDate.toLocaleString(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  });
}

export function generateHourlySlots(horaInicio = '08:00', horaFin = '17:00') {
  try {
    const start = globalThis.Temporal.PlainTime.from(String(horaInicio).slice(0, 5));
    const end = globalThis.Temporal.PlainTime.from(String(horaFin).slice(0, 5));
    const slots = [];
    for (let h = start.hour; h < end.hour; h += 1) {
      slots.push(`${String(h).padStart(2, '0')}:00`);
    }
    return slots;
  } catch {
    return ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'];
  }
}
