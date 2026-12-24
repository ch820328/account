/**
 * Pure, client-safe canonical domain utilities for expense pillars, category text,
 * target month parsing, local ISO date formatting, and credit card statement cycles.
 * Zero database or server-only imports so both `@acc/core` server modules and
 * Next.js client components can share the exact same single source of truth.
 */

export interface ExpensePillarDef {
  key: string;
  label: string;
  color: string;
  sortIndex: number;
  isAutoCalculatedBudget?: boolean;
}

export const EXPENSE_PILLARS: readonly ExpensePillarDef[] = [
  { key: "食", label: "食", color: "#f97316", sortIndex: 0 },
  { key: "衣", label: "衣", color: "#ec4899", sortIndex: 1 },
  { key: "住", label: "住", color: "#38bdf8", sortIndex: 2 },
  { key: "行", label: "行", color: "#eab308", sortIndex: 3 },
  { key: "育", label: "育", color: "#a855f7", sortIndex: 4 },
  { key: "樂", label: "樂", color: "#6366f1", sortIndex: 5 },
  { key: "家庭扶養", label: "家庭扶養", color: "#f43f5e", sortIndex: 6 },
  { key: "醫療保險", label: "醫療保險", color: "#14b8a6", sortIndex: 7, isAutoCalculatedBudget: true },
  { key: "貸款", label: "貸款", color: "#3b82f6", sortIndex: 8, isAutoCalculatedBudget: true },
  { key: "稅費", label: "稅費", color: "#f59e0b", sortIndex: 9, isAutoCalculatedBudget: true },
  { key: "零用金", label: "零用金", color: "#64748b", sortIndex: 10 },
  { key: "其他", label: "其他", color: "#64748b", sortIndex: 900 },
] as const;

export const PILLAR_COLORS: Record<string, string> = Object.fromEntries(
  EXPENSE_PILLARS.map((p) => [p.key, p.color]),
);

/** Strip leading emoji / pictograph prefixes from a category name (e.g. "🍱 食" -> "食"). */
export function stripCategoryIcon(name: string): string {
  return name.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "").trim() || name.trim();
}

/** True if a category represents the catch-all "其他 / Other" bucket. */
export function isOtherCategory(name: string): boolean {
  const clean = stripCategoryIcon(name).toLowerCase();
  return clean.includes("其他") || clean.includes("other");
}

/**
 * Match a cleaned category name to a canonical expense pillar without single-char
 * false positives (e.g. "住院醫療" must NOT match single-char "住", "零食" must NOT match "食").
 */
function matchExpensePillar(clean: string): ExpensePillarDef | undefined {
  // Pass 1: exact match against any pillar key
  for (const p of EXPENSE_PILLARS) {
    if (clean === p.key) return p;
  }
  // Pass 2: multi-character pillar keys (length >= 2) allow substring matching
  for (const p of EXPENSE_PILLARS) {
    if (p.key === "其他") continue;
    if (p.key.length >= 2 && clean.includes(p.key)) return p;
  }
  // Pass 3: single-character pillars match only when separated as a leading token (e.g. "食 (餐飲)", "住·房租")
  for (const p of EXPENSE_PILLARS) {
    if (p.key.length === 1) {
      if (clean.startsWith(`${p.key} `) || clean.startsWith(`${p.key}（`) || clean.startsWith(`${p.key}(`) || clean.startsWith(`${p.key}·`) || clean.startsWith(`${p.key}/`)) {
        return p;
      }
    }
  }
  return undefined;
}

/**
 * Canonical sort index for top-level expense pillars.
 * Known pillars sort first (0..10), custom user categories sort at 500,
 * and "其他" always sorts last at 900.
 */
export function getPillarSortIndex(name: string): number {
  const clean = stripCategoryIcon(name);
  if (isOtherCategory(clean)) return 900;
  const matched = matchExpensePillar(clean);
  if (matched && matched.key !== "其他") return matched.sortIndex;
  return 500;
}

/** Canonical display color for an expense pillar name. */
export function getPillarColor(name: string): string {
  const clean = stripCategoryIcon(name);
  if (isOtherCategory(clean)) return PILLAR_COLORS["其他"] ?? "#64748b";
  const matched = matchExpensePillar(clean);
  return matched ? matched.color : "#94a3b8";
}

/**
 * True if a top-level expense category's annual budget is automatically derived from its
 * scheduled items across all funding pools (稅費, 貸款, 醫療保險).
 */
export function isAutoCalculatedBudgetCategory(name: string): boolean {
  const clean = stripCategoryIcon(name);
  return EXPENSE_PILLARS.some(
    (p) => p.isAutoCalculatedBudget && (clean === p.key || clean.includes(p.key)),
  );
}

/**
 * Parse a comma-separated `targetMonths` string (e.g. "5", "6,7,8", "1,4,7,10")
 * into a deduplicated, sorted list of integer month numbers in 1..12.
 * When empty/invalid, returns `[1..12]` if `fallbackAllMonths` is true, else `[]`.
 */
export function parseTargetMonths(
  raw: string | null | undefined,
  opts?: { fallbackAllMonths?: boolean },
): number[] {
  const fallback = opts?.fallbackAllMonths
    ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    : [];
  if (!raw || !raw.trim()) return fallback;
  const nums = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map((s) => Number(s))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 12);
  const uniqueSorted = Array.from(new Set(nums)).sort((a, b) => a - b);
  return uniqueSorted.length > 0 ? uniqueSorted : fallback;
}

/** Format a Date or ISO string as local "YYYY-MM-DD" without UTC date shifting. */
export function formatLocalDateIso(d: Date | string): string {
  if (typeof d === "string") {
    const trimmed = d.trim();
    // Pure YYYY-MM-DD strings must NOT be passed directly to `new Date(str)`,
    // which parses as UTC midnight and shifts backward 1 day in negative UTC offsets.
    const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const y = Number(dateOnlyMatch[1]);
      const m = Number(dateOnlyMatch[2]);
      const day = Number(dateOnlyMatch[3]);
      const probe = new Date(y, m - 1, day);
      if (probe.getFullYear() === y && probe.getMonth() === m - 1 && probe.getDate() === day) {
        return trimmed;
      }
      return "";
    }
  }
  const dt = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return "";
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface CreditStatementCycleOption {
  key: string; // "YYYY-MM"
  label: string;
  isRecommended?: boolean;
}

/**
 * Compute the previous, recommended default, and next credit card statement cycle options
 * for a given transaction date (`YYYY-MM-DD`) and card `billingDay` (default 10).
 */
export function getCreditStatementCycleOptions(
  dateIso: string,
  billingDayRaw?: number | null,
): { defaultKey: string; options: CreditStatementCycleOption[] } {
  const bDay = billingDayRaw ?? 10;
  const dt = new Date(`${dateIso.slice(0, 10)}T12:00:00`);
  const safeDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const y = safeDt.getFullYear();
  const m = safeDt.getMonth();
  const d = safeDt.getDate();

  const defDate = d <= bDay ? new Date(y, m, 1) : new Date(y, m + 1, 1);
  const prev = new Date(defDate.getFullYear(), defDate.getMonth() - 1, 1);
  const next = new Date(defDate.getFullYear(), defDate.getMonth() + 1, 1);

  const fmtKey = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

  const defaultKey = fmtKey(defDate);
  return {
    defaultKey,
    options: [
      { key: fmtKey(prev), label: `${prev.getFullYear()}年${prev.getMonth() + 1}月帳單` },
      {
        key: defaultKey,
        label: `${defDate.getFullYear()}年${defDate.getMonth() + 1}月帳單 (推薦)`,
        isRecommended: true,
      },
      { key: fmtKey(next), label: `${next.getFullYear()}年${next.getMonth() + 1}月帳單` },
    ],
  };
}
