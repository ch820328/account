import { describe, expect, it } from "vitest";
import {
  computeCreditCardBillingBreakdown,
  getCardBillingCycles,
  resolveTxStatementMonth,
} from "./credit-billing";
import { getTaipeiDateIso } from "./dates";

describe("credit-billing shared engine", () => {
  const now = new Date("2026-12-02T12:00:00+08:00");

  it("computes CTBC cycle boundaries (billingDay=25, repaymentDay=25)", () => {
    const cycles = getCardBillingCycles(25, 25, now);
    expect(cycles.currentStatementMonthKey).toBe("2026-11");
    expect(cycles.unbilledMonthKey).toBe("2026-12");
    expect(cycles.previousStatementMonthKey).toBe("2026-10");
    expect(getTaipeiDateIso(cycles.currentCycleStart)).toBe("2026-10-26");
    expect(getTaipeiDateIso(cycles.latestBillingDate)).toBe("2026-11-25");
    expect(getTaipeiDateIso(cycles.currentDueDate)).toBe("2026-12-25");
    expect(getTaipeiDateIso(cycles.unbilledCycleStart)).toBe("2026-11-26");
  });

  it("infers statement month when explicit statementMonth is absent", () => {
    expect(resolveTxStatementMonth("2026-11-25T15:00:00+08:00", null, 25)).toBe("2026-11");
    expect(resolveTxStatementMonth("2026-11-26T09:00:00+08:00", null, 25)).toBe("2026-12");
    expect(resolveTxStatementMonth("2026-11-26T09:00:00+08:00", "2026-11", 25)).toBe("2026-11");
    // Starting 2026-12-25, transactions on or after payday (inclusive) roll to next cycle
    expect(resolveTxStatementMonth("2026-12-24T15:00:00+08:00", null, 25)).toBe("2026-12");
    expect(resolveTxStatementMonth("2026-12-25T09:00:00+08:00", null, 25)).toBe("2027-01");
    expect(resolveTxStatementMonth("2027-01-25T09:00:00+08:00", null, 26)).toBe("2027-02");
  });

  it("calculates active outstanding excluding paid historical cycles and deducting post-close repayments", () => {
    const breakdown = computeCreditCardBillingBreakdown({
      billingDay: 25,
      repaymentDay: 25,
      now,
      txs: [
        // Historical paid cycle (ignored for current due)
        {
          type: "expense",
          amountMinor: 1000000n,
          occurredAt: "2026-10-10T12:00:00+08:00",
          statementMonth: "2026-10",
          isPaid: true,
        },
        // Current closed cycle (2026-11)
        {
          type: "expense",
          amountMinor: 4250700n,
          occurredAt: "2026-11-15T12:00:00+08:00",
          statementMonth: "2026-11",
          isPaid: false,
        },
        // Unbilled cycle (2026-12)
        {
          type: "expense",
          amountMinor: 150700n,
          occurredAt: "2026-11-27T12:00:00+08:00",
          statementMonth: "2026-12",
          isPaid: false,
        },
      ],
      incomingTransfers: [
        // Partial repayment after 2026-11-25 close
        {
          occurredAt: "2026-12-01T12:00:00+08:00",
          amountMinor: 1000000n,
          transferAmountMinor: null,
        },
      ],
    });

    expect(breakdown.currentStatementExpenses).toBe(4250700n);
    expect(breakdown.statementDueMinor).toBe(3250700n);
    expect(breakdown.unbilledExpenses).toBe(150700n);
    expect(breakdown.currentOutstandingMinor).toBe(3401400n);
  });

  it("counts same-day repayments made on billingDay (e.g. 2026-12-25) and clamps day 31 in Feb", () => {
    const dec25 = new Date("2026-12-25T10:00:00+08:00");
    const sameDaySettled = computeCreditCardBillingBreakdown({
      billingDay: 25,
      repaymentDay: 25,
      now: dec25,
      txs: [
        {
          type: "expense",
          amountMinor: 2097700n,
          occurredAt: "2026-12-10T12:00:00+08:00",
          statementMonth: "2026-12",
          isPaid: false,
        },
      ],
      incomingTransfers: [
        {
          occurredAt: "2026-12-25T12:00:00+08:00",
          amountMinor: 2097700n,
          transferAmountMinor: null,
        },
      ],
    });
    expect(sameDaySettled.repaidForCurrentCycle).toBe(2097700n);
    expect(sameDaySettled.statementDueMinor).toBe(0n);

    const febCycles = getCardBillingCycles(31, 31, new Date("2027-02-28T12:00:00+08:00"));
    expect(febCycles.currentStatementMonthKey).toBe("2027-02");
    expect(getTaipeiDateIso(febCycles.latestBillingDate)).toBe("2027-02-28");
  });
});
