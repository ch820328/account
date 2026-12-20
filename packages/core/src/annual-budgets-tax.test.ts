import { describe, it, expect } from "vitest";
import type { Database } from "@acc/db";
import type { getAnnualTotalCompensation } from "./payroll";
import { DEFAULT_TAIWAN_TAX_RULE_VERSIONS } from "./tax";
import {
  applyPriorEmployerToCompensation,
  listTaiwanTaxRuleVersions,
} from "./annual-budgets-tax";

type AnnualCompResult = Awaited<ReturnType<typeof getAnnualTotalCompensation>>;

function makeCompFixture(): AnnualCompResult {
  return {
    year: 2026,
    currency: "TWD",
    paydayOfMonth: 25,
    raiseMonth: 3,
    annualRaisePct: 0,
    effectiveYearRaisePct: 0,
    refreshRsuConfig: {
      annualUsd: 0,
      startYear: 2026,
      ratios: [25, 25, 25, 25],
      firstVestMonth: 4,
      symbol: "GOOG",
      livePriceUsd: 0,
      sharesPerGrant: 0,
      hireDate: null,
      perfCutoffMmdd: "1031",
      firstYearProrationFactor: 1,
      firstYearDaysWorked: 365,
      firstYearDaysInYear: 365,
      firstYearShares: 0,
    },
    preRaiseMonthlyGrossMinor: 20_000_000n,
    postRaiseMonthlyGrossMinor: 20_000_000n,
    preRaiseMonthlyNetMinor: 18_000_000n,
    postRaiseMonthlyNetMinor: 18_000_000n,
    monthlyPayrollNetMinor: 18_000_000n,
    monthlyPayrollGrossMinor: 20_000_000n,
    monthlyPayrollDeductionsMinor: 2_000_000n,
    monthlyWithheldTaxMinor: 833_333n,
    annualPayrollNetMinor: 216_000_000n,
    annualPayrollGrossMinor: 240_000_000n,
    annualPayrollDeductionsMinor: 24_000_000n,
    payrollLinesBreakdown: [
      {
        name: "本薪",
        kind: "earning",
        monthlyMinor: 20_000_000n,
        annualMinor: 240_000_000n,
        taxExempt: false,
      },
    ],
    annualPensionSelfMinor: 7_200_000n,
    annualTaxExemptPayrollMinor: 3_600_000n,
    annualHealthInsMinor: 4_800_000n,
    annualLaborInsMinor: 2_400_000n,
    annualWithheldTaxMinor: 12_000_000n, // includes 10_000_000n payroll + 2_000_000n bonus withholding
    bonusRatePct: 16.67,
    bonusMonth: 3,
    bonusProrationFactor: 1,
    annualBonusMinor: 40_000_000n, // NT$400,000 (> threshold -> 5% = 2_000_000n)
    annualRsuMinor: 50_000_000n,
    annualRsuTaxableMinor: 50_000_000n,
    rsuSellFraction: 1 / 3,
    annualRsuSellableMinor: 16_666_667n,
    annualRsuRetainedMinor: 33_333_333n,
    rsuTotalShares: 10,
    rsuBreakdown: [],
    annualCashIncomeMinor: 256_000_000n,
    annualSpendableIncomeMinor: 272_666_667n,
    totalAnnualIncomeMinor: 306_000_000n,
    monthlyEquivalentIncomeMinor: 25_500_000n,
  };
}

describe("applyPriorEmployerToCompensation", () => {
  it("returns original compensation unchanged when prior employer config is null or year mismatches", () => {
    const comp = makeCompFixture();
    expect(applyPriorEmployerToCompensation(comp, null, 2026)).toBe(comp);
    expect(
      applyPriorEmployerToCompensation(
        comp,
        {
          year: 2025,
          label: "前東家",
          currentEmployerMonths: 6,
          priorMonths: 6,
          priorMonthlyGrossTwd: 150000,
          priorMonthlyTaxExemptTwd: 2400,
          priorMonthlyHealthInsTwd: 2000,
          priorMonthlyLaborInsTwd: 1200,
          priorMonthlyWithheldTaxTwd: 5000,
          priorBonusOrStockTwd: 100000,
        },
        2026,
      ),
    ).toBe(comp);
  });

  it("scales current employer income proportionally and preserves bonus withholding separately while adding prior employer totals", () => {
    const comp = makeCompFixture();
    const res = applyPriorEmployerToCompensation(
      comp,
      {
        year: 2026,
        label: "A 公司",
        currentEmployerMonths: 6,
        priorMonths: 6,
        priorMonthlyGrossTwd: 100_000,
        priorMonthlyTaxExemptTwd: 3_000,
        priorMonthlyHealthInsTwd: 2_000,
        priorMonthlyLaborInsTwd: 1_000,
        priorMonthlyWithheldTaxTwd: 4_000,
        priorBonusOrStockTwd: 50_000,
      },
      2026,
    );

    // Current gross 2,400,000 * 6/12 = 1,200,000 + prior 600,000 = 1,800,000 (180_000_000n)
    expect(res.annualPayrollGrossMinor).toBe(180_000_000n);
    // Current taxExempt 36,000 * 0.5 = 18,000 + prior 18,000 = 36,000 (3_600_000n)
    expect(res.annualTaxExemptPayrollMinor).toBe(3_600_000n);
    // Current health 48,000 * 0.5 = 24,000 + prior 12,000 = 36,000 (3_600_000n)
    expect(res.annualHealthInsMinor).toBe(3_600_000n);
    // Bonus 400,000 + prior 50,000 = 450,000 (45_000_000n)
    expect(res.annualBonusMinor).toBe(45_000_000n);
    // Payroll withheld (100k * 0.5 = 50k) + bonus withheld (20k, NOT scaled!) + prior withheld (24k) = 94k (9_400_000n)
    expect(res.annualWithheldTaxMinor).toBe(9_400_000n);
    expect(res.payrollLinesBreakdown.some((l) => l.name.startsWith("A 公司"))).toBe(true);
    expect(res.payrollLinesBreakdown.some((l) => l.name.startsWith("前公司免稅伙食津貼"))).toBe(true);
  });

  it("honours annualHealthInsOverrideTwd when provided", () => {
    const comp = makeCompFixture();
    const res = applyPriorEmployerToCompensation(
      comp,
      {
        year: 2026,
        label: "A 公司",
        currentEmployerMonths: 6,
        priorMonths: 6,
        priorMonthlyGrossTwd: 100_000,
        priorMonthlyTaxExemptTwd: 0,
        priorMonthlyHealthInsTwd: 2_000,
        priorMonthlyLaborInsTwd: 1_000,
        priorMonthlyWithheldTaxTwd: 0,
        priorBonusOrStockTwd: 0,
        annualHealthInsOverrideTwd: 55_000,
      },
      2026,
    );

    expect(res.annualHealthInsMinor).toBe(5_500_000n);
  });
});

describe("listTaiwanTaxRuleVersions", () => {
  it("falls back to DEFAULT_TAIWAN_TAX_RULE_VERSIONS when DB returns empty rows or throws", async () => {
    const emptyDb = {
      select: () => ({
        from: () => ({
          orderBy: async () => [],
        }),
      }),
    } as unknown as Database;
    const errDb = {
      select: () => ({
        from: () => ({
          orderBy: async () => {
            throw new Error("table not created");
          },
        }),
      }),
    } as unknown as Database;

    expect(await listTaiwanTaxRuleVersions(emptyDb)).toEqual(DEFAULT_TAIWAN_TAX_RULE_VERSIONS);
    expect(await listTaiwanTaxRuleVersions(errDb)).toEqual(DEFAULT_TAIWAN_TAX_RULE_VERSIONS);
  });

  it("maps valid DB rows and falls back brackets on malformed bracketsJson", async () => {
    const fakeRows = [
      {
        effectiveFromYear: 2026,
        rocYear: 115,
        generalExemptionTwd: 101000,
        seniorExemptionTwd: 151500,
        standardDeductionSingleTwd: 136000,
        standardDeductionMarriedTwd: 272000,
        salaryDeductionCapTwd: 227000,
        childDeductionFirstTwd: 150000,
        childDeductionAdditionalTwd: 225000,
        basicLivingExpensePerPersonTwd: 213000,
        bracketsJson: "not-valid-json",
        sourceLabel: "財政部公告",
        sourceUrl: "https://www.etax.nat.gov.tw",
      },
    ];
    const db = {
      select: () => ({
        from: () => ({
          orderBy: async () => fakeRows,
        }),
      }),
    } as unknown as Database;

    const versions = await listTaiwanTaxRuleVersions(db);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.incomeYear).toBe(2026);
    expect(versions[0]!.filingYear).toBe(2027);
    expect(versions[0]!.brackets).toEqual(
      DEFAULT_TAIWAN_TAX_RULE_VERSIONS[DEFAULT_TAIWAN_TAX_RULE_VERSIONS.length - 1]!.brackets,
    );
  });
});
