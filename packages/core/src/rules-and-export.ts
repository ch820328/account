import { money, toDecimalString } from "@acc/money";

export interface UserCategorizationRule {
  id: string;
  name: string;
  pattern: string;
  matchType: "contains" | "regex";
  categoryId: string;
  noteOverride?: string | null;
  priority: number;
  enabled: boolean;
}

export interface RuleMatchResult {
  ruleId: string;
  ruleName: string;
  categoryId: string;
  noteOverride: string | null;
}

/**
 * Matches a transaction description (statementSummary / note) against user-defined rules
 * ordered by ascending priority (lower number = higher precedence).
 * - `contains`: comma-separated keywords (case-insensitive NFKC substring match).
 * - `regex`: case-insensitive JavaScript RegExp (invalid patterns fail safely).
 */
export function matchCategorizationRule(
  text: string | null | undefined,
  rules: UserCategorizationRule[],
): RuleMatchResult | null {
  if (!text) return null;
  const normalized = text.normalize("NFKC").trim();
  if (!normalized) return null;
  const lower = normalized.toLowerCase();

  const sorted = [...rules]
    .filter((r) => r.enabled && r.pattern.trim().length > 0)
    .sort((a, b) => a.priority - b.priority);

  for (const rule of sorted) {
    if (rule.matchType === "regex") {
      try {
        const re = new RegExp(rule.pattern, "i");
        if (re.test(normalized)) {
          return {
            ruleId: rule.id,
            ruleName: rule.name,
            categoryId: rule.categoryId,
            noteOverride: rule.noteOverride ?? null,
          };
        }
      } catch {
        // Ignore malformed regex safely
      }
    } else {
      const keywords = rule.pattern
        .split(/[,，\n]/)
        .map((k) => k.normalize("NFKC").trim().toLowerCase())
        .filter(Boolean);
      if (keywords.some((kw) => lower.includes(kw))) {
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          categoryId: rule.categoryId,
          noteOverride: rule.noteOverride ?? null,
        };
      }
    }
  }
  return null;
}

export interface SplitLineInput {
  categoryId: string | null;
  amountMinor: bigint;
  note?: string | null;
}

export function validateSplitsTotal(
  parentAmountMinor: bigint,
  splits: SplitLineInput[],
): { ok: true } | { ok: false; error: string } {
  if (splits.length < 2) {
    return { ok: false, error: "拆帳至少需要 2 筆明細" };
  }
  let sum = 0n;
  for (const s of splits) {
    if (s.amountMinor <= 0n) {
      return { ok: false, error: "每筆拆帳金額必須大於 0" };
    }
    sum += s.amountMinor;
  }
  if (sum !== parentAmountMinor) {
    const diff = Number(parentAmountMinor - sum) / 100;
    return {
      ok: false,
      error: `拆帳總和與原交易金額不符（差額 ${diff >= 0 ? "+" : ""}${diff.toFixed(2)}）`,
    };
  }
  return { ok: true };
}

export interface ExportTransactionRow {
  occurredAt: string;
  type: string;
  accountName: string;
  transferAccountName?: string | null;
  categoryName?: string | null;
  amountMinor: bigint;
  currency: string;
  statementSummary?: string | null;
  note?: string | null;
  tags?: string[];
  source: string;
  isPaid: boolean;
}

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

/**
 * Generates an Excel-compatible UTF-8 BOM CSV string for user data portability.
 */
export function buildTransactionsCsv(rows: ExportTransactionRow[]): string {
  const headers = [
    "日期",
    "類型",
    "帳戶",
    "轉入帳戶",
    "分類",
    "金額",
    "幣別",
    "帳單摘要",
    "備註",
    "標籤",
    "來源",
    "已繳清",
  ];
  const lines = [headers.join(",")];
  for (const r of rows) {
    const rawMajor = Number(toDecimalString(money(r.amountMinor, r.currency)));
    const major = r.currency.toUpperCase() === "TWD" ? Math.round(rawMajor).toString() : toDecimalString(money(r.amountMinor, r.currency));
    const cells = [
      r.occurredAt.slice(0, 10),
      r.type,
      r.accountName,
      r.transferAccountName ?? "",
      r.categoryName ?? "",
      major,
      r.currency,
      r.statementSummary ?? "",
      r.note ?? "",
      (r.tags ?? []).join(" "),
      r.source,
      r.isPaid ? "是" : "否",
    ];
    lines.push(cells.map(escapeCsvCell).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}`;
}
