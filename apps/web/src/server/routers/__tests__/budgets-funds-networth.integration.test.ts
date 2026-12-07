import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
    await ctx.caller.budgets.set({ categoryId: foodParentId, amount: "15000" });
    const budgetList = await ctx.caller.budgets.list({ month: "2026-12" });
    const foodRow = budgetList.items.find((b) => b.categoryId === foodParentId);
    expect(foodRow?.budgetMinor).toBe(1500000n);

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
});
