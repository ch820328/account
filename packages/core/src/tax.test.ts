import { describe, it, expect } from "vitest";
import {
  calculateAllOtherTaxes,
  calculatePropertyTaxItem,
  calculateTaiwanTax,
  calculateVehicleTaxItem,
  computeOptimalTaiwanDividendTax,
  computeSecondGenNhiPremium,
  computeTaiwanAmtTax,
  createDefaultDeductionConfig,
  createDefaultPropertyTaxItem,
  createDefaultVehicleTaxItem,
  normalizeBirthYear,
  resolveHouseholdForYear,
  resolveTaxRulesForYear,
  TAIWAN_TAX_RULES_2026,
} from "./tax";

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

    // Exemptions (115年度起未成年子女亦享 1.5 倍): 2 * 101,000 + (1 elderly + 2 minor children) * 151,500 = 656,500
    expect(res.exemptionsMinor).toBe(65_650_000n);
    // Standard deduction (married): 272,000
    expect(res.standardDeductionMinor).toBe(27_200_000n);
    // Salary deduction (1 earner): 227,000
    expect(res.salaryDeductionMinor).toBe(22_700_000n);
    // Young children (2): 150,000 + 225,000 = 375,000
    expect(res.childDeductionMinor).toBe(37_500_000n);
    // Basic living total = 5 * 220,000 = 1,100,000; comparison = 656,500 + 272,000 + 375,000 = 1,303,500 -> diff = 0
    expect(res.basicLivingDiffMinor).toBe(0n);
    expect(res.totalDeductionsMinor).toBe(153_050_000n); // $1,530,500

    // Total Income = 2,992,941; Net = 1,462,441 -> 20% bracket (diff 153,100)
    expect(res.bracketRatePercent).toBe(20);
    expect(res.bracketProgressiveDifferenceMinor).toBe(15_310_000n);
    // Tax = round(1,462,441 * 0.20 - 153,100) = 139,388
    expect(res.calculatedTaxMinor).toBe(13_938_800n);
    expect(res.taxDueMinor).toBe(2_538_800n); // $25,388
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

  it("applies 2026 (115年度) uncapped labor/NHI social insurance, per-member $24k commercial cap, and auto-selects itemized over standard", () => {
    const cfg = createDefaultDeductionConfig(4, true, 1);
    cfg.insuranceMembers = [
      { id: "self", label: "本人", commercialTwd: 30_000 }, // capped -> 24,000
      { id: "spouse", label: "配偶", commercialTwd: 24_000 }, // -> 24,000
      { id: "child_1", label: "子女", commercialTwd: 18_000 }, // -> 18,000
      { id: "dep_1", label: "媽媽", commercialTwd: 25_000 }, // capped -> 24,000
    ];

    const res2026 = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 228_000_000n, // $2,280,000
      bonusIncomeMinor: 34_200_000n,
      stockGsuIncomeMinor: 50_000_000n,
      otherIncomeMinor: 0n,
      dependentsCount: 4,
      marriedFilingJointly: true,
      youngChildrenCount: 1,
      withheldTaxMinor: 11_000_000n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfg,
      liveMortgageInterestMinor: 26_000_000n, // $260,000
      liveHealthInsMinor: 10_998_000n, // $109,980 ($9,165 x 12)
      liveLaborInsMinor: 1_374_000n, // $13,740 ($1,145 x 12)
    });

    expect(res2026.appliedDeductionMethod).toBe("itemized");
    expect(res2026.itemizedBreakdown.isSocialInsUncappedRule).toBe(true);
    expect(res2026.itemizedBreakdown.mortgageInterestEffectiveMinor).toBe(26_000_000n);
    expect(res2026.itemizedBreakdown.nhiMinor).toBe(10_998_000n);
    expect(res2026.itemizedBreakdown.laborSocialInsUncappedMinor).toBe(1_374_000n);
    expect(res2026.itemizedBreakdown.commercialInsuranceEffectiveMinor).toBe(9_000_000n); // $90,000
    // Total itemized: 260,000 + 109,980 + 13,740 + 90,000 = $473,720
    expect(res2026.itemizedBreakdown.itemizedTotalMinor).toBe(47_372_000n);
    expect(res2026.appliedGeneralDeductionMinor).toBe(47_372_000n);
    // Advantage over married standard ($272,000) = $201,720
    expect(res2026.itemizedBreakdown.itemizedAdvantageMinor).toBe(20_172_000n);
    expect(res2026.itemizedBreakdown.taxSavedByItemizedMinor).toBeGreaterThan(0n);

    // Verify 2025 (114年度) legacy rule merges labor insurance into taxpayer's $24,000 cap
    const res2025 = calculateTaiwanTax({
      incomeYear: 2025,
      grossIncomeMinor: 228_000_000n,
      bonusIncomeMinor: 34_200_000n,
      stockGsuIncomeMinor: 50_000_000n,
      otherIncomeMinor: 0n,
      dependentsCount: 4,
      marriedFilingJointly: true,
      youngChildrenCount: 1,
      withheldTaxMinor: 11_000_000n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfg,
      liveMortgageInterestMinor: 26_000_000n,
      liveHealthInsMinor: 10_998_000n,
      liveLaborInsMinor: 1_374_000n,
    });

    expect(res2025.itemizedBreakdown.isSocialInsUncappedRule).toBe(false);
    expect(res2025.itemizedBreakdown.laborSocialInsUncappedMinor).toBe(0n);
    // In 2025: self commercial (30k) + labor (13.74k) -> still capped at $24k, so itemized drops by $13,740
    expect(res2025.itemizedBreakdown.itemizedTotalMinor).toBe(45_998_000n);
  });

  it("offsets mortgage interest with savings investment deduction and caps mortgage deduction at $300,000", () => {
    const cfg = createDefaultDeductionConfig(4, true, 1);
    cfg.autoSyncMortgageInterest = false;
    cfg.mortgageInterestTwd = 350_000;
    cfg.savingsInterestTwd = 20_000; // 350k - 20k = 330k -> capped at 300k

    const resCapped = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 200_000_000n,
      bonusIncomeMinor: 0n,
      stockGsuIncomeMinor: 0n,
      otherIncomeMinor: 0n,
      dependentsCount: 4,
      marriedFilingJointly: true,
      youngChildrenCount: 1,
      withheldTaxMinor: 0n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfg,
    });

    expect(resCapped.savingsInterestDeductionMinor).toBe(2_000_000n); // $20,000
    expect(resCapped.itemizedBreakdown.mortgageInterestEffectiveMinor).toBe(30_000_000n); // $300,000 cap
    expect(resCapped.appliedDeductionMethod).toBe("itemized");

    // Below cap: 280k - 30k = 250k (< standard $272k -> auto mode picks standard!)
    const cfgBelow = { ...cfg, mortgageInterestTwd: 280_000, savingsInterestTwd: 30_000 };
    const resStandard = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 200_000_000n,
      bonusIncomeMinor: 0n,
      stockGsuIncomeMinor: 0n,
      otherIncomeMinor: 0n,
      dependentsCount: 4,
      marriedFilingJointly: true,
      youngChildrenCount: 1,
      withheldTaxMinor: 0n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfgBelow,
    });

    expect(resStandard.itemizedBreakdown.mortgageInterestEffectiveMinor).toBe(25_000_000n);
    expect(resStandard.appliedDeductionMethod).toBe("standard");
    expect(resStandard.appliedGeneralDeductionMinor).toBe(27_200_000n);
  });

  it("applies $180,000 long-term care deduction under 20% bracket and excludes it at >=20% bracket (2025+)", () => {
    const cfg = createDefaultDeductionConfig(4, true, 1);
    cfg.longTermCareCount = 1;

    const lowBracket = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 160_000_000n, // $1.6M -> 5%/12% bracket
      bonusIncomeMinor: 0n,
      stockGsuIncomeMinor: 0n,
      otherIncomeMinor: 0n,
      dependentsCount: 4,
      marriedFilingJointly: true,
      youngChildrenCount: 1,
      withheldTaxMinor: 0n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfg,
    });
    expect(lowBracket.otherSpecialDeductionsMinor).toBe(18_000_000n); // $180,000

    const highBracket = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 400_000_000n, // $4.0M -> >=20% bracket (wealth-excluded)
      bonusIncomeMinor: 0n,
      stockGsuIncomeMinor: 0n,
      otherIncomeMinor: 0n,
      dependentsCount: 4,
      marriedFilingJointly: true,
      youngChildrenCount: 1,
      withheldTaxMinor: 0n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfg,
    });
    expect(highBracket.otherSpecialDeductionsMinor).toBe(0n);
  });

  it("calculates Taiwan house tax 2.0, land value tax, and vehicle license/fuel taxes including EV exemption through 2030", () => {
    const prop = createDefaultPropertyTaxItem(1);
    prop.houseAssessedValueTwd = 1_200_000;
    prop.houseUsage = "single_self";
    prop.houseRatePct = 1.0; // $12,000
    prop.landUnitDeclaredTwd = 50_000;
    prop.landAreaSqm = 25; // $1,250,000 * 0.2% = $2,500
    prop.landUsage = "self";
    prop.landRatePct = 0.2;

    const propRes = calculatePropertyTaxItem(prop);
    expect(propRes.houseTaxTwd).toBe(12_000);
    expect(propRes.landTaxTwd).toBe(2_500);
    expect(propRes.totalTwd).toBe(14_500);

    const car1800 = createDefaultVehicleTaxItem(1);
    car1800.category = "car_gas";
    car1800.ccTierId = "car_1800";
    expect(calculateVehicleTaxItem(car1800, 2026)).toEqual({
      licenseTaxTwd: 7_120,
      fuelFeeTwd: 4_800,
      totalTwd: 11_920,
      isEvExempt: false,
    });

    const evCar = createDefaultVehicleTaxItem(2);
    evCar.category = "car_ev";
    evCar.ccTierId = "ev_262";
    // Exempt through 2030, taxed from 2031
    expect(calculateVehicleTaxItem(evCar, 2026).licenseTaxTwd).toBe(0);
    expect(calculateVehicleTaxItem(evCar, 2026).isEvExempt).toBe(true);
    expect(calculateVehicleTaxItem(evCar, 2031).licenseTaxTwd).toBe(11_230);
    expect(calculateVehicleTaxItem(evCar, 2031).isEvExempt).toBe(false);

    const summary = calculateAllOtherTaxes({ properties: [prop], vehicles: [car1800, evCar] }, 2026);
    expect(summary.totalHouseTaxTwd).toBe(12_000);
    expect(summary.totalLandTaxTwd).toBe(2_500);
    expect(summary.totalLicenseTaxTwd).toBe(7_120);
    expect(summary.totalFuelFeeTwd).toBe(4_800);
    expect(summary.totalOtherTaxesTwd).toBe(26_420);
  });

  it("sums live-linked scheduled insurance budgets with manual amounts and enforces per-member $24,000 cap", () => {
    const cfg = createDefaultDeductionConfig(2, true, 0);
    cfg.insuranceMembers = [
      { id: "self", label: "本人", commercialTwd: 0, linkedBudgetIds: ["b_usd_life"] }, // $36,000 linked -> capped at $24,000
      { id: "spouse", label: "配偶", commercialTwd: 5_000, linkedBudgetIds: ["b_med"] }, // $15,000 linked + $5,000 manual = $20,000
    ];

    const res = calculateTaiwanTax({
      incomeYear: 2026,
      grossIncomeMinor: 200_000_000n,
      bonusIncomeMinor: 0n,
      stockGsuIncomeMinor: 0n,
      otherIncomeMinor: 0n,
      dependentsCount: 2,
      marriedFilingJointly: true,
      youngChildrenCount: 0,
      withheldTaxMinor: 0n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfg,
      linkedBudgetAmountById: {
        b_usd_life: 3_600_000n, // $36,000 TWD
        b_med: 1_500_000n, // $15,000 TWD
      },
    });

    expect(res.itemizedBreakdown.commercialInsuranceRawMinor).toBe(5_600_000n); // $36k + $15k + $5k = $56,000
    expect(res.itemizedBreakdown.commercialInsuranceEffectiveMinor).toBe(4_400_000n); // $24k + $20k = $44,000
  });

  it("normalizes both Western and ROC birth years cleanly", () => {
    expect(normalizeBirthYear(2022)).toBe(2022);
    expect(normalizeBirthYear("111")).toBe(2022); // 民國 111 年次
    expect(normalizeBirthYear(47)).toBe(1958); // 民國 47 年次
    expect(normalizeBirthYear("")).toBeNull();
    expect(normalizeBirthYear(null)).toBeNull();
    expect(normalizeBirthYear(1800)).toBeNull();
  });

  it("auto-computes <=6 child deduction and 70+ senior exemption per income year from member birth years", () => {
    const cfg = createDefaultDeductionConfig(4, true, 1);
    cfg.insuranceMembers = [
      { id: "self", label: "本人", relation: "self", birthYear: 1990, commercialTwd: 24_000 },
      { id: "spouse", label: "配偶", relation: "spouse", birthYear: 1991, commercialTwd: 24_000 },
      { id: "child_1", label: "宜宸", relation: "child", birthYear: 2022, commercialTwd: 24_000 },
      { id: "dep_1", label: "父親", relation: "parent", birthYear: 1958, commercialTwd: 24_000 },
    ];

    const baseInput = {
      grossIncomeMinor: 250_000_000n,
      bonusIncomeMinor: 0n,
      stockGsuIncomeMinor: 0n,
      otherIncomeMinor: 0n,
      dependentsCount: 4,
      elderlyDependentsCount: 0,
      marriedFilingJointly: true,
      youngChildrenCount: 1,
      withheldTaxMinor: 0n,
      installmentCount: 1,
      installmentStartMonth: 5,
      deductionConfig: cfg,
    };

    // 2025 (114年度): minor child 1.5x exemption does NOT apply yet -> 4 * $97,000 = $388,000
    const res2025 = calculateTaiwanTax({ ...baseInput, incomeYear: 2025 });
    expect(res2025.resolvedHousehold.minorChildrenExemptionCount).toBe(0);
    expect(res2025.exemptionsMinor).toBe(38_800_000n);

    // 2027: child age 5 (<=6 -> $150k AND <18 -> 1.5x exemption), parent age 69 (general exemption)
    const res2027 = calculateTaiwanTax({ ...baseInput, incomeYear: 2027 });
    expect(res2027.resolvedHousehold.youngChildrenCount).toBe(1);
    expect(res2027.resolvedHousehold.minorChildrenExemptionCount).toBe(1);
    expect(res2027.resolvedHousehold.elderlyCount).toBe(0);
    expect(res2027.resolvedHousehold.age65PlusCount).toBe(1);
    expect(res2027.childDeductionMinor).toBe(15_000_000n); // $150,000
    expect(res2027.exemptionsMinor).toBe(45_450_000n); // 3 * $101,000 + 1 * $151,500

    // 2028: child age 6 (<=6 & <18), parent turns 70 (both child and parent get 1.5x exemption!)
    const res2028 = calculateTaiwanTax({ ...baseInput, incomeYear: 2028 });
    expect(res2028.resolvedHousehold.youngChildrenCount).toBe(1);
    expect(res2028.resolvedHousehold.minorChildrenExemptionCount).toBe(1);
    expect(res2028.resolvedHousehold.elderlyCount).toBe(1);
    expect(res2028.childDeductionMinor).toBe(15_000_000n);
    expect(res2028.exemptionsMinor).toBe(50_500_000n); // 2 * $101,000 + 2 * $151,500

    // 2029: child turns 7 (>6 -> child deduction drops to $0, STILL <18 -> keeps 1.5x exemption!)
    const res2029 = calculateTaiwanTax({ ...baseInput, incomeYear: 2029 });
    expect(res2029.resolvedHousehold.youngChildrenCount).toBe(0);
    expect(res2029.resolvedHousehold.minorChildrenExemptionCount).toBe(1);
    expect(res2029.resolvedHousehold.elderlyCount).toBe(1);
    expect(res2029.childDeductionMinor).toBe(0n);
    expect(res2029.exemptionsMinor).toBe(50_500_000n);

    // 2040: child born 2022 turns 18 -> minor child 1.5x exemption drops back to general $101,000
    const res2040 = calculateTaiwanTax({ ...baseInput, incomeYear: 2040 });
    expect(res2040.resolvedHousehold.minorChildrenExemptionCount).toBe(0);
    expect(res2040.exemptionsMinor).toBe(45_450_000n); // 3 * $101,000 + 1 * $151,500 (parent 70+)
  });

  it("excludes unborn planned children in earlier years and includes them starting in their birth year", () => {
    const members = [
      { id: "self", label: "本人", relation: "self" as const, birthYear: 1990, commercialTwd: 0 },
      { id: "spouse", label: "配偶", relation: "spouse" as const, birthYear: 1991, commercialTwd: 0 },
      { id: "child_2", label: "二寶", relation: "child" as const, birthYear: 2028, commercialTwd: 24_000 },
    ];

    const hh2027 = resolveHouseholdForYear({
      incomeYear: 2027,
      marriedFilingJointly: true,
      fallbackDependentsCount: 3,
      fallbackElderlyCount: 0,
      fallbackYoungChildrenCount: 1,
      members,
    });
    expect(hh2027.totalMembers).toBe(2);
    expect(hh2027.youngChildrenCount).toBe(0);

    const hh2028 = resolveHouseholdForYear({
      incomeYear: 2028,
      marriedFilingJointly: true,
      fallbackDependentsCount: 3,
      fallbackElderlyCount: 0,
      fallbackYoungChildrenCount: 1,
      members,
    });
    expect(hh2028.totalMembers).toBe(3);
    expect(hh2028.youngChildrenCount).toBe(1);
  });

  it("uses neutral single-filer defaults in createDefaultDeductionConfig()", () => {
    const cfg = createDefaultDeductionConfig();
    expect(cfg.insuranceMembers).toHaveLength(1);
    expect(cfg.insuranceMembers[0]?.relation).toBe("self");
  });

  it("computes Taiwan dividend 8.5% vs 28% optimization, overseas AMT 7.5M, and 2.11% 2nd-gen NHI", () => {
    const rules = resolveTaxRulesForYear(2026);
    // High earner in 40% bracket -> 28% separate tax beats 40% consolidated
    const highDiv = computeOptimalTaiwanDividendTax({
      regularNetTaxableTwd: 6_000_000,
      dividendTwd: 500_000,
      brackets: rules.brackets,
    });
    expect(highDiv.optimalMethod).toBe("separate_28pct");
    expect(highDiv.savingsTwd).toBeGreaterThan(0);

    // Lower earner in 12% bracket -> 8.5% credit consolidated beats 28%
    const lowDiv = computeOptimalTaiwanDividendTax({
      regularNetTaxableTwd: 600_000,
      dividendTwd: 200_000,
      brackets: rules.brackets,
    });
    expect(lowDiv.optimalMethod).toBe("consolidated_8.5pct");

    // AMT: overseas 5M (>= 1M included) + net taxable 4M = 9M -> (9M - 7.5M) * 20% = 300k
    const amt = computeTaiwanAmtTax({
      regularTaxTwd: 200_000,
      netTaxableIncomeTwd: 4_000_000,
      overseasIncomeTwd: 5_000_000,
    });
    expect(amt.amtTaxTwd).toBe(300_000);
    expect(amt.amtAdditionalTaxTwd).toBe(100_000);
    expect(amt.finalTaxTwd).toBe(300_000);

    // Overseas under 1M is exempt from AMT
    const amtExempt = computeTaiwanAmtTax({
      regularTaxTwd: 200_000,
      netTaxableIncomeTwd: 8_000_000,
      overseasIncomeTwd: 999_999,
    });
    expect(amtExempt.includedOverseasIncomeTwd).toBe(0);

    // 2nd-gen NHI 2.11%: bonus 1,000,000 vs 4 * 150,000 = 600,000 -> 400,000 * 2.11% = 8,440
    // + single dividend 100,000 * 2.11% = 2,110 -> total 10,550
    const nhi = computeSecondGenNhiPremium({
      annualBonusTwd: 1_000_000,
      insuredSalaryTwd: 150_000,
      singleDividendOrInterestItemsTwd: [100_000, 15_000],
    });
    expect(nhi.bonusPremiumTwd).toBe(8_440);
    expect(nhi.dividendInterestPremiumTwd).toBe(2_110);
    expect(nhi.totalSupplementaryNhiTwd).toBe(10_550);
  });
});
