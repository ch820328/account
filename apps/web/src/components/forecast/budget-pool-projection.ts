import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";
import { getPillarColor, parseTargetMonths as coreParseTargetMonths, stripCategoryIcon } from "@acc/core/pillars";
import {
  parseMonthlyOverridesJson,
  resolveCategoryPoolMonthlyAllocation,
  type BudgetInflowSource,
  type MonthlyOverrideEntry,
} from "@acc/core/category-envelopes";
import type { MonthlyPoolDataPoint } from "./MonthlyPoolBalanceChart";
import type { MasterBudgetMonthPoint } from "./CategoryMasterCashflowChart";

export type BudgetsListOutput = inferRouterOutputs<AppRouter>["budgets"]["list"];
export type BudgetEnvelopeGroup = BudgetsListOutput["groups"][number];
export type RsuGrantsListOutput = inferRouterOutputs<AppRouter>["rsu"]["list"];

export type OverrideDraftCell = { amount?: string; source?: BudgetInflowSource };
export type CategoryOverrideDraftMap = Record<number, OverrideDraftCell>;

export function resolveGroupInputAmount(
  editingInputs: Record<string, string>,
  categoryId: string,
  defaultMinor: bigint,
): number {
  const rawStr = editingInputs[categoryId];
  const valStr = rawStr !== undefined ? rawStr.trim() : String(Math.round(Number(defaultMinor) / 100));
  return Math.max(0, Math.round(Number(valStr.replace(/,/g, "")) || 0));
}

export function splitMinorAcrossMonths(totalMinor: bigint, months: number[]): Array<{ month: number; amountMinor: bigint }> {
  if (months.length === 0 || totalMinor <= 0n) return [];
  const count = BigInt(months.length);
  const base = totalMinor / count;
  const remainder = totalMinor - base * count;
  return months.map((month, idx) => ({
    month,
    amountMinor: idx === months.length - 1 ? base + remainder : base,
  }));
}

export function resolveCategoryOverrides(
  g: BudgetEnvelopeGroup,
  bonusMonth: number,
  firstVestMonth: number,
  draft?: CategoryOverrideDraftMap,
) {
  const saved = parseMonthlyOverridesJson(g.monthlyOverridesJson);
  const baseOverrides: Record<number, MonthlyOverrideEntry> = {};

  if ((g.bonusFundedKnownAnnualMinor ?? 0n) > 0n) {
    baseOverrides[bonusMonth] = {
      source: "bonus",
      amountMinor: g.bonusFundedKnownAnnualMinor,
    };
  }
  for (const si of g.stockFundedItems ?? []) {
    if (si.annualBaseMinor <= 0n) continue;
    const mos = coreParseTargetMonths(si.targetMonths, { fallbackAllMonths: false });
    const targetMos = mos.length > 0 ? mos : [Math.max(1, Math.min(12, firstVestMonth))];
    for (const { month: mo, amountMinor: perMo } of splitMinorAcrossMonths(si.annualBaseMinor, targetMos)) {
      const prev = baseOverrides[mo];
      // Preserve existing bonus entry when stock falls on the same month by summing into amountMinor without clobbering bonus
      if (prev && prev.source === "bonus") {
        baseOverrides[mo] = {
          source: "bonus",
          amountMinor: (prev.amountMinor ?? 0n) + perMo,
        };
      } else {
        baseOverrides[mo] = {
          source: "stock",
          amountMinor: (prev?.source === "stock" ? (prev.amountMinor ?? 0n) : 0n) + perMo,
        };
      }
    }
  }

  const mergedSaved: Record<number, MonthlyOverrideEntry> = { ...baseOverrides, ...saved };
  const effective: Record<number, MonthlyOverrideEntry> = { ...mergedSaved };
  if (draft) {
    for (const [k, cell] of Object.entries(draft)) {
      const m = Number(k);
      if (m < 1 || m > 12) continue;
      const prev = effective[m] ?? { source: "salary" as BudgetInflowSource };
      const nextSrc: BudgetInflowSource = cell.source ?? prev.source ?? "salary";
      let nextAmt: bigint | undefined = prev.amountMinor;
      if (cell.amount !== undefined) {
        const trimmed = cell.amount.trim();
        if (trimmed === "") {
          nextAmt = undefined;
        } else {
          const num = Math.max(0, Math.round(Number(trimmed.replace(/,/g, "")) || 0));
          nextAmt = BigInt(num) * 100n;
        }
      }
      if (nextAmt === undefined && nextSrc === "salary") {
        delete effective[m];
      } else {
        effective[m] = { source: nextSrc, ...(nextAmt !== undefined ? { amountMinor: nextAmt } : {}) };
      }
    }
  }
  return {
    saved: mergedSaved,
    rawSaved: saved,
    effective,
  };
}

export function getLiveCategoryAllocation(
  g: BudgetEnvelopeGroup,
  liveTotalBudgetMinor: bigint,
  params: {
    bonusMonth: number;
    firstVestMonth: number;
    draft?: CategoryOverrideDraftMap;
  },
) {
  const { saved, rawSaved, effective } = resolveCategoryOverrides(
    g,
    params.bonusMonth,
    params.firstVestMonth,
    params.draft,
  );
  const poolAlloc = resolveCategoryPoolMonthlyAllocation({
    isAutoCalculatedBudget: g.isAutoCalculatedBudget,
    liveTotalBudgetMinor,
    monthlySchedule: g.monthlySchedule,
    bonusFundedItems: g.bonusFundedItems,
    stockFundedItems: g.stockFundedItems,
    fallbackBonusMonth: params.bonusMonth,
    fallbackStockMonth: params.firstVestMonth,
    effectiveOverrides: effective,
  });
  return {
    saved,
    rawSaved,
    effective,
    hasDraft: Boolean(params.draft),
    hasAnyOverride: !g.isAutoCalculatedBudget && Object.keys(rawSaved).length > 0,
    poolAlloc,
    dist: poolAlloc.dist,
  };
}

export type LiveCategoryAllocation = ReturnType<typeof getLiveCategoryAllocation>;

/** Helper: build full 12-month schedule including bonus & GSU scheduled bills so category chart shows ALL bills. */
export function getFullMonthlySchedule(g: BudgetEnvelopeGroup) {
  const extraByMonth = new Map<number, { minor: bigint; items: { name: string; amountMinor: bigint }[] }>();
  const addExtra = (items: typeof g.bonusFundedItems) => {
    for (const it of items ?? []) {
      if (it.annualBaseMinor <= 0n) continue;
      const mos = coreParseTargetMonths(it.targetMonths, { fallbackAllMonths: true });
      for (const { month: mo, amountMinor: perMo } of splitMinorAcrossMonths(it.annualBaseMinor, mos)) {
        const cur = extraByMonth.get(mo) ?? { minor: 0n, items: [] };
        cur.minor += perMo;
        cur.items.push({ name: it.name, amountMinor: perMo });
        extraByMonth.set(mo, cur);
      }
    }
  };
  addExtra(g.bonusFundedItems);
  addExtra(g.stockFundedItems);
  if (extraByMonth.size === 0) return g.monthlySchedule;
  return g.monthlySchedule.map((ms) => {
    const ex = extraByMonth.get(ms.month);
    if (!ex) return ms;
    return {
      ...ms,
      knownScheduledMinor: ms.knownScheduledMinor + ex.minor,
      knownItems: [...ms.knownItems, ...ex.items],
    };
  });
}

export function buildMonthlyPoolPoints(params: {
  targetYear: number;
  groups: BudgetEnvelopeGroup[];
  rsuGrants: RsuGrantsListOutput;
  editingInputs: Record<string, string>;
  annualRsuMinor: bigint;
  rsuTotalShares: number;
  firstVestMonth: number;
  bonusMonth: number;
  raiseMonth: number;
  preRaiseMonthlyNetMinor: bigint;
  postRaiseMonthlyNetMinor: bigint;
  annualBonusMinor: bigint;
}): MonthlyPoolDataPoint[] {
  const {
    targetYear,
    groups,
    rsuGrants,
    editingInputs,
    annualRsuMinor,
    rsuTotalShares,
    firstVestMonth,
    bonusMonth,
    raiseMonth,
    preRaiseMonthlyNetMinor,
    postRaiseMonthlyNetMinor,
    annualBonusMinor,
  } = params;

  const parseTargetMonths = (tm: string | null | undefined): number[] =>
    coreParseTargetMonths(tm, { fallbackAllMonths: true });

  const sharesByMonth = new Array<number>(12).fill(0);
  const yearPrefix = `${targetYear}-`;
  for (const grant of rsuGrants) {
    if (!grant.active) continue;
    for (const v of grant.vests ?? []) {
      if (!v.vestDate || !v.vestDate.startsWith(yearPrefix)) continue;
      const mo = Number(v.vestDate.slice(5, 7));
      if (mo >= 1 && mo <= 12) {
        const pct = v.sellToCoverPct != null ? Number(v.sellToCoverPct) : Number(grant.sellToCoverPct || 0);
        const netQty = Number(v.quantity) * (1 - Math.min(100, Math.max(0, pct)) / 100);
        sharesByMonth[mo - 1] = (sharesByMonth[mo - 1] ?? 0) + Math.max(0, netQty);
      }
    }
  }
  const totalVestSharesInYear = sharesByMonth.reduce((s, n) => s + n, 0);
  const stockInByMonth: bigint[] = new Array<bigint>(12).fill(0n);
  const stockSharesByMonth: number[] = new Array<number>(12).fill(0);
  if (annualRsuMinor > 0n) {
    if (totalVestSharesInYear > 0) {
      let allocated = 0n;
      let lastVestIdx = -1;
      for (let i = 0; i < 12; i += 1) {
        if (sharesByMonth[i]! > 0) {
          const shareMinor = BigInt(
            Math.round((Number(annualRsuMinor) * sharesByMonth[i]!) / totalVestSharesInYear),
          );
          stockInByMonth[i] = shareMinor;
          stockSharesByMonth[i] = (rsuTotalShares * sharesByMonth[i]!) / totalVestSharesInYear;
          allocated += shareMinor;
          lastVestIdx = i;
        }
      }
      if (lastVestIdx >= 0 && allocated !== annualRsuMinor) {
        stockInByMonth[lastVestIdx] = stockInByMonth[lastVestIdx]! + (annualRsuMinor - allocated);
      }
    } else {
      const fallbackMo = Math.max(1, Math.min(12, firstVestMonth));
      stockInByMonth[fallbackMo - 1] = annualRsuMinor;
      stockSharesByMonth[fallbackMo - 1] = rsuTotalShares;
    }
  }

  const buckets = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    // Align 2026-12 payday cycle boundary consistently with Home / Sankey (T3-2 / BC-02)
    const usesPriorMonthPaycheck = targetYear >= 2027 || (targetYear === 2026 && m >= 12);
    const payM = usesPriorMonthPaycheck ? (m === 1 ? 12 : m - 1) : m;
    const payIsPrevYear = usesPriorMonthPaycheck && m === 1;
    const salIn =
      payIsPrevYear || payM < raiseMonth
        ? preRaiseMonthlyNetMinor
        : postRaiseMonthlyNetMinor;
    const bonIn = m === bonusMonth ? annualBonusMinor : 0n;
    const stkIn = stockInByMonth[idx] ?? 0n;
    return {
      month: m,
      salaryInMinor: salIn,
      bonusInMinor: bonIn,
      stockInMinor: stkIn,
      stockShares: stockSharesByMonth[idx] ?? 0,
      salaryOutMinor: 0n,
      bonusOutMinor: 0n,
      stockOutMinor: 0n,
      categoryFlexItems: [] as MonthlyPoolDataPoint["categoryFlexItems"],
      scheduledBills: [] as MonthlyPoolDataPoint["scheduledBills"],
    };
  });

  for (const g of groups) {
    const cleanName = stripCategoryIcon(g.parentName);
    const color = getPillarColor(cleanName);
    const liveTotalMinor = g.isAutoCalculatedBudget
      ? g.annualBudgetMinor
      : BigInt(resolveGroupInputAmount(editingInputs, g.parentId, g.annualBudgetMinor)) * 100n;
    const bonusM = g.bonusFundedKnownAnnualMinor ?? 0n;
    const stockM = g.stockFundedKnownAnnualMinor ?? 0n;
    const salaryBudgetTotal = liveTotalMinor > bonusM + stockM ? liveTotalMinor - bonusM - stockM : 0n;
    const salaryKnown = g.knownAnnualMinor ?? 0n;
    const salaryFlexAnnual = salaryBudgetTotal > salaryKnown ? salaryBudgetTotal - salaryKnown : 0n;
    const flexSplits = splitMinorAcrossMonths(salaryFlexAnnual, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const { month: mo, amountMinor: flexAmt } of flexSplits) {
      if (flexAmt <= 0n) continue;
      const b = buckets[mo - 1]!;
      b.categoryFlexItems.push({
        id: g.parentId,
        name: g.parentName,
        color,
        monthMinor: flexAmt,
      });
      b.salaryOutMinor += flexAmt;
    }

    for (const ki of g.knownItemsSummary ?? []) {
      if (ki.annualBaseMinor <= 0n) continue;
      const mos = parseTargetMonths(ki.targetMonths);
      for (const { month: mo, amountMinor: perMo } of splitMinorAcrossMonths(ki.annualBaseMinor, mos)) {
        const b = buckets[mo - 1]!;
        b.scheduledBills.push({
          id: `sal_${ki.id}_${mo}`,
          name: ki.name,
          parentName: g.parentName,
          color,
          pool: "salary",
          monthMinor: perMo,
        });
        b.salaryOutMinor += perMo;
      }
    }

    for (const bi of g.bonusFundedItems ?? []) {
      if (bi.annualBaseMinor <= 0n) continue;
      const mos = parseTargetMonths(bi.targetMonths);
      for (const { month: mo, amountMinor: perMo } of splitMinorAcrossMonths(bi.annualBaseMinor, mos)) {
        const b = buckets[mo - 1]!;
        b.scheduledBills.push({
          id: `bon_${bi.id}_${mo}`,
          name: bi.name,
          parentName: g.parentName,
          color,
          pool: "bonus",
          monthMinor: perMo,
        });
        b.bonusOutMinor += perMo;
      }
    }

    for (const si of g.stockFundedItems ?? []) {
      if (si.annualBaseMinor <= 0n) continue;
      const mos = parseTargetMonths(si.targetMonths);
      for (const { month: mo, amountMinor: perMo } of splitMinorAcrossMonths(si.annualBaseMinor, mos)) {
        const b = buckets[mo - 1]!;
        b.scheduledBills.push({
          id: `stk_${si.id}_${mo}`,
          name: si.name,
          parentName: g.parentName,
          color,
          pool: "stock",
          monthMinor: perMo,
        });
        b.stockOutMinor += perMo;
      }
    }
  }

  let runSalary = 0n;
  let runBonus = 0n;
  let runStock = 0n;
  return buckets.map((b) => {
    runSalary += b.salaryInMinor - b.salaryOutMinor;
    runBonus += b.bonusInMinor - b.bonusOutMinor;
    runStock += b.stockInMinor - b.stockOutMinor;
    b.categoryFlexItems.sort((x, y) => Number(y.monthMinor - x.monthMinor));
    b.scheduledBills.sort((x, y) => Number(y.monthMinor - x.monthMinor));
    return {
      ...b,
      salaryBalMinor: runSalary,
      bonusBalMinor: runBonus,
      stockBalMinor: runStock,
      totalBalMinor: runSalary + runBonus + runStock,
    };
  });
}

export function buildMasterBudgetPoints(params: {
  groups: BudgetEnvelopeGroup[];
  monthlyPoints: MonthlyPoolDataPoint[];
  editingInputs: Record<string, string>;
  overrideDrafts: Record<string, CategoryOverrideDraftMap>;
  bonusMonth: number;
  firstVestMonth: number;
  raiseMonth: number;
  preRaiseMonthlyNetMinor: bigint;
  postRaiseMonthlyNetMinor: bigint;
  annualBonusMinor: bigint;
}): MasterBudgetMonthPoint[] {
  const {
    groups,
    monthlyPoints,
    editingInputs,
    overrideDrafts,
    bonusMonth,
    firstVestMonth,
    raiseMonth,
    preRaiseMonthlyNetMinor,
    postRaiseMonthlyNetMinor,
    annualBonusMinor,
  } = params;

  const salAllocSums = new Array<bigint>(12).fill(0n);
  const bonAllocSums = new Array<bigint>(12).fill(0n);
  const stkAllocSums = new Array<bigint>(12).fill(0n);
  const outSums = new Array<bigint>(12).fill(0n);

  for (const g of groups) {
    const liveTotalMinor = g.isAutoCalculatedBudget
      ? g.annualBudgetMinor
      : BigInt(resolveGroupInputAmount(editingInputs, g.parentId, g.annualBudgetMinor)) * 100n;
    const { poolAlloc } = getLiveCategoryAllocation(g, liveTotalMinor, {
      bonusMonth,
      firstVestMonth,
      draft: overrideDrafts[g.parentId],
    });
    const fullSched = getFullMonthlySchedule(g);

    for (let i = 0; i < 12; i += 1) {
      salAllocSums[i] = salAllocSums[i]! + (poolAlloc.salaryMonths[i] ?? 0n);
      bonAllocSums[i] = bonAllocSums[i]! + (poolAlloc.bonusMonths[i] ?? 0n);
      stkAllocSums[i] = stkAllocSums[i]! + (poolAlloc.stockMonths[i] ?? 0n);

      const ms = fullSched[i];
      if (ms) {
        const effOut = ms.actualMinor > 0n ? ms.actualMinor : ms.knownScheduledMinor;
        outSums[i] = outSums[i]! + effOut;
      }
    }
  }

  let runningBal = 0n;
  return Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const mp = monthlyPoints[idx];
    const salaryInMinor =
      mp?.salaryInMinor ?? (m < raiseMonth ? preRaiseMonthlyNetMinor : postRaiseMonthlyNetMinor);
    const bonusInMinor = mp?.bonusInMinor ?? (m === bonusMonth ? annualBonusMinor : 0n);
    const stockInMinor = mp?.stockInMinor ?? 0n;
    const salaryAllocMinor = salAllocSums[idx]!;
    const bonusAllocMinor = bonAllocSums[idx]!;
    const stockAllocMinor = stkAllocSums[idx]!;
    const totalScheduledOutMinor = outSums[idx]!;
    // Cumulative cashflow waterline tracks actual income inflow minus outflow (T3-2 / BC-02)
    runningBal += salaryInMinor + bonusInMinor + stockInMinor - totalScheduledOutMinor;
    return {
      month: m,
      salaryInMinor,
      bonusInMinor,
      stockInMinor,
      salaryAllocMinor,
      bonusAllocMinor,
      stockAllocMinor,
      totalScheduledOutMinor,
      cumulativeBalMinor: runningBal,
      hasBonus: bonusInMinor > 0n,
    };
  });
}
