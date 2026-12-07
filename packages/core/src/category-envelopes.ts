/**
 * Shared Top-Down Annual Category Envelope Engine:
 *
 * For each major expense category in a target year:
 *   1. User sets a single Full-Year Total Budget (`annualBudgetMinor`).
 *   2. Known scheduled items from `annual_budgets` (+ auto-synced loans) landing in this category
 *      are deducted first (`knownAnnualMinor`).
 *   3. The remaining flexible pool (`annualFlexMinor = annualBudgetMinor - knownAnnualMinor`)
 *      is divided evenly across 12 months (`monthlyFlexBaselineMinor`).
 *   4. Each month m (1..12) gets:
 *        expectedBudgetMinor = knownScheduledInMonth[m] + monthlyFlexBaselineMinor
 *   5. Full-year live tracking computes:
 *        - ytdActualMinor (Jan..Dec actual spending in targetYear)
 *        - upcomingKnownMinor (known scheduled items in current/future months not yet recorded)
 *        - annualRemainingMinor = annualBudgetMinor - ytdActualMinor - upcomingKnownMinor
 *        - dynamicMonthlyFlexRemainingMinor = max(0, annualRemainingMinor) / remainingMonthsCount
 */

export interface KnownScheduleItemForEnvelope {
  id: string;
  name: string;
  icon: string | null;
  isAutoLoan?: boolean;
  isAutoTax?: boolean;
  allocationType: string;
  targetMonths: string | null;
  /** Full-year scheduled total in base currency (TWD minor units). */
  annualBaseMinor: bigint;
  /** Per-month breakdown (1..12) in base currency minor units. */
  months: {
    month: number;
    allocatedBaseMinor: bigint;
    actualBaseMinor: bigint;
    isActual: boolean;
  }[];
}

export interface CategoryMonthEnvelope {
  month: number; // 1..12
  knownScheduledMinor: bigint;
  flexBudgetMinor: bigint;
  expectedBudgetMinor: bigint;
  actualMinor: bigint;
  knownItems: {
    id: string;
    name: string;
    icon: string | null;
    amountMinor: bigint;
    isActual: boolean;
  }[];
}

export interface CategoryAnnualEnvelopeResult {
  annualBudgetMinor: bigint;
  knownAnnualMinor: bigint;
  annualFlexMinor: bigint;
  monthlyFlexBaselineMinor: bigint;
  isKnownOverAnnualBudget: boolean;
  ytdActualMinor: bigint;
  upcomingKnownMinor: bigint;
  projectedYearTotalMinor: bigint;
  annualRemainingMinor: bigint;
  remainingMonthsCount: number;
  dynamicMonthlyFlexRemainingMinor: bigint;
  selectedMonthExpectedMinor: bigint;
  selectedMonthKnownMinor: bigint;
  selectedMonthFlexMinor: bigint;
  selectedMonthActualMinor: bigint;
  monthlySchedule: CategoryMonthEnvelope[];
}

export function computeCategoryAnnualEnvelope(params: {
  annualBudgetMinor: bigint;
  knownItems: KnownScheduleItemForEnvelope[];
  /** Actual spending per month (1..12) in base currency minor units for the target year. */
  actualByMonth: Map<number, bigint>;
  /** Selected viewing month (1..12). */
  selectedMonthIdx: number;
  /** Real-world current month in targetYear (1..12; 13 if past year; 0 if future year). */
  currentMonthIdx: number;
}): CategoryAnnualEnvelopeResult {
  const {
    annualBudgetMinor,
    knownItems,
    actualByMonth,
    selectedMonthIdx,
    currentMonthIdx,
  } = params;

  // 1. Sum known scheduled items (full-year & per-month)
  let knownAnnualMinor = 0n;
  let upcomingKnownMinor = 0n;
  const knownByMonth = new Map<number, bigint>();
  const knownItemsByMonth = new Map<
    number,
    { id: string; name: string; icon: string | null; amountMinor: bigint; isActual: boolean }[]
  >();

  for (let m = 1; m <= 12; m++) {
    knownByMonth.set(m, 0n);
    knownItemsByMonth.set(m, []);
  }

  for (const item of knownItems) {
    let itemAllocatedYearSum = 0n;
    for (const mInfo of item.months) {
      if (mInfo.month < 1 || mInfo.month > 12) continue;
      if (mInfo.allocatedBaseMinor > 0n) {
        itemAllocatedYearSum += mInfo.allocatedBaseMinor;
        knownByMonth.set(mInfo.month, (knownByMonth.get(mInfo.month) ?? 0n) + mInfo.allocatedBaseMinor);
        knownItemsByMonth.get(mInfo.month)!.push({
          id: item.id,
          name: item.name,
          icon: item.icon,
          amountMinor: mInfo.allocatedBaseMinor,
          isActual: mInfo.actualBaseMinor > 0n,
        });
      }
      // Upcoming known bill: current or future month with scheduled allocation and not yet paid/recorded
      if (mInfo.month >= currentMonthIdx && mInfo.allocatedBaseMinor > 0n && mInfo.actualBaseMinor === 0n) {
        upcomingKnownMinor += mInfo.allocatedBaseMinor;
      }
    }
    knownAnnualMinor += itemAllocatedYearSum > 0n ? itemAllocatedYearSum : item.annualBaseMinor;
  }

  // 2. Remaining flexible budget pool divided across 12 months
  const annualFlexMinor = annualBudgetMinor - knownAnnualMinor;
  const isKnownOverAnnualBudget = annualBudgetMinor > 0n && knownAnnualMinor > annualBudgetMinor;
  const monthlyFlexBaselineMinor = annualFlexMinor > 0n ? annualFlexMinor / 12n : 0n;

  // 3. Build 1..12 monthly schedule & compute YTD actual
  let ytdActualMinor = 0n;
  const monthlySchedule: CategoryMonthEnvelope[] = [];

  for (let m = 1; m <= 12; m++) {
    const actualMinor = actualByMonth.get(m) ?? 0n;
    ytdActualMinor += actualMinor;
    const knownScheduledMinor = knownByMonth.get(m) ?? 0n;
    const expectedBudgetMinor = knownScheduledMinor + monthlyFlexBaselineMinor;

    monthlySchedule.push({
      month: m,
      knownScheduledMinor,
      flexBudgetMinor: monthlyFlexBaselineMinor,
      expectedBudgetMinor,
      actualMinor,
      knownItems: knownItemsByMonth.get(m) ?? [],
    });
  }

  // 4. Full-year live status & remaining flexible budget
  const projectedYearTotalMinor = ytdActualMinor + upcomingKnownMinor;
  const annualRemainingMinor = annualBudgetMinor - projectedYearTotalMinor;

  const clampedCurrent = Math.max(1, Math.min(12, currentMonthIdx));
  const remainingMonthsCount = currentMonthIdx > 12 ? 0 : Math.max(1, 12 - clampedCurrent + 1);
  const dynamicMonthlyFlexRemainingMinor =
    annualRemainingMinor > 0n && remainingMonthsCount > 0
      ? annualRemainingMinor / BigInt(remainingMonthsCount)
      : 0n;

  const selIdx = Math.max(1, Math.min(12, selectedMonthIdx));
  const selMonth = monthlySchedule[selIdx - 1]!;

  return {
    annualBudgetMinor,
    knownAnnualMinor,
    annualFlexMinor,
    monthlyFlexBaselineMinor,
    isKnownOverAnnualBudget,
    ytdActualMinor,
    upcomingKnownMinor,
    projectedYearTotalMinor,
    annualRemainingMinor,
    remainingMonthsCount,
    dynamicMonthlyFlexRemainingMinor,
    selectedMonthExpectedMinor: selMonth.expectedBudgetMinor,
    selectedMonthKnownMinor: selMonth.knownScheduledMinor,
    selectedMonthFlexMinor: selMonth.flexBudgetMinor,
    selectedMonthActualMinor: selMonth.actualMinor,
    monthlySchedule,
  };
}
