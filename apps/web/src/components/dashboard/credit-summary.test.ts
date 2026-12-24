import { describe, expect, it } from "vitest";
import {
  convertToBaseMinor,
  detectFinalInstallments,
  summarizeCreditTransactionsByCard,
} from "./credit-summary";

describe("credit-summary", () => {
  it("converts same-currency, decimal foreign currency, and zero-decimal currency (JPY) accurately", () => {
    const fx = new Map([
      ["USD", 32],
      ["JPY", 0.21],
    ]);
    expect(convertToBaseMinor(150000n, "TWD", "TWD", fx)).toBe(150000n);
    // USD 10.00 (1000 minor) * 32 = TWD 320.00 (32000 minor)
    expect(convertToBaseMinor(1000n, "USD", "TWD", fx)).toBe(32000n);
    // JPY 10000 (10000 minor, exp=0) * 0.21 = TWD 2100.00 (210000 minor)
    expect(convertToBaseMinor(10000n, "JPY", "TWD", fx)).toBe(210000n);
  });

  it("aggregates credit transactions dynamically by card and sorts descending", () => {
    const fx = new Map([["USD", 30]]);
    const result = summarizeCreditTransactionsByCard(
      [
        { id: "1", accountId: "card-a", accountName: "銀行A信用卡", note: "日常採購", amountMinor: 120000n, currency: "TWD" },
        { id: "2", accountId: "card-b", accountName: "銀行B信用卡", note: "軟體訂閱", amountMinor: 5000n, currency: "USD" }, // TWD 1,500 -> 150000n
        { id: "3", accountId: "card-a", accountName: "銀行A信用卡", note: "餐費", amountMinor: 80000n, currency: "TWD" },
      ],
      "TWD",
      fx,
    );

    expect(result).toHaveLength(2);
    expect(result[0]?.accountName).toBe("銀行A信用卡");
    expect(result[0]?.totalBaseMinor).toBe(200000n);
    expect(result[0]?.count).toBe(2);
    expect(result[0]?.topItems.map((i) => i.label)).toEqual(["日常採購", "餐費"]);

    expect(result[1]?.accountName).toBe("銀行B信用卡");
    expect(result[1]?.totalBaseMinor).toBe(150000n);
  });

  it("detects only final-payment installments and ignores non-final or regular dates", () => {
    const result = detectFinalInstallments(
      [
        { id: "1", note: "家電分期06-06", amountMinor: 500000n, currency: "TWD" },
        { id: "2", note: "家具分期 03/06", amountMinor: 300000n, currency: "TWD" },
        { id: "3", note: "旅遊消費 06/06", amountMinor: 200000n, currency: "TWD" },
        { id: "4", statementSummary: "線上課程 第12/12期", amountMinor: 100000n, currency: "TWD" },
      ],
      "TWD",
    );

    expect(result.items).toHaveLength(2);
    expect(result.items.map((i) => i.id)).toEqual(["1", "4"]);
    expect(result.items.map((i) => i.progressText)).toEqual(["06/06", "12/12"]);
    expect(result.totalBaseMinor).toBe(600000n);
  });

  it("returns empty summaries when there are no credit transactions", () => {
    expect(summarizeCreditTransactionsByCard([], "TWD")).toEqual([]);
    expect(detectFinalInstallments([], "TWD")).toEqual({ items: [], totalBaseMinor: 0n });
  });
});
