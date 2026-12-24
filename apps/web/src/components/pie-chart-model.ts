import { SANKEY_CATEGORY_PALETTE as CATEGORY_PALETTE } from "@/lib/charts";
import { stripCategoryIcon } from "@acc/core/pillars";
import { currencyExponent } from "@acc/money";

export function toMinor(majorVal: number, currency: string): bigint {
  const exp = currencyExponent(currency);
  return BigInt(Math.round(majorVal * 10 ** exp));
}

export interface PieChartIncomeMetrics {
  hasRecordedIncome: boolean;
  effectiveIncomeMajor: number;
  surplusMajor: number;
  hasSurplus: boolean;
  deficitMajor: number;
  /** Percentage of income saved, or null when no income is recorded for the month. */
  savingsRate: number | null;
}

/**
 * Compute honest monthly income, net surplus/deficit, and savings rate without any hardcoded fallback salary.
 */
export function computePieChartIncomeMetrics(params: {
  incomeMinor?: bigint;
  actualIncomeMinor?: bigint;
  grandTotal: number;
  divisor: number;
}): PieChartIncomeMetrics {
  const { incomeMinor, actualIncomeMinor, grandTotal, divisor } = params;
  const rawIncomeMinor =
    incomeMinor && incomeMinor > 0n
      ? incomeMinor
      : actualIncomeMinor && actualIncomeMinor > 0n
      ? actualIncomeMinor
      : 0n;

  const hasRecordedIncome = rawIncomeMinor > 0n;
  const effectiveIncomeMajor = hasRecordedIncome ? Number(rawIncomeMinor) / divisor : 0;
  const surplusMajor = effectiveIncomeMajor - grandTotal;
  const hasSurplus = surplusMajor >= 0;
  const deficitMajor = surplusMajor < 0 ? Math.abs(surplusMajor) : 0;
  const savingsRate =
    hasRecordedIncome && effectiveIncomeMajor > 0
      ? (surplusMajor / effectiveIncomeMajor) * 100
      : null;

  return {
    hasRecordedIncome,
    effectiveIncomeMajor,
    surplusMajor,
    hasSurplus,
    deficitMajor,
    savingsRate,
  };
}

export interface SubCategoryItem {
  name: string;
  value: number | bigint;
  categoryId?: string | null;
}

export interface ParentCategoryGroup {
  parentName: string;
  parentId?: string | null;
  color?: string;
  items: SubCategoryItem[];
}

export interface HierarchyPieChartProps {
  data: ParentCategoryGroup[];
  title?: string;
  centerTitle?: string;
  subtitle?: string;
  currency?: string;
  selectedMonth?: string;
  size?: number;
  /** Optional monthly income (in minor units) for Sankey income -> expense / surplus flow */
  incomeMinor?: bigint;
  /** Optional actual income already received (in minor units) */
  actualIncomeMinor?: bigint;
  /** Optional total projected expense (in minor units) */
  projectedExpenseMinor?: bigint;
  onSelectCategory?: (category: {
    parentName: string;
    subCategoryName?: string;
    categoryId?: string | null;
    categoryIds?: string[];
    totalAmount?: number;
  }) => void;
}

export function adjustColorLightness(hexColor: string, factor: number): string {
  let hex = hexColor.replace("#", "");
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  const num = parseInt(hex, 16);
  let r = (num >> 16) + Math.round(38 * factor);
  let g = ((num >> 8) & 0x00ff) + Math.round(38 * factor);
  let b = (num & 0x0000ff) + Math.round(38 * factor);

  r = Math.min(255, Math.max(0, r));
  g = Math.min(255, Math.max(0, g));
  b = Math.min(255, Math.max(0, b));

  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

export interface UnifiedSubItem {
  name: string;
  rawName: string;
  value: number | bigint;
  numVal: number;
  budgetMajor: number;
  categoryId?: string | null;
  subPctOfParent: number;
  subPctOfGrand: number;
  color: string;
  key: string;
}

export interface UnifiedGroup {
  parentName: string;
  originalParentName: string;
  targetCategoryId?: string | null;
  parentTotal: number;
  budgetMajor: number;
  /** This category's own full-year salary budget (major units). */
  annualBudgetMajor: number;
  /** This category's own YTD actual spend including this month (major units). */
  ytdActualMajor: number;
  /** How much of THIS category's own annual budget is available beyond this month's `budgetMajor`. */
  ownAnnualHeadroomMajor: number;
  /** How much of THIS category's own annual budget remains after this month's spending. */
  annualRemainingAfterMajor: number;
  pct: number;
  color: string;
  gIdx: number;
  items: UnifiedSubItem[];
}

export interface BudgetGroupLike {
  parentId: string;
  parentName: string;
  selectedMonthExpectedMinor: bigint;
  salaryAnnualBudgetMinor?: bigint;
  ytdActualMinor?: bigint;
  annualRemainingMinor?: bigint;
}

export function buildUnifiedGroups(
  data: ParentCategoryGroup[],
  budgetMapByName: Record<string, string>,
  categoryIdByName: Record<string, string>,
  budgetGroups: BudgetGroupLike[],
  divisor: number
): {
  groups: UnifiedGroup[];
  grandTotal: number;
} {
  const rawGroups: {
    parentName: string;
    originalParentName: string;
    targetCategoryId?: string | null;
    color?: string;
    items: { name: string; rawName: string; value: number | bigint; numVal: number; categoryId?: string | null }[];
  }[] = [];
  const seenCleanNames = new Set<string>();

  for (const group of data) {
    const validItems = group.items
      .map((i) => ({
        ...i,
        rawName: i.name,
        name: stripCategoryIcon(i.name),
        numVal: typeof i.value === "bigint" ? Number(i.value) : Number(i.value),
      }))
      .filter((i) => i.numVal > 0)
      .sort((a, b) => b.numVal - a.numVal);

    if (validItems.length === 0) continue;

    const cleanParentName = stripCategoryIcon(group.parentName);
    seenCleanNames.add(cleanParentName);
    rawGroups.push({
      parentName: cleanParentName,
      originalParentName: group.parentName,
      targetCategoryId:
        group.parentId ||
        categoryIdByName[group.parentName] ||
        categoryIdByName[cleanParentName] ||
        null,
      color: group.color,
      items: validItems,
    });
  }

  // Also include budgeted major categories with $0 spent so far this month
  // so their hollow dashed budget containers appear cleanly in the Sankey.
  for (const bg of budgetGroups) {
    if (bg.selectedMonthExpectedMinor <= 0n) continue;
    const cleanName = stripCategoryIcon(bg.parentName);
    if (seenCleanNames.has(cleanName)) continue;
    seenCleanNames.add(cleanName);
    rawGroups.push({
      parentName: cleanName,
      originalParentName: bg.parentName,
      targetCategoryId: bg.parentId,
      items: [],
    });
  }

  // Group ordering for zero ribbon crossings in dual-pool Sankey:
  // 1) Budgeted categories with actual spend > 0 (desc by actual spend)
  // 2) Budgeted categories with $0 spend so far (desc by monthly budget)
  // 3) Unbudgeted / unexpected categories (desc by actual spend) -> fed by Surplus pool at bottom
  rawGroups.sort((a, b) => {
    const sumA = a.items.reduce((s, i) => s + i.numVal, 0);
    const sumB = b.items.reduce((s, i) => s + i.numVal, 0);
    const bgtA = Number(budgetMapByName[a.originalParentName] || budgetMapByName[a.parentName] || "0");
    const bgtB = Number(budgetMapByName[b.originalParentName] || budgetMapByName[b.parentName] || "0");
    const tierA = bgtA > 0 ? (sumA > 0 ? 0 : 1) : 2;
    const tierB = bgtB > 0 ? (sumB > 0 ? 0 : 1) : 2;
    if (tierA !== tierB) return tierA - tierB;
    if (tierA === 1) return bgtB - bgtA;
    if (sumA !== sumB) return sumB - sumA;
    return bgtB - bgtA;
  });

  const budgetGroupByCleanName = new Map<string, BudgetGroupLike>();
  for (const bg of budgetGroups) {
    budgetGroupByCleanName.set(stripCategoryIcon(bg.parentName), bg);
  }

  const grandTotal = rawGroups.reduce(
    (sum, g) => sum + g.items.reduce((s, i) => s + i.numVal, 0),
    0
  );

  const groups: UnifiedGroup[] = rawGroups.map((g, gIdx) => {
    const parentTotal = g.items.reduce((s, i) => s + i.numVal, 0);
    const pct = grandTotal > 0 ? (parentTotal / grandTotal) * 100 : 0;
    const color = g.color || CATEGORY_PALETTE[gIdx % CATEGORY_PALETTE.length] || "#4DABF7";

    const items: UnifiedSubItem[] = g.items.map((item, sIdx) => {
      const subBudgetMinorStr =
        budgetMapByName[`${g.originalParentName}_${item.rawName}`] ||
        budgetMapByName[item.rawName] ||
        budgetMapByName[item.name] ||
        "0";
      const subBudgetMajor = Number(subBudgetMinorStr) / divisor;

      return {
        ...item,
        budgetMajor: subBudgetMajor,
        subPctOfParent: parentTotal > 0 ? (item.numVal / parentTotal) * 100 : 0,
        subPctOfGrand: grandTotal > 0 ? (item.numVal / grandTotal) * 100 : 0,
        color: adjustColorLightness(color, (sIdx % 4) * 0.35 - 0.25),
        key: `${g.parentName}_${item.name}`,
      };
    });

    const directBudgetMinorStr =
      budgetMapByName[g.originalParentName] ||
      budgetMapByName[g.parentName] ||
      "0";
    const directBudgetMajor = Number(directBudgetMinorStr) / divisor;
    const sumSubBudgets = items.reduce((s, i) => s + i.budgetMajor, 0);
    const budgetMajor = Math.max(directBudgetMajor, sumSubBudgets);

    const bg = budgetGroupByCleanName.get(g.parentName);
    const annualBudgetMajor = bg?.salaryAnnualBudgetMinor ? Number(bg.salaryAnnualBudgetMinor) / divisor : 0;
    const ytdActualMajor = bg?.ytdActualMinor ? Number(bg.ytdActualMinor) / divisor : parentTotal;
    const priorMonthsActualMajor = Math.max(0, ytdActualMajor - parentTotal);
    const ownAnnualHeadroomMajor =
      annualBudgetMajor > 0
        ? Math.max(0, annualBudgetMajor - priorMonthsActualMajor - budgetMajor)
        : 0;
    const annualRemainingAfterMajor =
      annualBudgetMajor > 0 ? Math.max(0, annualBudgetMajor - ytdActualMajor) : 0;

    return {
      parentName: g.parentName,
      originalParentName: g.originalParentName,
      targetCategoryId: g.targetCategoryId,
      parentTotal,
      budgetMajor,
      annualBudgetMajor,
      ytdActualMajor,
      ownAnnualHeadroomMajor,
      annualRemainingAfterMajor,
      pct,
      color,
      gIdx,
      items,
    };
  });

  return { groups, grandTotal };
}
