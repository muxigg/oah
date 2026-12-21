import type { ScheduleCadence } from '../shared/types';

export function nextScheduleRun(cadence: ScheduleCadence, from: Date = new Date()): string {
  if (cadence.type === 'interval') {
    const hours = Math.max(0.001, Number(cadence.intervalHours) || 1);
    return new Date(from.getTime() + hours * 3_600_000).toISOString();
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(cadence.time || '09:00');
  const hour = match ? Number(match[1]) : 9;
  const minute = match ? Number(match[2]) : 0;
  const candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate(), hour, minute, 0, 0);
  if (cadence.type === 'daily') {
    if (candidate <= from) candidate.setDate(candidate.getDate() + 1);
    return candidate.toISOString();
  }
  if (cadence.type === 'weekdays') {
    while (candidate <= from || candidate.getDay() === 0 || candidate.getDay() === 6) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }
  const weekday = Math.min(6, Math.max(0, Number(cadence.weekday) || 1));
  candidate.setDate(candidate.getDate() + ((weekday - candidate.getDay() + 7) % 7));
  if (candidate <= from) candidate.setDate(candidate.getDate() + 7);
  return candidate.toISOString();
}
