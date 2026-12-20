import { describe, expect, it } from "vitest";
import {
  cashDelta,
  findRefundedCreditPairIds,
  findSameCategoryDuplicateGroups,
  isCashAllowanceInternalExpense,
  netExpenseMinor,
  resolveExpenseScope,
} from "./reports";

describe("cashDelta (month-end cash reconciliation)", () => {
  it("income to an asset account increases cash", () => {
    expect(cashDelta({ type: "income", amtBase: 500n, sourceIsAsset: true, destIsAsset: false })).toBe(500n);
  });

  it("expense from an asset account decreases cash", () => {
    expect(cashDelta({ type: "expense", amtBase: 300n, sourceIsAsset: true, destIsAsset: false })).toBe(-300n);
  });

  it("transfer between two asset accounts nets to zero", () => {
    expect(cashDelta({ type: "transfer", amtBase: 1000n, sourceIsAsset: true, destIsAsset: true })).toBe(0n);
  });

  it("loan payment (asset → liability) reduces cash", () => {
    expect(cashDelta({ type: "transfer", amtBase: 1000n, sourceIsAsset: true, destIsAsset: false })).toBe(-1000n);
  });

  it("income to a non-asset (liability) account does not change cash", () => {
    expect(cashDelta({ type: "income", amtBase: 500n, sourceIsAsset: false, destIsAsset: false })).toBe(0n);
  });
});

describe("findRefundedCreditPairIds", () => {
  it("cancels exact same-card charge + refund pairs (e.g. Uber Eats $1,990 / -$1,990)", () => {
    const res = findRefundedCreditPairIds([
      {
        id: "exp-1",
        accountId: "cc-1",
        accountType: "credit",
        type: "expense",
        amountMinor: 199000n,
        currency: "TWD",
        occurredAt: new Date("2026-11-26T04:00:00.000Z"),
        statementMonth: "2026-12",
        statementSummary: "優食台灣股份有限公司 (5842)",
        note: null,
      },
      {
        id: "ref-1",
        accountId: "cc-1",
        accountType: "credit",
        type: "income",
        amountMinor: 199000n,
        currency: "TWD",
        occurredAt: new Date("2026-11-26T04:00:00.000Z"),
        statementMonth: "2026-12",
        statementSummary: "優食台灣股份有限公司 (5842)",
        note: null,
      },
      {
        id: "exp-2",
        accountId: "cc-1",
        accountType: "credit",
        type: "expense",
        amountMinor: 70000n,
        currency: "TWD",
        occurredAt: new Date("2026-11-28T04:00:00.000Z"),
        statementMonth: "2026-12",
        statementSummary: "連加＊惡魔雞排 (9441)",
        note: null,
      },
    ]);

    expect([...res.refundedExpenseIds]).toEqual(["exp-1"]);
    expect([...res.matchedRefundIds]).toEqual(["ref-1"]);
  });

  it("ignores bank income (salary) and unrelated amounts", () => {
    const res = findRefundedCreditPairIds([
      {
        id: "sal-1",
        accountId: "bank-1",
        accountType: "bank",
        type: "income",
        amountMinor: 17045900n,
        currency: "TWD",
        occurredAt: new Date("2026-12-25T04:00:00.000Z"),
        note: "月薪",
      },
    ]);

    expect(res.refundedExpenseIds.size).toBe(0);
    expect(res.matchedRefundIds.size).toBe(0);
  });
});

describe("findSameCategoryDuplicateGroups", () => {
  it("groups same-category same-amount expenses within 30 days and flags cross-account duplicates first", () => {
    const groups = findSameCategoryDuplicateGroups(
      [
        {
          id: "w-bank",
          type: "expense",
          amountMinor: 38100n,
          currency: "TWD",
          occurredAt: new Date("2026-10-15T04:00:00Z"),
          statementMonth: null,
          statementSummary: null,
          note: "[計費區間: 2026-08-14 ~ 2026-10-15] 水費",
          source: "manual",
          accountId: "acc-bank",
          accountName: "中國信託",
          accountType: "bank",
          categoryId: "cat-util",
          categoryName: "水電瓦斯",
          parentCategoryName: "住",
        },
        {
          id: "w-credit",
          type: "expense",
          amountMinor: 38100n,
          currency: "TWD",
          occurredAt: new Date("2026-10-30T04:00:00Z"),
          statementMonth: "2026-11",
          statementSummary: "台灣自來水股份有限公司 (9441)",
          note: null,
          source: "csv",
          accountId: "acc-credit",
          accountName: "中國信託",
          accountType: "credit",
          categoryId: "cat-util",
          categoryName: "水電瓦斯",
          parentCategoryName: "住",
        },
        {
          id: "w-old",
          type: "expense",
          amountMinor: 38100n,
          currency: "TWD",
          occurredAt: new Date("2026-08-01T04:00:00Z"),
          statementMonth: null,
          statementSummary: null,
          note: "水費",
          source: "manual",
          accountId: "acc-bank",
          accountName: "中國信託",
          accountType: "bank",
          categoryId: "cat-util",
          categoryName: "水電瓦斯",
          parentCategoryName: "住",
        },
      ],
      { windowDays: 30 },
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]!.isCrossAccount).toBe(true);
    expect(groups[0]!.minDiffDays).toBe(15);
    expect(groups[0]!.items.map((i) => i.id)).toEqual(["w-credit", "w-bank"]);
  });
});

describe("netExpenseMinor", () => {
  it("returns full amount when reimbursableMinor is null, undefined, or <= 0", () => {
    expect(netExpenseMinor(1150000n, null)).toBe(1150000n);
    expect(netExpenseMinor(1150000n, undefined)).toBe(1150000n);
    expect(netExpenseMinor(1150000n, 0n)).toBe(1150000n);
  });

  it("subtracts reimbursableMinor for partial company reimbursement (e.g. 66% English class)", () => {
    expect(netExpenseMinor(1150000n, 759000n)).toBe(391000n);
  });

  it("clamps at 0n when reimbursableMinor >= amountMinor", () => {
    expect(netExpenseMinor(1150000n, 1150000n)).toBe(0n);
    expect(netExpenseMinor(1150000n, 2000000n)).toBe(0n);
  });
});

describe("resolveExpenseScope & isCashAllowanceInternalExpense", () => {
  it("defaults cash accounts to allowance and non-cash accounts to category", () => {
    expect(resolveExpenseScope("cash", null)).toBe("allowance");
    expect(resolveExpenseScope("credit", null)).toBe("category");
    expect(resolveExpenseScope("bank", undefined)).toBe("category");
    expect(isCashAllowanceInternalExpense("cash", null)).toBe(true);
    expect(isCashAllowanceInternalExpense("credit", null)).toBe(false);
  });

  it("honors explicit scope overrides in both directions", () => {
    expect(resolveExpenseScope("cash", "category")).toBe("category");
    expect(isCashAllowanceInternalExpense("cash", "category")).toBe(false);
    expect(resolveExpenseScope("credit", "allowance")).toBe("allowance");
    expect(isCashAllowanceInternalExpense("credit", "allowance")).toBe(false);
  });
});
