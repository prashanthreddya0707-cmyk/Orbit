/** Date helpers. Dates are ISO `YYYY-MM-DD`, times are `HH:MM:SS`, matching Postgres. */

export const toISODate = (d: Date): string => d.toISOString().slice(0, 10);

export const today = (): string => toISODate(new Date());

export const addDays = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return toISODate(d);
};

export const tomorrow = (): string => addDays(today(), 1);

/** `14:00:00` -> `2:00 PM`, matching the design's time badges. */
export function formatTime(time: string | null): string {
  if (!time) return '';
  const [hRaw, m] = time.split(':');
  const h = Number(hRaw);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

/** `2:00 PM` -> `14:00:00`, for parsing the fixture seed and form input. */
export function parseTime(display: string): string {
  const m = display.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return display.length === 5 ? `${display}:00` : display;
  let h = Number(m[1]);
  const suffix = m[3]!.toUpperCase();
  if (suffix === 'PM' && h !== 12) h += 12;
  if (suffix === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${m[2]}:00`;
}

/** Minutes since midnight, used for overdue/upcoming badges and the peak window. */
export function timeToMinutes(time: string | null): number {
  if (!time) return Number.MAX_SAFE_INTEGER;
  const [h, m] = time.split(':');
  return Number(h) * 60 + Number(m);
}

export function formatDateLong(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  });
}
