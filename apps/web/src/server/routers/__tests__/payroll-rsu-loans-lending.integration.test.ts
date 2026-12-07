import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createIsolatedTestUser,
  snapshotRealUsersCounts,
  type IsolatedTestContext,
} from "./test-harness";

describe("Integration: Payroll, GSU, Mortgage Prepayment & Personal Lending", () => {
  let ctx: IsolatedTestContext;
  let beforeProd: Awaited<ReturnType<typeof snapshotRealUsersCounts>>;
  let bankId: string;

  beforeAll(async () => {
    beforeProd = await snapshotRealUsersCounts();
    ctx = await createIsolatedTestUser("payroll_gsu_loans");

    const bank = await ctx.caller.accounts.create({
      name: "薪轉與房貸扣款銀行",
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

  it("creates payroll profile with earnings & deductions and calculates exact net pay", async () => {
    const created = await ctx.caller.payroll.create({
      name: "測試月薪",
      depositAccountId: bankId,
      dayOfMonth: 25,
      lines: [
        { name: "底薪", kind: "earning", amount: "150000" },
        { name: "伙食津貼", kind: "earning", amount: "3000" },
        { name: "勞保", kind: "deduction", amount: "1200" },
        { name: "健保", kind: "deduction", amount: "2800" },
      ],
    });
    expect(created).toBeDefined();

    const list = await ctx.caller.payroll.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.totals.earningsMinor).toBe(15300000n);
    expect(list[0]!.totals.deductionsMinor).toBe(400000n);
    expect(list[0]!.totals.netMinor).toBe(14900000n);

    await ctx.caller.payroll.delete({ id: list[0]!.id });
    expect(await ctx.caller.payroll.list()).toHaveLength(0);
  });

  it("creates a GSU grant, generates vesting schedule, and cleans up on delete", async () => {
    const grant = await ctx.caller.rsu.create({
      name: "2026 Refresh GSU",
      symbol: "TESTGOOG",
      market: "US",
      totalQuantity: "120",
      startDate: "2026-04-25",
      periods: 12,
      frequency: "monthly",
      estimatedPrice: "180",
      sellToCoverPct: 0,
      isDummy: true,
    });
    expect(grant).toBeDefined();

    const list = await ctx.caller.rsu.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.vests).toHaveLength(12);

    await ctx.caller.rsu.delete({ id: grant!.id });
    expect(await ctx.caller.rsu.list()).toHaveLength(0);
  });

  it("creates mortgage with liability account and simulates prepayment interest savings", async () => {
    const created = await ctx.caller.loanPayments.createWithLiability({
      name: "測試商業房貸",
      owedBalance: "10000000",
      sourceAccountId: bankId,
      amount: "38000",
      dayOfMonth: 28,
      totalPeriods: 360,
      firstRunDate: "2026-12-28",
      loanRateAnnual: "2.2",
      amortizationMethod: "equal_payment",
    });
    expect(created).toBeDefined();

    const loans = await ctx.caller.loanPayments.list();
    expect(loans).toHaveLength(1);

    const sim = await ctx.caller.loanPayments.simulatePrepayment({
      scheduleId: loans[0]!.id,
      amount: "1000000",
    });
    expect(BigInt(sim.currentPrincipalMinor)).toBe(1000000000n);
    expect(BigInt(sim.newPrincipalMinor)).toBe(900000000n);
    expect(BigInt(sim.optionA.totalInterestSavedMinor)).toBeGreaterThan(0n);
    expect(BigInt(sim.optionB.totalInterestSavedMinor)).toBeGreaterThan(0n);

    await ctx.caller.loanPayments.delete({ id: loans[0]!.id });
    expect(await ctx.caller.loanPayments.list()).toHaveLength(0);
  });

  it("tracks personal lending (lend/collect/borrow/repay) and net-worth toggle", async () => {
    const l1 = await ctx.caller.personalLoans.create({
      counterparty: "小明",
      kind: "lend",
      amount: "10000",
      currency: "TWD",
      occurredAt: "2026-11-01",
      note: "先代墊旅費",
    });
    await ctx.caller.personalLoans.create({
      counterparty: "小明",
      kind: "collect",
      amount: "4000",
      currency: "TWD",
      occurredAt: "2026-11-15",
      note: "先還部分",
    });

    const summary = await ctx.caller.personalLoans.summary();
    const ming = summary.find((c) => c.counterparty === "小明")!;
    expect(ming.netMinor).toBe(600000n); // Still owes NT$6,000

    await ctx.caller.personalLoans.setNetWorthSetting({ include: true });
    const setting = await ctx.caller.personalLoans.netWorthSetting();
    expect(setting.includeInNetWorth).toBe(true);

    await ctx.caller.personalLoans.delete({ id: l1!.id });
  });
});
