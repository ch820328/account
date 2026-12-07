import { describe, expect, it } from "vitest";
import {
  computeAnnualBonusMinor,
  computeRaiseAdjustedAnnualPayroll,
  sumPayrollLines,
} from "./payroll";

describe("sumPayrollLines", () => {
  it("nets earnings minus deductions", () => {
    const totals = sumPayrollLines([
      { kind: "earning", amountMinor: 19000000n },
      { kind: "earning", amountMinor: 0n },
      { kind: "deduction", amountMinor: 95000n },
      { kind: "deduction", amountMinor: 114500n },
      { kind: "deduction", amountMinor: 564600n },
      { kind: "deduction", amountMinor: 950000n },
    ]);
    expect(totals.earningsMinor).toBe(19000000n);
    expect(totals.deductionsMinor).toBe(1724100n);
    expect(totals.netMinor).toBe(17275900n);
  });

  it("handles an empty payslip", () => {
    const totals = sumPayrollLines([]);
    expect(totals).toEqual({ earningsMinor: 0n, deductionsMinor: 0n, netMinor: 0n });
  });
});

describe("computeAnnualBonusMinor", () => {
  it("computes 15% of annual gross monthly income total", () => {
    // Monthly gross $192,900 × 12 = $2,314,800 -> 15% = $347,220
    expect(computeAnnualBonusMinor(231_480_000n, 15)).toBe(34_722_000n);
  });

  it("returns 0 for non-positive gross or rate", () => {
    expect(computeAnnualBonusMinor(0n, 15)).toBe(0n);
    expect(computeAnnualBonusMinor(200_000_000n, 0)).toBe(0n);
  });
});

describe("computeRaiseAdjustedAnnualPayroll", () => {
  it("keeps baseYear unchanged and applies March-effective 3% raise to base salary in baseYear+1", () => {
    const base = {
      monthlyGrossMinor: 19_382_000n, // $193,820 ($190,000 base + $3,820 allowances)
      monthlyBaseSalaryMinor: 19_000_000n,
      monthlyDeductionsMinor: 2_336_100n,
      monthlyNetMinor: 17_045_900n,
      monthlyWithheldTaxMinor: 924_100n,
      baseYear: 2026,
      annualRaisePct: 3,
      raiseMonth: 3,
    };

    const y2026 = computeRaiseAdjustedAnnualPayroll({ ...base, targetYear: 2026 });
    expect(y2026.annualGrossMinor).toBe(19_382_000n * 12n);
    expect(y2026.annualNetMinor).toBe(17_045_900n * 12n);

    const y2027 = computeRaiseAdjustedAnnualPayroll({ ...base, targetYear: 2027 });
    // Jan-Feb (2 mos): $193,820; Mar-Dec (10 mos): $190,000*1.03 + $3,820 = $199,520 (+$5,700/mo)
    expect(y2027.preRaiseMonthlyGrossMinor).toBe(19_382_000n);
    expect(y2027.postRaiseMonthlyGrossMinor).toBe(19_952_000n);
    // Annual gross increases by 10 × $5,700 = $57,000
    expect(y2027.annualGrossMinor).toBe(19_382_000n * 12n + 5_700_000n);
    // 5% tax withholding on $5,700 raise = $285/mo -> net increase = $5,415/mo × 10 = $54,150
    expect(y2027.postRaiseMonthlyNetMinor).toBe(17_587_400n);
    expect(y2027.annualNetMinor).toBe(17_045_900n * 12n + 5_415_000n);

    // With hireDate = 2026-07-20 (165/365 = 45.21%), 2027 first raise is prorated to ~1.36%, 2028 is full 3%
    const y2027Prorated = computeRaiseAdjustedAnnualPayroll({
      ...base,
      targetYear: 2027,
      hireDateIso: "2026-07-20",
    });
    expect(y2027Prorated.effectiveYearRaisePct).toBeCloseTo(1.36, 2);
    expect(y2027Prorated.postRaiseMonthlyGrossMinor).toBeLessThan(y2027.postRaiseMonthlyGrossMinor);

    const y2028Prorated = computeRaiseAdjustedAnnualPayroll({
      ...base,
      targetYear: 2028,
      hireDateIso: "2026-07-20",
    });
    expect(y2028Prorated.effectiveYearRaisePct).toBe(3);
  });
});
