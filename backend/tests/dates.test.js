import { describe, it, expect } from 'vitest';
import {
  getTodayLocalISO,
  getDayOfWeekFromISODate,
  generateHourlySlots,
  normalizeHourHHMM,
  addOneHour
} from '../src/utils/dates.js';

describe('utils/dates', () => {
  it('calculates local date in America/Argentina/Buenos_Aires even past 21:00 (next day UTC)', () => {
    // 2026-11-29T01:30:00Z es 2026-11-28 22:30 en Buenos Aires (UTC-3)
    const lateEveningAr = new Date('2026-11-29T01:30:00Z');
    expect(getTodayLocalISO(lateEveningAr, 'America/Argentina/Buenos_Aires')).toBe('2026-11-28');
  });

  it('returns accurate day-of-week for ISO calendar dates without timezone drift', () => {
    expect(getDayOfWeekFromISODate('2026-11-28')).toBe(6); // Sábado
    expect(getDayOfWeekFromISODate('2026-11-30')).toBe(1); // Lunes
    expect(getDayOfWeekFromISODate('2026-02-31')).toBeNull(); // Fecha inválida
  });

  it('generates hourly slots and normalizes HH:MM strings', () => {
    expect(generateHourlySlots('08:00:00', '12:00:00')).toEqual([
      '08:00',
      '09:00',
      '10:00',
      '11:00'
    ]);
    expect(normalizeHourHHMM('9:00:00')).toBe('09:00');
    expect(addOneHour('16:00')).toBe('17:00');
  });
});
