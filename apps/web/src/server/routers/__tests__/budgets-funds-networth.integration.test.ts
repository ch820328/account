import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, fxRates } from "@acc/db";
import { eq } from "drizzle-orm";
import {
  createIsolatedTestUser,
  snapshotRealUsersCounts,
  type IsolatedTestContext,
} from "./test-harness";

describe("Integration: Budgets, Annual Budgets, Sinking Funds, Holdings, DCA & Net Worth", () => {
  let ctx: IsolatedTestContext;
  let beforeProd: Awaited<ReturnType<typeof snapshotRealUsersCounts>>;
  let bankId: string;
  let foodParentId: string;
  let utilCatId: string;

  beforeAll(async () => {
    beforeProd = await snapshotRealUsersCounts();
    ctx = await createIsolatedTestUser("budgets_nw");

    await ctx.caller.categories.seedDefaults();
    const cats = await ctx.caller.categories.list();
    foodParentId = cats.find((c) => c.name.includes("食") && !c.parentId)!.id;
    utilCatId = cats.find((c) => c.name === "水電瓦斯")!.id;

    const bank = await ctx.caller.accounts.create({
      name: "測試主活存",
      side: "asset",
      subtype: "bank",
      currency: "TWD",
      openingBalance: "500000",
    });
    bankId = bank!.id;
  });

  afterAll(async () => {
    await ctx.cleanup();
    const afterProd = await snapshotRealUsersCounts();
    expect(afterProd).toEqual(beforeProd);
  });

  it("manages monthly category budgets and annual fixed budgets with cashflow projection", async () => {
    await ctx.caller.budgets.set({ categoryId: foodParentId, amount: "15000", year: 2026 });
    await ctx.caller.budgets.set({ categoryId: foodParentId, amount: "18000", year: 2027 });
    const budgetList2026 = await ctx.caller.budgets.list({ month: "2026-12" });
    const budgetList2027 = await ctx.caller.budgets.list({ month: "2027-01" });
    const foodRow = budgetList2026.items.find((b) => b.categoryId === foodParentId);
    const foodRow2027 = budgetList2027.items.find((b) => b.categoryId === foodParentId);
    expect(foodRow?.budgetMinor).toBe(1500000n);
    expect(foodRow2027?.budgetMinor).toBe(1800000n);

    const annual = await ctx.caller.annualBudgets.create({
      year: 2026,
      name: "測試社區管理費",
      annualAmount: "36000",
      allocationType: "fixed_months",
      fundingSource: "salary",
      targetMonths: "1,2,3,4,5,6,7,8,9,10,11,12",
      accountId: bankId,
      categoryId: utilCatId,
    });
    expect(annual).toBeDefined();

    const annualList = await ctx.caller.annualBudgets.list({ year: 2026 });
    expect(annualList.items.some((i) => i.name === "測試社區管理費")).toBe(true);

    const projection = await ctx.caller.annualBudgets.cashflowProjection({ year: 2026 });
    expect(projection.forecastMonths.length).toBeGreaterThan(0);

    await ctx.caller.annualBudgets.delete({ id: annual!.id });
  });

  it("computes Sinking Funds freeCashMinor accurately and clamps withdrawals at zero", async () => {
    const fund = await ctx.caller.sinkingFunds.create({
      name: "緊急預備金",
      icon: "🛡️",
      color: "#22c55e",
      targetAmount: "300000",
      allocatedAmount: "100000",
      monthlyContribution: "20000",
    });

    // Liquid cash = 500,000, allocated = 100,000 => freeCash = 400,000
    const list1 = await ctx.caller.sinkingFunds.list();
    expect(list1.liquidCashMinor).toBe(50000000n);
    expect(list1.totalAllocatedMinor).toBe(10000000n);
    expect(list1.freeCashMinor).toBe(40000000n);

    // Deposit +50,000 -> allocated 150,000, freeCash 350,000
    await ctx.caller.sinkingFunds.adjustAllocated({ id: fund!.id, deltaAmount: 50000 });
    const list2 = await ctx.caller.sinkingFunds.list();
    expect(list2.totalAllocatedMinor).toBe(15000000n);
    expect(list2.freeCashMinor).toBe(35000000n);

    // Over-withdraw (-999,999) -> safely clamped to 0
    await ctx.caller.sinkingFunds.adjustAllocated({ id: fund!.id, deltaAmount: -999999 });
    const list3 = await ctx.caller.sinkingFunds.list();
    expect(list3.totalAllocatedMinor).toBe(0n);

    await ctx.caller.sinkingFunds.delete({ id: fund!.id });
  });

  it("tracks manual stock holdings in Net Worth and manages DCA schedules", async () => {
    const testSymbol = "TST0050";
    ctx.trackInstrumentSymbol(testSymbol);

    await ctx.caller.holdings.saveManual({
      symbol: testSymbol,
      market: "TW",
      name: "測試台灣50",
      quantity: "1000",
      price: "200",
    });

    const holdingsList = await ctx.caller.holdings.list();
    const h = holdingsList.find((x) => x.symbol === testSymbol)!;
    expect(h).toBeDefined();
    expect(h.marketValueMinor).toBe(20000000n); // 1000 * 200 TWD = 200,000 TWD

    // Net Worth should include 500,000 bank + 200,000 stock = 700,000 TWD
    const nw = await ctx.caller.netWorth.summary();
    expect(nw.cashAndBankMinor).toBe(50000000n);
    expect(nw.investmentsMinor).toBe(20000000n);
    expect(nw.totalMinor).toBe(70000000n);

    await ctx.caller.holdings.remove({ id: h.id });

    // DCA schedule CRUD + pause/resume
    const dca = await ctx.caller.dca.create({
      name: "每月定期定額 0050",
      accountId: bankId,
      symbol: "0050",
      market: "TW",
      amount: "10000",
      currency: "TWD",
      dayOfMonth: 6,
      startDate: "2026-12-01",
    });
    expect((await ctx.caller.dca.list()).length).toBe(1);

    await ctx.caller.dca.update({ id: dca!.id, active: false });
    expect((await ctx.caller.dca.list())[0]!.active).toBe(false);

    await ctx.caller.dca.remove({ id: dca!.id });
    expect((await ctx.caller.dca.list()).length).toBe(0);
  });

  it("persists user paydayDay and cuts monthly budgets & transactions dynamically", async () => {
    const defaultAssumptions = await ctx.caller.budgets.getCompensationAssumptions();
    expect(defaultAssumptions.paydayDay).toBe(25);

    // Record an expense on 2027-01-12 (under paydayDay=25 it's 2027-01; under paydayDay=10 it's 2027-02)
    await ctx.caller.transactions.create({
      accountId: bankId,
      categoryId: foodParentId,
      type: "expense",
      amount: "1234",
      occurredAt: new Date("2027-01-12T12:00:00+08:00"),
      note: "Payday cutoff test",
    });

    const janBefore = await ctx.caller.budgets.list({ month: "2027-01" });
    const febBefore = await ctx.caller.budgets.list({ month: "2027-02" });
    expect(janBefore.items.find((i) => i.categoryId === foodParentId)?.actualMinor).toBe(123400n);
    expect(febBefore.items.find((i) => i.categoryId === foodParentId)?.actualMinor).toBe(0n);

    // Change payday to 10th -> 2027-01-12 shifts from 2027-01 to 2027-02
    const updated = await ctx.caller.budgets.setPaydayDay({ paydayDay: 10 });
    expect(updated.paydayDay).toBe(10);
    expect((await ctx.caller.budgets.getCompensationAssumptions()).paydayDay).toBe(10);

    const janAfter = await ctx.caller.budgets.list({ month: "2027-01" });
    const febAfter = await ctx.caller.budgets.list({ month: "2027-02" });
    expect(janAfter.items.find((i) => i.categoryId === foodParentId)?.actualMinor).toBe(0n);
    expect(febAfter.items.find((i) => i.categoryId === foodParentId)?.actualMinor).toBe(123400n);
    expect(janAfter.compensation.paydayOfMonth).toBe(10);

    // Restore default 25th
    await ctx.caller.budgets.setPaydayDay({ paydayDay: 25 });
  });

  it("reports yearReadiness and safely copies missing budgets from prior year without overwriting existing entries", async () => {
    await ctx.caller.budgets.set({ categoryId: utilCatId, amount: "3000", year: 2026 });
    const srcAnnual = await ctx.caller.annualBudgets.create({
      year: 2026,
      name: "年度複製測試水電",
      annualAmount: "24000",
      allocationType: "rolling",
      fundingSource: "salary",
      accountId: bankId,
      categoryId: utilCatId,
    });

    const readinessBefore = await ctx.caller.annualBudgets.yearReadiness({ targetYear: 2027 });
    expect(readinessBefore.prevYear).toBe(2026);
    expect(readinessBefore.prevCategoryBudgetCount).toBe(2);
    expect(readinessBefore.prevAnnualBudgetCount).toBe(1);
    expect(readinessBefore.categoryBudgetCount).toBe(1);
    expect(readinessBefore.annualBudgetCount).toBe(0);
    expect(readinessBefore.effectiveAnnualBudgetCount).toBe(1);
    expect(readinessBefore.inheritedAnnualBudgetCount).toBe(1);

    const copyRes = await ctx.caller.annualBudgets.copyFromPriorYear({
      fromYear: 2026,
      toYear: 2027,
      includeCategoryBudgets: true,
      includeAnnualBudgets: true,
    });
    expect(copyRes.copiedCategoryCount).toBe(1);
    expect(copyRes.copiedAnnualCount).toBe(1);

    // Existing 2027 foodParentId budget (18,000) must remain untouched; utilCatId (3,000) must be copied
    const budgetList2027 = await ctx.caller.budgets.list({ month: "2027-01" });
    expect(budgetList2027.items.find((b) => b.categoryId === foodParentId)?.budgetMinor).toBe(1800000n);
    expect(budgetList2027.items.find((b) => b.categoryId === utilCatId)?.budgetMinor).toBe(300000n);

    const readinessAfter = await ctx.caller.annualBudgets.yearReadiness({ targetYear: 2027 });
    expect(readinessAfter.categoryBudgetCount).toBe(2);
    expect(readinessAfter.annualBudgetCount).toBe(1);

    // Idempotent second run copies 0 duplicates
    const copyAgain = await ctx.caller.annualBudgets.copyFromPriorYear({
      fromYear: 2026,
      toYear: 2027,
      includeCategoryBudgets: true,
      includeAnnualBudgets: true,
    });
    expect(copyAgain.copiedCategoryCount).toBe(0);
    expect(copyAgain.copiedAnnualCount).toBe(0);

    const list2027 = await ctx.caller.annualBudgets.list({ year: 2027 });
    const copiedAnnual = list2027.items.find((i) => i.name === "年度複製測試水電");
    if (copiedAnnual) {
      await ctx.caller.annualBudgets.delete({ id: copiedAnnual.id });
    }
    if (srcAnnual) {
      await ctx.caller.annualBudgets.delete({ id: srcAnnual.id });
    }
  });

  it("assumes single-month utility consumption before billing and retroactively calibrates across months on payment", async () => {
    const elec = await ctx.caller.annualBudgets.create({
      year: 2026,
      name: "電費",
      annualAmount: "30000",
      allocationType: "rolling",
      fundingSource: "salary",
      accountId: bankId,
      categoryId: utilCatId,
      matchPattern: "電費, 台電",
    });

    // Before bill arrives: 2026-12 pendingMonthlyItems reserves ONLY 1 month ($2,500)
    const pendingBefore = await ctx.caller.annualBudgets.pendingMonthlyItems({ year: 2026, month: 12 });
    const elecPendingBefore = pendingBefore.items.find((i) => i.budgetId === elec!.id);
    expect(elecPendingBefore?.estimatedAmount).toBe(2500);

    // Record real $6,000 electricity bill paid on 2026-12-20 covering 2026-10-12 ~ 2026-12-10 (60 days)
    const billTx = await ctx.caller.transactions.create({
      accountId: bankId,
      categoryId: utilCatId,
      type: "expense",
      amount: "6000",
      occurredAt: new Date("2026-12-20T12:00:00+08:00"),
      note: "[計費區間: 2026-10-12 ~ 2026-12-10] 電費",
    });

    // Retroactive calibration: 2026-12 gets only 16 days ($1,600), 2026-11 gets 24 days ($2,400), 2026-10 gets 20 days ($2,000)
    const decMonthly = await ctx.caller.transactions.monthlyBreakdown({ month: "2026-12" });
    const novMonthly = await ctx.caller.transactions.monthlyBreakdown({ month: "2026-11" });
    expect(decMonthly.expenseMinor).toBe(160000n);
    expect(novMonthly.expenseMinor).toBe(240000n);

    // Budgets list also reflects exact prorated actuals per month (not $6,000 dumped in Dec)
    const decBudgets = await ctx.caller.budgets.list({ month: "2026-12" });
    const novBudgets = await ctx.caller.budgets.list({ month: "2026-11" });
    expect(decBudgets.items.find((i) => i.categoryId === utilCatId)?.actualMinor).toBe(160000n);
    expect(novBudgets.items.find((i) => i.categoryId === utilCatId)?.actualMinor).toBe(240000n);

    // Pending assumed accrual for remaining 14 days of 2026-12 (12/11..12/24) drops to ~$1,167
    const pendingAfter = await ctx.caller.annualBudgets.pendingMonthlyItems({ year: 2026, month: 12 });
    const elecPendingAfter = pendingAfter.items.find((i) => i.budgetId === elec!.id);
    expect(elecPendingAfter?.estimatedAmount).toBe(1167);

    // Dashboard Sankey flow combines $1,600 prorated actual + $1,167 uncovered assumed days for 2026-12
    const decFlow = await ctx.caller.transactions.accountFlowSummary({ month: "2026-12" });
    const utilFlowActual = decFlow.flows.reduce((s, f) => s + f.amountMinor, 0n);
    const utilFlowSched = decFlow.scheduledFlows
      .filter((sf) => sf.items.some((it) => it.name.includes("電費")))
      .reduce((s, sf) => s + sf.amountMinor, 0n);
    expect(utilFlowActual).toBe(160000n);
    expect(utilFlowSched).toBe(116700n);

    await ctx.caller.transactions.delete({ id: billTx!.id });
    await ctx.caller.annualBudgets.delete({ id: elec!.id });
  });

  it("carries category budgets (including explicit 0) and monthly overrides forward to future years", async () => {
    // Set 2026 utilCatId = 5,000, then explicitly override 2027 utilCatId = 0 and foodParentId = 90,000 with Feb override
    await ctx.caller.budgets.set({ categoryId: utilCatId, amount: "5000", year: 2026 });
    await ctx.caller.budgets.setBatch({
      year: 2027,
      items: [
        { categoryId: utilCatId, amount: "0" },
        { categoryId: foodParentId, amount: "90000" },
      ],
    });
    await ctx.caller.budgets.setMonthlyOverrides({
      categoryId: foodParentId,
      year: 2027,
      overrides: { "2": { source: "bonus", amount: 12000 } },
    });

    // Switching forward to 2028 inherits 2027 values (explicit 0 does not fall back to 2026's 5,000)
    const list2028 = await ctx.caller.budgets.list({ month: "2028-01" });
    const food2028 = list2028.groups.find((g) => g.parentId === foodParentId);
    const util2028 = list2028.items.find((i) => i.categoryId === utilCatId);
    expect(food2028?.annualBudgetMinor).toBe(9000000n);
    expect(food2028?.monthlyOverridesJson).toContain('"source":"bonus"');
    expect(util2028?.budgetMinor).toBe(0n);

    // Updating only monthlyOverrides in 2028 preserves inherited amountMinor (90,000)
    await ctx.caller.budgets.setMonthlyOverrides({
      categoryId: foodParentId,
      year: 2028,
      overrides: { "3": { source: "salary", amount: 15000 } },
    });
    const list2028After = await ctx.caller.budgets.list({ month: "2028-01" });
    const food2028After = list2028After.groups.find((g) => g.parentId === foodParentId);
    expect(food2028After?.annualBudgetMinor).toBe(9000000n);
    expect(food2028After?.monthlyOverridesJson).toContain('"amountMinor":"1500000"');
  });

  it("routes credit-card scheduled items to parent bank and converts USD schedules in 12-month projection", async () => {
    let fx = await ctx.caller.accounts.activeFxRates();
    let seededFxId: string | null = null;
    if (!fx.rates.some((r) => r.currency === "USD")) {
      const [inserted] = await db
        .insert(fxRates)
        .values({
          base: "USD",
          quote: "TWD",
          rate: "32.0",
          asOf: "2026-01-01",
          source: "test-seed",
        })
        .onConflictDoNothing()
        .returning({ id: fxRates.id });
      seededFxId = inserted?.id ?? null;
      fx = await ctx.caller.accounts.activeFxRates();
    }
    const usdRate = fx.rates.find((r) => r.currency === "USD")?.rate ?? 32;

    try {
      const card = await ctx.caller.accounts.create({
        name: "投影扣款信用卡",
        side: "liability",
        subtype: "credit",
        currency: "TWD",
        parentId: bankId,
        billingDay: 25,
        repaymentDay: 10,
      });

      const usdPolicy = await ctx.caller.annualBudgets.create({
        year: 2028,
        name: "測試美金年繳保單",
        annualAmount: "1000",
        currency: "USD",
        allocationType: "fixed_months",
        fundingSource: "stock",
        targetMonths: "10",
        accountId: card!.id,
        categoryId: foodParentId,
      });

      const proj = await ctx.caller.annualBudgets.cashflowProjection({ year: 2028, accountId: bankId });
      const oct = proj.forecastMonths.find((m) => m.month === 10)!;
      const expectedTwdMinor = BigInt(Math.round(1000 * usdRate * 100));
      expect(oct.budgetOutflowMinor).toBeGreaterThanOrEqual(expectedTwdMinor - 100n);

      await ctx.caller.annualBudgets.delete({ id: usdPolicy!.id });
    } finally {
      if (seededFxId) {
        await db.delete(fxRates).where(eq(fxRates.id, seededFxId));
      }
    }
  });

  it("aggregates einvoices.monthlyChecklist by calendar month and actual record date", async () => {
    const sampleCsv = `\uFEFF載具自訂名稱,發票日期,發票號碼,發票金額,發票狀態,折讓,賣方統一編號,賣方名稱,賣方地址,買方統編,消費明細_數量,消費明細_單價,消費明細_金額,消費明細_品名\r
手機條碼,20260718,AB11223344,350,開立已確認,否,12345678,全聯實業,臺北市,,1,350,350,生鮮蔬果\r
手機條碼,20260705,AB11223345,120,開立已確認,否,12345678,統一超商,臺北市,,1,120,120,拿鐵咖啡\r
`;
    await ctx.caller.einvoices.importCsv({
      files: [{ filename: "202607_test.csv", content: sampleCsv }],
      autoMatch: false,
    });

    const checklist = await ctx.caller.einvoices.monthlyChecklist({ year: 2026 });
    const jul = checklist.months.find((m) => m.monthKey === "2026-07")!;
    expect(jul.einvoice.totalCount).toBe(2);
    expect(jul.einvoice.latestRecordDate).toBe("2026-07-18");
  });
});
