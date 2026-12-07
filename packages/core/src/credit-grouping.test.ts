import { describe, it, expect } from "vitest";
import {
  isInstallmentTx,
  formatDayHeader,
  groupCreditTransactions,
  type GroupableTransaction,
} from "./credit-grouping";

describe("credit-grouping logic", () => {
  it("identifies installment transactions correctly", () => {
    expect(isInstallmentTx({ id: "1", occurredAt: new Date(), amountMinor: 100n, source: "installment" })).toBe(true);
    expect(isInstallmentTx({ id: "2", occurredAt: new Date(), amountMinor: 100n, note: "蝦皮購物 (04/06)" })).toBe(true);
    expect(isInstallmentTx({ id: "3", occurredAt: new Date(), amountMinor: 100n, note: "單筆０２－１２ 燦坤3C" })).toBe(true);
    expect(isInstallmentTx({ id: "4", occurredAt: new Date(), amountMinor: 100n, note: "分期 03/12 健身房年約" })).toBe(true);
    expect(isInstallmentTx({ id: "5", occurredAt: new Date(), amountMinor: 100n, note: "全聯福利中心 買菜" })).toBe(false);
  });

  it("formats day header with weekday", () => {
    const res = formatDayHeader("2026-09-20");
    expect(res.title).toBe("2026/09/20");
    expect(res.weekday).toBe("星期日");
  });

  it("groups transactions into decade periods and pins installments at the top", () => {
    const mockTxs: GroupableTransaction[] = [
      {
        id: "tx-1",
        amountMinor: 35000n, // $350
        currency: "TWD",
        type: "expense",
        occurredAt: new Date("2026-09-05T12:00:00Z"),
        note: "7-11 咖啡",
      },
      {
        id: "tx-2",
        amountMinor: 120000n, // $1,200
        currency: "TWD",
        type: "expense",
        occurredAt: new Date("2026-09-15T12:00:00Z"),
        note: "家樂福 生活用品",
      },
      {
        id: "tx-3",
        amountMinor: 250000n, // $2,500
        currency: "TWD",
        type: "expense",
        occurredAt: new Date("2026-09-25T12:00:00Z"),
        note: "高鐵 台北到左營",
      },
      {
        id: "tx-inst",
        amountMinor: 500000n, // $5,000
        currency: "TWD",
        type: "expense",
        occurredAt: new Date("2026-09-18T12:00:00Z"),
        note: "MacBook Air (03/12)",
        source: "installment",
      },
    ];

    const { periodGroups, hasInstallments } = groupCreditTransactions(mockTxs, "asc");

    expect(hasInstallments).toBe(true);
    // Installment is first
    expect(periodGroups[0]?.id).toBe("installment");
    expect(periodGroups[0]?.itemCount).toBe(1);
    expect(periodGroups[0]?.totalMinor).toBe(500000n);

    // Then decade groups: 上旬 (1~10), 中旬 (11~20), 下旬 (21~end)
    const decadeGroupTitles = periodGroups.slice(1).map((g) => g.title);
    expect(decadeGroupTitles).toContain("9/1 ~ 10");
    expect(decadeGroupTitles).toContain("9/11 ~ 20");
    expect(decadeGroupTitles).toContain("9/21 ~ 30");

    // Check day groups inside 9/1 ~ 10
    const earlySept = periodGroups.find((g) => g.title === "9/1 ~ 10")!;
    expect(earlySept.itemCount).toBe(1);
    expect(earlySept.dayGroups.length).toBe(1);
    expect(earlySept.dayGroups[0]?.items[0]?.note).toBe("7-11 咖啡");
  });
});
