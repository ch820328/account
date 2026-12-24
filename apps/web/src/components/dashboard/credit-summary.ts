import { currencyExponent } from "@acc/money";

export interface CreditSummaryTransaction {
  id: string;
  accountId?: string | null;
  accountName?: string | null;
  note?: string | null;
  statementSummary?: string | null;
  amountMinor: bigint | string | number;
  currency: string;
}

export interface CreditCardSummary {
  key: string;
  accountName: string;
  totalBaseMinor: bigint;
  count: number;
  topItems: Array<{ label: string; baseMinor: bigint }>;
}

export interface FinalInstallmentItem {
  id: string;
  label: string;
  baseMinor: bigint;
  progressText: string;
}

export interface FinalInstallmentSummary {
  items: FinalInstallmentItem[];
  totalBaseMinor: bigint;
}

/**
 * Convert a transaction's minor-unit amount to the base currency's minor units,
 * respecting zero-decimal currencies (e.g. JPY, KRW).
 */
export function convertToBaseMinor(
  amountMinor: bigint | string | number,
  currency: string,
  baseCurrency: string,
  fxRates?: Map<string, number>,
): bigint {
  const raw = BigInt(amountMinor);
  const srcCur = (currency || baseCurrency).toUpperCase();
  const dstCur = (baseCurrency || "TWD").toUpperCase();
  if (srcCur === dstCur) return raw;

  const rate = fxRates?.get(srcCur);
  if (!rate || !Number.isFinite(rate) || rate <= 0) return raw;

  const srcExp = currencyExponent(srcCur);
  const dstExp = currencyExponent(dstCur);
  const major = Number(raw) / 10 ** srcExp;
  return BigInt(Math.round(major * rate * 10 ** dstExp));
}

function txDisplayLabel(t: CreditSummaryTransaction): string {
  const label = (t.note || t.statementSummary || "").trim();
  return label || "信用卡消費";
}

/**
 * Dynamically aggregate credit card expenses by card account with top expense items.
 */
export function summarizeCreditTransactionsByCard(
  items: CreditSummaryTransaction[],
  baseCurrency: string,
  fxRates?: Map<string, number>,
): CreditCardSummary[] {
  const byCard = new Map<
    string,
    {
      key: string;
      accountName: string;
      totalBaseMinor: bigint;
      count: number;
      entries: Array<{ label: string; baseMinor: bigint }>;
    }
  >();

  for (const t of items) {
    const accountName = (t.accountName || "").trim() || "信用卡";
    const key = t.accountId || accountName;
    const baseMinor = convertToBaseMinor(t.amountMinor, t.currency, baseCurrency, fxRates);
    const existing = byCard.get(key);
    if (existing) {
      existing.totalBaseMinor += baseMinor;
      existing.count += 1;
      existing.entries.push({ label: txDisplayLabel(t), baseMinor });
    } else {
      byCard.set(key, {
        key,
        accountName,
        totalBaseMinor: baseMinor,
        count: 1,
        entries: [{ label: txDisplayLabel(t), baseMinor }],
      });
    }
  }

  return Array.from(byCard.values())
    .sort((a, b) => (b.totalBaseMinor > a.totalBaseMinor ? 1 : b.totalBaseMinor < a.totalBaseMinor ? -1 : 0))
    .map((group) => {
      const topItems = [...group.entries]
        .sort((a, b) => (b.baseMinor > a.baseMinor ? 1 : b.baseMinor < a.baseMinor ? -1 : 0))
        .slice(0, 3);
      return {
        key: group.key,
        accountName: group.accountName,
        totalBaseMinor: group.totalBaseMinor,
        count: group.count,
        topItems,
      };
    });
}

const FINAL_INSTALLMENT_REGEX =
  /(?:分期[^\d]{0,6}|第\s*)(\d{1,2})\s*[-/]\s*(\d{1,2})(?:\s*期)?|(\d{1,2})\s*[-/]\s*(\d{1,2})\s*期/;

/**
 * Detect installment transactions that are on their final payment (e.g. 06/06, 12-12期).
 */
export function detectFinalInstallments(
  items: CreditSummaryTransaction[],
  baseCurrency: string,
  fxRates?: Map<string, number>,
): FinalInstallmentSummary {
  const matched: FinalInstallmentItem[] = [];
  let totalBaseMinor = 0n;

  for (const t of items) {
    const haystack = `${t.note || ""} ${t.statementSummary || ""}`;
    const m = haystack.match(FINAL_INSTALLMENT_REGEX);
    if (!m) continue;
    const curStr = m[1] ?? m[3];
    const totStr = m[2] ?? m[4];
    const cur = Number(curStr);
    const tot = Number(totStr);
    if (!Number.isInteger(cur) || !Number.isInteger(tot)) continue;
    if (cur !== tot || tot < 2 || tot > 60) continue;

    const baseMinor = convertToBaseMinor(t.amountMinor, t.currency, baseCurrency, fxRates);
    totalBaseMinor += baseMinor;
    matched.push({
      id: t.id,
      label: txDisplayLabel(t),
      baseMinor,
      progressText: `${String(cur).padStart(2, "0")}/${String(tot).padStart(2, "0")}`,
    });
  }

  matched.sort((a, b) => (b.baseMinor > a.baseMinor ? 1 : b.baseMinor < a.baseMinor ? -1 : 0));
  return { items: matched, totalBaseMinor };
}
