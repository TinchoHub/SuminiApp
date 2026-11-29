const DEFAULT_TIMEZONE = process.env.APP_TIMEZONE || 'America/Argentina/Buenos_Aires';

/**
 * Devuelve la fecha actual YYYY-MM-DD en la zona horaria IANA configurada
 * (evita el corrimiento de día por UTC luego de las 21:00 en UTC-3).
 */
export function getTodayLocalISO(now = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(now);
}

/**
 * Obtiene el día de la semana (0 = Domingo ... 6 = Sábado) para una fecha YYYY-MM-DD
 * sin depender de la zona horaria local del servidor.
 */
export function getDayOfWeekFromISODate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.getUTCDay();
}

export function normalizeHourHHMM(hora) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(hora || '').trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function generateHourlySlots(horaInicio = '08:00', horaFin = '17:00') {
  const startNorm = normalizeHourHHMM(horaInicio) || '08:00';
  const endNorm = normalizeHourHHMM(horaFin) || '17:00';
  const startH = Number(startNorm.split(':')[0]);
  const endH = Number(endNorm.split(':')[0]);

  const slots = [];
  for (let h = startH; h < endH; h += 1) {
    slots.push(`${String(h).padStart(2, '0')}:00`);
  }
  return slots;
}

export function addOneHour(horaHHMM) {
  const norm = normalizeHourHHMM(horaHHMM);
  if (!norm) return null;
  const [h, m] = norm.split(':').map(Number);
  const nextH = (h + 1) % 24;
  return `${String(nextH).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
