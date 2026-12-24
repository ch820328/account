import { describe, expect, it } from "vitest";
import {
  allocatePrepaidAccruedAcrossMonths,
  resolveDualTimeline,
  verifyMonthlyNetWorthIdentity,
} from "./accounting-ledger";

describe("accounting-ledger dual timeline, prepaid/accrued allocation & net worth identity", () => {
  it("resolves natural date vs payday/statement fiscal month cleanly", () => {
    const dt = resolveDualTimeline("2026-11-26T04:00:00.000Z", 25, null);
    expect(dt.occurredDateIso).toBe("2026-11-26");
    expect(dt.fiscalMonth).toBe("2026-12");

    const stmt = resolveDualTimeline("2026-11-26T04:00:00.000Z", 25, "2026-11");
    expect(stmt.fiscalMonth).toBe("2026-11");
  });

  it("allocates cross-month bills with exact minor-unit sum (zero drift) and computes prepaid/accrued delta", () => {
    // NT$100.01 (10001 minor) across Oct 15 - Dec 14 (61 days), paid Nov 26
    const res = allocatePrepaidAccruedAcrossMonths({
      totalMinor: 10001n,
      startDateIso: "2026-10-15",
      endDateIso: "2026-12-14",
      paidDateIso: "2026-11-26",
    });
    expect(res.totalDays).toBe(61);
    expect(res.slices.map((s) => s.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(res.slices.reduce((sum, s) => sum + s.amountMinor, 0n)).toBe(10001n);
    // Dec portion is prepaid as of Nov payment
    expect(res.prepaidOrAccruedAtPaymentMinor).toBe(res.slices[2]!.amountMinor);
  });

  it("verifies monthly net worth reconciliation identity", () => {
    const ok = verifyMonthlyNetWorthIdentity({
      openingNetWorthMinor: 10_000_000_00n,
      netSavingsWithArMinor: 150_000_00n,
      unrealizedInvestmentAndFxGainMinor: 50_000_00n,
      closingNetWorthMinor: 10_200_000_00n,
    });
    expect(ok.balanced).toBe(true);
    expect(ok.discrepancyMinor).toBe(0n);

    const off = verifyMonthlyNetWorthIdentity({
      openingNetWorthMinor: 10_000_000_00n,
      netSavingsWithArMinor: 150_000_00n,
      unrealizedInvestmentAndFxGainMinor: 0n,
      closingNetWorthMinor: 10_140_000_00n,
    });
    expect(off.balanced).toBe(false);
    expect(off.discrepancyMinor).toBe(-10_000_00n);
  });
});
