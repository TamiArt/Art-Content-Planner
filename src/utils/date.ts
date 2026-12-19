// Date helpers that keep calendar dates in local time.
// Do not use toISOString() for app calendar dates: it converts to UTC and can shift the day.
export const formatDateLocal = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** Parse a calendar date without UTC rollover or accepting impossible dates. */
export const parseCalendarDate = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T12:00:00');
  return Number.isFinite(date.getTime()) && formatDateLocal(date) === value ? date : null;
};
export const isCalendarDate = (value: unknown): value is string =>
  typeof value === 'string' && parseCalendarDate(value) !== null;
export const isClockTime = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
export const displayDate = (value: string, options?: Intl.DateTimeFormatOptions): string =>
  parseCalendarDate(value)?.toLocaleDateString('ru-RU', options) ?? 'Без даты';
export const addCalendarDays = (date: Date, days: number): Date => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};
export const weekStart = (date: Date): Date => addCalendarDays(date, -((date.getDay() + 6) % 7));
