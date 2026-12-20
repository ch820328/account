/**
 * Pure, client-safe Taiwan (UTC+8) and Payday-anchored accounting period helpers.
 * Zero database imports so both `@acc/core` server modules and Next.js client
 * components share the exact same single source of truth.
 */

export const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
export const DEFAULT_PAYDAY_DAY = 25;

export interface TaipeiDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

/**
 * Convert any Date (or ISO string) into Taiwan (UTC+8) calendar date parts,
 * independent of the host OS / container timezone.
 */
export function getTaipeiDateParts(date: Date | string = new Date()): TaipeiDateParts {
  const d = typeof date === "string" ? new Date(date) : date;
  const shifted = new Date(d.getTime() + TAIPEI_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** Format a Date as "YYYY-MM-DD" in Taiwan (UTC+8) time. */
export function getTaipeiDateIso(date: Date | string = new Date()): string {
  const { year, month, day } = getTaipeiDateParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Format a Date as "YYYY-MM" in Taiwan (UTC+8) time. */
export function getTaipeiMonthKey(date: Date | string = new Date()): string {
  const { year, month } = getTaipeiDateParts(date);
  return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Create a UTC Date representing a Taiwan local timestamp (UTC+8).
 * Example: makeTaipeiDate(2026, 11, 25, 23, 59, 59, 999)
 */
export function makeTaipeiDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms) - TAIPEI_OFFSET_MS);
}

/**
 * Clamped Taiwan local timestamp: overflows month cleanly and clamps `day` to
 * the actual last day of `(year, month)`.
 */
export function makeClampedTaipeiDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  const ym = new Date(Date.UTC(year, month - 1, 1));
  const y = ym.getUTCFullYear();
  const m = ym.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return makeTaipeiDate(y, m, Math.min(day, lastDay), hour, minute, second, ms);
}

/** Return exact [start, end) calendar bounds for "YYYY-MM" in Taiwan time (UTC+8). */
export function getTaipeiMonthBounds(monthStr: string): { start: Date; end: Date } {
  const [yRaw, mRaw] = monthStr.split("-").map(Number);
  const y = yRaw || getTaipeiDateParts().year;
  const m = mRaw || getTaipeiDateParts().month;
  return {
    start: makeTaipeiDate(y, m, 1, 0, 0, 0, 0),
    end: makeTaipeiDate(y, m + 1, 1, 0, 0, 0, 0),
  };
}

/** Return exact [start, end) calendar bounds for a full year in Taiwan time (UTC+8). */
export function getTaipeiYearBounds(year: number): { start: Date; end: Date } {
  return {
    start: makeTaipeiDate(year, 1, 1, 0, 0, 0, 0),
    end: makeTaipeiDate(year + 1, 1, 1, 0, 0, 0, 0),
  };
}

/** Offset a "YYYY-MM" month key by `offsetMonths` (positive or negative). */
export function offsetMonthKey(monthStr: string, offsetMonths: number): string {
  const [yRaw, mRaw] = monthStr.split("-").map(Number);
  const y = yRaw || getTaipeiDateParts().year;
  const m = mRaw || getTaipeiDateParts().month;
  const d = new Date(Date.UTC(y, m - 1 + offsetMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Payday-anchored accounting month bounds `[start, end)` in Taiwan time (UTC+8):
 * - Historical months (`<= 2026-10` or `paydayDay === 1`): standard calendar `[1st, next 1st)`.
 * - Transition month (`2026-11` when `paydayDay > 1`): `[2026-11-01, 2026-11-payday)` so Nov payday starts 2026-12.
 * - `2026-12` onward (`>= 2026-12` when `paydayDay > 1`): `[prev month payday 00:00, cur month payday 00:00)` (inclusive of payday!).
 */
export function getAccountingMonthBounds(
  monthStr: string,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): { start: Date; end: Date } {
  const effPayday = Math.max(1, Math.min(31, Math.round(paydayDay) || DEFAULT_PAYDAY_DAY));
  if (effPayday === 1) {
    return getTaipeiMonthBounds(monthStr);
  }
  const [yRaw, mRaw] = monthStr.split("-").map(Number);
  const y = yRaw || getTaipeiDateParts().year;
  const m = mRaw || getTaipeiDateParts().month;
  if (y < 2026 || (y === 2026 && m <= 10)) {
    return getTaipeiMonthBounds(monthStr);
  }
  if (y === 2026 && m === 11) {
    return {
      start: makeTaipeiDate(2026, 11, 1, 0, 0, 0, 0),
      end: makeClampedTaipeiDate(2026, 11, effPayday, 0, 0, 0, 0),
    };
  }
  return {
    start: makeClampedTaipeiDate(y, m - 1, effPayday, 0, 0, 0, 0),
    end: makeClampedTaipeiDate(y, m, effPayday, 0, 0, 0, 0),
  };
}

/**
 * Payday-anchored accounting year bounds `[start, end)` covering months 01..12 of `year`.
 * - `<= 2025` or `paydayDay === 1`: calendar year
 * - `2026`: `2026-01-01 00:00` .. `2026-12-<payday> 00:00`
 * - `>= 2027`: `(year-1)-12-<payday> 00:00` .. `year-12-<payday> 00:00`
 */
export function getAccountingYearBounds(
  year: number,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): { start: Date; end: Date } {
  const effPayday = Math.max(1, Math.min(31, Math.round(paydayDay) || DEFAULT_PAYDAY_DAY));
  if (year <= 2025 || effPayday === 1) return getTaipeiYearBounds(year);
  if (year === 2026) {
    return {
      start: makeTaipeiDate(2026, 1, 1, 0, 0, 0, 0),
      end: makeClampedTaipeiDate(2026, 12, effPayday, 0, 0, 0, 0),
    };
  }
  return {
    start: makeClampedTaipeiDate(year - 1, 12, effPayday, 0, 0, 0, 0),
    end: makeClampedTaipeiDate(year, 12, effPayday, 0, 0, 0, 0),
  };
}

/**
 * Map a Date or ISO timestamp/date string to its payday-anchored accounting `{ year, month, day }`.
 * Starting `2026-11-<payday>` (when `paydayDay > 1`), any event on or after `paydayDay` (including payday itself)
 * belongs to the NEXT budget month (e.g. `2026-11-25..2026-12-24` -> `2026-12`, `2026-12-25..2027-01-24` -> `2027-01`).
 */
export function getAccountingDateParts(
  date: Date | string = new Date(),
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): TaipeiDateParts {
  const normalized =
    typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
      ? `${date.trim()}T12:00:00+08:00`
      : date;
  const { year, month, day } = getTaipeiDateParts(normalized);
  const clampedPayday = Math.max(1, Math.min(31, Math.round(paydayDay) || DEFAULT_PAYDAY_DAY));
  if (clampedPayday === 1) {
    return { year, month, day };
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const effPayday = Math.min(clampedPayday, lastDay);
  if ((year > 2026 || (year === 2026 && month >= 11)) && day >= effPayday) {
    const next = new Date(Date.UTC(year, month, 1));
    return {
      year: next.getUTCFullYear(),
      month: next.getUTCMonth() + 1,
      day,
    };
  }
  return { year, month, day };
}

/** Return the payday-anchored accounting month key (`"YYYY-MM"`) for a Date or ISO string. */
export function getAccountingMonthKey(
  date: Date | string = new Date(),
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): string {
  const { year, month } = getAccountingDateParts(date, paydayDay);
  return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Resolve accounting-year progress (`isCurrentYear` and `currentMonthIdx`:
 * 1..12 for active year, 13 for past years, 1 for future years) consistently
 * across annual budgets and cashflow projections.
 */
export function resolveAccountingYearProgress(
  targetYear: number,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
  now: Date = new Date(),
): {
  accountingNow: TaipeiDateParts;
  isCurrentYear: boolean;
  currentMonthIdx: number;
} {
  const accountingNow = getAccountingDateParts(now, paydayDay);
  const isCurrentYear = targetYear === accountingNow.year;
  const currentMonthIdx = isCurrentYear
    ? accountingNow.month
    : targetYear < accountingNow.year
      ? 13
      : 1;
  return { accountingNow, isCurrentYear, currentMonthIdx };
}
