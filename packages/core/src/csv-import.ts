import { type Database, accounts, annualBudgets, categories, categorizationRules, transactions } from "@acc/db";
import { and, asc, eq, gte, isNull, lt, lte, ne, or } from "drizzle-orm";
import { matchAnnualBudgetTx, parseMatchKeywords } from "./annual-budgets";
import { guessCategoryFromMerchant } from "./categories";
import { getTaipeiDateIso, getTaipeiDateParts } from "./dates";
import { matchCategorizationRule } from "./rules-and-export";

export interface CsvImportRowInput {
  occurredAt: string | Date;
  amountMinor: bigint | string;
  type?: "income" | "expense" | "transfer";
  /** Bank / credit-card statement merchant summary (stored in `statementSummary` and used for dedup). */
  statementSummary?: string;
  /** Legacy alias for `statementSummary` when importing CSV rows (or personal memo if `statementSummary` is also provided). */
  note?: string;
  currency?: string;
  statementMonth?: string | null;
}

export interface CsvImportOptions {
  userId: string;
  accountId: string;
  rows: CsvImportRowInput[];
  /** Default source for newly inserted rows when not recognized as installment (default: "csv"). */
  defaultSource?: "csv" | "manual";
  /**
   * When importing an official billed statement OR an unbilled export that contains a prior-cycle
   * payment record (e.g. 網銀行動繳 -42,507), automatically mark all unpaid transactions from earlier
   * cycles (`< settleBeforeStatementMonth`) as `isPaid = true`.
   */
  markPriorStatementsPaid?: boolean;
  /** Statement month ("YYYY-MM") of the imported batch (written to matched/new rows when provided). */
  statementMonth?: string | null;
  /** Optional explicit cutoff month for settling prior cycles (defaults to `statementMonth`). */
  settleBeforeStatementMonth?: string | null;
}

export interface PotentialDuplicateWarning {
  importedDate: string;
  importedNote: string;
  importedAmountMinor: string;
  existingDate: string;
  existingAccountName: string;
  existingNote: string;
  existingAmountMinor: string;
  reason: string;
}

export interface CsvImportResult {
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  totalCount: number;
  settledPriorCycles: boolean;
  potentialDuplicates: PotentialDuplicateWarning[];
}

/** Normalize merchant note for deduplication across unbilled vs billed CSV exports. */
export function normalizeNoteForDedup(note: string | null | undefined): string {
  if (!note) return "";
  return note
    .normalize("NFKC")
    .replace(/\s*\('?\d{4}\)$/, "") // strip trailing card last 4 digits e.g. (9441) or ('0255)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Detect generic bank placeholder descriptions (often shown on unbilled rows before clearing). */
export function isPlaceholderNote(note: string | null | undefined): boolean {
  if (!note) return false;
  const cleaned = note.replace(/\s*\('?\d{4}\)$/, "").trim();
  return /^(生活消費|連鎖商店消費|美食外食|百貨公司消費|一般消費|餐飲消費|交通運輸)/.test(cleaned);
}

/** Extract trailing 4-digit card suffix e.g. `(9441)` or `('0255)` from a note. */
export function extractCardDigits(note: string | null | undefined): string | null {
  if (!note) return null;
  const match = note.match(/\('?(\d{4})\)$/);
  return match?.[1] ?? null;
}

/** Infer transaction source from merchant note ("installment" for bank installment rows, else defaultSource). */
export function inferCsvTransactionSource(
  note: string,
  defaultSource: "csv" | "manual" = "csv",
): "csv" | "manual" | "installment" {
  const normalized = note.normalize("NFKC");
  if (
    normalized.includes("分期") ||
    /單筆\d{2}[-－]\d{2}/.test(normalized) ||
    /\(\d{2}\/\d{2}\)/.test(normalized)
  ) {
    return "installment";
  }
  return defaultSource;
}

/**
 * Pure helper to detect potential cross-account duplicates when importing new transactions:
 *  1. Same exact amount on another account within ±20 days (e.g. $381 water bill on bank vs credit CSV)
 *  2. Same annual budget item matched on another account within ±20 days (e.g. $1,000 manual vs $962 credit card land tax)
 */
export function detectCrossAccountDuplicates(params: {
  inserted: {
    accountId: string;
    categoryId: string | null;
    type: string;
    amountMinor: bigint;
    occurredAt: Date;
    statementSummary?: string | null;
    note: string | null;
  }[];
  otherAccountTxs: {
    accountId: string;
    accountName: string;
    categoryId: string | null;
    amountMinor: bigint;
    occurredAt: Date;
    statementSummary?: string | null;
    note: string | null;
  }[];
  budgets: {
    name: string;
    accountId: string | null;
    categoryId: string | null;
    allocationType: string;
    matchPattern: string | null;
  }[];
  catMap?: Map<string, { id: string; parentId: string | null }>;
  windowDays?: number;
}): PotentialDuplicateWarning[] {
  const { inserted, otherAccountTxs, budgets, catMap, windowDays = 20 } = params;
  const maxDiffMs = windowDays * 86400 * 1000;
  const warnings: PotentialDuplicateWarning[] = [];
  const seenPairs = new Set<string>();

  const preparedBudgets = budgets.map((b) => ({
    budget: b,
    keywords: parseMatchKeywords(b.matchPattern),
  }));

  for (const ins of inserted) {
    if (ins.type !== "expense") continue;
    const insDate = getTaipeiDateIso(ins.occurredAt);
    const insTs = ins.occurredAt.getTime();

    const insMatchedBudgets = preparedBudgets.filter(({ budget, keywords }) =>
      matchAnnualBudgetTx(ins, budget, keywords, catMap),
    );

    for (const other of otherAccountTxs) {
      if (Math.abs(insTs - other.occurredAt.getTime()) > maxDiffMs) continue;

      let reason: string | null = null;

      // Priority 1: Both match the exact same annual budget item (catches $1,000 est vs $962 actual)
      for (const { budget, keywords } of insMatchedBudgets) {
        if (matchAnnualBudgetTx(other, budget, keywords, catMap)) {
          reason = `同年度預算項目「${budget.name}」`;
          break;
        }
      }

      // Priority 2: Exact same amount across different accounts (catches $381 bank vs $381 credit)
      if (!reason && ins.amountMinor === other.amountMinor && ins.amountMinor > 0n) {
        reason = "跨帳戶同金額";
      }

      if (reason) {
        const insLabel = ins.statementSummary || ins.note || "(無摘要)";
        const otherLabel = other.statementSummary || other.note || "(無摘要)";
        const pairKey = `${insDate}|${insLabel}|${other.accountId}|${getTaipeiDateIso(other.occurredAt)}|${otherLabel}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        warnings.push({
          importedDate: insDate,
          importedNote: insLabel,
          importedAmountMinor: ins.amountMinor.toString(),
          existingDate: getTaipeiDateIso(other.occurredAt),
          existingAccountName: other.accountName,
          existingNote: otherLabel,
          existingAmountMinor: other.amountMinor.toString(),
          reason,
        });
      }
    }
  }

  return warnings;
}

function parseOccurredAt(raw: string | Date): Date {
  if (raw instanceof Date) return raw;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T12:00:00+08:00`);
  }
  return new Date(trimmed);
}

/**
 * Unified transaction import engine used by BOTH the Web CSV modal (`transactions.importCsv`)
 * and CLI scripts (`import-ctbc.ts`):
 * - Deduplicates against existing transactions (±1 day window, exact amount, card suffix, fuzzy note)
 * - Upgrades matched unbilled / placeholder entries when an official billed statement arrives
 * - Auto-categorizes via `guessCategoryFromMerchant`
 * - Tags installment lines as `source: "installment"`, regular rows as `source: "csv"`
 * - Optionally marks earlier unpaid statement cycles as `isPaid = true` when importing a billed statement
 */
export async function importAccountTransactions(
  db: Database,
  options: CsvImportOptions,
): Promise<CsvImportResult> {
  const {
    userId,
    accountId,
    rows,
    defaultSource = "csv",
    markPriorStatementsPaid = false,
    statementMonth: batchStatementMonth = null,
    settleBeforeStatementMonth = null,
  } = options;
  const settleCutoffMonth = settleBeforeStatementMonth ?? batchStatementMonth;

  const [acct] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .limit(1);
  if (!acct) {
    throw new Error("找不到指定的帳戶");
  }

  if (rows.length === 0) {
    return {
      importedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      totalCount: 0,
      settledPriorCycles: false,
      potentialDuplicates: [],
    };
  }

  const parsedDates = rows.map((r) => parseOccurredAt(r.occurredAt));
  const minTs = Math.min(...parsedDates.map((d) => d.getTime()));
  const maxTs = Math.max(...parsedDates.map((d) => d.getTime()));
  const queryStart = new Date(minTs - 2 * 86400 * 1000);
  const queryEnd = new Date(maxTs + 2 * 86400 * 1000);

  const [existingTxs, userCategories, userRules] = await Promise.all([
    db
      .select({
        id: transactions.id,
        type: transactions.type,
        occurredAt: transactions.occurredAt,
        amountMinor: transactions.amountMinor,
        statementSummary: transactions.statementSummary,
        note: transactions.note,
        categoryId: transactions.categoryId,
        statementMonth: transactions.statementMonth,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.accountId, accountId),
          isNull(transactions.deletedAt),
          gte(transactions.occurredAt, queryStart),
          lte(transactions.occurredAt, queryEnd),
        ),
      ),
    db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.userId, userId)),
    db
      .select()
      .from(categorizationRules)
      .where(and(eq(categorizationRules.userId, userId), eq(categorizationRules.enabled, true)))
      .orderBy(asc(categorizationRules.priority)),
  ]);

  const classifyText = (text: string) => {
    const ruleHit = matchCategorizationRule(text, userRules);
    if (ruleHit) return { categoryId: ruleHit.categoryId, noteOverride: ruleHit.noteOverride };
    return { categoryId: guessCategoryFromMerchant(text, userCategories), noteOverride: null };
  };

  // Index existing transactions by Taipei date + amount for fast lookup, plus keep list for ±24h tolerance
  const existingByAmount = new Map<string, typeof existingTxs>();
  for (const ex of existingTxs) {
    const key = ex.amountMinor.toString();
    const list = existingByAmount.get(key);
    if (list) list.push(ex);
    else existingByAmount.set(key, [ex]);
  }

  const consumedExistingIds = new Set<string>();
  const toInsert: (typeof transactions.$inferInsert)[] = [];
  const toUpdate: {
    id: string;
    statementSummary: string | null;
    categoryId: string | null;
    statementMonth: string | null;
  }[] = [];

  let skippedCount = 0;
  let updatedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const d = parsedDates[i]!;
    const dStr = getTaipeiDateIso(d);
    const amountMinor =
      typeof row.amountMinor === "bigint" ? row.amountMinor : BigInt(row.amountMinor);
    // Bank/CSV merchant description always goes into `statementSummary`; user `note` stays untouched.
    const summaryTrimmed = (row.statementSummary ?? row.note ?? "").trim();
    const userNoteTrimmed = row.statementSummary ? (row.note ?? "").trim() : "";
    const incomingStmt = row.statementMonth ?? batchStatementMonth ?? null;

    const rowType = row.type ?? "expense";
    const sameAmountCandidates = (existingByAmount.get(amountMinor.toString()) ?? []).filter((c) => {
      if (consumedExistingIds.has(c.id)) return false;
      if (c.type !== rowType) return false;
      const cDateStr = getTaipeiDateIso(c.occurredAt);
      if (cDateStr === dStr) return true;
      return Math.abs(c.occurredAt.getTime() - d.getTime()) < 24 * 3600 * 1000;
    });

    const newCard = extractCardDigits(summaryTrimmed);
    const normNew = normalizeNoteForDedup(summaryTrimmed);

    // Always deduplicate against `statementSummary` (falling back to legacy `note` only if `statementSummary` is null)
    const getCompareText = (c: { statementSummary: string | null; note: string | null }) =>
      c.statementSummary ?? c.note;

    // Pass 1: exact normalized statement summary + card match
    let matched = sameAmountCandidates.find((c) => {
      const existingSummary = getCompareText(c);
      const cCard = extractCardDigits(existingSummary);
      if (newCard && cCard && newCard !== cCard) return false;
      return normalizeNoteForDedup(existingSummary) === normNew;
    });

    // Pass 2: fuzzy substring match or placeholder replacement
    if (!matched) {
      matched = sameAmountCandidates.find((c) => {
        const existingSummary = getCompareText(c);
        const cCard = extractCardDigits(existingSummary);
        if (newCard && cCard && newCard !== cCard) return false;
        const normC = normalizeNoteForDedup(existingSummary);
        const cIsPlaceholder = isPlaceholderNote(existingSummary);
        const newIsPlaceholder = isPlaceholderNote(summaryTrimmed);
        if (cIsPlaceholder || newIsPlaceholder) return true;
        if (normC && normNew && (normC.includes(normNew) || normNew.includes(normC))) return true;
        return false;
      });
    }

    if (matched) {
      consumedExistingIds.add(matched.id);

      const matchedSummary = getCompareText(matched);
      const hasBetterSummary = isPlaceholderNote(matchedSummary) && !isPlaceholderNote(summaryTrimmed);
      const needsBackfillSummary = !matched.statementSummary && Boolean(summaryTrimmed);
      const needsStatementUpgrade = Boolean(
        incomingStmt &&
          (!matched.statementMonth || (batchStatementMonth && matched.statementMonth !== incomingStmt)),
      );

      if (hasBetterSummary || needsStatementUpgrade || needsBackfillSummary) {
        const upgradedSummary =
          hasBetterSummary || needsStatementUpgrade || needsBackfillSummary
            ? summaryTrimmed || matchedSummary
            : matchedSummary;
        const nextCat =
          hasBetterSummary || !matched.categoryId
            ? classifyText(upgradedSummary ?? "").categoryId ?? matched.categoryId
            : matched.categoryId;
        toUpdate.push({
          id: matched.id,
          statementSummary: upgradedSummary,
          categoryId: nextCat,
          statementMonth: incomingStmt || matched.statementMonth || null,
        });
        updatedCount++;
      } else {
        skippedCount++;
      }
      continue;
    }

    const classified = classifyText(summaryTrimmed);
    toInsert.push({
      userId,
      accountId,
      categoryId: classified.categoryId,
      type: row.type ?? "expense",
      amountMinor,
      currency: row.currency || acct.currency,
      occurredAt: d,
      statementSummary: summaryTrimmed || null,
      note: userNoteTrimmed || classified.noteOverride || null,
      source: inferCsvTransactionSource(summaryTrimmed, defaultSource),
      statementMonth: incomingStmt,
    });
  }

  let settledPriorCycles = false;

  await db.transaction(async (tx) => {
    for (const u of toUpdate) {
      await tx
        .update(transactions)
        .set({
          statementSummary: u.statementSummary,
          categoryId: u.categoryId,
          statementMonth: u.statementMonth,
        })
        .where(eq(transactions.id, u.id));
    }

    if (toInsert.length > 0) {
      await tx.insert(transactions).values(toInsert);
    }

    if (markPriorStatementsPaid && settleCutoffMonth && acct.type === "credit") {
      await tx
        .update(transactions)
        .set({ isPaid: true })
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.accountId, accountId),
            eq(transactions.isPaid, false),
            or(
              lt(transactions.statementMonth, settleCutoffMonth),
              and(
                or(isNull(transactions.statementMonth), eq(transactions.statementMonth, "")),
                lt(transactions.occurredAt, new Date(minTs)),
              ),
            ),
          ),
        );
      settledPriorCycles = true;
    }
  });

  // Check newly inserted expenses against other accounts & annual budgets for potential cross-account duplicates
  let potentialDuplicates: PotentialDuplicateWarning[] = [];
  if (toInsert.length > 0) {
    const dupStart = new Date(minTs - 20 * 86400 * 1000);
    const dupEnd = new Date(maxTs + 20 * 86400 * 1000);
    const targetYear = getTaipeiDateParts(new Date(maxTs)).year;

    const [otherAccountTxs, userBudgets, allCats] = await Promise.all([
      db
        .select({
          accountId: transactions.accountId,
          accountName: accounts.name,
          categoryId: transactions.categoryId,
          amountMinor: transactions.amountMinor,
          occurredAt: transactions.occurredAt,
          statementSummary: transactions.statementSummary,
          note: transactions.note,
        })
        .from(transactions)
        .innerJoin(accounts, eq(transactions.accountId, accounts.id))
        .where(
          and(
            eq(transactions.userId, userId),
            ne(transactions.accountId, accountId),
            eq(transactions.type, "expense"),
            gte(transactions.occurredAt, dupStart),
            lte(transactions.occurredAt, dupEnd),
          ),
        ),
      db
        .select({
          name: annualBudgets.name,
          accountId: annualBudgets.accountId,
          categoryId: annualBudgets.categoryId,
          allocationType: annualBudgets.allocationType,
          matchPattern: annualBudgets.matchPattern,
        })
        .from(annualBudgets)
        .where(eq(annualBudgets.userId, userId)),
      db
        .select({ id: categories.id, parentId: categories.parentId })
        .from(categories)
        .where(eq(categories.userId, userId)),
    ]);

    const catMap = new Map(allCats.map((c) => [c.id, c]));
    potentialDuplicates = detectCrossAccountDuplicates({
      inserted: toInsert.map((t) => ({
        accountId: t.accountId,
        categoryId: t.categoryId ?? null,
        type: t.type,
        amountMinor: t.amountMinor,
        occurredAt: t.occurredAt ?? new Date(),
        statementSummary: t.statementSummary ?? null,
        note: t.note ?? null,
      })),
      otherAccountTxs,
      budgets: userBudgets,
      catMap,
    });
  }

  return {
    importedCount: toInsert.length,
    updatedCount,
    skippedCount: skippedCount + updatedCount,
    totalCount: rows.length,
    settledPriorCycles,
    potentialDuplicates,
  };
}
