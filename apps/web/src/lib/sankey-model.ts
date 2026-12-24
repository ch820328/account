import { getPillarColor, parseTargetMonths as coreParseTargetMonths, stripCategoryIcon } from "@acc/core/pillars";
import {
  distributeAnnualBudgetWithOverrides,
  parseMonthlyOverridesJson,
  type BudgetInflowSource,
  type MonthlyOverrideEntry,
} from "@acc/core/category-envelopes";
import { fmtCompact } from "@/lib/format";

export const DEST_BANK_DIRECT_ID = "__dest_bank_direct__";
export const DEST_CASH_WITHDRAW_ID = "__dest_cash_withdraw__";

export function getCardColor(name: string, idx: number): string {
  if (name.includes("中信") || name.includes("中國信託")) return "#f97316";
  if (name.includes("富邦")) return "#38bdf8";
  return ["#f97316", "#38bdf8", "#a855f7", "#ec4899"][idx % 4]!;
}

export interface SankeyFlowDataInput {
  currency?: string;
  banks: ReadonlyArray<{
    id: string;
    name: string;
    type: string;
    subAccounts: ReadonlyArray<{ id: string; balanceMinor: bigint }>;
  }>;
  creditCards?: ReadonlyArray<{
    id: string;
    name: string;
    linkedBankId?: string | null;
    billedMinor: bigint;
    scheduledMinor: bigint;
  }>;
  flows: ReadonlyArray<{
    parentCategoryId: string;
    amountMinor: bigint;
    subItems?: ReadonlyArray<{ name: string; amountMinor: bigint }>;
  }>;
  scheduledFlows?: ReadonlyArray<{
    parentCategoryId: string;
    fundingAccountId: string;
    amountMinor: bigint;
    items?: ReadonlyArray<{ name: string; date?: string; amountMinor: bigint }>;
  }>;
  creditFlows?: ReadonlyArray<{
    parentCategoryId: string;
    creditCardId: string;
    amountMinor: bigint;
    subItems?: ReadonlyArray<{ name: string; amountMinor: bigint }>;
  }>;
  scheduledCreditFlows?: ReadonlyArray<{
    parentCategoryId: string;
    creditCardId: string;
    amountMinor: bigint;
    items?: ReadonlyArray<{ name: string; date?: string; amountMinor: bigint }>;
  }>;
  cashWallet?: { allowanceCategoryId?: string | null } | null;
}

export interface SankeyBudgetDataInput {
  hireDate?: string | null;
  monthlyExpectedIncomeMinor?: bigint | null;
  compensation?: {
    preRaiseMonthlyNetMinor?: bigint;
    postRaiseMonthlyNetMinor?: bigint;
    raiseMonth?: number;
    bonusMonth?: number;
    paydayOfMonth?: number;
    annualBonusMinor?: bigint;
    annualRsuMinor?: bigint;
    refreshRsuConfig?: { firstVestMonth?: number } | null;
  } | null;
  groups?: ReadonlyArray<{
    parentId: string;
    parentName: string;
    annualBudgetMinor?: bigint | null;
    monthlyOverridesJson?: string | null;
    bonusFundedKnownAnnualMinor?: bigint | null;
    stockFundedItems?: ReadonlyArray<{ annualBaseMinor: bigint; targetMonths?: string | null }>;
    monthlySchedule?: ReadonlyArray<{ month: number; actualMinor?: bigint | null }>;
    children?: ReadonlyArray<{ categoryId: string }>;
  }>;
}

export interface SankeyRightEdge {
  catId: string;
  destId: string;
  amountMinor: bigint;
  scheduled: boolean;
  items: { name: string; date?: string; amountMinor: bigint }[];
  subItems: { name: string; amountMinor: bigint }[];
}

export interface PoolStats {
  priorCarryoverMinor: bigint;
  monthInMinor: bigint;
  monthInArrived: boolean;
  monthAllocMinor: bigint;
  currentBalanceMinor: bigint;
  endBalanceMinor: bigint;
}

export interface BuildThreePoolSankeyParams {
  flowData: SankeyFlowDataInput;
  budgetData: SankeyBudgetDataInput;
  targetYear: number;
  targetMonth: number;
  currency: string;
  salaryBankOverrideId: string | null;
  nowMs?: number;
}

/**
 * Computes the complete 3-Pool (Salary / Bonus / Stock) carryover, category envelope,
 * bank transfer checklist, and payment-destination flow model for the dashboard Sankey.
 */
export function buildThreePoolSankeyModel({
  flowData,
  budgetData,
  targetYear,
  targetMonth,
  currency,
  salaryBankOverrideId,
  nowMs,
}: BuildThreePoolSankeyParams) {
  const subToBankId = new Map<string, string>();
  const allAccts = flowData.banks.map((b) => {
    for (const sa of b.subAccounts) subToBankId.set(sa.id, b.id);
    const balanceMinor = b.subAccounts.reduce((s, x) => s + x.balanceMinor, 0n);
    return {
      ...b,
      balanceMinor,
      isBroker:
        b.type === "broker" || b.name.includes("GSU") || b.name.includes("美股") || b.name.includes("股票"),
    };
  });

  const checkingBanks = allAccts.filter((a) => !a.isBroker && a.type !== "cash");
  const brokerAccts = allAccts.filter((a) => a.isBroker);
  const totalCheckingBalanceMinor = checkingBanks.reduce((s, b) => s + b.balanceMinor, 0n);
  const totalBrokerBalanceMinor = brokerAccts.reduce((s, b) => s + b.balanceMinor, 0n);

  const defaultSalaryBank =
    checkingBanks.find((b) => b.name.includes("富邦")) ??
    checkingBanks.find((b) => b.name.includes("中信") || b.name.includes("中國信託")) ??
    checkingBanks[0] ??
    null;
  const salaryBankId =
    (salaryBankOverrideId && checkingBanks.some((b) => b.id === salaryBankOverrideId)
      ? salaryBankOverrideId
      : defaultSalaryBank?.id) ?? null;

  const creditCards = (flowData.creditCards ?? []).map((c, idx) => ({
    ...c,
    color: getCardColor(c.name, idx),
  }));

  // Track per-bank scheduled & unpaid obligations so we can compute exact transfer checklist
  const bankScheduledDueMap = new Map<string, { minor: bigint; reasons: string[] }>();
  const addBankDue = (bankId: string, amt: bigint, reason: string) => {
    if (amt <= 0n) return;
    const cur = bankScheduledDueMap.get(bankId) ?? { minor: 0n, reasons: [] };
    cur.minor += amt;
    if (reason && !cur.reasons.includes(reason)) cur.reasons.push(reason);
    bankScheduledDueMap.set(bankId, cur);
  };

  const directSpentByCat = new Map<string, bigint>();
  const directSubItemsByCat = new Map<string, Map<string, bigint>>();
  for (const f of flowData.flows) {
    if (f.amountMinor <= 0n) continue;
    directSpentByCat.set(f.parentCategoryId, (directSpentByCat.get(f.parentCategoryId) ?? 0n) + f.amountMinor);
    const sMap = directSubItemsByCat.get(f.parentCategoryId) ?? new Map<string, bigint>();
    for (const si of f.subItems ?? []) {
      sMap.set(si.name, (sMap.get(si.name) ?? 0n) + si.amountMinor);
    }
    directSubItemsByCat.set(f.parentCategoryId, sMap);
  }

  const directSchedByCat = new Map<string, bigint>();
  const directSchedItemsByCat = new Map<string, { name: string; date?: string; amountMinor: bigint }[]>();
  for (const sf of flowData.scheduledFlows ?? []) {
    if (sf.amountMinor <= 0n) continue;
    const bankId = subToBankId.get(sf.fundingAccountId) ?? sf.fundingAccountId;
    directSchedByCat.set(sf.parentCategoryId, (directSchedByCat.get(sf.parentCategoryId) ?? 0n) + sf.amountMinor);
    const list = directSchedItemsByCat.get(sf.parentCategoryId) ?? [];
    list.push(...(sf.items ?? []));
    directSchedItemsByCat.set(sf.parentCategoryId, list);
    const itemLabel = sf.items?.[0]?.name || "排程扣款";
    addBankDue(bankId, sf.amountMinor, `${itemLabel} ${fmtCompact(sf.amountMinor)}`);
  }

  // Add linked credit card dues (billed + scheduled) to their linked bank
  for (const cd of creditCards) {
    const cardDue = cd.billedMinor + cd.scheduledMinor;
    if (cardDue > 0n && cd.linkedBankId) {
      addBankDue(cd.linkedBankId, cardDue, `${cd.name} ${fmtCompact(cardDue)}`);
    }
  }

  const creditSpentByCat = new Map<string, bigint>();
  const creditFlows = (flowData.creditFlows ?? []).filter((f) => f.amountMinor > 0n);
  for (const cf of creditFlows) {
    creditSpentByCat.set(cf.parentCategoryId, (creditSpentByCat.get(cf.parentCategoryId) ?? 0n) + cf.amountMinor);
  }
  const creditSchedByCat = new Map<string, bigint>();
  const scheduledCreditFlows = (flowData.scheduledCreditFlows ?? []).filter((f) => f.amountMinor > 0n);
  for (const scf of scheduledCreditFlows) {
    creditSchedByCat.set(scf.parentCategoryId, (creditSchedByCat.get(scf.parentCategoryId) ?? 0n) + scf.amountMinor);
  }

  const hireDateStr = budgetData.hireDate ?? null;
  const [hireY, hireM] = hireDateStr ? hireDateStr.split("-").map(Number) : [0, 0];
  const isHireYear = Boolean(hireY && hireM && targetYear === hireY);
  // Start rollover cleanly from the first full month after hireDate when set
  const rolloverStartMonth = isHireYear ? Math.min(Math.min(12, hireM! + 1), targetMonth) : 1;

  const comp = budgetData.compensation;
  const preRaiseMonthlyNetMinor = comp?.preRaiseMonthlyNetMinor ?? budgetData.monthlyExpectedIncomeMinor ?? 0n;
  const postRaiseMonthlyNetMinor = comp?.postRaiseMonthlyNetMinor ?? budgetData.monthlyExpectedIncomeMinor ?? 0n;
  const raiseMonth = comp?.raiseMonth ?? 3;
  const bonusMonth = comp?.bonusMonth ?? 3;
  const paydayOfMonth = comp?.paydayOfMonth ?? 25;
  const annualBonusMinor = comp?.annualBonusMinor ?? 0n;
  const annualRsuMinor = comp?.annualRsuMinor ?? 0n;
  const stockFirstVestMonth = Math.max(1, Math.min(12, comp?.refreshRsuConfig?.firstVestMonth ?? 4));

  // Starting 2026-12 (when payday > 1, e.g. 25th), each accounting month is funded by the PRIOR month's paycheck
  // (e.g. 2026-11-25 paycheck funds 2026-12 [11/25~12/24]; 2026-12-25 paycheck funds 2027-01 [12/25~1/24]).
  const usesPriorPaycheckForMonth = (y: number, m: number) =>
    paydayOfMonth > 1 && (y >= 2027 || (y === 2026 && m >= 12));
  const usesPriorMonthPaycheck = usesPriorPaycheckForMonth(targetYear, targetMonth);
  const nowTaipei = new Date((nowMs ?? Date.now()) + 8 * 3600 * 1000);
  const nowY = nowTaipei.getUTCFullYear();
  const nowM = nowTaipei.getUTCMonth() + 1;
  const nowD = nowTaipei.getUTCDate();
  const payY = usesPriorMonthPaycheck && targetMonth === 1 ? targetYear - 1 : targetYear;
  const payM = usesPriorMonthPaycheck ? (targetMonth === 1 ? 12 : targetMonth - 1) : targetMonth;
  const isPaydayPending =
    payY > nowY ||
    (payY === nowY && payM > nowM) ||
    (payY === nowY && payM === nowM && nowD < paydayOfMonth);

  const cashWallet = flowData.cashWallet ?? null;
  const allowanceCatId = cashWallet?.allowanceCategoryId ?? null;
  const groups = budgetData.groups ?? [];

  // Track per-month pool allocations across months 1..12 so we can compute exact prior carryover for Salary / Bonus / Stock!
  const poolAllocByMonth: Record<BudgetInflowSource, bigint[]> = {
    salary: Array.from({ length: 12 }, () => 0n),
    bonus: Array.from({ length: 12 }, () => 0n),
    stock: Array.from({ length: 12 }, () => 0n),
  };

  // Compute exact per-month deposit & source (salary/bonus/stock) via distributeAnnualBudgetWithOverrides!
  const envelopes = groups
    .map((g) => {
      const directSpent = directSpentByCat.get(g.parentId) ?? 0n;
      const creditSpent = creditSpentByCat.get(g.parentId) ?? 0n;
      const curSpent = directSpent + creditSpent;
      const directSched = directSchedByCat.get(g.parentId) ?? 0n;
      const creditSched = creditSchedByCat.get(g.parentId) ?? 0n;
      const schedMinor = directSched + creditSched;

      const annualTotalBudgetMinor = g.annualBudgetMinor ?? 0n;
      const savedOverrides = parseMonthlyOverridesJson(g.monthlyOverridesJson ?? null);
      const autoOverrides: Record<number, MonthlyOverrideEntry> = {};
      if ((g.bonusFundedKnownAnnualMinor ?? 0n) > 0n) {
        autoOverrides[bonusMonth] = {
          source: "bonus",
          amountMinor: g.bonusFundedKnownAnnualMinor ?? undefined,
        };
      }
      for (const si of g.stockFundedItems ?? []) {
        if (si.annualBaseMinor <= 0n) continue;
        const mos = coreParseTargetMonths(si.targetMonths ?? null, { fallbackAllMonths: false });
        const targetMos = mos.length > 0 ? mos : [stockFirstVestMonth];
        const perMo = si.annualBaseMinor / BigInt(targetMos.length);
        for (const mo of targetMos) {
          const prev = autoOverrides[mo];
          autoOverrides[mo] = {
            source: "stock",
            amountMinor: (prev?.source === "stock" ? (prev.amountMinor ?? 0n) : 0n) + perMo,
          };
        }
      }
      const overrides = { ...autoOverrides, ...savedOverrides };
      const dist = distributeAnnualBudgetWithOverrides(annualTotalBudgetMinor, overrides);

      for (let i = 0; i < 12; i += 1) {
        const src: BudgetInflowSource = dist.sources[i] ?? "salary";
        poolAllocByMonth[src][i] = poolAllocByMonth[src][i]! + (dist.months[i] ?? 0n);
      }

      const monthIdx = Math.max(0, Math.min(11, targetMonth - 1));
      const monthlyAddMinor = dist.months[monthIdx] ?? 0n;
      const inflowSource: BudgetInflowSource = dist.sources[monthIdx] ?? "salary";

      let priorAddSum = 0n;
      for (let m = rolloverStartMonth; m < targetMonth; m += 1) {
        priorAddSum += dist.months[m - 1] ?? 0n;
      }
      let priorActualSum = 0n;
      for (const ms of g.monthlySchedule ?? []) {
        if (ms.month >= rolloverStartMonth && ms.month < targetMonth) {
          priorActualSum += ms.actualMinor ?? 0n;
        }
      }
      const priorNetMinor = priorAddSum - priorActualSum;
      const priorCarryoverMinor = priorNetMinor > 0n ? priorNetMinor : 0n;
      const priorDeficitMinor = priorNetMinor < 0n ? -priorNetMinor : 0n;

      const grossAvailMinor = priorCarryoverMinor + monthlyAddMinor;
      const totalOutflowMinor = curSpent + schedMinor + priorDeficitMinor;
      const endCarryoverMinor =
        grossAvailMinor > totalOutflowMinor ? grossAvailMinor - totalOutflowMinor : 0n;
      const deficitMinor =
        totalOutflowMinor > grossAvailMinor ? totalOutflowMinor - grossAvailMinor : 0n;

      const ytdCommittedMinor = priorActualSum + curSpent + schedMinor;
      const isPreSpending =
        deficitMinor > 0n && annualTotalBudgetMinor > 0n && ytdCommittedMinor <= annualTotalBudgetMinor;
      const isTrueOverrun = deficitMinor > 0n && !isPreSpending;

      const monthCommitted = curSpent + schedMinor;
      const flowTotalMinor = monthCommitted > monthlyAddMinor ? monthCommitted : monthlyAddMinor;
      const childIds = (g.children ?? []).map((ch) => ch.categoryId);

      return {
        id: g.parentId,
        parentName: g.parentName,
        cleanName: stripCategoryIcon(g.parentName),
        color: getPillarColor(g.parentName),
        categoryIds: [g.parentId, ...childIds],
        annualBudgetMinor: annualTotalBudgetMinor,
        priorAddSum,
        ytdCommittedMinor,
        priorCarryoverMinor,
        priorDeficitMinor,
        monthlyAddMinor,
        inflowSource,
        grossAvailMinor,
        directSpent,
        creditSpent,
        curSpent,
        directSched,
        creditSched,
        schedMinor,
        monthCommitted,
        flowTotalMinor,
        endCarryoverMinor,
        deficitMinor,
        isPreSpending,
        isTrueOverrun,
        isAllowanceCash: Boolean(allowanceCatId && g.parentId === allowanceCatId),
      };
    })
    .filter((c) => c.flowTotalMinor > 0n || c.priorCarryoverMinor > 0n);

  // Synthetic "🧾 代墊待報帳" bucket if any expense has reimbursable offset
  const reimbDirect = directSpentByCat.get("__reimbursable__") ?? 0n;
  const reimbCredit = creditSpentByCat.get("__reimbursable__") ?? 0n;
  const reimbCur = reimbDirect + reimbCredit;
  const reimbDirectSched = directSchedByCat.get("__reimbursable__") ?? 0n;
  const reimbCreditSched = creditSchedByCat.get("__reimbursable__") ?? 0n;
  const reimbSched = reimbDirectSched + reimbCreditSched;
  if (reimbCur + reimbSched > 0n) {
    const tot = reimbCur + reimbSched;
    envelopes.push({
      id: "__reimbursable__",
      parentName: "🧾 代墊待報帳",
      cleanName: "代墊待報帳",
      color: "#f59e0b",
      categoryIds: [],
      annualBudgetMinor: 0n,
      priorAddSum: 0n,
      ytdCommittedMinor: tot,
      priorCarryoverMinor: 0n,
      priorDeficitMinor: 0n,
      monthlyAddMinor: tot,
      inflowSource: "salary",
      grossAvailMinor: tot,
      directSpent: reimbDirect,
      creditSpent: reimbCredit,
      curSpent: reimbCur,
      directSched: reimbDirectSched,
      creditSched: reimbCreditSched,
      schedMinor: reimbSched,
      monthCommitted: tot,
      flowTotalMinor: tot,
      endCarryoverMinor: 0n,
      deficitMinor: 0n,
      isPreSpending: false,
      isTrueOverrun: false,
      isAllowanceCash: false,
    });
  }

  // Aggregate Left 3-Pool Totals + Prior Carryover + Current Month Inflow + Ending Cumulative Balance!
  const poolTotals: Record<BudgetInflowSource, bigint> = {
    salary: 0n,
    bonus: 0n,
    stock: 0n,
  };
  const leftEdges: { pool: BudgetInflowSource; catId: string; amountMinor: bigint }[] = [];
  for (const e of envelopes) {
    if (e.monthlyAddMinor > 0n) {
      poolTotals[e.inflowSource] += e.monthlyAddMinor;
      leftEdges.push({ pool: e.inflowSource, catId: e.id, amountMinor: e.monthlyAddMinor });
    }
  }

  const poolInflowForMonth = (pool: BudgetInflowSource, m: number): bigint => {
    if (pool === "salary") {
      // When `usesPriorPaycheckForMonth(targetYear, m)` is active (2026-12+), budget month `m` is funded by the prior month's payday,
      // so March raise (`raiseMonth`) first lands in `3/25` paycheck funding month `4`!
      const priorPay = usesPriorPaycheckForMonth(targetYear, m);
      const mPayY = priorPay && m === 1 ? targetYear - 1 : targetYear;
      const mPayM = priorPay ? (m === 1 ? 12 : m - 1) : m;
      const isBeforeRaise = mPayY < targetYear || mPayM < raiseMonth;
      return isBeforeRaise ? preRaiseMonthlyNetMinor : postRaiseMonthlyNetMinor;
    }
    if (pool === "bonus") {
      return m === bonusMonth ? annualBonusMinor : 0n;
    }
    const vestM = isHireYear && stockFirstVestMonth < rolloverStartMonth ? rolloverStartMonth : stockFirstVestMonth;
    return m === vestM ? annualRsuMinor : 0n;
  };

  const poolStats: Record<BudgetInflowSource, PoolStats> = {
    salary: { priorCarryoverMinor: 0n, monthInMinor: 0n, monthInArrived: true, monthAllocMinor: 0n, currentBalanceMinor: 0n, endBalanceMinor: 0n },
    bonus: { priorCarryoverMinor: 0n, monthInMinor: 0n, monthInArrived: true, monthAllocMinor: 0n, currentBalanceMinor: 0n, endBalanceMinor: 0n },
    stock: { priorCarryoverMinor: 0n, monthInMinor: 0n, monthInArrived: true, monthAllocMinor: 0n, currentBalanceMinor: 0n, endBalanceMinor: 0n },
  };

  const isFutureBudgetMonth =
    targetYear > nowY || (targetYear === nowY && targetMonth > nowM);

  for (const pool of ["salary", "bonus", "stock"] as BudgetInflowSource[]) {
    if (pool === "stock" && totalBrokerBalanceMinor > 0n) {
      // Anchor Stock pool to real GSU / Broker market value, while keeping future planned vests in future months
      const futureVestInMinor = isFutureBudgetMonth ? poolInflowForMonth("stock", targetMonth) : 0n;
      const monthAllocMinor = poolTotals.stock;
      const currentBalanceMinor = totalBrokerBalanceMinor - monthAllocMinor;
      const endBalanceMinor = totalBrokerBalanceMinor + futureVestInMinor - monthAllocMinor;
      poolStats.stock = {
        priorCarryoverMinor: totalBrokerBalanceMinor,
        monthInMinor: futureVestInMinor,
        monthInArrived: !isFutureBudgetMonth,
        monthAllocMinor,
        currentBalanceMinor,
        endBalanceMinor,
      };
      continue;
    }

    let priorNet = 0n;
    for (let m = rolloverStartMonth; m < targetMonth; m += 1) {
      const effAlloc = poolAllocByMonth[pool][m - 1] ?? 0n;
      priorNet += poolInflowForMonth(pool, m) - effAlloc;
    }
    const monthInMinor = poolInflowForMonth(pool, targetMonth);
    const isCalendarPaydayPending =
      targetYear > nowY ||
      (targetYear === nowY && targetMonth > nowM) ||
      (targetYear === nowY && targetMonth === nowM && nowD < paydayOfMonth);
    const monthInArrived =
      pool === "salary" ? !isPaydayPending : !isCalendarPaydayPending;
    const monthAllocMinor = poolTotals[pool];
    const currentBalanceMinor = priorNet;
    const endBalanceMinor = priorNet + monthInMinor - monthAllocMinor;
    poolStats[pool] = {
      priorCarryoverMinor: priorNet,
      monthInMinor,
      monthInArrived,
      monthAllocMinor,
      currentBalanceMinor,
      endBalanceMinor,
    };
  }

  // Build Center -> Right (Real Payment) edges
  const rightEdges: SankeyRightEdge[] = [];
  let totalBankDirectAct = 0n;
  let totalBankDirectSched = 0n;
  let totalCashAct = 0n;
  let totalCashSched = 0n;
  const envIdSet = new Set(envelopes.map((e) => e.id));

  for (const e of envelopes) {
    const subItems = Array.from((directSubItemsByCat.get(e.id) ?? new Map<string, bigint>()).entries())
      .map(([name, amountMinor]) => ({ name, amountMinor }))
      .sort((a, b) => Number(b.amountMinor - a.amountMinor));
    const schedItems = directSchedItemsByCat.get(e.id) ?? [];

    if (e.isAllowanceCash) {
      if (e.directSpent > 0n) {
        rightEdges.push({ catId: e.id, destId: DEST_CASH_WITHDRAW_ID, amountMinor: e.directSpent, scheduled: false, items: [], subItems });
        totalCashAct += e.directSpent;
      }
      if (e.directSched > 0n) {
        rightEdges.push({ catId: e.id, destId: DEST_CASH_WITHDRAW_ID, amountMinor: e.directSched, scheduled: true, items: schedItems, subItems: [] });
        totalCashSched += e.directSched;
      }
    } else {
      if (e.directSpent > 0n) {
        rightEdges.push({ catId: e.id, destId: DEST_BANK_DIRECT_ID, amountMinor: e.directSpent, scheduled: false, items: [], subItems });
        totalBankDirectAct += e.directSpent;
      }
      if (e.directSched > 0n) {
        rightEdges.push({ catId: e.id, destId: DEST_BANK_DIRECT_ID, amountMinor: e.directSched, scheduled: true, items: schedItems, subItems: [] });
        totalBankDirectSched += e.directSched;
      }
    }
  }

  for (const cf of creditFlows) {
    if (!envIdSet.has(cf.parentCategoryId)) continue;
    rightEdges.push({ catId: cf.parentCategoryId, destId: `card_${cf.creditCardId}`, amountMinor: cf.amountMinor, scheduled: false, items: [], subItems: [...(cf.subItems ?? [])] });
  }
  for (const scf of scheduledCreditFlows) {
    if (!envIdSet.has(scf.parentCategoryId)) continue;
    rightEdges.push({ catId: scf.parentCategoryId, destId: `card_${scf.creditCardId}`, amountMinor: scf.amountMinor, scheduled: true, items: [...(scf.items ?? [])], subItems: [] });
  }

  const totalMonthlyAdd = envelopes.reduce(
    (s, e) => s + (e.id === "__reimbursable__" ? 0n : e.monthlyAddMinor),
    0n,
  );

  // Build Transfer Checklist for non-salary checking banks
  const transferRows = checkingBanks
    .filter((b) => b.id !== salaryBankId)
    .map((b) => {
      const dueInfo = bankScheduledDueMap.get(b.id) ?? { minor: 0n, reasons: [] };
      const shortfall = dueInfo.minor > b.balanceMinor ? dueInfo.minor - b.balanceMinor : 0n;
      return {
        bankId: b.id,
        bankName: b.name,
        balanceMinor: b.balanceMinor,
        dueMinor: dueInfo.minor,
        shortfallMinor: shortfall,
        reasons: dueInfo.reasons,
      };
    });

  const salaryBank = checkingBanks.find((b) => b.id === salaryBankId) ?? null;

  return {
    checkingBanks,
    brokerAccts,
    totalCheckingBalanceMinor,
    totalBrokerBalanceMinor,
    salaryBank,
    transferRows,
    creditCards,
    envelopes,
    poolTotals,
    poolStats,
    leftEdges,
    rightEdges,
    totalBankDirectAct,
    totalBankDirectSched,
    totalCashAct,
    totalCashSched,
    totalMonthlyAdd,
    paydayOfMonth,
    payM,
    usesPriorMonthPaycheck,
    isPaydayPending,
    currency: flowData.currency || currency,
  };
}
