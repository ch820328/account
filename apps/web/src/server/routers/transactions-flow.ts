import {
  accounts,
  categories,
  transactions,
  type Database,
} from "@acc/db";
import {
  buildMonthRangeTxFilter,
  buildMonthTxFilter,
  computeAnnualBudgetList,
  evaluatePendingBudgetMonth,
  extractBillingPeriodFromNote,
  findRefundedCreditPairIds,
  fxRateToBase,
  getAccountBalances,
  getAccountingDateParts,
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getBaseCurrency,
  getUserPaydayDay,
  getUtilityKeyword,
  getVestedRsuValuation,
  isCashAllowanceInternalExpense,
  latestFxRates,
  netExpenseMinor,
  offsetMonthKey,
  prorateAmountByPeriodMonths,
  stripCategoryIcon,
  toBaseMinor,
  upcomingScheduled,
} from "@acc/core";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";

export async function computeAccountFlowSummary(
  db: Database,
  userId: string,
  input: { month: string; baseCurrency?: string },
) {
  const base = (input.baseCurrency || getBaseCurrency()).toUpperCase();
  const paydayDay = await getUserPaydayDay(db, userId);
  const targetYear = Number(input.month.slice(0, 4)) || getAccountingDateParts(new Date(), paydayDay).year;
  const targetMonthNum = Number(input.month.slice(5, 7)) || getAccountingDateParts(new Date(), paydayDay).month;
  const nowDate = new Date();
  const currentMonthKey = getAccountingMonthKey(nowDate, paydayDay);
  const isHistoricalMonth = input.month < currentMonthKey;
  const { start: selectedMonthStart, end: selectedMonthEnd } = getAccountingMonthBounds(input.month, paydayDay);
  const periodWindowStart = new Date(selectedMonthStart.getTime() - 15 * 86_400_000);
  const periodWindowEnd = new Date(selectedMonthEnd.getTime() + 180 * 86_400_000);

  const [
    balRows,
    rawAccounts,
    allCats,
    monthTxs,
    periodTaggedTxs,
    afterMonthTxs,
    rates,
    upcomingList,
    annualBudgetComputed,
  ] = await Promise.all([
    getAccountBalances(db, userId),
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.type,
        currency: accounts.currency,
        bankCode: accounts.bankCode,
        parentId: accounts.parentId,
        repaymentDay: accounts.repaymentDay,
        archived: accounts.archived,
      })
      .from(accounts)
      .where(eq(accounts.userId, userId)),
    db
      .select({ id: categories.id, name: categories.name, parentId: categories.parentId })
      .from(categories)
      .where(eq(categories.userId, userId)),
    db
      .select({
        id: transactions.id,
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        reimbursableMinor: transactions.reimbursableMinor,
        isReimbursement: transactions.isReimbursement,
        expenseScope: transactions.expenseScope,
        fxRateToBase: transactions.fxRateToBase,
        currency: transactions.currency,
        occurredAt: transactions.occurredAt,
        accountId: transactions.accountId,
        transferAccountId: transactions.transferAccountId,
        fundingAccountId: transactions.fundingAccountId,
        categoryId: transactions.categoryId,
        statementMonth: transactions.statementMonth,
        statementSummary: transactions.statementSummary,
        note: transactions.note,
        source: transactions.source,
        accountType: accounts.type,
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(and(eq(transactions.userId, userId), buildMonthTxFilter(input.month, paydayDay))),
    db
      .select({
        id: transactions.id,
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        reimbursableMinor: transactions.reimbursableMinor,
        expenseScope: transactions.expenseScope,
        fxRateToBase: transactions.fxRateToBase,
        currency: transactions.currency,
        occurredAt: transactions.occurredAt,
        accountId: transactions.accountId,
        fundingAccountId: transactions.fundingAccountId,
        categoryId: transactions.categoryId,
        statementMonth: transactions.statementMonth,
        statementSummary: transactions.statementSummary,
        note: transactions.note,
        accountType: accounts.type,
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(
        and(
          eq(transactions.userId, userId),
          isNull(transactions.deletedAt),
          eq(transactions.type, "expense"),
          or(
            ilike(transactions.note, "%[計費區間:%"),
            ilike(transactions.note, "%[計費週期:%"),
            ilike(transactions.note, "%[期間:%"),
            ilike(transactions.note, "%[週期:%"),
          ),
          gte(transactions.occurredAt, periodWindowStart),
          lt(transactions.occurredAt, periodWindowEnd),
        ),
      )
      .orderBy(desc(transactions.occurredAt)),
    isHistoricalMonth
      ? db
          .select({
            type: transactions.type,
            amountMinor: transactions.amountMinor,
            transferAmountMinor: transactions.transferAmountMinor,
            currency: transactions.currency,
            accountId: transactions.accountId,
            transferAccountId: transactions.transferAccountId,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, userId),
              isNull(transactions.deletedAt),
              gte(transactions.occurredAt, selectedMonthEnd),
              lte(transactions.occurredAt, nowDate),
            ),
          )
      : Promise.resolve([]),
    latestFxRates(db),
    upcomingScheduled(db, userId, 65),
    computeAnnualBudgetList(db, userId, targetYear),
  ]);

  const balById = new Map<string, bigint>();
  for (const b of balRows) {
    balById.set(b.accountId, toBaseMinor(b.balanceMinor, b.currency, base, rates));
  }

  const accById = new Map(rawAccounts.map((a) => [a.id, a]));
  const catById = new Map(allCats.map((c) => [c.id, c]));
  const resolveRootCatId = (catId: string | null): string => {
    if (!catId) return "__uncategorized__";
    let curr = catById.get(catId);
    const visited = new Set<string>();
    while (curr?.parentId && !visited.has(curr.parentId)) {
      visited.add(curr.parentId);
      const p = catById.get(curr.parentId);
      if (!p) break;
      curr = p;
    }
    return curr?.id ?? "__uncategorized__";
  };

  // Asset accounts eligible as funding pools (non-archived, non-credit, non-loan)
  const assetAccounts = rawAccounts.filter(
    (a) => !a.archived && a.type !== "credit" && a.type !== "loan",
  );
  const assetIdSet = new Set(assetAccounts.map((a) => a.id));

  // Historical month back-calculation from current balance anchor:
  // historicalEndBal = currentBal - inflowsAfterMonth + outflowsAfterMonth (direct bank/cash movements only)
  if (isHistoricalMonth && afterMonthTxs.length > 0) {
    for (const t of afterMonthTxs) {
      const baseAmt = toBaseMinor(t.amountMinor, t.currency, base, rates);
      if (assetIdSet.has(t.accountId)) {
        if (t.type === "income") {
          balById.set(t.accountId, (balById.get(t.accountId) ?? 0n) - baseAmt);
        } else if (t.type === "expense" || t.type === "transfer") {
          balById.set(t.accountId, (balById.get(t.accountId) ?? 0n) + baseAmt);
        }
      }
      if (t.type === "transfer" && t.transferAccountId && assetIdSet.has(t.transferAccountId)) {
        const destAcc = accById.get(t.transferAccountId);
        const destAmt = toBaseMinor(
          t.transferAmountMinor ?? t.amountMinor,
          destAcc?.currency ?? t.currency,
          base,
          rates,
        );
        balById.set(t.transferAccountId, (balById.get(t.transferAccountId) ?? 0n) - destAmt);
      }
    }
  }

  // Default funding account for credit card charges without explicit `fundingAccountId`:
  // 1) Match same bank by bankCode or shared 2+ char bank name prefix (e.g. 中信卡 -> 中信活存, 富邦卡 -> 富邦活存)
  // 2) Fallback to root bank account with highest balance
  const rootBanks = assetAccounts
    .filter((a) => !a.parentId && a.type === "bank")
    .sort((a, b) => Number((balById.get(b.id) ?? 0n) - (balById.get(a.id) ?? 0n)));
  const defaultFundingAccountId = rootBanks[0]?.id ?? assetAccounts[0]?.id ?? null;

  const resolveCreditDefaultBank = (creditAccId: string): string | null => {
    const card = accById.get(creditAccId);
    if (!card) return defaultFundingAccountId;
    if (card.bankCode) {
      const sameCode = rootBanks.find((b) => b.bankCode === card.bankCode);
      if (sameCode) return sameCode.id;
    }
    const cardPrefix = card.name.replace(/信用卡|卡/g, "").trim().slice(0, 2);
    if (cardPrefix.length >= 2) {
      const sameName = rootBanks.find((b) => b.name.includes(cardPrefix));
      if (sameName) return sameName.id;
    }
    return defaultFundingAccountId;
  };

  // Exclude refunded credit card pairs
  const { refundedExpenseIds, matchedRefundIds } = findRefundedCreditPairIds(
    monthTxs.map((t) => ({
      id: t.id,
      accountId: t.accountId,
      accountType: t.accountType,
      type: t.type,
      amountMinor: t.amountMinor,
      currency: t.currency,
      occurredAt: t.occurredAt,
      statementMonth: t.statementMonth,
      statementSummary: t.statementSummary,
      note: t.note,
    })),
  );

  const inflowByAccId = new Map<string, bigint>();
  const externalInflowByBankId = new Map<string, bigint>();
  const transferOutByBankId = new Map<string, bigint>();
  const transferInByBankId = new Map<string, bigint>();
  const interBankTransferMap = new Map<
    string,
    { fromBankId: string; toBankId: string; amountMinor: bigint }
  >();
  const scheduledTransferMap = new Map<
    string,
    {
      fromBankId: string;
      toBankId: string;
      amountMinor: bigint;
      items: { name: string; date: string; amountMinor: bigint }[];
    }
  >();
  const spentByAccId = new Map<string, bigint>();
  const directSpentByAccId = new Map<string, bigint>();
  const creditSpentByAccId = new Map<string, bigint>();
  const flowMap = new Map<
    string,
    {
      fundingAccountId: string;
      parentCategoryId: string;
      amountMinor: bigint;
      creditAmountMinor: bigint;
      directAmountMinor: bigint;
      subItemMap: Map<string, bigint>;
    }
  >();
  const scheduledFlowMap = new Map<
    string,
    {
      fundingAccountId: string;
      parentCategoryId: string;
      amountMinor: bigint;
      items: { name: string; date?: string; amountMinor: bigint }[];
    }
  >();
  const creditFlowMap = new Map<
    string,
    {
      creditCardId: string;
      parentCategoryId: string;
      amountMinor: bigint;
      subItemMap: Map<string, bigint>;
    }
  >();
  const scheduledCreditFlowMap = new Map<
    string,
    {
      creditCardId: string;
      parentCategoryId: string;
      amountMinor: bigint;
      items: { name: string; date?: string; amountMinor: bigint }[];
    }
  >();
  const billedByCardId = new Map<string, bigint>();
  const installmentByCardId = new Map<string, bigint>();
  const schedByCardId = new Map<string, bigint>();

  const isInstallmentTx = (tx: { source?: string | null; statementSummary?: string | null; note?: string | null }) => {
    if (tx.source === "installment") return true;
    const text = `${tx.statementSummary ?? ""} ${tx.note ?? ""}`;
    return /分期|單筆[０-９0-9]{2}[－-][０-９0-9]{2}/.test(text);
  };

  const addCreditFlow = (
    creditCardId: string,
    parentCategoryId: string,
    amt: bigint,
    subLabel?: string,
  ) => {
    if (amt <= 0n) return;
    billedByCardId.set(creditCardId, (billedByCardId.get(creditCardId) ?? 0n) + amt);
    const key = `${creditCardId}::${parentCategoryId}`;
    const label = subLabel || "其他";
    const prev = creditFlowMap.get(key);
    if (prev) {
      prev.amountMinor += amt;
      prev.subItemMap.set(label, (prev.subItemMap.get(label) ?? 0n) + amt);
    } else {
      const subItemMap = new Map<string, bigint>();
      subItemMap.set(label, amt);
      creditFlowMap.set(key, {
        creditCardId,
        parentCategoryId,
        amountMinor: amt,
        subItemMap,
      });
    }
  };

  const addScheduledCreditFlow = (
    creditCardId: string,
    parentCategoryId: string,
    amt: bigint,
    name: string,
    date?: string,
  ) => {
    if (amt <= 0n) return;
    schedByCardId.set(creditCardId, (schedByCardId.get(creditCardId) ?? 0n) + amt);
    const key = `${creditCardId}::${parentCategoryId}`;
    const prev = scheduledCreditFlowMap.get(key);
    if (prev) {
      prev.amountMinor += amt;
      prev.items.push({ name, date, amountMinor: amt });
    } else {
      scheduledCreditFlowMap.set(key, {
        creditCardId,
        parentCategoryId,
        amountMinor: amt,
        items: [{ name, date, amountMinor: amt }],
      });
    }
  };

  const addScheduledTransfer = (
    fromBankId: string,
    toBankId: string,
    amt: bigint,
    name: string,
    date: string,
  ) => {
    if (fromBankId === toBankId || amt <= 0n) return;
    const key = `${fromBankId}::${toBankId}`;
    const prev = scheduledTransferMap.get(key);
    if (prev) {
      prev.amountMinor += amt;
      prev.items.push({ name, date, amountMinor: amt });
    } else {
      scheduledTransferMap.set(key, {
        fromBankId,
        toBankId,
        amountMinor: amt,
        items: [{ name, date, amountMinor: amt }],
      });
    }
  };

  const addScheduledFlow = (
    fundingAccountId: string,
    parentCategoryId: string,
    amt: bigint,
    name: string,
    date?: string,
  ) => {
    if (amt <= 0n) return;
    const key = `${fundingAccountId}::${parentCategoryId}`;
    const prev = scheduledFlowMap.get(key);
    if (prev) {
      prev.amountMinor += amt;
      prev.items.push({ name, date, amountMinor: amt });
    } else {
      scheduledFlowMap.set(key, {
        fundingAccountId,
        parentCategoryId,
        amountMinor: amt,
        items: [{ name, date, amountMinor: amt }],
      });
    }
  };

  const resolveAccountToAsset = (accId: string | null | undefined): string | null => {
    if (!accId) return defaultFundingAccountId;
    if (assetIdSet.has(accId)) return accId;
    const acc = accById.get(accId);
    if (acc?.type === "credit") return resolveCreditDefaultBank(accId);
    return defaultFundingAccountId;
  };

  const loanRootCatId =
    allCats.find((c) => !c.parentId && (c.name.includes("貸款") || c.name.includes("房貸")))?.id ??
    "__uncategorized__";
  const allowanceRootCatId =
    allCats.find((c) => !c.parentId && (c.name.includes("零用") || c.name.includes("現金")))?.id ??
    "__uncategorized__";

  // Separate cash accounts so cash sits on the far-right "錢袋 (現金)" layer rather than Col 1 banks
  const cashAccountIds = new Set(assetAccounts.filter((a) => a.type === "cash").map((a) => a.id));
  const cashWithdrawals: {
    fromBankId: string;
    fromBankName: string;
    amountMinor: bigint;
    scheduled: boolean;
    date?: string;
  }[] = [];
  let cashWithdrawnActualMinor = 0n;
  let cashWithdrawnSchedMinor = 0n;

  const addFlow = (
    fundingAccountId: string,
    parentCategoryId: string,
    amt: bigint,
    isCredit: boolean,
    subLabel?: string,
  ) => {
    const key = `${fundingAccountId}::${parentCategoryId}`;
    const label = subLabel || "其他";
    const prev = flowMap.get(key);
    if (prev) {
      prev.amountMinor += amt;
      if (isCredit) prev.creditAmountMinor += amt;
      else prev.directAmountMinor += amt;
      prev.subItemMap.set(label, (prev.subItemMap.get(label) ?? 0n) + amt);
    } else {
      const subItemMap = new Map<string, bigint>();
      subItemMap.set(label, amt);
      flowMap.set(key, {
        fundingAccountId,
        parentCategoryId,
        amountMinor: amt,
        creditAmountMinor: isCredit ? amt : 0n,
        directAmountMinor: isCredit ? 0n : amt,
        subItemMap,
      });
    }
  };

  const resolveRootBankId = (accId: string): string => {
    const a = accById.get(accId);
    if (a?.parentId && assetIdSet.has(a.parentId)) return a.parentId;
    return accId;
  };

  for (const tx of monthTxs) {
    if (tx.source === "reconciliation") continue;
    if (refundedExpenseIds.has(tx.id) || matchedRefundIds.has(tx.id)) continue;

    const txDate = tx.occurredAt instanceof Date ? tx.occurredAt : new Date(tx.occurredAt);
    const isFuturePlanned = txDate.getTime() > nowDate.getTime();
    const txIsoDate = txDate.toISOString().slice(0, 10);
    // Past/actual foreign-currency transactions use their occurred-time FX snapshot;
    // future planned transactions always use the latest live FX rate.
    const effectiveFxSnap = isFuturePlanned ? null : tx.fxRateToBase;
    const baseAmt = toBaseMinor(tx.amountMinor, tx.currency, base, rates, effectiveFxSnap);
    if (baseAmt <= 0n) continue;

    if (tx.type === "income" && tx.accountType !== "credit") {
      if (tx.isReimbursement) continue;
      const targetId = assetIdSet.has(tx.accountId) ? tx.accountId : defaultFundingAccountId;
      if (targetId) {
        inflowByAccId.set(targetId, (inflowByAccId.get(targetId) ?? 0n) + baseAmt);
        const rootId = resolveRootBankId(targetId);
        externalInflowByBankId.set(rootId, (externalInflowByBankId.get(rootId) ?? 0n) + baseAmt);
      }
    } else if (tx.type === "transfer" && tx.transferAccountId) {
      const destAcc = accById.get(tx.transferAccountId);
      if (cashAccountIds.has(tx.transferAccountId) && assetIdSet.has(tx.accountId) && !cashAccountIds.has(tx.accountId)) {
        // Bank -> Cash ATM withdrawal (e.g. 中國信託 -> 現金):
        // Route from Bank -> 👛 零用金 -> far-right 💵 錢袋 (instead of left-side bank-to-bank arc)
        const fromBankId = resolveRootBankId(tx.accountId);
        const fromBankName = accById.get(fromBankId)?.name ?? "銀行";
        cashWithdrawals.push({
          fromBankId,
          fromBankName,
          amountMinor: baseAmt,
          scheduled: isFuturePlanned,
          date: txIsoDate,
        });
        if (isFuturePlanned) {
          cashWithdrawnSchedMinor += baseAmt;
          addScheduledFlow(tx.accountId, allowanceRootCatId, baseAmt, tx.note || "預定提領現金", txIsoDate);
        } else {
          cashWithdrawnActualMinor += baseAmt;
          spentByAccId.set(tx.accountId, (spentByAccId.get(tx.accountId) ?? 0n) + baseAmt);
          directSpentByAccId.set(tx.accountId, (directSpentByAccId.get(tx.accountId) ?? 0n) + baseAmt);
          addFlow(tx.accountId, allowanceRootCatId, baseAmt, false, tx.note || "提領現金");
        }
      } else if (assetIdSet.has(tx.transferAccountId)) {
        if (isFuturePlanned) {
          if (assetIdSet.has(tx.accountId)) {
            addScheduledTransfer(
              resolveRootBankId(tx.accountId),
              resolveRootBankId(tx.transferAccountId),
              baseAmt,
              tx.note || "預定轉帳",
              txIsoDate,
            );
          }
        } else {
          // Inter-bank or sub-account transfer counts as this month's inflow into destination bank/sub-account
          // (e.g. 富邦薪轉 -> 中信活存 / 華南活存 / 旅行基金)
          inflowByAccId.set(
            tx.transferAccountId,
            (inflowByAccId.get(tx.transferAccountId) ?? 0n) + baseAmt,
          );
          if (assetIdSet.has(tx.accountId)) {
            const fromBankId = resolveRootBankId(tx.accountId);
            const toBankId = resolveRootBankId(tx.transferAccountId);
            if (fromBankId !== toBankId) {
              transferOutByBankId.set(fromBankId, (transferOutByBankId.get(fromBankId) ?? 0n) + baseAmt);
              transferInByBankId.set(toBankId, (transferInByBankId.get(toBankId) ?? 0n) + baseAmt);
              const tKey = `${fromBankId}::${toBankId}`;
              const prevT = interBankTransferMap.get(tKey);
              if (prevT) {
                prevT.amountMinor += baseAmt;
              } else {
                interBankTransferMap.set(tKey, { fromBankId, toBankId, amountMinor: baseAmt });
              }
            }
          }
        }
      } else if (
        destAcc &&
        (destAcc.type === "loan" || destAcc.type === "mortgage") &&
        assetIdSet.has(tx.accountId)
      ) {
        // Mortgage / loan repayment transfer (e.g. 華南銀行 -> 房貸－華南 / 房貸－新青安)
        // Keep transfer accounting for net worth, while visualizing cash outflow to 🏦 貸款 bucket!
        const effectiveFundingId =
          tx.fundingAccountId && assetIdSet.has(tx.fundingAccountId)
            ? tx.fundingAccountId
            : tx.accountId;
        const targetCatId = tx.categoryId ? resolveRootCatId(tx.categoryId) : loanRootCatId;
        if (isFuturePlanned) {
          addScheduledFlow(effectiveFundingId, targetCatId, baseAmt, tx.note || destAcc.name, txIsoDate);
        } else {
          spentByAccId.set(effectiveFundingId, (spentByAccId.get(effectiveFundingId) ?? 0n) + baseAmt);
          directSpentByAccId.set(effectiveFundingId, (directSpentByAccId.get(effectiveFundingId) ?? 0n) + baseAmt);
          addFlow(effectiveFundingId, targetCatId, baseAmt, false, tx.note || destAcc.name);
        }
      }
    } else if (tx.type === "expense") {
      // Interest expenses booked directly on loan/mortgage accounts are already paid via
      // the bank -> loan transfer above; skip here to avoid double-counting cash outflow.
      if (tx.accountType === "loan" || tx.accountType === "mortgage") continue;
      // Cash-account personal allowance expenses are internal breakdown of the cash pocket
      // (already funded via Bank -> 零用金 -> 現金錢袋 ATM withdrawal).
      if (isCashAllowanceInternalExpense(tx.accountType, tx.expenseScope)) continue;
      // Period-prorated bills (e.g. `[計費區間: ...]`) are prorated by day across covered months below
      // instead of dumping the full payment onto the deduction month.
      if (extractBillingPeriodFromNote(tx.note)) continue;
      const isCredit = tx.accountType === "credit";
      const rootCatId =
        tx.expenseScope === "allowance" ? allowanceRootCatId : resolveRootCatId(tx.categoryId);
      const subCatName = tx.categoryId ? catById.get(tx.categoryId)?.name : undefined;

      // Split reimbursable portion into "__reimbursable__" so Left (Bank/Card full cash) == Middle (Net Category + 代墊待報帳)
      const rawReimb = tx.reimbursableMinor ?? 0n;
      const clampedReimb = rawReimb > 0n ? (rawReimb > tx.amountMinor ? tx.amountMinor : rawReimb) : 0n;
      const reimbBaseAmt =
        clampedReimb > 0n
          ? toBaseMinor(clampedReimb, tx.currency, base, rates, effectiveFxSnap)
          : 0n;
      const netBaseAmt = baseAmt > reimbBaseAmt ? baseAmt - reimbBaseAmt : 0n;

      // Credit card charges (without explicit bank/sub-account override) go to right-hand Credit Card tanks!
      if (isCredit && !(tx.fundingAccountId && assetIdSet.has(tx.fundingAccountId))) {
        const linkedBankId = resolveCreditDefaultBank(tx.accountId);
        if (linkedBankId) {
          creditSpentByAccId.set(linkedBankId, (creditSpentByAccId.get(linkedBankId) ?? 0n) + baseAmt);
        }
        if (isFuturePlanned) {
          if (netBaseAmt > 0n) {
            addScheduledCreditFlow(tx.accountId, rootCatId, netBaseAmt, tx.note || subCatName || "預定刷卡", txIsoDate);
          }
          if (reimbBaseAmt > 0n) {
            addScheduledCreditFlow(tx.accountId, "__reimbursable__", reimbBaseAmt, tx.note || subCatName || "代墊待報帳", txIsoDate);
          }
        } else {
          if (isInstallmentTx(tx)) {
            installmentByCardId.set(tx.accountId, (installmentByCardId.get(tx.accountId) ?? 0n) + baseAmt);
          }
          if (netBaseAmt > 0n) {
            addCreditFlow(tx.accountId, rootCatId, netBaseAmt, subCatName || tx.note || "刷卡");
          }
          if (reimbBaseAmt > 0n) {
            addCreditFlow(tx.accountId, "__reimbursable__", reimbBaseAmt, tx.note || subCatName || "代墊待報帳");
          }
        }
        continue;
      }

      const effectiveFundingId =
        tx.fundingAccountId && assetIdSet.has(tx.fundingAccountId)
          ? tx.fundingAccountId
          : assetIdSet.has(tx.accountId)
            ? tx.accountId
            : defaultFundingAccountId;
      if (!effectiveFundingId) continue;

      if (isFuturePlanned) {
        if (netBaseAmt > 0n) {
          addScheduledFlow(effectiveFundingId, rootCatId, netBaseAmt, tx.note || "預定支出", txIsoDate);
        }
        if (reimbBaseAmt > 0n) {
          addScheduledFlow(effectiveFundingId, "__reimbursable__", reimbBaseAmt, tx.note || "代墊待報帳", txIsoDate);
        }
      } else {
        spentByAccId.set(effectiveFundingId, (spentByAccId.get(effectiveFundingId) ?? 0n) + baseAmt);
        directSpentByAccId.set(effectiveFundingId, (directSpentByAccId.get(effectiveFundingId) ?? 0n) + baseAmt);
        if (netBaseAmt > 0n) {
          addFlow(effectiveFundingId, rootCatId, netBaseAmt, false, subCatName || tx.note || "其他");
        }
        if (reimbBaseAmt > 0n) {
          addFlow(effectiveFundingId, "__reimbursable__", reimbBaseAmt, false, tx.note || subCatName || "代墊待報帳");
        }
      }
    }
  }

  // Add upcoming scheduled items (recurring bills, loan schedules, scheduled transfers) in this accounting month
  for (const u of upcomingList) {
    if (getAccountingMonthKey(u.date, paydayDay) !== input.month) continue;
    const baseAmt = toBaseMinor(u.amountMinor, u.currency, base, rates);
    if (baseAmt <= 0n) continue;

    if (u.kind === "transfer" && u.sourceAccountId && u.transferAccountId) {
      const destAcc = accById.get(u.transferAccountId);
      if (cashAccountIds.has(u.transferAccountId) && assetIdSet.has(u.sourceAccountId) && !cashAccountIds.has(u.sourceAccountId)) {
        const fromBankId = resolveRootBankId(u.sourceAccountId);
        cashWithdrawals.push({
          fromBankId,
          fromBankName: accById.get(fromBankId)?.name ?? "銀行",
          amountMinor: baseAmt,
          scheduled: true,
          date: u.date,
        });
        cashWithdrawnSchedMinor += baseAmt;
        addScheduledFlow(u.sourceAccountId, allowanceRootCatId, baseAmt, u.name || "預定提領現金", u.date);
      } else if (assetIdSet.has(u.sourceAccountId) && assetIdSet.has(u.transferAccountId)) {
        addScheduledTransfer(
          resolveRootBankId(u.sourceAccountId),
          resolveRootBankId(u.transferAccountId),
          baseAmt,
          u.name,
          u.date,
        );
      } else if (
        destAcc &&
        (destAcc.type === "loan" || destAcc.type === "mortgage") &&
        assetIdSet.has(u.sourceAccountId)
      ) {
        const targetCatId = u.categoryId ? resolveRootCatId(u.categoryId) : loanRootCatId;
        addScheduledFlow(u.sourceAccountId, targetCatId, baseAmt, u.name, u.date);
      }
    } else if (u.kind === "expense") {
      const srcAcc = u.sourceAccountId ? accById.get(u.sourceAccountId) : undefined;
      if (srcAcc?.type === "loan" || srcAcc?.type === "mortgage") continue;
      const rootCatId = u.loanScheduleId ? loanRootCatId : resolveRootCatId(u.categoryId ?? null);
      if (srcAcc?.type === "credit") {
        addScheduledCreditFlow(srcAcc.id, rootCatId, baseAmt, u.name, u.date);
        continue;
      }
      const fundingId = resolveAccountToAsset(u.sourceAccountId);
      if (!fundingId) continue;
      addScheduledFlow(fundingId, rootCatId, baseAmt, u.name, u.date);
    }
  }

  // Retroactively allocate `[計費區間]` actual bills proportionally by day into `input.month`
  const coveredIntervalsByUtilityNote: Array<{ note: string; startDate: string; endDate: string }> = [];
  for (const tx of periodTaggedTxs) {
    if (refundedExpenseIds.has(tx.id) || matchedRefundIds.has(tx.id)) continue;
    if (isCashAllowanceInternalExpense(tx.accountType, tx.expenseScope)) continue;
    const period = extractBillingPeriodFromNote(tx.note);
    if (!period) continue;
    coveredIntervalsByUtilityNote.push({
      note: tx.note || "",
      startDate: period.startDate,
      endDate: period.endDate,
    });

    const baseAmt = toBaseMinor(tx.amountMinor, tx.currency, base, rates, tx.fxRateToBase);
    if (baseAmt <= 0n) continue;
    const rawReimb = tx.reimbursableMinor ?? 0n;
    const clampedReimb = rawReimb > 0n ? (rawReimb > tx.amountMinor ? tx.amountMinor : rawReimb) : 0n;
    const reimbBaseAmt =
      clampedReimb > 0n ? toBaseMinor(clampedReimb, tx.currency, base, rates, tx.fxRateToBase) : 0n;
    const netBaseAmt = baseAmt > reimbBaseAmt ? baseAmt - reimbBaseAmt : 0n;

    const proratedNet =
      netBaseAmt > 0n
        ? (prorateAmountByPeriodMonths(netBaseAmt, period.startDate, period.endDate, paydayDay).get(input.month) ?? 0n)
        : 0n;
    const proratedReimb =
      reimbBaseAmt > 0n
        ? (prorateAmountByPeriodMonths(reimbBaseAmt, period.startDate, period.endDate, paydayDay).get(input.month) ?? 0n)
        : 0n;
    if (proratedNet <= 0n && proratedReimb <= 0n) continue;

    const rootCatId =
      tx.expenseScope === "allowance" ? allowanceRootCatId : resolveRootCatId(tx.categoryId);
    const subCatName = tx.categoryId ? catById.get(tx.categoryId)?.name : undefined;
    const cleanDesc = (tx.note || "").replace(/\[(?:計費區間|期間|計費週期|週期):[^\]]+\]\s*/g, "").trim();
    const label = `${subCatName || cleanDesc || "區間攤提"} (區間日均)`;

    const txEffMonth = tx.statementMonth?.trim() || getAccountingMonthKey(tx.occurredAt, paydayDay);
    const isCreditInThisMonth =
      tx.accountType === "credit" &&
      !(tx.fundingAccountId && assetIdSet.has(tx.fundingAccountId)) &&
      txEffMonth === input.month;

    if (isCreditInThisMonth) {
      const linkedBankId = resolveCreditDefaultBank(tx.accountId);
      if (linkedBankId) {
        creditSpentByAccId.set(linkedBankId, (creditSpentByAccId.get(linkedBankId) ?? 0n) + proratedNet + proratedReimb);
      }
      if (proratedNet > 0n) addCreditFlow(tx.accountId, rootCatId, proratedNet, label);
      if (proratedReimb > 0n) addCreditFlow(tx.accountId, "__reimbursable__", proratedReimb, label);
      continue;
    }

    const effectiveFundingId =
      tx.fundingAccountId && assetIdSet.has(tx.fundingAccountId)
        ? tx.fundingAccountId
        : resolveAccountToAsset(tx.accountId);
    if (!effectiveFundingId) continue;
    spentByAccId.set(effectiveFundingId, (spentByAccId.get(effectiveFundingId) ?? 0n) + proratedNet + proratedReimb);
    directSpentByAccId.set(effectiveFundingId, (directSpentByAccId.get(effectiveFundingId) ?? 0n) + proratedNet + proratedReimb);
    if (proratedNet > 0n) addFlow(effectiveFundingId, rootCatId, proratedNet, false, label);
    if (proratedReimb > 0n) addFlow(effectiveFundingId, "__reimbursable__", proratedReimb, false, label);
  }

  // Add pending monthly annual-budget items
  // Utilities (`水/電/瓦斯`) assume budget consumption ONLY for uncovered days within `input.month`,
  // automatically shrinking to 0 once real `[計費區間]` bills cover the entire month.
  for (const item of annualBudgetComputed.items) {
    if (item.isAutoLoan) continue;
    const mInfo = item.months.find((m) => m.month === targetMonthNum);
    if (!mInfo || mInfo.allocatedMinor <= 0n) continue;

    const utilKw = getUtilityKeyword(item.name);
    const evalRes = evaluatePendingBudgetMonth({
      itemName: item.name,
      annualAmountMinor: item.annualAmountMinor,
      monthAllocatedMinor: mInfo.allocatedMinor,
      monthActualMinor: mInfo.actualMinor,
      monthKey: input.month,
      paydayDay,
      coveredUtilityPeriods: utilKw
        ? coveredIntervalsByUtilityNote.filter((iv) => iv.note.includes(utilKw))
        : [],
    });
    if (!evalRes.isPending) continue;

    const effectivePendingMinor = evalRes.effectivePendingMinor;
    const flowLabel = evalRes.utilityKeyword
      ? `${item.name} (假定日均 ${evalRes.uncoveredDays}/${evalRes.totalDaysInMonth}天)`
      : item.name;

    const rootCatId = resolveRootCatId(item.categoryId);
    const itemAcc = item.accountId ? accById.get(item.accountId) : undefined;
    if (itemAcc?.type === "credit") {
      addScheduledCreditFlow(itemAcc.id, rootCatId, effectivePendingMinor, flowLabel);
      continue;
    }
    const fundingId = resolveAccountToAsset(item.accountId);
    if (!fundingId) continue;
    addScheduledFlow(fundingId, rootCatId, effectivePendingMinor, flowLabel);
  }

  // Add already-released (vested & unsold) GSU/RSU market value to the linked broker account
  const defaultBrokerId =
    assetAccounts.find((a) => a.type === "broker" || a.name.includes("GSU"))?.id ?? null;
  const rsuVal = await getVestedRsuValuation(db, userId, {
    asOfDate: `${input.month}-31`,
    monthStr: input.month,
    defaultBrokerAccountId: defaultBrokerId,
    toBase: (minor, cur) => toBaseMinor(minor, cur, base, rates),
  });
  for (const [brokerId, info] of rsuVal.byBrokerAccountId.entries()) {
    if (!assetIdSet.has(brokerId)) continue;
    balById.set(brokerId, (balById.get(brokerId) ?? 0n) + info.baseMinor);
    if (info.monthInflowBaseMinor > 0n) {
      inflowByAccId.set(brokerId, (inflowByAccId.get(brokerId) ?? 0n) + info.monthInflowBaseMinor);
      const rootId = resolveRootBankId(brokerId);
      externalInflowByBankId.set(
        rootId,
        (externalInflowByBankId.get(rootId) ?? 0n) + info.monthInflowBaseMinor,
      );
    }
  }

  // Group asset accounts by parentId (mother bank -> virtual sub-accounts)
  const childrenByParent = new Map<string, typeof assetAccounts>();
  const rootAssets: typeof assetAccounts = [];
  for (const a of assetAccounts) {
    if (a.parentId && assetIdSet.has(a.parentId)) {
      const list = childrenByParent.get(a.parentId) ?? [];
      list.push(a);
      childrenByParent.set(a.parentId, list);
    } else {
      rootAssets.push(a);
    }
  }

  const cashAccountsList = rootAssets.filter((a) => a.type === "cash");
  const cashBalanceMinor = cashAccountsList.reduce((s, a) => s + (balById.get(a.id) ?? 0n), 0n);
  const cashWallet =
    cashAccountsList.length > 0
      ? {
          id: cashAccountsList[0]!.id,
          name: "錢袋（現金）",
          balanceMinor: cashBalanceMinor,
          withdrawnActualMinor: cashWithdrawnActualMinor,
          withdrawnScheduledMinor: cashWithdrawnSchedMinor,
          allowanceCategoryId: allowanceRootCatId,
          withdrawals: cashWithdrawals,
        }
      : null;

  const banks = rootAssets
    .filter((parent) => parent.type !== "cash")
    .map((parent) => {
      const kids = childrenByParent.get(parent.id) ?? [];
      const hasChildren = kids.length > 0;
      const parentBal = balById.get(parent.id) ?? 0n;
      const parentIn = inflowByAccId.get(parent.id) ?? 0n;
      const parentOut = spentByAccId.get(parent.id) ?? 0n;

      const hasForeignChild = kids.some((k) => k.currency !== parent.currency);
      const parentSubLabel = !hasChildren
        ? parent.name
        : hasForeignChild && parent.currency === "TWD"
          ? `${parent.name}・台幣主帳戶`
          : `${parent.name}・主帳戶`;

      const formatChildLabel = (k: { name: string; currency: string }): string => {
        if (k.currency !== parent.currency) {
          return k.name === parent.name
            ? `${k.name}・外幣 (${k.currency})`
            : `${k.name} (${k.currency})`;
        }
        return k.name === parent.name ? `${k.name}・子帳戶` : k.name;
      };

      const subAccounts = [
        {
          id: parent.id,
          name: parentSubLabel,
          isParentSelf: true,
          balanceMinor: parentBal,
          inflowMinor: parentIn,
          spentMinor: parentOut,
          directSpentMinor: directSpentByAccId.get(parent.id) ?? 0n,
          creditSpentMinor: creditSpentByAccId.get(parent.id) ?? 0n,
        },
        ...kids.map((k) => ({
          id: k.id,
          name: formatChildLabel(k),
          isParentSelf: false,
          balanceMinor: balById.get(k.id) ?? 0n,
          inflowMinor: inflowByAccId.get(k.id) ?? 0n,
          spentMinor: spentByAccId.get(k.id) ?? 0n,
          directSpentMinor: directSpentByAccId.get(k.id) ?? 0n,
          creditSpentMinor: creditSpentByAccId.get(k.id) ?? 0n,
        })),
      ];

      const totalBalanceMinor = subAccounts.reduce((s, x) => s + x.balanceMinor, 0n);
      const totalInflowMinor = subAccounts.reduce((s, x) => s + x.inflowMinor, 0n);
      const totalSpentMinor = subAccounts.reduce((s, x) => s + x.spentMinor, 0n);
      const totalDirectSpentMinor = subAccounts.reduce((s, x) => s + x.directSpentMinor, 0n);
      const totalCreditSpentMinor = subAccounts.reduce((s, x) => s + x.creditSpentMinor, 0n);
      const externalInflowMinor = externalInflowByBankId.get(parent.id) ?? 0n;
      const transferOutMinor = transferOutByBankId.get(parent.id) ?? 0n;
      const transferInMinor = transferInByBankId.get(parent.id) ?? 0n;

      return {
        id: parent.id,
        name: parent.name,
        type: parent.type,
        currency: parent.currency,
        hasChildren,
        totalBalanceMinor,
        totalInflowMinor,
        externalInflowMinor,
        transferOutMinor,
        transferInMinor,
        totalSpentMinor,
        totalDirectSpentMinor,
        totalCreditSpentMinor,
        subAccounts,
      };
    })
    .filter(
      (b) =>
        b.totalBalanceMinor !== 0n ||
        b.totalInflowMinor > 0n ||
        b.totalSpentMinor > 0n ||
        b.transferOutMinor > 0n,
    )
    .sort((a, b) => {
      // Preferred top-to-bottom bank order to minimize crossings on both sides:
      // 0: 華南 (dedicated mortgage at top -> straight horizontal line to 貸款)
      // 1: 富邦 / payroll hub (middle -> short upward arc to 華南, short downward arc to 中信)
      // 2: 中信 / 中國信託 (below 富邦 -> main credit card & daily expenses)
      // 3: Other TWD banks / cash
      // 4: Investment / brokerage / FX accounts at bottom
      const bankRank = (bk: { name: string; type: string; transferOutMinor: bigint }): number => {
        if (bk.name.includes("華南")) return 0;
        if (bk.name.includes("富邦")) return 1;
        if (bk.name.includes("中信") || bk.name.includes("中國信託")) return 2;
        if (bk.type === "cash" || bk.name.includes("現金")) return 3;
        if (bk.type === "broker" || bk.name.includes("GSU") || bk.name.includes("美股") || bk.name.includes("外幣")) return 5;
        return 4;
      };
      const ra = bankRank(a);
      const rb = bankRank(b);
      if (ra !== rb) return ra - rb;
      return (
        Number(b.totalSpentMinor - a.totalSpentMinor) ||
        Number(b.totalBalanceMinor - a.totalBalanceMinor)
      );
    });

  const visibleBankIds = new Set(banks.map((b) => b.id));
  const transfers = Array.from(interBankTransferMap.values())
    .filter((t) => visibleBankIds.has(t.fromBankId) && visibleBankIds.has(t.toBankId))
    .sort((a, b) => Number(b.amountMinor - a.amountMinor));
  const scheduledTransfers = Array.from(scheduledTransferMap.values())
    .filter((t) => visibleBankIds.has(t.fromBankId) && visibleBankIds.has(t.toBankId))
    .sort((a, b) => Number(b.amountMinor - a.amountMinor));

  const creditCards = rawAccounts
    .filter((a) => !a.archived && a.type === "credit")
    .map((c) => {
      const linkedBankId = resolveCreditDefaultBank(c.id);
      const linkedBank = linkedBankId ? accById.get(linkedBankId) : undefined;
      const billedMinor = billedByCardId.get(c.id) ?? 0n;
      const installmentMinor = installmentByCardId.get(c.id) ?? 0n;
      const scheduledMinor = schedByCardId.get(c.id) ?? 0n;
      return {
        id: c.id,
        name: c.name.includes("卡") ? c.name : `${c.name}卡`,
        linkedBankId,
        linkedBankName: linkedBank?.name ?? null,
        linkedBankBalanceMinor: linkedBankId ? (balById.get(linkedBankId) ?? 0n) : 0n,
        billedMinor,
        installmentMinor,
        scheduledMinor,
        repaymentDay: c.repaymentDay ?? null,
      };
    })
    .filter((c) => c.billedMinor > 0n || c.scheduledMinor > 0n)
    .sort((a, b) => Number((b.billedMinor + b.scheduledMinor) - (a.billedMinor + a.scheduledMinor)));

  // Option A: Deterministic 1-to-1 Home Bank assignment per major category
  // (Physical Bank holds virtual budget chunks + linked credit card payment reserve)
  const physicalBankIds = new Set(
    banks.filter((b) => b.type === "bank").map((b) => b.id),
  );
  const fallbackDailyBankId =
    banks.find((b) => b.type === "bank" && (b.name.includes("中信") || b.name.includes("中國信託")))?.id ??
    banks.find((b) => b.type === "bank")?.id ??
    defaultFundingAccountId;
  const catBankWeight = new Map<string, Map<string, bigint>>();
  const addCatBankWeight = (catId: string, bankId: string | null | undefined, weight: bigint) => {
    if (!bankId || weight <= 0n) return;
    const rootId = resolveRootBankId(bankId);
    if (!physicalBankIds.has(rootId)) return;
    let m = catBankWeight.get(catId);
    if (!m) {
      m = new Map<string, bigint>();
      catBankWeight.set(catId, m);
    }
    m.set(rootId, (m.get(rootId) ?? 0n) + weight);
  };

  // 1) Annual budget schedules take precedence (weighted by annual budget amount)
  for (const item of annualBudgetComputed.items) {
    const rootCatId = item.isAutoLoan ? loanRootCatId : resolveRootCatId(item.categoryId);
    const itemAcc = item.accountId ? accById.get(item.accountId) : undefined;
    let targetBankId: string | null = null;
    if (itemAcc?.type === "credit") {
      targetBankId = resolveCreditDefaultBank(itemAcc.id);
    } else if (itemAcc && physicalBankIds.has(resolveRootBankId(itemAcc.id))) {
      targetBankId = resolveRootBankId(itemAcc.id);
    } else if (item.isAutoLoan) {
      targetBankId =
        banks.find((b) => b.type === "bank" && b.name.includes("華南"))?.id ?? fallbackDailyBankId;
    }
    addCatBankWeight(rootCatId, targetBankId, item.annualAmountMinor > 0n ? item.annualAmountMinor : 100n);
  }

  // 2) Fallback to actual/credit flows for daily categories without annual budget items
  for (const f of flowMap.values()) {
    if (!catBankWeight.has(f.parentCategoryId)) {
      addCatBankWeight(f.parentCategoryId, f.fundingAccountId, f.amountMinor);
    }
  }
  for (const cf of creditFlowMap.values()) {
    if (!catBankWeight.has(cf.parentCategoryId)) {
      addCatBankWeight(cf.parentCategoryId, resolveCreditDefaultBank(cf.creditCardId), cf.amountMinor);
    }
  }

  const categoryHomeBankMap: Record<string, string> = {};
  for (const cat of allCats) {
    if (cat.parentId) continue;
    const wMap = catBankWeight.get(cat.id);
    let bestBankId: string | null = null;
    let bestWeight = -1n;
    if (wMap) {
      for (const [bId, w] of wMap.entries()) {
        if (w > bestWeight) {
          bestWeight = w;
          bestBankId = bId;
        }
      }
    }
    if (bestBankId) {
      categoryHomeBankMap[cat.id] = bestBankId;
    } else if (fallbackDailyBankId) {
      categoryHomeBankMap[cat.id] = fallbackDailyBankId;
    }
  }

  return {
    currency: base,
    defaultFundingAccountId,
    banks,
    cashWallet,
    creditCards,
    categoryHomeBankMap,
    transfers,
    scheduledTransfers,
    flows: Array.from(flowMap.values()).map(({ subItemMap, ...rest }) => ({
      ...rest,
      subItems: Array.from(subItemMap.entries())
        .map(([name, amountMinor]) => ({ name, amountMinor }))
        .sort((a, b) => Number(b.amountMinor - a.amountMinor)),
    })),
    scheduledFlows: Array.from(scheduledFlowMap.values()),
    creditFlows: Array.from(creditFlowMap.values()).map(({ subItemMap, ...rest }) => ({
      ...rest,
      subItems: Array.from(subItemMap.entries())
        .map(([name, amountMinor]) => ({ name, amountMinor }))
        .sort((a, b) => Number(b.amountMinor - a.amountMinor)),
    })),
    scheduledCreditFlows: Array.from(scheduledCreditFlowMap.values()),
  };
}
