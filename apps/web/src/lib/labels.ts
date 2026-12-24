import { LIABILITY_ACCOUNT_TYPES } from "@acc/db/constants";
import {
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getAccountingYearBounds,
  getTaipeiDateParts,
  offsetMonthKey,
} from "@acc/core/accounting-dates";

export { offsetMonthKey };

export type AccountSide = "asset" | "liability";

export const ACCOUNT_SIDES: { value: AccountSide; label: string }[] = [
  { value: "asset", label: "資產（我有的錢）" },
  { value: "liability", label: "負債（我欠的錢）" },
];

/** Map simplified UI choice to stored account type. */
export function defaultTypeForSide(side: AccountSide): "bank" | "loan" {
  return side === "liability" ? "loan" : "bank";
}

export function accountSideLabel(isLiability: boolean): string {
  return isLiability ? "負債" : "資產";
}

export function isLiabilityType(type: string): boolean {
  return (LIABILITY_ACCOUNT_TYPES as readonly string[]).includes(type);
}

export const SUPPORTED_CURRENCIES = [
  "TWD",
  "USD",
] as const;

export const FREQUENCY_OPTIONS = ["daily", "weekly", "monthly", "yearly"] as const;

export const FREQUENCY_LABELS: Record<string, string> = {
  daily: "每日",
  weekly: "每週",
  monthly: "每月",
  yearly: "每年",
};

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

export function taipeiDateIso(date: Date | string = new Date()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const shifted = new Date(d.getTime() + TAIPEI_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function taipeiYearMonth(date: Date | string = new Date()): string {
  return taipeiDateIso(date).slice(0, 7);
}

export function parseTaipeiDateNoon(iso: string): Date {
  return new Date(`${iso}T12:00:00+08:00`);
}

export function todayIso(): string {
  return taipeiDateIso();
}

export function todayYearMonth(): string {
  return taipeiYearMonth();
}

export function todayAccountingYearMonth(paydayDay?: number): string {
  return getAccountingMonthKey(new Date(), paydayDay);
}

export function accountingMonthForIso(isoDateOrTs: Date | string, paydayDay?: number): string {
  return getAccountingMonthKey(isoDateOrTs, paydayDay);
}

/** Format inclusive payday-anchored month bounds (e.g. "2026/12/25 ~ 2027/01/24" or "1/25 ~ 2/24"). */
export function formatAccountingMonthRange(monthStr: string, paydayDay?: number): string {
  const { start, end } = getAccountingMonthBounds(monthStr, paydayDay);
  const sp = getTaipeiDateParts(start);
  const ep = getTaipeiDateParts(new Date(end.getTime() - 86_400_000));
  if (sp.year !== ep.year) {
    return `${sp.year}/${sp.month}/${sp.day} ~ ${ep.year}/${ep.month}/${ep.day}`;
  }
  return `${sp.month}/${sp.day} ~ ${ep.month}/${ep.day}`;
}

/** Format inclusive payday-anchored annual bounds (e.g. "2026/12/25 ~ 2027/12/24"). */
export function formatAccountingYearRange(year: number, paydayDay?: number): string {
  const { start, end } = getAccountingYearBounds(year, paydayDay);
  const sp = getTaipeiDateParts(start);
  const ep = getTaipeiDateParts(new Date(end.getTime() - 86_400_000));
  return `${sp.year}/${sp.month}/${sp.day} ~ ${ep.year}/${ep.month}/${ep.day}`;
}

/** Human label for a transaction's origin. `null` for plain manual entries. */
export const TRANSACTION_SOURCE_LABELS: Record<string, string | null> = {
  manual: null,
  recurring: "定期",
  payroll: "薪資",
  installment: "分期",
  loan: "貸款",
  rsu: "GSU",
  reconciliation: "餘額校正",
};

export function transactionSourceLabel(source: string | null | undefined): string | null {
  if (!source) return null;
  return TRANSACTION_SOURCE_LABELS[source] ?? null;
}

/** Auto-generated transactions come from a schedule, not manual/CSV bookkeeping. */
export function isAutoTransaction(source: string | null | undefined): boolean {
  return !!source && source !== "manual" && source !== "csv" && source !== "quick_api";
}

export type LoanLedgerKind = "lend" | "collect" | "borrow" | "repay";

export const LOAN_LEDGER_KIND_OPTIONS: { value: LoanLedgerKind; label: string }[] = [
  { value: "lend", label: "我借出（對方欠我）" },
  { value: "collect", label: "對方還我" },
  { value: "borrow", label: "我跟對方借（我欠對方）" },
  { value: "repay", label: "我還對方" },
];

export const LOAN_LEDGER_KIND_LABELS: Record<LoanLedgerKind, string> = {
  lend: "借出",
  collect: "收款",
  borrow: "借入",
  repay: "還款",
};

/** lend/repay increase what they owe me; collect/borrow decrease it. */
export function isPositiveLedgerKind(kind: LoanLedgerKind): boolean {
  return kind === "lend" || kind === "repay";
}

/** Common emoji icons for budget items & quick-entry buttons. */
export const COMMON_ICONS = [
  "⚡",
  "🔥",
  "💧",
  "📱",
  "🌐",
  "🏠",
  "🛡️",
  "🚗",
  "💳",
  "📺",
  "☕",
  "🛒",
  "⚖️",
  "🧧",
  "🎁",
  "🏥",
] as const;

/** Human-friendly emoji icon for an account type. */
export function accountIcon(type: string | null | undefined): string {
  if (type === "credit") return "💳";
  if (type === "cash") return "💵";
  if (type === "investment" || type === "broker") return "📈";
  if (type === "loan") return "🏠";
  return "🏦";
}
