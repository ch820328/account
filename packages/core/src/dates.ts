import { type Database, forecastSettings, payrollProfiles, transactions } from "@acc/db";
import { and, asc, eq, gte, isNull, lt, lte, or, type SQL } from "drizzle-orm";
import {
  DEFAULT_PAYDAY_DAY,
  getAccountingMonthBounds,
} from "./accounting-dates";

export * from "./accounting-dates";

/**
 * Resolve a user's configured payday day-of-month (1..31, default 25) from `forecast_settings`,
 * falling back to their active payroll profile or `DEFAULT_PAYDAY_DAY`.
 */
export async function getUserPaydayDay(db: Database, userId: string): Promise<number> {
  const [fs] = await db
    .select({ paydayDay: forecastSettings.paydayDay })
    .from(forecastSettings)
    .where(eq(forecastSettings.userId, userId))
    .limit(1);
  if (fs?.paydayDay && fs.paydayDay >= 1 && fs.paydayDay <= 31) {
    return fs.paydayDay;
  }
  const [pp] = await db
    .select({ dayOfMonth: payrollProfiles.dayOfMonth })
    .from(payrollProfiles)
    .where(and(eq(payrollProfiles.userId, userId), eq(payrollProfiles.active, true)))
    .orderBy(asc(payrollProfiles.createdAt))
    .limit(1);
  if (pp?.dayOfMonth && pp.dayOfMonth >= 1 && pp.dayOfMonth <= 31) {
    return pp.dayOfMonth;
  }
  return DEFAULT_PAYDAY_DAY;
}

/**
 * Unified SQL filter for attributing transactions to a specific "YYYY-MM" month:
 *   1. If `statementMonth` is populated (e.g. billed credit card statements), match `statementMonth === monthStr`.
 *   2. Otherwise (`statementMonth` is NULL or ""), fall back to `occurredAt` within payday-anchored bounds.
 */
export function buildMonthTxFilter(
  monthStr: string,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): SQL {
  const { start, end } = getAccountingMonthBounds(monthStr, paydayDay);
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
export function buildMonthRangeTxFilter(
  startMonthStr: string,
  endMonthStr?: string,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): SQL {
  const { start } = getAccountingMonthBounds(startMonthStr, paydayDay);
  if (endMonthStr) {
    const { end } = getAccountingMonthBounds(endMonthStr, paydayDay);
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
