import { describe, it, expect } from "vitest";
import { calculateTaiwanTax, resolveTaxRulesForYear, TAIWAN_TAX_RULES_2026 } from "./tax";

describe("calculateTaiwanTax", () => {
  it("correctly calculates Taiwan 2025 (114年度) progressive tax with exemptions, married deduction, preschool child, and 3 installments", () => {
    const res = calculateTaiwanTax({
      incomeYear: 2025,
      grossIncomeMinor: 228_000_000n, // $2,280,000 (190k x 12)
      bonusIncomeMinor: 34_200_000n, // $342,000
      stockGsuIncomeMinor: 92_400_000n, // $924,000
      otherIncomeMinor: 0n,
      dependentsCount: 4, // 4 x $97,000 = $388,000
      marriedFilingJointly: true, // $262,000
      youngChildrenCount: 1, // 1 x $150,000 = $150,000
      withheldTaxMinor: 31_590_000n, // $315,900
      installmentCount: 3,
      installmentStartMonth: 5,
    });

    // 1. Total Income
    expect(res.totalIncomeMinor).toBe(354_600_000n); // $3,546,000

    // 2. Deductions (114年度 basic living = 4 x 213k = 852k; comparison = 388k + 262k + 150k = 800k -> diff = 52k!)
    expect(res.exemptionsMinor).toBe(38_800_000n); // $388,000
    expect(res.standardDeductionMinor).toBe(26_200_000n); // $262,000
    expect(res.salaryDeductionMinor).toBe(21_800_000n); // $218,000 max
    expect(res.childDeductionMinor).toBe(15_000_000n); // $150,000
    expect(res.basicLivingDiffMinor).toBe(5_200_000n); // $52,000
    expect(res.totalDeductionsMinor).toBe(107_000_000n); // $1,070,000

    // 3. Net Taxable Income: 3,546,000 - 1,070,000 = $2,476,000
    expect(res.netTaxableIncomeMinor).toBe(247_600_000n);

    // 4. Bracket: 20%
    expect(res.bracketRatePercent).toBe(20);
    expect(res.bracketProgressiveDifferenceMinor).toBe(14_770_000n);

    // 5. Calculated Tax: 2,476,000 * 0.20 - 147,700 = $347,500
    expect(res.calculatedTaxMinor).toBe(34_750_000n);
    expect(res.taxDueMinor).toBe(3_160_000n); // 347,500 - 315,900 = $31,600
    expect(res.installmentMonths).toEqual([5, 6, 7]);
  });

  it("correctly calculates Taiwan 2026 (115年度) CPI-adjusted rules with elderly dependent and 2 young children", () => {
    const res = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 231_480_000n, // $2,314,800 ($192,900 x 12)
      bonusIncomeMinor: 34_722_000n, // $347,220 (15%)
      stockGsuIncomeMinor: 33_092_100n, // $330,921 (35 GOOGL)
      otherIncomeMinor: 0n,
      dependentsCount: 5, // 4 general + 1 elderly (70+)
      elderlyDependentsCount: 1,
      marriedFilingJointly: true,
      spouseHasSalary: false,
      youngChildrenCount: 2, // 1st $150k + 2nd $225k = $375k
      withheldTaxMinor: 11_400_000n, // $114,000 ($9,500 x 12)
      installmentCount: 3,
      installmentStartMonth: 5,
    });

    // Exemptions: 4 * 101,000 + 1 * 151,500 = 555,500
    expect(res.exemptionsMinor).toBe(55_550_000n);
    // Standard deduction (married): 272,000
    expect(res.standardDeductionMinor).toBe(27_200_000n);
    // Salary deduction (1 earner): 227,000
    expect(res.salaryDeductionMinor).toBe(22_700_000n);
    // Young children (2): 150,000 + 225,000 = 375,000
    expect(res.childDeductionMinor).toBe(37_500_000n);
    // Basic living total = 5 * 220,000 = 1,100,000; comparison = 555,500 + 272,000 + 375,000 = 1,202,500 -> diff = 0
    expect(res.basicLivingDiffMinor).toBe(0n);
    expect(res.totalDeductionsMinor).toBe(142_950_000n); // $1,429,500

    // Total Income = 2,992,941; Net = 1,563,441 -> 20% bracket (diff 153,100)
    expect(res.bracketRatePercent).toBe(20);
    expect(res.bracketProgressiveDifferenceMinor).toBe(15_310_000n);
    // Tax = round(1,563,441 * 0.20 - 153,100) = 159,588
    expect(res.calculatedTaxMinor).toBe(15_958_800n);
    expect(res.taxDueMinor).toBe(4_558_800n); // $45,588
    expect(res.refundMinor).toBe(0n);
  });

  it("handles low income under threshold with zero tax due and refund", () => {
    const res = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 30_000_000n, // $300,000
      bonusIncomeMinor: 0n,
      stockGsuIncomeMinor: 0n,
      otherIncomeMinor: 0n,
      dependentsCount: 2,
      marriedFilingJointly: false,
      youngChildrenCount: 0,
      withheldTaxMinor: 500_000n,
      installmentCount: 1,
      installmentStartMonth: 5,
    });

    expect(res.netTaxableIncomeMinor).toBe(0n);
    expect(res.calculatedTaxMinor).toBe(0n);
    expect(res.taxDueMinor).toBe(0n);
    expect(res.refundMinor).toBe(500_000n);
    expect(res.installmentAmountMinor).toBe(0n);
  });

  it("switches tax formula automatically by effective year without mutating historical years", () => {
    const custom2028 = {
      ...TAIWAN_TAX_RULES_2026,
      effectiveFromYear: 2028,
      incomeYear: 2028,
      rocYear: 117,
      filingYear: 2029,
      generalExemptionTwd: 110_000,
      seniorExemptionTwd: 165_000,
      sourceLabel: "財政部 117 年度新制",
    };
    const versions = [TAIWAN_TAX_RULES_2026, custom2028];

    // 2026 & 2027 still use 2026 version
    expect(resolveTaxRulesForYear(2026, versions).generalExemptionTwd).toBe(101_000);
    expect(resolveTaxRulesForYear(2027, versions).generalExemptionTwd).toBe(101_000);
    // 2028 & 2029 automatically switch to 2028 version
    expect(resolveTaxRulesForYear(2028, versions).generalExemptionTwd).toBe(110_000);
    expect(resolveTaxRulesForYear(2029, versions).generalExemptionTwd).toBe(110_000);
  });
});
