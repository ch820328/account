import { describe, expect, it } from "vitest";
import {
  buildThreePoolSankeyModel,
  DEST_BANK_DIRECT_ID,
  DEST_CASH_WITHDRAW_ID,
} from "../sankey-model";

describe("buildThreePoolSankeyModel", () => {
  it("computes prior-month paycheck funding, pool balances, and bank transfer shortfalls accurately", () => {
    const model = buildThreePoolSankeyModel({
      targetYear: 2026,
      targetMonth: 12,
      currency: "TWD",
      salaryBankOverrideId: null,
      // 2026-12-20 in Taipei (UTC+8)
      nowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
      flowData: {
        currency: "TWD",
        banks: [
          { id: "bank_fubon", name: "台北富邦", type: "bank", subAccounts: [{ id: "sub_fb", balanceMinor: 6000000n }] },
          { id: "bank_ctbc", name: "中國信託", type: "bank", subAccounts: [{ id: "sub_ct", balanceMinor: 460300n }] },
          { id: "bank_gsu", name: "GSU 美股", type: "broker", subAccounts: [{ id: "sub_gsu", balanceMinor: 25800000n }] },
        ],
        creditCards: [
          { id: "cc_ctbc", name: "中國信託卡", linkedBankId: "bank_ctbc", billedMinor: 1800000n, scheduledMinor: 697900n },
        ],
        flows: [
          { parentCategoryId: "cat_home", amountMinor: 2000000n },
          { parentCategoryId: "cat_allow", amountMinor: 1000000n },
        ],
        scheduledFlows: [
          {
            parentCategoryId: "cat_home",
            fundingAccountId: "sub_ct",
            amountMinor: 439200n,
            items: [{ name: "社區管理費", date: "2026-12-10", amountMinor: 439200n }],
          },
        ],
        creditFlows: [{ parentCategoryId: "cat_home", creditCardId: "cc_ctbc", amountMinor: 1200000n }],
        scheduledCreditFlows: [],
        cashWallet: { allowanceCategoryId: "cat_allow" },
      },
      budgetData: {
        hireDate: "2026-07-20",
        compensation: {
          preRaiseMonthlyNetMinor: 16434900n,
          postRaiseMonthlyNetMinor: 16434900n,
          raiseMonth: 3,
          bonusMonth: 3,
          paydayOfMonth: 25,
          annualBonusMinor: 0n,
          annualRsuMinor: 0n,
        },
        groups: [
          {
            parentId: "cat_home",
            parentName: "🏠 住",
            annualBudgetMinor: 36000000n, // 30k/mo
          },
          {
            parentId: "cat_allow",
            parentName: "👛 零用金",
            annualBudgetMinor: 12000000n, // 10k/mo
          },
        ],
      },
    });

    // Prior-month paycheck (11/25) has already arrived relative to 2026-12-20
    expect(model.usesPriorMonthPaycheck).toBe(true);
    expect(model.payM).toBe(11);
    expect(model.isPaydayPending).toBe(false);

    // Salary bank auto-selected as 台北富邦; 中國信託 shortfall = (1800000 + 697900 + 439200) - 460300 = 2476800
    expect(model.salaryBank?.id).toBe("bank_fubon");
    expect(model.transferRows).toHaveLength(1);
    expect(model.transferRows[0]?.bankId).toBe("bank_ctbc");
    expect(model.transferRows[0]?.dueMinor).toBe(2937100n);
    expect(model.transferRows[0]?.shortfallMinor).toBe(2476800n);

    // Stock pool anchors to broker balance (258,000)
    expect(model.poolStats.stock.priorCarryoverMinor).toBe(25800000n);
    expect(model.poolStats.stock.endBalanceMinor).toBe(25800000n);

    // Cash vs bank direct edges routed properly
    expect(model.totalCashAct).toBe(1000000n);
    expect(model.totalBankDirectAct).toBe(2000000n);
    expect(model.totalBankDirectSched).toBe(439200n);
    expect(model.rightEdges.some((e) => e.destId === DEST_CASH_WITHDRAW_ID && e.catId === "cat_allow")).toBe(true);
    expect(model.rightEdges.some((e) => e.destId === DEST_BANK_DIRECT_ID && e.catId === "cat_home")).toBe(true);
    expect(model.rightEdges.some((e) => e.destId === "card_cc_ctbc" && e.catId === "cat_home")).toBe(true);
  });

  it("marks salary inflow pending when targetMonth paycheck date is still in the future", () => {
    const model = buildThreePoolSankeyModel({
      targetYear: 2027,
      targetMonth: 1,
      currency: "TWD",
      salaryBankOverrideId: null,
      // 2026-12-20 -> 2027-01 is funded by 12/25 paycheck (not yet arrived!)
      nowMs: Date.UTC(2026, 11, 20, 4, 0, 0),
      flowData: {
        banks: [{ id: "b1", name: "台北富邦", type: "bank", subAccounts: [{ id: "s1", balanceMinor: 1000000n }] }],
        flows: [],
      },
      budgetData: {
        compensation: {
          preRaiseMonthlyNetMinor: 10000000n,
          postRaiseMonthlyNetMinor: 10000000n,
          paydayOfMonth: 25,
        },
        groups: [
          { parentId: "c1", parentName: "🍱 食", annualBudgetMinor: 12000000n },
        ],
      },
    });

    expect(model.usesPriorMonthPaycheck).toBe(true);
    expect(model.payM).toBe(12);
    expect(model.isPaydayPending).toBe(true);
    expect(model.poolStats.salary.monthInArrived).toBe(false);
    expect(model.poolStats.salary.monthInMinor).toBe(10000000n);
  });
});
