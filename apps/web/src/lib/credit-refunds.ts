/**
 * Client-side helper matching `findRefundedCreditPairIds` in `@acc/core`:
 * Identifies exact charge + refund pairs on credit card accounts so modals can
 * cancel them out of active expenses while keeping both rows in DB for CSV dedup.
 */

export interface RefundMatchableTx {
  id: string;
  accountId?: string | null;
  accountType?: string | null;
  type: string;
  amountMinor: bigint | string | number;
  currency?: string | null;
  occurredAt: Date | string;
  statementMonth?: string | null;
  statementSummary?: string | null;
  note?: string | null;
}

function normalizeMerchant(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .normalize("NFKC")
    .replace(/\s*\('?\d{4}\)$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function partitionRefundedCreditPairs<T extends RefundMatchableTx>(
  txs: T[],
): {
  refundedExpenseIds: Set<string>;
  matchedRefundIds: Set<string>;
  refundedPairs: { expense: T; refund: T }[];
} {
  const refundedExpenseIds = new Set<string>();
  const matchedRefundIds = new Set<string>();
  const refundedPairs: { expense: T; refund: T }[] = [];

  const creditRefunds = txs.filter(
    (t) => t.type === "income" && t.accountType === "credit" && BigInt(t.amountMinor) > 0n,
  );
  if (creditRefunds.length === 0) {
    return { refundedExpenseIds, matchedRefundIds, refundedPairs };
  }

  const creditExpenses = txs.filter(
    (t) => t.type === "expense" && t.accountType === "credit" && BigInt(t.amountMinor) > 0n,
  );

  const maxDiffMs = 45 * 86400 * 1000;

  for (const ref of creditRefunds) {
    const refAmt = BigInt(ref.amountMinor);
    const refTs = new Date(ref.occurredAt).getTime();
    const refNorm = normalizeMerchant(ref.statementSummary ?? ref.note);
    const refCur = (ref.currency || "TWD").toUpperCase();

    const candidates = creditExpenses.filter((exp) => {
      if (refundedExpenseIds.has(exp.id)) return false;
      if (exp.accountId !== ref.accountId) return false;
      if (BigInt(exp.amountMinor) !== refAmt) return false;
      if ((exp.currency || "TWD").toUpperCase() !== refCur) return false;
      const sameStmt =
        Boolean(ref.statementMonth) &&
        Boolean(exp.statementMonth) &&
        ref.statementMonth === exp.statementMonth;
      const expTs = new Date(exp.occurredAt).getTime();
      if (!sameStmt && Math.abs(refTs - expTs) > maxDiffMs) return false;
      return true;
    });

    if (candidates.length === 0) continue;

    let matched = candidates.find((exp) => {
      const expNorm = normalizeMerchant(exp.statementSummary ?? exp.note);
      if (!refNorm || !expNorm) return false;
      return expNorm === refNorm || expNorm.includes(refNorm) || refNorm.includes(expNorm);
    });

    // Strict fallback (T5-4): only match within 24h when BOTH sides lack merchant text;
    // never blindly cancel two different merchants that happen to share the same amount within 24h.
    if (!matched && !refNorm) {
      matched = candidates.find((exp) => {
        const expNorm = normalizeMerchant(exp.statementSummary ?? exp.note);
        if (expNorm) return false;
        const expTs = new Date(exp.occurredAt).getTime();
        return Math.abs(refTs - expTs) <= 24 * 3600 * 1000;
      });
    }

    if (matched) {
      refundedExpenseIds.add(matched.id);
      matchedRefundIds.add(ref.id);
      refundedPairs.push({ expense: matched, refund: ref });
    }
  }

  return { refundedExpenseIds, matchedRefundIds, refundedPairs };
}
