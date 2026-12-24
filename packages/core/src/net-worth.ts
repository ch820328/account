import {
  type Database,
  accounts,
  forecastSettings,
  fxRates,
  holdings,
  instruments,
  loanLedgerEntries,
  priceSnapshots,
  transactions,
} from "@acc/db";
import { convert, fromDecimal, money, multiply } from "@acc/money";
import { and, desc, eq, gt, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { getAccountBalances } from "./balances";
import { getBaseCurrency } from "./currency";
import {
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getUserPaydayDay,
} from "./dates";
import { signedLedgerAmount, type LoanLedgerKind } from "./lending";
import { getVestedRsuValuation } from "./rsu";

export interface NetWorthBreakdown {
  baseCurrency: string;
  totalMinor: bigint;
  assetsMinor: bigint;
  liabilitiesMinor: bigint;
  cashAndBankMinor: bigint;
  investmentsMinor: bigint;
  /** Personal lending + unsettled reimbursable AR (assets). */
  receivableMinor: bigint;
  /** Unsettled reimbursable expenses (代墊款應收帳款 AR) folded into receivableMinor & assetsMinor. */
  reimbursableArMinor: bigint;
  payableMinor: bigint;
  accounts: {
    accountId: string;
    name: string;
    type: string;
    currency: string;
    balanceMinor: bigint;
    netMinorBase: bigint;
    isLiability: boolean;
  }[];
  holdings: {
    id: string;
    symbol: string;
    market: string;
    name: string;
    quantity: string;
    currency: string;
    price: string | null;
    marketValueMinor: bigint | null;
    marketValueBaseMinor: bigint | null;
    accountName: string | null;
  }[];
  monthlyCashflow: {
    currency: string;
    incomeMinor: bigint;
    expenseMinor: bigint;
    netMinor: bigint;
    projectedIncomeMinor: bigint;
    projectedExpenseMinor: bigint;
    netBaseMinor: bigint;
  }[];
}

export async function latestFxRates(
  db: Database,
  asOf?: Date | string,
): Promise<Map<string, string>> {
  const base = getBaseCurrency();
  const asOfStr = asOf
    ? asOf instanceof Date
      ? getTaipeiDateIso(asOf)
      : asOf
    : undefined;

  const rows = asOfStr
    ? await db.select().from(fxRates).where(lte(fxRates.asOf, asOfStr)).orderBy(desc(fxRates.asOf))
    : await db.select().from(fxRates).orderBy(desc(fxRates.asOf));

  const map = new Map<string, string>();
  for (const row of rows) {
    const key = `${row.base.toUpperCase()}_${row.quote.toUpperCase()}`;
    if (!map.has(key)) map.set(key, row.rate);
  }
  map.set(`${base}_${base}`, "1");
  return map;
}

export function fxRateToBase(
  currency: string,
  base: string,
  rates: Map<string, string>,
): string | null {
  const c = currency.toUpperCase();
  const b = base.toUpperCase();
  if (c === b) return "1";

  // 1. Direct rate
  const direct = rates.get(`${c}_${b}`);
  if (direct) return direct;

  // 2. Inverse rate
  const inverse = rates.get(`${b}_${c}`);
  if (inverse) {
    const inv = Number(inverse);
    if (inv > 0) return String(1 / inv);
  }

  // 3. Triangulation via USD if neither currency is USD
  if (c !== "USD" && b !== "USD") {
    const toUsd = fxRateToBase(c, "USD", rates);
    const usdToBase = fxRateToBase("USD", b, rates);
    if (toUsd && usdToBase) {
      const cross = Number(toUsd) * Number(usdToBase);
      if (cross > 0 && !isNaN(cross)) return String(cross);
    }
  }

  return null;
}

export function toBaseMinor(
  amountMinor: bigint,
  currency: string,
  base: string,
  rates: Map<string, string>,
  snapshotRate?: string | null,
): bigint {
  const c = currency.toUpperCase();
  const b = base.toUpperCase();
  if (c === b) return amountMinor;
  if (snapshotRate && Number(snapshotRate) > 0) {
    return convert(money(amountMinor, c), snapshotRate, b).amount;
  }
  const rate = fxRateToBase(c, b, rates);
  if (!rate) {
    console.warn(`[net-worth] Missing FX rate for ${c} -> ${b}. Fallback to unconverted amount.`);
    return amountMinor;
  }
  return convert(money(amountMinor, c), rate, b).amount;
}

export async function computeNetWorth(
  db: Database,
  userId: string,
  baseCurrencyOverride?: string,
): Promise<NetWorthBreakdown> {
  const base = (baseCurrencyOverride || getBaseCurrency()).toUpperCase();
  const rates = await latestFxRates(db);
  const balances = await getAccountBalances(db, userId);

  const accountRows = balances.map((b) => ({
    accountId: b.accountId,
    name: b.name,
    type: b.type,
    currency: b.currency,
    balanceMinor: b.balanceMinor,
    netMinorBase: toBaseMinor(b.netMinor, b.currency, base, rates),
    isLiability: b.isLiability,
  }));

  let assetsMinor = 0n;
  let liabilitiesMinor = 0n;
  let cashAndBankMinor = 0n;
  for (const row of accountRows) {
    if (row.isLiability) {
      liabilitiesMinor += -row.netMinorBase;
    } else {
      assetsMinor += row.netMinorBase;
      if (row.type === "cash" || row.type === "bank" || row.type === "wallet") {
        cashAndBankMinor += row.netMinorBase;
      }
    }
  }

  const holdingRows = await db
    .select({
      id: holdings.id,
      quantity: holdings.quantity,
      instrumentId: holdings.instrumentId,
      symbol: instruments.symbol,
      market: instruments.market,
      name: instruments.name,
      currency: instruments.currency,
      accountName: accounts.name,
    })
    .from(holdings)
    .innerJoin(instruments, eq(holdings.instrumentId, instruments.id))
    .leftJoin(accounts, eq(holdings.accountId, accounts.id))
    .where(eq(holdings.userId, userId));

  const instrumentIds = [...new Set(holdingRows.map((h) => h.instrumentId))];
  const priceByInstrument = new Map<string, { price: string; currency: string }>();

  if (instrumentIds.length > 0) {
    const snapshots = await db
      .select()
      .from(priceSnapshots)
      .where(inArray(priceSnapshots.instrumentId, instrumentIds))
      .orderBy(desc(priceSnapshots.asOf));

    for (const snap of snapshots) {
      if (!priceByInstrument.has(snap.instrumentId)) {
        priceByInstrument.set(snap.instrumentId, {
          price: snap.price,
          currency: snap.currency,
        });
      }
    }
  }

  let investmentsMinor = 0n;
  const holdingsOut: NetWorthBreakdown["holdings"] = [];

  for (const h of holdingRows) {
    const snap = priceByInstrument.get(h.instrumentId);
    let marketValueMinor: bigint | null = null;
    let marketValueBaseMinor: bigint | null = null;
    if (snap) {
      const unitPrice = fromDecimal(snap.price, snap.currency);
      const mv = multiply(unitPrice, h.quantity);
      marketValueMinor = mv.amount;
      marketValueBaseMinor = toBaseMinor(mv.amount, mv.currency, base, rates);
      investmentsMinor += marketValueBaseMinor;
      assetsMinor += marketValueBaseMinor;
    }
    holdingsOut.push({
      id: h.id,
      symbol: h.symbol,
      market: h.market,
      name: h.name,
      quantity: h.quantity,
      currency: h.currency,
      price: snap?.price ?? null,
      marketValueMinor,
      marketValueBaseMinor,
      accountName: h.accountName,
    });
  }

  // Include already-vested, unsold RSU/GSU shares (avoiding double-counting any already-synced holdings rows)
  const existingHoldingKeys = new Set(
    holdingsOut.map((h) => `${h.symbol.toUpperCase()}::${h.accountName ?? ""}`),
  );
  const accNameById = new Map(accountRows.map((a) => [a.accountId, a.name]));
  const defaultBrokerId =
    accountRows.find((a) => a.type === "broker" || a.name.includes("GSU"))?.accountId ?? null;
  const rsuVal = await getVestedRsuValuation(db, userId, {
    defaultBrokerAccountId: defaultBrokerId,
    toBase: (m, cur) => toBaseMinor(m, cur, base, rates),
  });
  for (const item of rsuVal.items) {
    const accName = item.brokerAccountId ? (accNameById.get(item.brokerAccountId) ?? null) : null;
    const key = `${item.symbol.toUpperCase()}::${accName ?? ""}`;
    if (existingHoldingKeys.has(key)) continue;
    investmentsMinor += item.baseMinor;
    assetsMinor += item.baseMinor;
    holdingsOut.push({
      id: `rsu-${item.brokerAccountId ?? "default"}-${item.symbol}`,
      symbol: item.symbol,
      market: item.market,
      name: `${item.symbol} (已解鎖 GSU)`,
      quantity: String(item.heldShares),
      currency: item.currency,
      price: String(item.unitPrice),
      marketValueMinor: item.nativeMinor,
      marketValueBaseMinor: item.baseMinor,
      accountName: accName,
    });
  }

  // Optional: fold the personal lending ledger into net worth. Net per person
  // (positive = receivable/asset, negative = payable/liability), in base currency.
  let receivableMinor = 0n;
  let payableMinor = 0n;
  const [settings] = await db
    .select({ include: forecastSettings.includeLendingInNetWorth })
    .from(forecastSettings)
    .where(eq(forecastSettings.userId, userId))
    .limit(1);

  if (settings?.include) {
    const entries = await db
      .select()
      .from(loanLedgerEntries)
      .where(eq(loanLedgerEntries.userId, userId));
    const perPerson = new Map<string, bigint>();
    for (const e of entries) {
      const signed = signedLedgerAmount(e.kind as LoanLedgerKind, e.amountMinor);
      const baseSigned = toBaseMinor(signed, e.currency, base, rates);
      perPerson.set(e.counterparty, (perPerson.get(e.counterparty) ?? 0n) + baseSigned);
    }
    for (const net of perPerson.values()) {
      if (net > 0n) receivableMinor += net;
      else if (net < 0n) payableMinor += -net;
    }
    assetsMinor += receivableMinor;
    liabilitiesMinor += payableMinor;
  }

  // Fold unsettled reimbursable expenses (代墊款應收帳款 AR) into Assets so Balance Sheet & P&L reconcile (T5-4).
  const unsettledReimbursables = await db
    .select({
      reimbursableMinor: transactions.reimbursableMinor,
      currency: transactions.currency,
      fxRateToBase: transactions.fxRateToBase,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, "expense"),
        gt(transactions.reimbursableMinor, 0n),
        isNull(transactions.reimbursedAt),
        isNull(transactions.deletedAt),
      ),
    );
  let reimbursableArMinor = 0n;
  for (const r of unsettledReimbursables) {
    if (r.reimbursableMinor && r.reimbursableMinor > 0n) {
      reimbursableArMinor += toBaseMinor(r.reimbursableMinor, r.currency, base, rates, r.fxRateToBase);
    }
  }
  receivableMinor += reimbursableArMinor;
  assetsMinor += reimbursableArMinor;

  const paydayDay = await getUserPaydayDay(db, userId);
  const startOfMonth = getAccountingMonthBounds(getAccountingMonthKey(new Date(), paydayDay), paydayDay).start;

  const monthRows = await db
    .select({
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      currency: transactions.currency,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        gte(transactions.occurredAt, startOfMonth),
        ne(transactions.source, "reconciliation"),
      ),
    );

  const cashflowByCurrency = new Map<
    string,
    { income: bigint; expense: bigint; projectedIncome: bigint; projectedExpense: bigint }
  >();

  for (const row of monthRows) {
    const entry = cashflowByCurrency.get(row.currency) ?? {
      income: 0n,
      expense: 0n,
      projectedIncome: 0n,
      projectedExpense: 0n,
    };
    if (row.type === "income") entry.income += row.amountMinor;
    else if (row.type === "expense") entry.expense += row.amountMinor;
    cashflowByCurrency.set(row.currency, entry);
  }

  const monthlyCashflow = Array.from(cashflowByCurrency.entries()).map(([currency, v]) => {
    const netMinor = v.income - v.expense;
    const projectedNet = v.projectedIncome - v.projectedExpense;
    return {
      currency,
      incomeMinor: v.income,
      expenseMinor: v.expense,
      netMinor,
      projectedIncomeMinor: v.projectedIncome,
      projectedExpenseMinor: v.projectedExpense,
      netBaseMinor: toBaseMinor(netMinor + projectedNet, currency, base, rates),
    };
  });

  return {
    baseCurrency: base,
    totalMinor: assetsMinor - liabilitiesMinor,
    assetsMinor,
    liabilitiesMinor,
    cashAndBankMinor,
    investmentsMinor,
    receivableMinor,
    reimbursableArMinor,
    payableMinor,
    accounts: accountRows,
    holdings: holdingsOut,
    monthlyCashflow,
  };
}
