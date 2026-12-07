import { transactions } from "@acc/db";
import { and, eq, gte, isNull, lt, lte, or, type SQL } from "drizzle-orm";

export const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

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
 * Return exact [start, end) Date bounds for a "YYYY-MM" month in Taiwan time (UTC+8).
 */
export function getTaipeiMonthBounds(monthStr: string): { start: Date; end: Date } {
  const [yRaw, mRaw] = monthStr.split("-").map(Number);
  const y = yRaw || getTaipeiDateParts().year;
  const m = mRaw || getTaipeiDateParts().month;
  return {
    start: makeTaipeiDate(y, m, 1, 0, 0, 0, 0),
    end: makeTaipeiDate(y, m + 1, 1, 0, 0, 0, 0),
  };
}

/**
 * Return exact [start, end) Date bounds for a full year in Taiwan time (UTC+8).
 */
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
 * Unified SQL filter for attributing transactions to a specific "YYYY-MM" month:
 *   1. If `statementMonth` is populated (e.g. billed credit card statements), match `statementMonth === monthStr`.
 *   2. Otherwise (`statementMonth` is NULL or ""), fall back to `occurredAt` within Taipei month bounds.
 */
export function buildMonthTxFilter(monthStr: string): SQL {
  const { start, end } = getTaipeiMonthBounds(monthStr);
  return and(
    isNull(transactions.deletedAt),
    or(
      eq(transactions.statementMonth, monthStr),
      and(
        or(isNull(transactions.statementMonth), eq(transactions.statementMonth, "")),
        gte(transactions.occurredAt, start),
        lt(transactions.occurredAt, end),
      ),
    ),
  )!;
}

/**
 * Unified SQL filter for attributing transactions across an inclusive month range
 * `[startMonthStr, endMonthStr]` (or open-ended `>= startMonthStr` when `endMonthStr` is omitted).
 */
export function buildMonthRangeTxFilter(startMonthStr: string, endMonthStr?: string): SQL {
  const { start } = getTaipeiMonthBounds(startMonthStr);
  if (endMonthStr) {
    const { end } = getTaipeiMonthBounds(endMonthStr);
    return and(
      isNull(transactions.deletedAt),
      or(
        and(
          gte(transactions.statementMonth, startMonthStr),
          lte(transactions.statementMonth, endMonthStr),
        ),
        and(
          or(isNull(transactions.statementMonth), eq(transactions.statementMonth, "")),
          gte(transactions.occurredAt, start),
          lt(transactions.occurredAt, end),
        ),
      ),
    )!;
  }
  return and(
    isNull(transactions.deletedAt),
    or(
      gte(transactions.statementMonth, startMonthStr),
      and(
        or(isNull(transactions.statementMonth), eq(transactions.statementMonth, "")),
        gte(transactions.occurredAt, start),
      ),
    ),
  )!;
}
