import {
  accounts,
  annualBudgets,
  categories,
  forecastSettings,
  loanPaymentSchedules,
  loanPaymentTiers,
  loanRateAdjustments,
  payrollLines,
  payrollProfiles,
  taiwanTaxRuleVersions,
  taxEstimates,
  transactions,
  type Database,
} from "@acc/db";
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { getTaipeiDateParts } from "./dates";
import { calculateLoanPeriodPayment } from "./loan-payments";
import { fxRateToBase, latestFxRates, toBaseMinor } from "./net-worth";
import {
  computeBonusWithholdingMinor,
  getAnnualTotalCompensation,
  getMultiYearCompensationForecast,
  sumPayrollLines,
} from "./payroll";
import {
  calculateTaiwanTax,
  DEFAULT_TAIWAN_TAX_RULE_VERSIONS,
  normalizeDeductionConfig,
  type PriorEmployerYearConfig,
  type TaiwanTaxBracket,
  type TaiwanTaxRuleSet,
} from "./tax";

/**
 * Loads all time-versioned Taiwan tax rule sets from `taiwan_tax_rule_versions`,
 * falling back to built-in official MOF versions if the table is empty.
 */
export async function listTaiwanTaxRuleVersions(db: Database): Promise<TaiwanTaxRuleSet[]> {
  try {
    const rows = await db
      .select()
      .from(taiwanTaxRuleVersions)
      .orderBy(asc(taiwanTaxRuleVersions.effectiveFromYear));

    if (rows.length === 0) return DEFAULT_TAIWAN_TAX_RULE_VERSIONS;

    return rows.map((r) => {
      let brackets: TaiwanTaxBracket[] = DEFAULT_TAIWAN_TAX_RULE_VERSIONS[DEFAULT_TAIWAN_TAX_RULE_VERSIONS.length - 1]!.brackets;
      try {
        const parsed = JSON.parse(r.bracketsJson);
        if (Array.isArray(parsed) && parsed.length > 0) brackets = parsed as TaiwanTaxBracket[];
      } catch {
        // fallback to default brackets
      }
      return {
        effectiveFromYear: r.effectiveFromYear,
        incomeYear: r.effectiveFromYear,
        rocYear: r.rocYear,
        filingYear: r.effectiveFromYear + 1,
        generalExemptionTwd: r.generalExemptionTwd,
        seniorExemptionTwd: r.seniorExemptionTwd,
        standardDeductionSingleTwd: r.standardDeductionSingleTwd,
        standardDeductionMarriedTwd: r.standardDeductionMarriedTwd,
        salaryDeductionCapTwd: r.salaryDeductionCapTwd,
        childDeductionFirstTwd: r.childDeductionFirstTwd,
        childDeductionAdditionalTwd: r.childDeductionAdditionalTwd,
        basicLivingExpensePerPersonTwd: r.basicLivingExpensePerPersonTwd,
        brackets,
        sourceLabel: r.sourceLabel,
        sourceUrl: r.sourceUrl,
      };
    });
  } catch {
    return DEFAULT_TAIWAN_TAX_RULE_VERSIONS;
  }
}

export async function upsertTaiwanTaxRuleVersion(
  db: Database,
  rule: {
    effectiveFromYear: number;
    generalExemptionTwd: number;
    seniorExemptionTwd: number;
    standardDeductionSingleTwd: number;
    standardDeductionMarriedTwd: number;
    salaryDeductionCapTwd: number;
    childDeductionFirstTwd: number;
    childDeductionAdditionalTwd: number;
    basicLivingExpensePerPersonTwd: number;
    brackets: TaiwanTaxBracket[];
    sourceLabel: string;
    sourceUrl?: string;
  },
): Promise<TaiwanTaxRuleSet[]> {
  const rocYear = rule.effectiveFromYear - 1911;
  await db
    .insert(taiwanTaxRuleVersions)
    .values({
      effectiveFromYear: rule.effectiveFromYear,
      rocYear,
      generalExemptionTwd: rule.generalExemptionTwd,
      seniorExemptionTwd: rule.seniorExemptionTwd,
      standardDeductionSingleTwd: rule.standardDeductionSingleTwd,
      standardDeductionMarriedTwd: rule.standardDeductionMarriedTwd,
      salaryDeductionCapTwd: rule.salaryDeductionCapTwd,
      childDeductionFirstTwd: rule.childDeductionFirstTwd,
      childDeductionAdditionalTwd: rule.childDeductionAdditionalTwd,
      basicLivingExpensePerPersonTwd: rule.basicLivingExpensePerPersonTwd,
      bracketsJson: JSON.stringify(rule.brackets),
      sourceLabel: rule.sourceLabel,
      sourceUrl: rule.sourceUrl || "https://www.etax.nat.gov.tw",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [taiwanTaxRuleVersions.effectiveFromYear],
      set: {
        rocYear,
        generalExemptionTwd: rule.generalExemptionTwd,
        seniorExemptionTwd: rule.seniorExemptionTwd,
        standardDeductionSingleTwd: rule.standardDeductionSingleTwd,
        standardDeductionMarriedTwd: rule.standardDeductionMarriedTwd,
        salaryDeductionCapTwd: rule.salaryDeductionCapTwd,
        childDeductionFirstTwd: rule.childDeductionFirstTwd,
        childDeductionAdditionalTwd: rule.childDeductionAdditionalTwd,
        basicLivingExpensePerPersonTwd: rule.basicLivingExpensePerPersonTwd,
        bracketsJson: JSON.stringify(rule.brackets),
        sourceLabel: rule.sourceLabel,
        sourceUrl: rule.sourceUrl || "https://www.etax.nat.gov.tw",
        updatedAt: new Date(),
      },
    });
  return listTaiwanTaxRuleVersions(db);
}

export interface MortgageInterestLoanDetail {
  scheduleId: string | null;
  name: string;
  actualMonths: number;
  projectedMonths: number;
  actualMinor: bigint;
  projectedMinor: bigint;
  totalMinor: bigint;
}

export interface MortgageInterestDetailsResult {
  totalMinor: bigint;
  loans: MortgageInterestLoanDetail[];
}

/**
 * Estimates total annual self-use mortgage interest (minor units) and per-loan breakdown for `targetYear`.
 * Combines actual logged loan interest expense transactions (per schedule/month) with
 * projected monthly interest from active `loan_payment_schedules` for remaining/future months.
 */
export async function estimateAnnualMortgageInterestDetails(
  db: Database,
  userId: string,
  targetYear: number,
): Promise<MortgageInterestDetailsResult> {
  const startOfYear = new Date(Date.UTC(targetYear - 1, 11, 31, 16, 0, 0));
  const endOfYear = new Date(Date.UTC(targetYear, 11, 31, 16, 0, 0));

  const [activeSchedules, [forecastSetting], interestTxs] = await Promise.all([
    db
      .select()
      .from(loanPaymentSchedules)
      .where(and(eq(loanPaymentSchedules.userId, userId), eq(loanPaymentSchedules.active, true)))
      .orderBy(asc(loanPaymentSchedules.createdAt)),
    db
      .select({ loanBaseRate: forecastSettings.loanBaseRate })
      .from(forecastSettings)
      .where(eq(forecastSettings.userId, userId))
      .limit(1),
    db
      .select({
        id: transactions.id,
        amountMinor: transactions.amountMinor,
        occurredAt: transactions.occurredAt,
        accountId: transactions.accountId,
        loanPaymentScheduleId: transactions.loanPaymentScheduleId,
        source: transactions.source,
        note: transactions.note,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          isNull(transactions.deletedAt),
          eq(transactions.type, "expense"),
          gte(transactions.occurredAt, startOfYear),
          lt(transactions.occurredAt, endOfYear),
          or(
            eq(transactions.source, "loan"),
            isNotNull(transactions.loanPaymentScheduleId),
            and(
              ilike(transactions.note, "%利息%"),
              or(
                ilike(transactions.note, "%房貸%"),
                ilike(transactions.note, "%新青安%"),
                ilike(transactions.note, "%購屋%"),
                ilike(transactions.note, "%貸款%"),
              ),
            ),
          ),
        ),
      ),
  ]);

  if (activeSchedules.length === 0) {
    const manualTotal = interestTxs.reduce((sum, tx) => sum + tx.amountMinor, 0n);
    return {
      totalMinor: manualTotal,
      loans:
        manualTotal > 0n
          ? [
              {
                scheduleId: null,
                name: "已記帳房貸利息",
                actualMonths: interestTxs.length,
                projectedMonths: 0,
                actualMinor: manualTotal,
                projectedMinor: 0n,
                totalMinor: manualTotal,
              },
            ]
          : [],
    };
  }

  const scheduleIds = activeSchedules.map((s) => s.id);
  const liabIds = Array.from(new Set(activeSchedules.map((s) => s.liabilityAccountId)));
  const [loanTiers, loanAdjustments, liabAccounts] = await Promise.all([
    db
      .select()
      .from(loanPaymentTiers)
      .where(inArray(loanPaymentTiers.scheduleId, scheduleIds))
      .orderBy(asc(loanPaymentTiers.fromPeriod)),
    db
      .select()
      .from(loanRateAdjustments)
      .where(inArray(loanRateAdjustments.scheduleId, scheduleIds))
      .orderBy(asc(loanRateAdjustments.fromPeriod)),
    liabIds.length > 0
      ? db
          .select({ id: accounts.id, openingBalanceMinor: accounts.openingBalanceMinor })
          .from(accounts)
          .where(inArray(accounts.id, liabIds))
      : Promise.resolve([]),
  ]);

  const tiersBySchedule = new Map<string, typeof loanTiers>();
  for (const t of loanTiers) {
    const list = tiersBySchedule.get(t.scheduleId);
    if (list) list.push(t);
    else tiersBySchedule.set(t.scheduleId, [t]);
  }
  const adjBySchedule = new Map<string, typeof loanAdjustments>();
  for (const a of loanAdjustments) {
    const list = adjBySchedule.get(a.scheduleId);
    if (list) list.push(a);
    else adjBySchedule.set(a.scheduleId, [a]);
  }
  const liabMap = new Map(liabAccounts.map((a) => [a.id, a]));
  const baseRate = forecastSetting?.loanBaseRate ?? "1.85";

  const matchedTxIds = new Set<string>();
  const loans: MortgageInterestLoanDetail[] = [];
  let totalInterestMinor = 0n;

  for (const s of activeSchedules) {
    const tiers = tiersBySchedule.get(s.id) ?? [];
    const adjustments = adjBySchedule.get(s.id) ?? [];
    const liabAcc = liabMap.get(s.liabilityAccountId);
    const initialPrincipalMinor = liabAcc?.openingBalanceMinor ?? s.amountMinor;

    const actualByMonth = new Map<number, bigint>();
    for (const tx of interestTxs) {
      if (matchedTxIds.has(tx.id)) continue;
      const matchesSchedule =
        tx.loanPaymentScheduleId === s.id ||
        tx.accountId === s.liabilityAccountId ||
        Boolean(tx.note && s.name && tx.note.includes(s.name));
      if (!matchesSchedule) continue;
      matchedTxIds.add(tx.id);
      const m = getTaipeiDateParts(tx.occurredAt).month;
      actualByMonth.set(m, (actualByMonth.get(m) ?? 0n) + tx.amountMinor);
    }

    let actualMonths = 0;
    let projectedMonths = 0;
    let actualMinor = 0n;
    let projectedMinor = 0n;

    for (let m = 1; m <= 12; m++) {
      const actual = actualByMonth.get(m);
      if (actual !== undefined && actual > 0n) {
        actualMonths += 1;
        actualMinor += actual;
      } else {
        const res = calculateLoanPeriodPayment({
          amortizationMethod: s.amortizationMethod,
          amountMinor: s.amountMinor,
          rateMargin: s.rateMargin,
          totalPeriods: s.totalPeriods,
          completedPeriods: s.completedPeriods,
          nextRunDate: s.nextRunDate,
          tiers,
          adjustments,
          initialPrincipalMinor,
          baseRate,
          targetYear,
          month: m,
          paydayDay: 1,
        });
        if (res.interestMinor > 0n) {
          projectedMonths += 1;
          projectedMinor += res.interestMinor;
        }
      }
    }

    const loanTotal = actualMinor + projectedMinor;
    totalInterestMinor += loanTotal;
    loans.push({
      scheduleId: s.id,
      name: s.name,
      actualMonths,
      projectedMonths,
      actualMinor,
      projectedMinor,
      totalMinor: loanTotal,
    });
  }

  let unmatchedMinor = 0n;
  let unmatchedCount = 0;
  for (const tx of interestTxs) {
    if (!matchedTxIds.has(tx.id)) {
      unmatchedMinor += tx.amountMinor;
      unmatchedCount += 1;
    }
  }
  if (unmatchedMinor > 0n) {
    totalInterestMinor += unmatchedMinor;
    loans.push({
      scheduleId: null,
      name: "其他已記帳貸款利息",
      actualMonths: unmatchedCount,
      projectedMonths: 0,
      actualMinor: unmatchedMinor,
      projectedMinor: 0n,
      totalMinor: unmatchedMinor,
    });
  }

  return { totalMinor: totalInterestMinor, loans };
}

export async function estimateAnnualMortgageInterestMinor(
  db: Database,
  userId: string,
  targetYear: number,
): Promise<bigint> {
  const details = await estimateAnnualMortgageInterestDetails(db, userId, targetYear);
  return details.totalMinor;
}

/**
 * Loads the complete standalone Tax Estimation Workspace payload:
 * live compensation (salary lines, bonus, GSU), saved tax estimate & deductions,
 * per-loan mortgage interest breakdown, multi-year forecast, and tax rule versions.
 */
export function applyPriorEmployerToCompensation(
  comp: Awaited<ReturnType<typeof getAnnualTotalCompensation>>,
  prior: PriorEmployerYearConfig | null | undefined,
  year: number,
): Awaited<ReturnType<typeof getAnnualTotalCompensation>> {
  if (!prior || prior.year !== year) return comp;
  const curMonths = Math.max(0, Math.min(12, Number(prior.currentEmployerMonths) || 0));
  const priMonths = Math.max(0, Math.min(12, Number(prior.priorMonths) || 0));
  const scaleMinor = (m: bigint, factor: number) => BigInt(Math.round(Number(m) * factor));
  const toMinor = (twd: number) => BigInt(Math.round(Math.max(0, twd) * 100));
  const curFactor = curMonths / 12;

  const origTaxExempt = comp.annualTaxExemptPayrollMinor ?? comp.annualPensionSelfMinor;
  const priorGrossAnnual = toMinor(prior.priorMonthlyGrossTwd * priMonths);
  const priorTaxExemptAnnual = toMinor(prior.priorMonthlyTaxExemptTwd * priMonths);
  const priorHealthAnnual = toMinor(prior.priorMonthlyHealthInsTwd * priMonths);
  const priorLaborAnnual = toMinor(prior.priorMonthlyLaborInsTwd * priMonths);
  const priorWithheldAnnual = toMinor(prior.priorMonthlyWithheldTaxTwd * priMonths);
  const priorBonusMinor = toMinor(prior.priorBonusOrStockTwd);

  const annualPayrollGrossMinor = scaleMinor(comp.annualPayrollGrossMinor, curFactor) + priorGrossAnnual;
  const annualTaxExemptPayrollMinor = scaleMinor(origTaxExempt, curFactor) + priorTaxExemptAnnual;
  const annualPensionSelfMinor = scaleMinor(comp.annualPensionSelfMinor, curFactor) + priorTaxExemptAnnual;
  const annualHealthInsMinor =
    prior.annualHealthInsOverrideTwd != null && prior.annualHealthInsOverrideTwd >= 0
      ? toMinor(prior.annualHealthInsOverrideTwd)
      : scaleMinor(comp.annualHealthInsMinor, curFactor) + priorHealthAnnual;
  const annualLaborInsMinor = scaleMinor(comp.annualLaborInsMinor, curFactor) + priorLaborAnnual;
  const annualBonusMinor = comp.annualBonusMinor + priorBonusMinor;

  const origBonusWithholding = computeBonusWithholdingMinor(comp.annualBonusMinor);
  const origPayrollWithheld =
    comp.annualWithheldTaxMinor > origBonusWithholding
      ? comp.annualWithheldTaxMinor - origBonusWithholding
      : 0n;
  const annualWithheldTaxMinor =
    scaleMinor(origPayrollWithheld, curFactor) + origBonusWithholding + priorWithheldAnnual;

  const adjustedLines = [
    ...comp.payrollLinesBreakdown.map((l) => ({
      ...l,
      annualMinor: scaleMinor(l.annualMinor, curFactor),
    })),
    ...(priorGrossAnnual > 0n
      ? [
          {
            name: `${prior.label}（${Number(priMonths.toFixed(2))}個月）`,
            kind: "earning" as const,
            monthlyMinor: toMinor(prior.priorMonthlyGrossTwd),
            annualMinor: priorGrossAnnual,
            taxExempt: false,
          },
        ]
      : []),
    ...(priorTaxExemptAnnual > 0n
      ? [
          {
            name: `前公司免稅伙食津貼（${Number(priMonths.toFixed(2))}個月）`,
            kind: "deduction" as const,
            monthlyMinor: toMinor(prior.priorMonthlyTaxExemptTwd),
            annualMinor: priorTaxExemptAnnual,
            taxExempt: true,
          },
        ]
      : []),
  ];

  return {
    ...comp,
    annualPayrollGrossMinor,
    annualTaxExemptPayrollMinor,
    annualPensionSelfMinor,
    annualHealthInsMinor,
    annualLaborInsMinor,
    annualBonusMinor,
    annualWithheldTaxMinor,
    payrollLinesBreakdown: adjustedLines,
  };
}

export async function getTaxWorkspaceData(
  db: Database,
  userId: string,
  year: number,
) {
  const [comp, ruleVersions, mortgageDetails, multiYearForecast, scheduledExpensesData] = await Promise.all([
    getAnnualTotalCompensation(db, userId, year),
    listTaiwanTaxRuleVersions(db),
    estimateAnnualMortgageInterestDetails(db, userId, year),
    getMultiYearCompensationForecast(db, userId, Math.min(year, getTaipeiDateParts().year)),
    getTaxScheduledExpenseOptions(db, userId, year),
  ]);

  const taxEstimate = await getTaxEstimateData(
    db,
    userId,
    year,
    comp,
    ruleVersions,
    mortgageDetails.totalMinor,
    scheduledExpensesData,
  );
  const adjustedComp = applyPriorEmployerToCompensation(
    comp,
    taxEstimate.deductionConfig?.priorEmployer,
    year,
  );
  const prior = taxEstimate.deductionConfig?.priorEmployer;
  const baseTaxExemptMinor = comp.annualTaxExemptPayrollMinor ?? comp.annualPensionSelfMinor;
  const multiYearMortgageInterests = await Promise.all(
    multiYearForecast.map((row) =>
      row.year === year
        ? Promise.resolve(mortgageDetails.totalMinor)
        : estimateAnnualMortgageInterestMinor(db, userId, row.year),
    ),
  );
  const adjustedMultiYearForecast = multiYearForecast.map((row, idx) => {
    const rowMortgageInterestMinor = multiYearMortgageInterests[idx] ?? mortgageDetails.totalMinor;
    if (!prior || prior.year !== row.year) {
      return {
        ...row,
        annualTaxExemptPayrollMinor: baseTaxExemptMinor,
        annualHealthInsMinor: comp.annualHealthInsMinor,
        annualLaborInsMinor: comp.annualLaborInsMinor,
        annualMortgageInterestMinor: rowMortgageInterestMinor,
      };
    }
    const rowComp = {
      ...comp,
      annualPayrollGrossMinor: row.annualPayrollGrossMinor,
      annualBonusMinor: row.annualBonusMinor,
      annualWithheldTaxMinor: row.annualWithheldTaxMinor,
    };
    const rowAdj = applyPriorEmployerToCompensation(rowComp, prior, row.year);
    return {
      ...row,
      annualPayrollGrossMinor: rowAdj.annualPayrollGrossMinor,
      annualTaxExemptPayrollMinor: rowAdj.annualTaxExemptPayrollMinor ?? rowAdj.annualPensionSelfMinor,
      annualHealthInsMinor: rowAdj.annualHealthInsMinor,
      annualLaborInsMinor: rowAdj.annualLaborInsMinor,
      annualMortgageInterestMinor: rowMortgageInterestMinor,
      annualBonusMinor: rowAdj.annualBonusMinor,
      annualWithheldTaxMinor: rowAdj.annualWithheldTaxMinor,
    };
  });

  const findBudget = (kw: string) => {
    const found = scheduledExpensesData.items.find((b) => b.name.includes(kw));
    if (!found) return null;
    return {
      id: found.id,
      name: found.name,
      annualAmountMinor: found.twdAnnualMinor,
      targetMonths: found.targetMonths,
    };
  };
  const linkedTaxBudgets = {
    house: findBudget("房屋稅"),
    land: findBudget("地價稅"),
    license: findBudget("牌照稅"),
    fuel: findBudget("燃料費") ?? findBudget("汽燃費"),
  };

  return {
    year,
    currency: comp.currency || "TWD",
    taxEstimate,
    compensation: adjustedComp,
    taxRuleVersions: ruleVersions,
    mortgageBreakdown: mortgageDetails,
    multiYearForecast: adjustedMultiYearForecast,
    linkedTaxBudgets,
    scheduledExpenses: scheduledExpensesData.items,
    scheduledExpenseAmountById: scheduledExpensesData.amountById,
  };
}

export interface TaxScheduledExpenseOption {
  id: string;
  name: string;
  categoryName: string | null;
  currency: string;
  nativeAnnualMinor: bigint;
  twdAnnualMinor: bigint;
  targetMonths: string | null;
  isPersonalInsurance: boolean;
}

/**
 * Loads user's scheduled annual expenses (`annual_budgets`) for `targetYear` converted to TWD,
 * flagging personal commercial insurance items first for one-click linking on `/tax`.
 */
export async function getTaxScheduledExpenseOptions(
  db: Database,
  userId: string,
  targetYear: number,
): Promise<{
  items: TaxScheduledExpenseOption[];
  amountById: Record<string, bigint>;
  /** Maps any historical/cross-year annual_budgets.id to the active display year's canonical id (matched by name) */
  canonicalIdMap: Record<string, string>;
  sourceYear: number;
}> {
  const [allRows, rates] = await Promise.all([
    db
      .select({
        id: annualBudgets.id,
        year: annualBudgets.year,
        name: annualBudgets.name,
        currency: annualBudgets.currency,
        annualAmountMinor: annualBudgets.annualAmountMinor,
        targetMonths: annualBudgets.targetMonths,
        matchPattern: annualBudgets.matchPattern,
        note: annualBudgets.note,
        categoryName: categories.name,
      })
      .from(annualBudgets)
      .leftJoin(categories, eq(annualBudgets.categoryId, categories.id))
      .where(eq(annualBudgets.userId, userId))
      .orderBy(asc(annualBudgets.sortOrder), asc(annualBudgets.name)),
    latestFxRates(db),
  ]);

  if (allRows.length === 0) {
    return { items: [], amountById: {}, canonicalIdMap: {}, sourceYear: targetYear };
  }

  // Standing scheduled expenses apply across ALL years (excluding year-specific income tax entries).
  // Group by item name: prefer `targetYear` if explicitly overridden, else latest year <= targetYear, else latest year.
  const standingRows = allRows.filter(
    (r) => !r.name.includes("綜合所得稅") && !r.name.includes("綜所稅"),
  );
  const byNameGroups = new Map<string, typeof standingRows>();
  for (const r of standingRows) {
    const key = r.name.trim();
    const list = byNameGroups.get(key);
    if (list) list.push(r);
    else byNameGroups.set(key, [r]);
  }

  const displayRows: typeof standingRows = [];
  for (const group of byNameGroups.values()) {
    const exact = group.find((r) => r.year === targetYear);
    if (exact) {
      displayRows.push(exact);
    } else {
      const sorted = [...group].sort((a, b) => a.year - b.year);
      const prior = sorted.filter((r) => r.year <= targetYear);
      displayRows.push(prior.length > 0 ? prior[prior.length - 1]! : sorted[sorted.length - 1]!);
    }
  }

  const sourceYear = targetYear;
  const toTwd = (amt: bigint, curRaw: string | null) => {
    const cur = (curRaw || "TWD").toUpperCase();
    return cur === "TWD" ? amt : toBaseMinor(amt, cur, "TWD", rates);
  };

  const displayByName = new Map<string, { id: string; twdAnnualMinor: bigint }>();
  const amountById: Record<string, bigint> = {};
  const canonicalIdMap: Record<string, string> = {};

  const items: TaxScheduledExpenseOption[] = displayRows.map((r) => {
    const cur = (r.currency || "TWD").toUpperCase();
    const twdAnnualMinor = toTwd(r.annualAmountMinor, cur);
    amountById[r.id] = twdAnnualMinor;
    canonicalIdMap[r.id] = r.id;
    displayByName.set(r.name.trim(), { id: r.id, twdAnnualMinor });
    const text = `${r.name} ${r.categoryName ?? ""} ${r.matchPattern ?? ""} ${r.note ?? ""}`;
    const looksInsurance =
      text.includes("保") ||
      text.includes("壽險") ||
      text.includes("醫療險") ||
      text.includes("意外險") ||
      text.includes("防癌") ||
      text.includes("人壽") ||
      text.includes("保單");
    const excludedNonPersonal =
      text.includes("健保") ||
      text.includes("勞保") ||
      text.includes("車險") ||
      text.includes("汽車險") ||
      text.includes("強制險") ||
      text.includes("火險") ||
      text.includes("地震險") ||
      text.includes("產險") ||
      text.includes("旅平") ||
      text.includes("保養");
    return {
      id: r.id,
      name: r.name,
      categoryName: r.categoryName ?? null,
      currency: cur,
      nativeAnnualMinor: r.annualAmountMinor,
      twdAnnualMinor,
      targetMonths: r.targetMonths ?? null,
      isPersonalInsurance: looksInsurance && !excludedNonPersonal,
    };
  });

  // Also resolve cross-year IDs (e.g. saved on 2026, viewing 2027/2029) cleanly by name or fallback amount
  for (const r of allRows) {
    if (amountById[r.id] !== undefined) continue;
    const matchInDisplay = displayByName.get(r.name.trim());
    if (matchInDisplay) {
      amountById[r.id] = matchInDisplay.twdAnnualMinor;
      canonicalIdMap[r.id] = matchInDisplay.id;
    } else {
      amountById[r.id] = toTwd(r.annualAmountMinor, r.currency);
      canonicalIdMap[r.id] = r.id;
    }
  }

  // Sort personal insurance schedules to the top so they are effortless to pick
  items.sort((a, b) => Number(b.isPersonalInsurance) - Number(a.isPersonalInsurance));

  return { items, amountById, canonicalIdMap, sourceYear };
}

/**
 * Pure helper to retrieve or synthesize tax estimation data for a given year.
 * Automatically resolves the tax rule version effective for `year` from `taiwan_tax_rule_versions`.
 */
export async function getTaxEstimateData(
  db: Database,
  userId: string,
  year: number,
  precomputedComp?: Awaited<ReturnType<typeof getAnnualTotalCompensation>>,
  preloadedRuleVersions?: TaiwanTaxRuleSet[],
  preloadedMortgageInterestMinor?: bigint,
  preloadedScheduled?: Awaited<ReturnType<typeof getTaxScheduledExpenseOptions>>,
) {
  const [[existing], [latestProfile], comp, ruleVersions, liveMortgageInterestMinor, scheduled] = await Promise.all([
    db
      .select()
      .from(taxEstimates)
      .where(and(eq(taxEstimates.userId, userId), eq(taxEstimates.year, year)))
      .limit(1),
    db
      .select()
      .from(taxEstimates)
      .where(eq(taxEstimates.userId, userId))
      .orderBy(desc(taxEstimates.updatedAt), desc(taxEstimates.year))
      .limit(1),
    precomputedComp
      ? Promise.resolve(precomputedComp)
      : getAnnualTotalCompensation(db, userId, year),
    preloadedRuleVersions
      ? Promise.resolve(preloadedRuleVersions)
      : listTaiwanTaxRuleVersions(db),
    preloadedMortgageInterestMinor !== undefined
      ? Promise.resolve(preloadedMortgageInterestMinor)
      : estimateAnnualMortgageInterestMinor(db, userId, year),
    preloadedScheduled !== undefined
      ? Promise.resolve(preloadedScheduled)
      : getTaxScheduledExpenseOptions(db, userId, year),
  ]);

  const pref = existing ?? latestProfile;
  const dependentsCount = pref?.dependentsCount ?? 4;
  const elderlyDependentsCount = pref?.elderlyDependentsCount ?? 0;
  const marriedFilingJointly = pref?.marriedFilingJointly ?? true;
  const spouseSalaryMinor = pref?.spouseSalaryMinor ?? 0n;
  const spouseHasSalary = spouseSalaryMinor > 0n || (pref?.spouseHasSalary ?? false);
  const youngChildrenCount = pref?.youngChildrenCount ?? 1;
  const installmentCount = pref?.installmentCount ?? 1;
  // Single payment defaults to May (5); credit card installments start from June billing statement (6)
  const installmentStartMonth =
    installmentCount <= 1
      ? 5
      : pref?.installmentStartMonth && pref.installmentStartMonth >= 6
        ? pref.installmentStartMonth
        : 6;

  const rawDeductionConfig = normalizeDeductionConfig(
    pref?.deductionConfig,
    dependentsCount,
    marriedFilingJointly,
    youngChildrenCount,
  );
  // Remap cross-year linkedBudgetIds to the target/fallback display year's canonical budget IDs
  const deductionConfig = {
    ...rawDeductionConfig,
    insuranceMembers: rawDeductionConfig.insuranceMembers.map((m) => ({
      ...m,
      linkedBudgetIds: Array.from(
        new Set((m.linkedBudgetIds ?? []).map((id) => scheduled.canonicalIdMap[id] ?? id)),
      ),
    })),
  };

  const effectiveComp = applyPriorEmployerToCompensation(
    comp,
    deductionConfig.priorEmployer,
    year,
  );

  const autoSyncIncome = true;
  const annualTaxExemptMinor =
    effectiveComp.annualTaxExemptPayrollMinor ?? effectiveComp.annualPensionSelfMinor;
  const taxablePayrollGrossMinor =
    effectiveComp.annualPayrollGrossMinor > annualTaxExemptMinor
      ? effectiveComp.annualPayrollGrossMinor - annualTaxExemptMinor
      : effectiveComp.annualPayrollGrossMinor;
  const grossIncomeMinor = taxablePayrollGrossMinor;
  const bonusIncomeMinor = effectiveComp.annualBonusMinor;
  // Use actual vest FMV for released GSU lots + live market price for pending lots
  const stockGsuIncomeMinor = effectiveComp.annualRsuTaxableMinor;
  const otherIncomeMinor = existing?.otherIncomeMinor ?? 0n;
  const withheldTaxMinor = effectiveComp.annualWithheldTaxMinor;
  const liveHealthInsMinor = effectiveComp.annualHealthInsMinor ?? 0n;
  const liveLaborInsMinor = effectiveComp.annualLaborInsMinor ?? 0n;

  const calc = calculateTaiwanTax({
    incomeYear: year,
    ruleVersions,
    grossIncomeMinor,
    bonusIncomeMinor,
    stockGsuIncomeMinor,
    otherIncomeMinor,
    dependentsCount,
    elderlyDependentsCount,
    marriedFilingJointly,
    spouseHasSalary,
    spouseSalaryMinor,
    youngChildrenCount,
    withheldTaxMinor,
    installmentCount,
    installmentStartMonth,
    deductionConfig,
    liveMortgageInterestMinor,
    liveHealthInsMinor,
    liveLaborInsMinor,
    linkedBudgetAmountById: scheduled.amountById,
  });

  return {
    id: existing?.id ?? null,
    userId,
    year,
    grossIncomeMinor,
    bonusIncomeMinor,
    stockGsuIncomeMinor,
    otherIncomeMinor,
    dependentsCount: calc.resolvedHousehold.totalMembers,
    elderlyDependentsCount: calc.resolvedHousehold.elderlyCount,
    marriedFilingJointly,
    spouseHasSalary,
    spouseSalaryMinor,
    youngChildrenCount: calc.resolvedHousehold.youngChildrenCount,
    autoSyncIncome,
    withheldTaxMinor,
    installmentCount,
    installmentStartMonth,
    deductionConfig,
    liveMortgageInterestMinor,
    liveHealthInsMinor,
    liveLaborInsMinor,
    linkedBudgetAmountById: scheduled.amountById,
    accountId: pref?.accountId ?? null,
    updatedAt: existing?.updatedAt ?? new Date(),
    ...calc,
  };
}

