/**
 * Taiwan Individual Income Tax (綜合所得稅) calculation module.
 * Supports official Ministry of Finance (財政部) CPI-adjusted rules by income year:
 * - 2025 (民國 114 年度所得，2026 年 5 月申報)
 * - 2026+ (民國 115 年度所得，2027 年 5 月申報)
 */

export interface TaiwanTaxBracket {
  /** Upper bound in TWD (null = infinity / top bracket) */
  maxNetTwd: number | null;
  ratePercent: number;
  progressiveDiffTwd: number;
}

export interface TaiwanTaxRuleSet {
  /** Effective start income year (e.g. 2024, 2025, 2026, 2027...) */
  effectiveFromYear?: number;
  incomeYear: number;
  rocYear: number;
  filingYear: number;
  generalExemptionTwd: number;
  seniorExemptionTwd: number; // 年滿 70 歲本人/配偶/直系尊親屬 (+50%)
  standardDeductionSingleTwd: number;
  standardDeductionMarriedTwd: number;
  salaryDeductionCapTwd: number;
  childDeductionFirstTwd: number; // 6 歲以下第 1 名子女 (不排富)
  childDeductionAdditionalTwd: number; // 6 歲以下第 2 名及以上每名子女
  basicLivingExpensePerPersonTwd: number; // 納稅者權利保護法每人基本生活費
  brackets: TaiwanTaxBracket[];
  sourceLabel: string;
  sourceUrl: string;
}

/** 民國 113 年度所得（2025 年 5 月申報）財政部公告標準 */
export const TAIWAN_TAX_RULES_2024: TaiwanTaxRuleSet = {
  effectiveFromYear: 2024,
  incomeYear: 2024,
  rocYear: 113,
  filingYear: 2025,
  generalExemptionTwd: 97_000,
  seniorExemptionTwd: 145_500,
  standardDeductionSingleTwd: 131_000,
  standardDeductionMarriedTwd: 262_000,
  salaryDeductionCapTwd: 218_000,
  childDeductionFirstTwd: 150_000,
  childDeductionAdditionalTwd: 225_000,
  basicLivingExpensePerPersonTwd: 210_000,
  brackets: [
    { maxNetTwd: 590_000, ratePercent: 5, progressiveDiffTwd: 0 },
    { maxNetTwd: 1_330_000, ratePercent: 12, progressiveDiffTwd: 41_300 },
    { maxNetTwd: 2_660_000, ratePercent: 20, progressiveDiffTwd: 147_700 },
    { maxNetTwd: 4_980_000, ratePercent: 30, progressiveDiffTwd: 413_700 },
    { maxNetTwd: null, ratePercent: 40, progressiveDiffTwd: 911_700 },
  ],
  sourceLabel: "財政部 113 年度公告標準（2025年5月申報）",
  sourceUrl: "https://www.etax.nat.gov.tw",
};

/** 民國 114 年度所得（2026 年 5 月申報）財政部公告標準 */
export const TAIWAN_TAX_RULES_2025: TaiwanTaxRuleSet = {
  effectiveFromYear: 2025,
  incomeYear: 2025,
  rocYear: 114,
  filingYear: 2026,
  generalExemptionTwd: 97_000,
  seniorExemptionTwd: 145_500,
  standardDeductionSingleTwd: 131_000,
  standardDeductionMarriedTwd: 262_000,
  salaryDeductionCapTwd: 218_000,
  childDeductionFirstTwd: 150_000,
  childDeductionAdditionalTwd: 225_000,
  basicLivingExpensePerPersonTwd: 213_000,
  brackets: [
    { maxNetTwd: 590_000, ratePercent: 5, progressiveDiffTwd: 0 },
    { maxNetTwd: 1_330_000, ratePercent: 12, progressiveDiffTwd: 41_300 },
    { maxNetTwd: 2_660_000, ratePercent: 20, progressiveDiffTwd: 147_700 },
    { maxNetTwd: 4_980_000, ratePercent: 30, progressiveDiffTwd: 413_700 },
    { maxNetTwd: null, ratePercent: 40, progressiveDiffTwd: 911_700 },
  ],
  sourceLabel: "財政部 114 年度公告標準（2026年5月申報）",
  sourceUrl: "https://www.etax.nat.gov.tw",
};

/** 民國 115 年度所得（2027 年 5 月申報）財政部 CPI 連動公告標準 */
export const TAIWAN_TAX_RULES_2026: TaiwanTaxRuleSet = {
  effectiveFromYear: 2026,
  incomeYear: 2026,
  rocYear: 115,
  filingYear: 2027,
  generalExemptionTwd: 101_000,
  seniorExemptionTwd: 151_500,
  standardDeductionSingleTwd: 136_000,
  standardDeductionMarriedTwd: 272_000,
  salaryDeductionCapTwd: 227_000,
  childDeductionFirstTwd: 150_000,
  childDeductionAdditionalTwd: 225_000,
  basicLivingExpensePerPersonTwd: 220_000,
  brackets: [
    { maxNetTwd: 610_000, ratePercent: 5, progressiveDiffTwd: 0 },
    { maxNetTwd: 1_380_000, ratePercent: 12, progressiveDiffTwd: 42_700 },
    { maxNetTwd: 2_770_000, ratePercent: 20, progressiveDiffTwd: 153_100 },
    { maxNetTwd: 5_190_000, ratePercent: 30, progressiveDiffTwd: 430_100 },
    { maxNetTwd: null, ratePercent: 40, progressiveDiffTwd: 949_100 },
  ],
  sourceLabel: "財政部 115 年度公告標準（2027年5月申報）",
  sourceUrl: "https://www.etax.nat.gov.tw",
};

export const DEFAULT_TAIWAN_TAX_RULE_VERSIONS: TaiwanTaxRuleSet[] = [
  TAIWAN_TAX_RULES_2024,
  TAIWAN_TAX_RULES_2025,
  TAIWAN_TAX_RULES_2026,
];

/**
 * Pure time-point resolver: given a list of versioned tax rules sorted by `effectiveFromYear`,
 * returns the exact rule set effective for `incomeYear` (greatest `effectiveFromYear <= incomeYear`,
 * or the earliest version if `incomeYear` precedes all known versions).
 */
export function resolveTaxRulesForYear(
  incomeYear: number,
  versions?: TaiwanTaxRuleSet[] | null,
): TaiwanTaxRuleSet {
  const pool =
    versions && versions.length > 0 ? versions : DEFAULT_TAIWAN_TAX_RULE_VERSIONS;
  const sorted = [...pool].sort(
    (a, b) => (a.effectiveFromYear ?? a.incomeYear) - (b.effectiveFromYear ?? b.incomeYear),
  );

  let chosen = sorted[0]!;
  for (const v of sorted) {
    const effYear = v.effectiveFromYear ?? v.incomeYear;
    if (effYear <= incomeYear) {
      chosen = v;
    } else {
      break;
    }
  }

  const effYear = chosen.effectiveFromYear ?? chosen.incomeYear;
  if (effYear === incomeYear) {
    return {
      ...chosen,
      effectiveFromYear: effYear,
      incomeYear,
      rocYear: incomeYear - 1911,
      filingYear: incomeYear + 1,
    };
  }

  return {
    ...chosen,
    effectiveFromYear: effYear,
    incomeYear,
    rocYear: incomeYear - 1911,
    filingYear: incomeYear + 1,
    sourceLabel:
      incomeYear > effYear
        ? `沿用 ${effYear}（${effYear - 1911}）年起生效稅制`
        : chosen.sourceLabel,
  };
}

export function getTaiwanTaxRules(
  incomeYear: number = 2026,
  versions?: TaiwanTaxRuleSet[] | null,
): TaiwanTaxRuleSet {
  return resolveTaxRulesForYear(incomeYear, versions);
}

/**
 * Checks official MOF (財政部賦稅署 / 財政部稅務入口網) pages for any newly published
 * exemption/standard deduction updates for `incomeYear`.
 * Because Taiwan MOF currently publishes CPI adjustments as news bulletins rather than a
 * structured JSON API, this validates connectivity and parses official announcements if found,
 * falling back cleanly to our verified built-in MOF schedule.
 */
export async function checkLatestMofTaxRules(incomeYear: number = 2026): Promise<{
  rules: TaiwanTaxRuleSet;
  checkedAt: string;
  liveDetected: boolean;
  note: string;
}> {
  const baseRules = getTaiwanTaxRules(incomeYear);
  const rocYear = incomeYear - 1911;
  const checkedAt = new Date().toISOString();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      "https://www.dot.gov.tw/multiplehtml/ch_470",
      {
        headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);

    if (res.ok) {
      const html = await res.text();
      // Check if MOF bulletin mentions this ROC year's exemption figure
      const pattern = new RegExp(`${rocYear}年度[^。]{0,120}免稅額[^0-9]{0,20}([\\d,]+)`, "u");
      const m = html.match(pattern);
      if (m?.[1]) {
        const parsedExemption = Number(m[1].replace(/,/g, ""));
        if (Number.isFinite(parsedExemption) && parsedExemption >= 80_000 && parsedExemption <= 200_000) {
          return {
            rules: {
              ...baseRules,
              generalExemptionTwd: parsedExemption,
              seniorExemptionTwd: Math.round(parsedExemption * 1.5),
              sourceLabel: `財政部賦稅署即時抓取（${rocYear}年度）`,
            },
            checkedAt,
            liveDetected: true,
            note: `已自財政部賦稅署核對 ${rocYear} 年度免稅額為 $${parsedExemption.toLocaleString()}。`,
          };
        }
      }
      return {
        rules: baseRules,
        checkedAt,
        liveDetected: false,
        note: `已連線財政部賦稅署檢核（政府未提供結構化稅率 JSON API），目前套用最新版「${baseRules.sourceLabel}」。`,
      };
    }
  } catch {
    // Graceful fallback if offline or MOF blocks request
  }

  return {
    rules: baseRules,
    checkedAt,
    liveDetected: false,
    note: `採用內建最新版「${baseRules.sourceLabel}」（財政部目前未提供結構化稅率 API）。`,
  };
}

export type TaxDeductionMode = "auto" | "itemized" | "standard";

export type TaxMemberRelation = "self" | "spouse" | "child" | "parent" | "other";

export const TAX_MEMBER_RELATION_LABELS: Record<TaxMemberRelation, string> = {
  self: "本人",
  spouse: "配偶",
  child: "子女",
  parent: "父母／長輩",
  other: "其他親屬",
};

export interface TaxInsuranceMember {
  id: string;
  label: string;
  /** Member relationship for age-based tax rules (<=6 child deduction, 70+ senior exemption) */
  relation?: TaxMemberRelation;
  /** Western calendar birth date (YYYY-MM-DD); when set, birthYear is derived from it */
  birthDate?: string | null;
  /** Western calendar birth year (e.g. 2022 = 民國 111 年次); null/undefined = unset */
  birthYear?: number | null;
  /** Manual / additional annual commercial personal insurance premium (TWD), capped at $24,000/person */
  commercialTwd: number;
  /** Optional linked annual_budgets IDs whose TWD annual amounts are live-summed for this member */
  linkedBudgetIds?: string[];
}

export interface TaxHouseholdMemberStatus {
  id: string;
  label: string;
  relation: TaxMemberRelation;
  birthYear: number | null;
  /** Age in `incomeYear` (`incomeYear - birthYear`), or null if birthYear unset */
  age: number | null;
  /** False when birthYear > incomeYear (planned future child not yet born in this income year) */
  isBorn: boolean;
  /** Eligible for 幼兒學前特別扣除額 (child aged 0..6 in incomeYear) */
  isYoungChild: boolean;
  /** Eligible for 115(2026)+ 未成年子女 1.5x 免稅額 (child aged 0..17 in incomeYear) */
  isMinorChild: boolean;
  /** Eligible for 年滿 70 歲 +50% 免稅額 (self/spouse/parent aged 70+ in incomeYear) */
  isSenior70: boolean;
  /** Aged 65+ in incomeYear (reference milestone for senior/LTC clauses) */
  isAge65Plus: boolean;
  /** Parent/grandparent aged 60+ in incomeYear (direct dependent eligibility threshold) */
  isParent60Plus: boolean;
}

export interface ResolvedHouseholdForYear {
  /** True when at least one active member has birthYear configured */
  hasBirthYears: boolean;
  /** True when totalMembers is auto-derived from the member roster */
  membersAutoDerived: boolean;
  /** True when elderlyCount (70+) is auto-derived from member birthYears */
  elderlyAutoDerived: boolean;
  /** True when youngChildrenCount (<=6) is auto-derived from member birthYears */
  youngChildrenAutoDerived: boolean;
  totalMembers: number;
  elderlyCount: number;
  /** Count of dependent children aged < 18 in `incomeYear` (qualifies for 1.5x exemption from 2026+) */
  minorChildrenCount: number;
  /** Effective count of minor children receiving the +50% exemption (0 before 2026) */
  minorChildrenExemptionCount: number;
  youngChildrenCount: number;
  age65PlusCount: number;
  members: TaxHouseholdMemberStatus[];
}

export function inferMemberRelation(
  m: Pick<TaxInsuranceMember, "id" | "label" | "relation">,
): TaxMemberRelation {
  if (
    m.relation === "self" ||
    m.relation === "spouse" ||
    m.relation === "child" ||
    m.relation === "parent" ||
    m.relation === "other"
  ) {
    return m.relation;
  }
  const id = (m.id || "").toLowerCase();
  const label = (m.label || "").trim();
  if (id === "self" || label.includes("本人")) return "self";
  if (
    id === "spouse" ||
    label.includes("配偶") ||
    label.includes("太太") ||
    label.includes("先生") ||
    label.includes("老婆") ||
    label.includes("老公") ||
    label.includes("妻") ||
    label.includes("夫")
  ) {
    return "spouse";
  }
  if (
    id.startsWith("child") ||
    label.includes("子女") ||
    label.includes("幼兒") ||
    label.includes("小孩") ||
    label.includes("兒") ||
    label.includes("女") ||
    label.includes("寶")
  ) {
    return "child";
  }
  if (
    id.startsWith("dep") ||
    label.includes("父母") ||
    label.includes("直系") ||
    label.includes("長輩") ||
    label.includes("爸") ||
    label.includes("媽") ||
    label.includes("父") ||
    label.includes("母") ||
    label.includes("祖")
  ) {
    return "parent";
  }
  return "other";
}

export function normalizeBirthDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  const dy = Number(m[3]);
  if (yr < 1900 || yr > 2100 || mo < 1 || mo > 12 || dy < 1 || dy > 31) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function normalizeBirthYear(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "string") {
    const bd = normalizeBirthDate(raw);
    if (bd) return Number(bd.slice(0, 4));
  }
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return null;
  // Support ROC year shorthand (e.g. 1..200 -> +1911) as well as Western calendar year (1900..2100)
  const western = n >= 1 && n <= 200 ? n + 1911 : n;
  if (western < 1900 || western > 2100) return null;
  return western;
}

export function resolveHouseholdForYear(params: {
  incomeYear: number;
  marriedFilingJointly: boolean;
  fallbackDependentsCount: number;
  fallbackElderlyCount: number;
  fallbackYoungChildrenCount: number;
  members?: TaxInsuranceMember[] | null;
}): ResolvedHouseholdForYear {
  const {
    incomeYear,
    marriedFilingJointly,
    fallbackDependentsCount,
    fallbackElderlyCount,
    fallbackYoungChildrenCount,
    members,
  } = params;
  const minMembers = marriedFilingJointly ? 2 : 1;

  const activeRaw = (members ?? []).filter((m) => {
    const rel = inferMemberRelation(m);
    if (!marriedFilingJointly && rel === "spouse") return false;
    return true;
  });

  const statuses: TaxHouseholdMemberStatus[] = activeRaw.map((m) => {
    const relation = inferMemberRelation(m);
    const birthDate = normalizeBirthDate(m.birthDate);
    const birthYear = birthDate ? Number(birthDate.slice(0, 4)) : normalizeBirthYear(m.birthYear);
    const age = birthYear !== null ? incomeYear - birthYear : null;
    const isBorn = birthYear === null || birthYear <= incomeYear;
    const isYoungChild = isBorn && relation === "child" && age !== null && age >= 0 && age <= 6;
    const isMinorChild = isBorn && relation === "child" && age !== null && age >= 0 && age < 18;
    const isSenior70 =
      isBorn &&
      (relation === "self" || relation === "spouse" || relation === "parent") &&
      age !== null &&
      age >= 70;
    const isAge65Plus = isBorn && age !== null && age >= 65;
    const isParent60Plus = isBorn && relation === "parent" && age !== null && age >= 60;
    return {
      id: m.id,
      label: m.label,
      relation,
      birthYear,
      age,
      isBorn,
      isYoungChild,
      isMinorChild,
      isSenior70,
      isAge65Plus,
      isParent60Plus,
    };
  });

  const hasBirthYears = statuses.some((m) => m.birthYear !== null);
  const hasChildWithBirthYear = statuses.some((m) => m.relation === "child" && m.birthYear !== null);
  const hasParent = statuses.some((m) => m.relation === "parent");
  const hasParentWithBirthYear = statuses.some((m) => m.relation === "parent" && m.birthYear !== null);
  const hasSelfOrSpouseWithBirthYear = statuses.some(
    (m) => (m.relation === "self" || m.relation === "spouse") && m.birthYear !== null,
  );

  const membersAutoDerived = hasBirthYears && statuses.length > 0;
  const totalMembers = membersAutoDerived
    ? Math.max(minMembers, statuses.filter((m) => m.isBorn).length)
    : Math.max(minMembers, Math.floor(fallbackDependentsCount || 1));

  const youngChildrenAutoDerived = hasChildWithBirthYear;
  const youngChildrenCount = youngChildrenAutoDerived
    ? statuses.filter((m) => m.isYoungChild).length
    : Math.max(0, Math.floor(fallbackYoungChildrenCount || 0));

  const elderlyAutoDerived = hasParent ? hasParentWithBirthYear : hasSelfOrSpouseWithBirthYear;
  const elderlyCount = elderlyAutoDerived
    ? Math.min(totalMembers, statuses.filter((m) => m.isSenior70).length)
    : Math.min(totalMembers, Math.max(0, Math.floor(fallbackElderlyCount || 0)));

  // Minor children (<18): auto-derived when any child has a birthYear; otherwise fallback to youngChildrenCount (all <=6 are <18)
  const rawMinorChildrenCount = hasChildWithBirthYear
    ? statuses.filter((m) => m.isMinorChild).length
    : youngChildrenCount;
  const minorChildrenCount = Math.min(Math.max(0, totalMembers - elderlyCount), rawMinorChildrenCount);
  // 115年度（2026年）起，受扶養未滿 18 歲未成年子女免稅額加碼 50%（不排富）
  const minorChildrenExemptionCount = incomeYear >= 2026 ? minorChildrenCount : 0;

  const age65PlusCount = statuses.filter((m) => m.isAge65Plus).length;

  return {
    hasBirthYears,
    membersAutoDerived,
    elderlyAutoDerived,
    youngChildrenAutoDerived,
    totalMembers,
    elderlyCount,
    minorChildrenCount,
    minorChildrenExemptionCount,
    youngChildrenCount,
    age65PlusCount,
    members: statuses,
  };
}

export interface PriorEmployerYearConfig {
  /** Income year this mid-year job-change adjustment applies to (never leaks to other years) */
  year: number;
  /** Display label, e.g. "SMCI（1–6月）＋ 7月空窗 ＋ 現職（8–12月）" */
  label: string;
  /** Months of current employer payroll counted in `year` (e.g. 5 for Aug–Dec) */
  currentEmployerMonths: number;
  /** Months of prior employer payroll counted in `year` (e.g. 6 for Jan–Jun) */
  priorMonths: number;
  /** Prior employer monthly gross salary (TWD) */
  priorMonthlyGrossTwd: number;
  /** Prior employer monthly labor insurance (TWD) */
  priorMonthlyLaborInsTwd: number;
  /** Prior employer monthly NHI premium (TWD) */
  priorMonthlyHealthInsTwd: number;
  /** Prior employer monthly tax-exempt pension self-contribution (TWD) */
  priorMonthlyTaxExemptTwd: number;
  /** Prior employer monthly withheld income tax (TWD) */
  priorMonthlyWithheldTaxTwd: number;
  /** Prior employer stock / bonus taxable income added to `year` bonus (TWD) */
  priorBonusOrStockTwd: number;
  /** Optional exact total annual NHI override for `year` (TWD, e.g. when dependents joined mid-year) */
  annualHealthInsOverrideTwd?: number | null;
}

export interface TaiwanTaxDeductionConfig {
  mode: TaxDeductionMode;
  autoSyncMortgageInterest: boolean;
  /** Manual annual self-use mortgage interest (TWD) when autoSyncMortgageInterest is false */
  mortgageInterestTwd: number;
  /** Auto-pull 健保費 & 勞保費 × 12 from active payroll template */
  autoSyncPayrollSocialInsurance: boolean;
  /** Extra / manual annual NHI premium (TWD, e.g. spouse/parents/2nd-gen NHI) */
  nhiExtraTwd: number;
  /** Extra / manual annual Labor/National Pension/Gov social insurance (TWD) */
  laborInsExtraTwd: number;
  /** Per-member commercial life/health/accident insurance (TWD; each capped at $24,000/yr) */
  insuranceMembers: TaxInsuranceMember[];
  /** Annual medical & childbirth expenses after insurance reimbursement (TWD, unlimited) */
  medicalTwd: number;
  /** General charity/NGO donations (TWD, capped at 20% of total income) */
  donationGeneralTwd: number;
  /** Government / defense / designated unlimited donations (TWD, unlimited) */
  donationUnlimitedTwd: number;
  /** Uninsured disaster losses approved by tax bureau (TWD, unlimited) */
  disasterLossTwd: number;
  /** Savings & investment interest deduction (TWD, capped at $270,000; offsets mortgage interest) */
  savingsInterestTwd: number;
  /** Advanced special deductions */
  disabilityCount: number;
  longTermCareCount: number;
  educationTuitionCount: number;
  /** Property (房屋稅 / 地價稅) & Vehicle (牌照稅 / 燃料費) configuration */
  otherTaxes?: TaiwanOtherTaxesConfig;
  /** Optional mid-year job change adjustment for a specific income year */
  priorEmployer?: PriorEmployerYearConfig | null;
}

export type HouseTaxUsage = "single_self" | "self" | "non_self" | "commercial" | "other";
export type LandTaxUsage = "self" | "general" | "industrial" | "public";
export type VehicleTaxCategory = "car_gas" | "car_diesel" | "car_ev" | "moto_gas" | "moto_ev";

export interface PropertyTaxItem {
  id: string;
  name: string;
  houseMode: "formula" | "direct";
  houseAssessedValueTwd: number;
  houseUsage: HouseTaxUsage;
  houseRatePct: number;
  houseDirectTwd: number;
  landMode: "formula" | "direct";
  landUnitDeclaredTwd: number;
  landAreaSqm: number;
  landTaxableTotalTwd: number;
  landUsage: LandTaxUsage;
  landRatePct: number;
  landDirectTwd: number;
}

export interface VehicleTaxItem {
  id: string;
  name: string;
  category: VehicleTaxCategory;
  ccTierId: string;
  licenseTaxOverrideTwd: number | null;
  fuelFeeOverrideTwd: number | null;
}

export interface TaiwanOtherTaxesConfig {
  properties: PropertyTaxItem[];
  vehicles: VehicleTaxItem[];
}

export const HOUSE_TAX_RATE_PRESETS: Record<HouseTaxUsage, { label: string; ratePct: number; note: string }> = {
  single_self: { label: "全國單一自住（房屋稅 2.0）", ratePct: 1.0, note: "全國僅 1 戶自住且現值在門檻內" },
  self: { label: "自住住家用（3 戶以內）", ratePct: 1.2, note: "本人、配偶及未成年子女全國 3 戶內" },
  non_self: { label: "非自住住家用（囤房 2.0）", ratePct: 2.6, note: "依縣市與戶數累進 2.0%～4.8%" },
  commercial: { label: "營業用", ratePct: 3.0, note: "商業／店面／公司登記使用" },
  other: { label: "非住家非營業用", ratePct: 2.0, note: "私人醫院、診所、自由職業事務所等" },
};

export const LAND_TAX_RATE_PRESETS: Record<LandTaxUsage, { label: string; ratePct: number; note: string }> = {
  self: { label: "自用住宅用地（千分之 2）", ratePct: 0.2, note: "都市 300㎡／非都市 700㎡ 內享優惠" },
  general: { label: "一般用地（千分之 10 起累進）", ratePct: 1.0, note: "基本 1.0%，超累進起點最高 5.5%" },
  industrial: { label: "工業／特定事業用地（千分之 10）", ratePct: 1.0, note: "不累進單一稅率 1.0%" },
  public: { label: "公共設施保留地（千分之 6）", ratePct: 0.6, note: "統稅率 0.6%" },
};

export interface VehicleTaxTier {
  id: string;
  label: string;
  licenseTaxTwd: number;
  fuelFeeGasTwd: number;
  fuelFeeDieselTwd: number;
}

export const CAR_TAX_TIERS: VehicleTaxTier[] = [
  { id: "car_500", label: "500 c.c. 以下", licenseTaxTwd: 1_620, fuelFeeGasTwd: 900, fuelFeeDieselTwd: 540 },
  { id: "car_600", label: "501 ～ 600 c.c.", licenseTaxTwd: 2_160, fuelFeeGasTwd: 1_080, fuelFeeDieselTwd: 648 },
  { id: "car_1200", label: "601 ～ 1,200 c.c.", licenseTaxTwd: 4_320, fuelFeeGasTwd: 1_800, fuelFeeDieselTwd: 1_080 },
  { id: "car_1800", label: "1,201 ～ 1,800 c.c.", licenseTaxTwd: 7_120, fuelFeeGasTwd: 4_800, fuelFeeDieselTwd: 2_880 },
  { id: "car_2400", label: "1,801 ～ 2,400 c.c.", licenseTaxTwd: 11_230, fuelFeeGasTwd: 6_180, fuelFeeDieselTwd: 3_708 },
  { id: "car_3000", label: "2,401 ～ 3,000 c.c.", licenseTaxTwd: 15_210, fuelFeeGasTwd: 7_200, fuelFeeDieselTwd: 4_320 },
  { id: "car_3600", label: "3,001 ～ 3,600 c.c.", licenseTaxTwd: 28_220, fuelFeeGasTwd: 8_640, fuelFeeDieselTwd: 5_184 },
  { id: "car_4200", label: "3,601 ～ 4,200 c.c.", licenseTaxTwd: 28_220, fuelFeeGasTwd: 9_810, fuelFeeDieselTwd: 5_886 },
  { id: "car_4800", label: "4,201 ～ 4,800 c.c.", licenseTaxTwd: 46_170, fuelFeeGasTwd: 11_220, fuelFeeDieselTwd: 6_732 },
  { id: "car_5400", label: "4,801 ～ 5,400 c.c.", licenseTaxTwd: 46_170, fuelFeeGasTwd: 12_180, fuelFeeDieselTwd: 7_308 },
  { id: "car_6000", label: "5,401 ～ 6,000 c.c.", licenseTaxTwd: 69_690, fuelFeeGasTwd: 13_080, fuelFeeDieselTwd: 7_848 },
];

export const EV_CAR_HP_TIERS: { id: string; label: string; postExemptionLicenseTaxTwd: number }[] = [
  { id: "ev_38", label: "38 馬力以下（約 ≤28 kW）", postExemptionLicenseTaxTwd: 1_620 },
  { id: "ev_56", label: "38.1 ～ 56 馬力", postExemptionLicenseTaxTwd: 2_160 },
  { id: "ev_83", label: "56.1 ～ 83 馬力", postExemptionLicenseTaxTwd: 4_320 },
  { id: "ev_182", label: "83.1 ～ 182 馬力", postExemptionLicenseTaxTwd: 7_120 },
  { id: "ev_262", label: "182.1 ～ 262 馬力", postExemptionLicenseTaxTwd: 11_230 },
  { id: "ev_322", label: "262.1 ～ 322 馬力", postExemptionLicenseTaxTwd: 15_210 },
  { id: "ev_414", label: "322.1 ～ 414 馬力", postExemptionLicenseTaxTwd: 28_220 },
  { id: "ev_469", label: "414.1 ～ 469 馬力", postExemptionLicenseTaxTwd: 46_170 },
  { id: "ev_509", label: "469.1 ～ 509 馬力", postExemptionLicenseTaxTwd: 69_690 },
  { id: "ev_510", label: "509.1 馬力以上", postExemptionLicenseTaxTwd: 117_000 },
];

export const MOTO_TAX_TIERS: { id: string; label: string; licenseTaxTwd: number; fuelFeeTwd: number }[] = [
  { id: "moto_50", label: "50 c.c. 以下（輕型）", licenseTaxTwd: 0, fuelFeeTwd: 300 },
  { id: "moto_125", label: "51 ～ 125 c.c.（普通重型）", licenseTaxTwd: 0, fuelFeeTwd: 450 },
  { id: "moto_150", label: "126 ～ 150 c.c.（白牌）", licenseTaxTwd: 0, fuelFeeTwd: 600 },
  { id: "moto_250", label: "151 ～ 250 c.c.（黃牌）", licenseTaxTwd: 800, fuelFeeTwd: 600 },
  { id: "moto_500", label: "251 ～ 500 c.c.（紅牌）", licenseTaxTwd: 1_620, fuelFeeTwd: 900 },
  { id: "moto_600", label: "501 ～ 600 c.c.（紅牌）", licenseTaxTwd: 2_160, fuelFeeTwd: 1_200 },
  { id: "moto_1200", label: "601 ～ 1,200 c.c.（紅牌）", licenseTaxTwd: 4_320, fuelFeeTwd: 1_800 },
  { id: "moto_1800", label: "1,201 ～ 1,800 c.c.（重機）", licenseTaxTwd: 7_120, fuelFeeTwd: 1_900 },
  { id: "moto_over", label: "1,801 c.c. 以上（重機）", licenseTaxTwd: 11_230, fuelFeeTwd: 1_900 },
];

export function createDefaultPropertyTaxItem(idx = 1): PropertyTaxItem {
  return {
    id: `prop_${idx}`,
    name: idx === 1 ? "自住住宅" : `不動產 ${idx}`,
    houseMode: "formula",
    houseAssessedValueTwd: 0,
    houseUsage: "single_self",
    houseRatePct: 1.0,
    houseDirectTwd: 0,
    landMode: "formula",
    landUnitDeclaredTwd: 0,
    landAreaSqm: 0,
    landTaxableTotalTwd: 0,
    landUsage: "self",
    landRatePct: 0.2,
    landDirectTwd: 0,
  };
}

export function createDefaultVehicleTaxItem(idx = 1): VehicleTaxItem {
  return {
    id: `veh_${idx}`,
    name: idx === 1 ? "家用小客車" : `車輛 ${idx}`,
    category: "car_gas",
    ccTierId: "car_1800",
    licenseTaxOverrideTwd: null,
    fuelFeeOverrideTwd: null,
  };
}

export function createDefaultOtherTaxesConfig(): TaiwanOtherTaxesConfig {
  return {
    properties: [createDefaultPropertyTaxItem(1)],
    vehicles: [],
  };
}

export function normalizeOtherTaxesConfig(raw: unknown): TaiwanOtherTaxesConfig {
  if (!raw || typeof raw !== "object") return createDefaultOtherTaxesConfig();
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const optNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const validHouseUsage = (v: unknown): HouseTaxUsage =>
    v === "single_self" || v === "self" || v === "non_self" || v === "commercial" || v === "other"
      ? v
      : "single_self";
  const validLandUsage = (v: unknown): LandTaxUsage =>
    v === "self" || v === "general" || v === "industrial" || v === "public" ? v : "self";
  const validVehCat = (v: unknown): VehicleTaxCategory =>
    v === "car_gas" || v === "car_diesel" || v === "car_ev" || v === "moto_gas" || v === "moto_ev"
      ? v
      : "car_gas";

  const properties: PropertyTaxItem[] = Array.isArray(r.properties)
    ? r.properties
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
        .map((p, idx) => {
          const hUsage = validHouseUsage(p.houseUsage);
          const lUsage = validLandUsage(p.landUsage);
          return {
            id: typeof p.id === "string" && p.id ? p.id : `prop_${idx + 1}`,
            name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : `不動產 ${idx + 1}`,
            houseMode: p.houseMode === "direct" ? "direct" : "formula",
            houseAssessedValueTwd: num(p.houseAssessedValueTwd, 0),
            houseUsage: hUsage,
            houseRatePct: num(p.houseRatePct, HOUSE_TAX_RATE_PRESETS[hUsage].ratePct),
            houseDirectTwd: num(p.houseDirectTwd, 0),
            landMode: p.landMode === "direct" ? "direct" : "formula",
            landUnitDeclaredTwd: num(p.landUnitDeclaredTwd, 0),
            landAreaSqm: num(p.landAreaSqm, 0),
            landTaxableTotalTwd: num(p.landTaxableTotalTwd, 0),
            landUsage: lUsage,
            landRatePct: num(p.landRatePct, LAND_TAX_RATE_PRESETS[lUsage].ratePct),
            landDirectTwd: num(p.landDirectTwd, 0),
          };
        })
    : createDefaultOtherTaxesConfig().properties;

  const vehicles: VehicleTaxItem[] = Array.isArray(r.vehicles)
    ? r.vehicles
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === "object"))
        .map((v, idx) => ({
          id: typeof v.id === "string" && v.id ? v.id : `veh_${idx + 1}`,
          name: typeof v.name === "string" && v.name.trim() ? v.name.trim() : `車輛 ${idx + 1}`,
          category: validVehCat(v.category),
          ccTierId: typeof v.ccTierId === "string" && v.ccTierId ? v.ccTierId : "car_1800",
          licenseTaxOverrideTwd: optNum(v.licenseTaxOverrideTwd),
          fuelFeeOverrideTwd: optNum(v.fuelFeeOverrideTwd),
        }))
    : [];

  return { properties, vehicles };
}

export function calculatePropertyTaxItem(item: PropertyTaxItem) {
  const houseTaxTwd =
    item.houseMode === "direct"
      ? Math.round(Math.max(0, item.houseDirectTwd))
      : Math.round(Math.max(0, item.houseAssessedValueTwd) * (Math.max(0, item.houseRatePct) / 100));

  const landBaseTwd =
    item.landUnitDeclaredTwd > 0 && item.landAreaSqm > 0
      ? item.landUnitDeclaredTwd * item.landAreaSqm
      : Math.max(0, item.landTaxableTotalTwd);

  const landTaxTwd =
    item.landMode === "direct"
      ? Math.round(Math.max(0, item.landDirectTwd))
      : Math.round(landBaseTwd * (Math.max(0, item.landRatePct) / 100));

  return {
    houseTaxTwd,
    landBaseTwd: Math.round(landBaseTwd),
    landTaxTwd,
    totalTwd: houseTaxTwd + landTaxTwd,
  };
}

export function calculateVehicleTaxItem(item: VehicleTaxItem, taxYear = 2026) {
  const isEvExemptYear = taxYear <= 2030;
  let stdLicense = 0;
  let stdFuel = 0;
  let isEvExempt = false;

  if (item.category === "car_gas" || item.category === "car_diesel") {
    const tier = CAR_TAX_TIERS.find((t) => t.id === item.ccTierId) ?? CAR_TAX_TIERS[3]!;
    stdLicense = tier.licenseTaxTwd;
    stdFuel = item.category === "car_diesel" ? tier.fuelFeeDieselTwd : tier.fuelFeeGasTwd;
  } else if (item.category === "car_ev") {
    const tier = EV_CAR_HP_TIERS.find((t) => t.id === item.ccTierId) ?? EV_CAR_HP_TIERS[4]!;
    isEvExempt = isEvExemptYear;
    stdLicense = isEvExemptYear ? 0 : tier.postExemptionLicenseTaxTwd;
    stdFuel = 0;
  } else if (item.category === "moto_gas") {
    const tier = MOTO_TAX_TIERS.find((t) => t.id === item.ccTierId) ?? MOTO_TAX_TIERS[1]!;
    stdLicense = tier.licenseTaxTwd;
    stdFuel = tier.fuelFeeTwd;
  } else if (item.category === "moto_ev") {
    isEvExempt = isEvExemptYear;
    stdLicense = 0;
    stdFuel = 0;
  }

  const licenseTaxTwd =
    item.licenseTaxOverrideTwd !== null ? Math.round(item.licenseTaxOverrideTwd) : stdLicense;
  const fuelFeeTwd =
    item.fuelFeeOverrideTwd !== null ? Math.round(item.fuelFeeOverrideTwd) : stdFuel;

  return {
    licenseTaxTwd,
    fuelFeeTwd,
    totalTwd: licenseTaxTwd + fuelFeeTwd,
    isEvExempt,
  };
}

export function calculateAllOtherTaxes(cfg: TaiwanOtherTaxesConfig | undefined, taxYear = 2026) {
  const safe = cfg ?? createDefaultOtherTaxesConfig();
  const properties = safe.properties.map((p) => ({
    item: p,
    ...calculatePropertyTaxItem(p),
  }));
  const vehicles = safe.vehicles.map((v) => ({
    item: v,
    ...calculateVehicleTaxItem(v, taxYear),
  }));

  const totalHouseTaxTwd = properties.reduce((s, p) => s + p.houseTaxTwd, 0);
  const totalLandTaxTwd = properties.reduce((s, p) => s + p.landTaxTwd, 0);
  const totalLicenseTaxTwd = vehicles.reduce((s, v) => s + v.licenseTaxTwd, 0);
  const totalFuelFeeTwd = vehicles.reduce((s, v) => s + v.fuelFeeTwd, 0);
  const totalOtherTaxesTwd =
    totalHouseTaxTwd + totalLandTaxTwd + totalLicenseTaxTwd + totalFuelFeeTwd;

  return {
    properties,
    vehicles,
    totalHouseTaxTwd,
    totalLandTaxTwd,
    totalLicenseTaxTwd,
    totalFuelFeeTwd,
    totalOtherTaxesTwd,
  };
}

export function createDefaultDeductionConfig(
  dependentsCount = 1,
  marriedFilingJointly = false,
  youngChildrenCount = 0,
): TaiwanTaxDeductionConfig {
  const members: TaxInsuranceMember[] = [
    { id: "self", label: "本人", relation: "self", birthYear: null, commercialTwd: 0 },
  ];
  if (marriedFilingJointly) {
    members.push({ id: "spouse", label: "配偶", relation: "spouse", birthYear: null, commercialTwd: 0 });
  }
  for (let i = 1; i <= youngChildrenCount; i += 1) {
    members.push({
      id: `child_${i}`,
      label: youngChildrenCount === 1 ? "子女" : `子女 ${i}`,
      relation: "child",
      birthYear: null,
      commercialTwd: 0,
    });
  }
  const remaining = Math.max(0, dependentsCount - members.length);
  for (let i = 1; i <= remaining; i += 1) {
    members.push({
      id: `dep_${i}`,
      label: remaining === 1 ? "直系親屬（父母）" : `直系親屬 ${i}`,
      relation: "parent",
      birthYear: null,
      commercialTwd: 0,
    });
  }
  return {
    mode: "auto",
    autoSyncMortgageInterest: true,
    mortgageInterestTwd: 0,
    autoSyncPayrollSocialInsurance: true,
    nhiExtraTwd: 0,
    laborInsExtraTwd: 0,
    insuranceMembers: members,
    medicalTwd: 0,
    donationGeneralTwd: 0,
    donationUnlimitedTwd: 0,
    disasterLossTwd: 0,
    savingsInterestTwd: 0,
    disabilityCount: 0,
    longTermCareCount: 0,
    educationTuitionCount: 0,
    otherTaxes: createDefaultOtherTaxesConfig(),
  };
}

export function normalizeDeductionConfig(
  raw: unknown,
  dependentsCount = 1,
  marriedFilingJointly = false,
  youngChildrenCount = 0,
): TaiwanTaxDeductionConfig {
  const def = createDefaultDeductionConfig(dependentsCount, marriedFilingJointly, youngChildrenCount);
  if (!raw || typeof raw !== "object") return def;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const mode: TaxDeductionMode =
    r.mode === "itemized" || r.mode === "standard" || r.mode === "auto" ? r.mode : "auto";
  const rawMembers = Array.isArray(r.insuranceMembers) ? r.insuranceMembers : null;
  const insuranceMembers: TaxInsuranceMember[] = rawMembers
    ? rawMembers
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
        .map((m, idx) => {
          const id = typeof m.id === "string" && m.id ? m.id : `m_${idx + 1}`;
          const label =
            typeof m.label === "string" && m.label.trim() ? m.label.trim() : `成員 ${idx + 1}`;
          const birthDate = normalizeBirthDate(m.birthDate);
          const birthYear = birthDate
            ? Number(birthDate.slice(0, 4))
            : normalizeBirthYear(m.birthYear);
          return {
            id,
            label,
            relation: inferMemberRelation({
              id,
              label,
              relation: m.relation as TaxMemberRelation | undefined,
            }),
            birthDate,
            birthYear,
            commercialTwd: num(m.commercialTwd, 0),
            linkedBudgetIds: Array.isArray(m.linkedBudgetIds)
              ? Array.from(
                  new Set(
                    m.linkedBudgetIds.filter((bid): bid is string => typeof bid === "string" && bid.length > 0),
                  ),
                )
              : [],
          };
        })
    : def.insuranceMembers;

  const rawPrior = r.priorEmployer && typeof r.priorEmployer === "object"
    ? (r.priorEmployer as Record<string, unknown>)
    : null;
  const priorYear = rawPrior ? Math.floor(Number(rawPrior.year)) : NaN;
  const priorEmployer: PriorEmployerYearConfig | null =
    rawPrior && Number.isFinite(priorYear) && priorYear >= 2000 && priorYear <= 2100
      ? {
          year: priorYear,
          label:
            typeof rawPrior.label === "string" && rawPrior.label.trim()
              ? rawPrior.label.trim()
              : `${priorYear} 前公司薪資調整`,
          currentEmployerMonths: Math.min(12, Math.max(0, num(rawPrior.currentEmployerMonths, 12))),
          priorMonths: Math.min(12, Math.max(0, num(rawPrior.priorMonths, 0))),
          priorMonthlyGrossTwd: num(rawPrior.priorMonthlyGrossTwd, 0),
          priorMonthlyLaborInsTwd: num(rawPrior.priorMonthlyLaborInsTwd, 0),
          priorMonthlyHealthInsTwd: num(rawPrior.priorMonthlyHealthInsTwd, 0),
          priorMonthlyTaxExemptTwd: num(rawPrior.priorMonthlyTaxExemptTwd, 0),
          priorMonthlyWithheldTaxTwd: num(rawPrior.priorMonthlyWithheldTaxTwd, 0),
          priorBonusOrStockTwd: num(rawPrior.priorBonusOrStockTwd, 0),
          annualHealthInsOverrideTwd:
            rawPrior.annualHealthInsOverrideTwd != null && Number.isFinite(Number(rawPrior.annualHealthInsOverrideTwd))
              ? Math.max(0, Number(rawPrior.annualHealthInsOverrideTwd))
              : null,
        }
      : null;

  return {
    mode,
    autoSyncMortgageInterest:
      typeof r.autoSyncMortgageInterest === "boolean" ? r.autoSyncMortgageInterest : true,
    mortgageInterestTwd: num(r.mortgageInterestTwd, 0),
    autoSyncPayrollSocialInsurance:
      typeof r.autoSyncPayrollSocialInsurance === "boolean"
        ? r.autoSyncPayrollSocialInsurance
        : true,
    nhiExtraTwd: num(r.nhiExtraTwd, 0),
    laborInsExtraTwd: num(r.laborInsExtraTwd, 0),
    insuranceMembers: insuranceMembers.length > 0 ? insuranceMembers : def.insuranceMembers,
    medicalTwd: num(r.medicalTwd, 0),
    donationGeneralTwd: num(r.donationGeneralTwd, 0),
    donationUnlimitedTwd: num(r.donationUnlimitedTwd, 0),
    disasterLossTwd: num(r.disasterLossTwd, 0),
    savingsInterestTwd: num(r.savingsInterestTwd, 0),
    disabilityCount: Math.floor(num(r.disabilityCount, 0)),
    longTermCareCount: Math.floor(num(r.longTermCareCount, 0)),
    educationTuitionCount: Math.floor(num(r.educationTuitionCount, 0)),
    otherTaxes: normalizeOtherTaxesConfig(r.otherTaxes),
    priorEmployer,
  };
}

export interface TaiwanTaxInputs {
  /** Income year (e.g. 2025 = 114年度, 2026 = 115年度). Defaults to 2026. */
  incomeYear?: number;
  grossIncomeMinor: bigint;
  bonusIncomeMinor: bigint;
  stockGsuIncomeMinor: bigint;
  otherIncomeMinor: bigint;
  /** Total household members claimed (本人 + 配偶 + 扶養親屬總人數) */
  dependentsCount: number;
  /** Subset of `dependentsCount` aged 70+ (本人/配偶/直系尊親屬), +50% exemption */
  elderlyDependentsCount?: number;
  marriedFilingJointly: boolean;
  /** If married & spouse also earns salary, adds a second salary deduction cap (legacy toggle) */
  spouseHasSalary?: boolean;
  /** Spouse annual gross salary (TWD minor); when > 0 & married, adds to totalIncome and applies up to 1 extra salary deduction cap */
  spouseSalaryMinor?: bigint;
  /** Children aged <= 6 (幼兒學前特別扣除額: 1st $150k, 2nd+ $225k each) */
  youngChildrenCount: number;
  withheldTaxMinor: bigint;
  installmentCount: number;
  installmentStartMonth: number;
  /** Optional itemized & special deduction configuration */
  deductionConfig?: TaiwanTaxDeductionConfig | null;
  /** Live synced annual mortgage interest (TWD minor) used when deductionConfig.autoSyncMortgageInterest is true */
  liveMortgageInterestMinor?: bigint;
  /** Live synced annual NHI premium from payroll (TWD minor) */
  liveHealthInsMinor?: bigint;
  /** Live synced annual Labor Insurance premium from payroll (TWD minor) */
  liveLaborInsMinor?: bigint;
  /** Live TWD minor amounts for annual_budgets rows referenced by insuranceMembers[].linkedBudgetIds */
  linkedBudgetAmountById?: Record<string, bigint>;
  /** Optional custom rule override */
  ruleSet?: TaiwanTaxRuleSet;
  /** Optional versioned rule table; resolved automatically by `incomeYear` */
  ruleVersions?: TaiwanTaxRuleSet[];
}

export interface ItemizedDeductionBreakdown {
  /** True for 2026+ (115年度起): Labor/social insurance is uncapped just like NHI */
  isSocialInsUncappedRule: boolean;
  mortgageInterestRawMinor: bigint;
  mortgageInterestEffectiveMinor: bigint;
  nhiMinor: bigint;
  laborSocialInsRawMinor: bigint;
  /** Uncapped social insurance deduction (0 in <=2025 when merged into 24k cap; full in 2026+) */
  laborSocialInsUncappedMinor: bigint;
  commercialInsuranceRawMinor: bigint;
  commercialInsuranceEffectiveMinor: bigint;
  medicalMinor: bigint;
  donationRawMinor: bigint;
  donationEffectiveMinor: bigint;
  disasterLossMinor: bigint;
  itemizedTotalMinor: bigint;
  savingsInterestDeductionMinor: bigint;
  otherSpecialDeductionsMinor: bigint;
  /** Whether "standard" or "itemized" was applied */
  appliedMethod: "standard" | "itemized";
  /** The effective general deduction applied (standard or itemized) */
  appliedGeneralDeductionMinor: bigint;
  /** Positive = itemized beats standard by this amount */
  itemizedAdvantageMinor: bigint;
  /** Estimated tax saved by using itemized vs standard deduction */
  taxSavedByItemizedMinor: bigint;
}

export interface TaiwanTaxResult {
  ruleSet: TaiwanTaxRuleSet;
  resolvedHousehold: ResolvedHouseholdForYear;
  totalIncomeMinor: bigint;
  exemptionsMinor: bigint;
  standardDeductionMinor: bigint;
  appliedGeneralDeductionMinor: bigint;
  appliedDeductionMethod: "standard" | "itemized";
  itemizedBreakdown: ItemizedDeductionBreakdown;
  salaryDeductionMinor: bigint;
  childDeductionMinor: bigint;
  savingsInterestDeductionMinor: bigint;
  otherSpecialDeductionsMinor: bigint;
  basicLivingTotalMinor: bigint;
  basicLivingDiffMinor: bigint;
  totalDeductionsMinor: bigint;
  netTaxableIncomeMinor: bigint;
  bracketRatePercent: number;
  bracketProgressiveDifferenceMinor: bigint;
  calculatedTaxMinor: bigint;
  effectiveTaxRatePct: number;
  taxDueMinor: bigint;
  refundMinor: bigint;
  installmentAmountMinor: bigint;
  installmentMonths: number[];
}

export interface TaiwanDividendTaxOptimization {
  dividendTwd: number;
  consolidatedTaxTwd: number;
  consolidatedCreditTwd: number;
  separate28TaxTwd: number;
  optimalMethod: "consolidated_8.5pct" | "separate_28pct";
  optimalDividendIncrementalTaxTwd: number;
  savingsTwd: number;
}

/**
 * Compare Taiwan domestic dividend tax options (T4-4):
 * - Consolidated (合併計稅): progressive tax on (net + div) minus min(80,000, div * 8.5%)
 * - Separate 28% (分開計稅): progressive tax on net + div * 28%
 */
export function computeOptimalTaiwanDividendTax(params: {
  regularNetTaxableTwd: number;
  dividendTwd: number;
  brackets: readonly TaiwanTaxBracket[];
}): TaiwanDividendTaxOptimization {
  const div = Math.max(0, Math.round(params.dividendTwd));
  const baseNet = Math.max(0, Math.round(params.regularNetTaxableTwd));

  const calcProg = (net: number) => {
    let m = params.brackets[params.brackets.length - 1]!;
    for (const b of params.brackets) {
      if (b.maxNetTwd === null || net <= b.maxNetTwd) {
        m = b;
        break;
      }
    }
    return Math.max(0, Math.round(net * (m.ratePercent / 100) - m.progressiveDiffTwd));
  };

  const baseTax = calcProg(baseNet);
  const consolidatedCreditTwd = Math.min(80_000, Math.round(div * 0.085));
  const consolidatedTaxTwd = Math.max(0, calcProg(baseNet + div) - consolidatedCreditTwd);
  const separate28TaxTwd = baseTax + Math.round(div * 0.28);

  const useSeparate = div > 0 && separate28TaxTwd < consolidatedTaxTwd;
  const bestTotal = useSeparate ? separate28TaxTwd : consolidatedTaxTwd;
  const worstTotal = useSeparate ? consolidatedTaxTwd : separate28TaxTwd;

  return {
    dividendTwd: div,
    consolidatedTaxTwd,
    consolidatedCreditTwd,
    separate28TaxTwd,
    optimalMethod: useSeparate ? "separate_28pct" : "consolidated_8.5pct",
    optimalDividendIncrementalTaxTwd: Math.max(0, bestTotal - baseTax),
    savingsTwd: Math.max(0, worstTotal - bestTotal),
  };
}

export interface TaiwanAmtResult {
  overseasIncomeTwd: number;
  includedOverseasIncomeTwd: number;
  amtBasicIncomeTwd: number;
  amtExemptionTwd: number;
  amtTaxTwd: number;
  amtAdditionalTaxTwd: number;
  finalTaxTwd: number;
}

/**
 * Taiwan Alternative Minimum Tax (所得基本稅額條例 AMT) for overseas income (T4-4):
 * - Overseas income >= NT$1,000,000 is included in full into Basic Income.
 * - Exemption threshold NT$7,500,000 (113年度/2024+); excess taxed at 20%.
 */
export function computeTaiwanAmtTax(params: {
  regularTaxTwd: number;
  netTaxableIncomeTwd: number;
  overseasIncomeTwd: number;
  amtExemptionTwd?: number;
}): TaiwanAmtResult {
  const overseas = Math.max(0, Math.round(params.overseasIncomeTwd));
  const includedOverseasIncomeTwd = overseas >= 1_000_000 ? overseas : 0;
  const amtExemptionTwd = params.amtExemptionTwd ?? 7_500_000;
  const amtBasicIncomeTwd = Math.max(0, Math.round(params.netTaxableIncomeTwd)) + includedOverseasIncomeTwd;
  const amtTaxTwd = Math.max(0, Math.round((amtBasicIncomeTwd - amtExemptionTwd) * 0.2));
  const regularTax = Math.max(0, Math.round(params.regularTaxTwd));
  const amtAdditionalTaxTwd = Math.max(0, amtTaxTwd - regularTax);

  return {
    overseasIncomeTwd: overseas,
    includedOverseasIncomeTwd,
    amtBasicIncomeTwd,
    amtExemptionTwd,
    amtTaxTwd,
    amtAdditionalTaxTwd,
    finalTaxTwd: Math.max(regularTax, amtTaxTwd),
  };
}

export interface SecondGenNhiResult {
  bonusPremiumTwd: number;
  dividendInterestPremiumTwd: number;
  totalSupplementaryNhiTwd: number;
}

/**
 * Taiwan 2nd-Generation NHI 2.11% Supplementary Premium (二代健保補充保費, T4-4):
 * - Bonus exceeding 4x monthly insured salary (capped at NT$10,000,000 base) * 2.11%.
 * - Single dividend/interest payment >= NT$20,000 (each capped at NT$10,000,000) * 2.11%.
 */
export function computeSecondGenNhiPremium(params: {
  annualBonusTwd: number;
  insuredSalaryTwd: number;
  singleDividendOrInterestItemsTwd?: readonly number[];
  rate?: number;
}): SecondGenNhiResult {
  const rate = params.rate ?? 0.0211;
  const bonusExcess = Math.max(0, params.annualBonusTwd - 4 * Math.max(0, params.insuredSalaryTwd));
  const bonusBase = Math.min(10_000_000, bonusExcess);
  const bonusPremiumTwd = Math.round(bonusBase * rate);

  let dividendInterestPremiumTwd = 0;
  for (const item of params.singleDividendOrInterestItemsTwd ?? []) {
    if (item >= 20_000) {
      dividendInterestPremiumTwd += Math.round(Math.min(10_000_000, item) * rate);
    }
  }

  return {
    bonusPremiumTwd,
    dividendInterestPremiumTwd,
    totalSupplementaryNhiTwd: bonusPremiumTwd + dividendInterestPremiumTwd,
  };
}

export function calculateTaiwanTax(inputs: TaiwanTaxInputs): TaiwanTaxResult {
  const rules =
    inputs.ruleSet ?? resolveTaxRulesForYear(inputs.incomeYear ?? 2026, inputs.ruleVersions);
  const toDollars = (m: bigint) => Number(m) / 100;
  const toMinor = (d: number) => BigInt(Math.round(d * 100));

  const gross = Math.max(0, toDollars(inputs.grossIncomeMinor));
  const bonus = Math.max(0, toDollars(inputs.bonusIncomeMinor));
  const gsu = Math.max(0, toDollars(inputs.stockGsuIncomeMinor));
  const other = Math.max(0, toDollars(inputs.otherIncomeMinor));
  const spouseSalary = inputs.marriedFilingJointly
    ? Math.max(0, toDollars(inputs.spouseSalaryMinor ?? 0n))
    : 0;
  const totalIncome = gross + bonus + gsu + other + spouseSalary;

  // 1. Resolve household members & age-based eligibility for this income year
  const cfg = inputs.deductionConfig;
  const resolvedHousehold = resolveHouseholdForYear({
    incomeYear: rules.incomeYear,
    marriedFilingJointly: inputs.marriedFilingJointly,
    fallbackDependentsCount: inputs.dependentsCount,
    fallbackElderlyCount: inputs.elderlyDependentsCount ?? 0,
    fallbackYoungChildrenCount: inputs.youngChildrenCount,
    members: cfg?.insuranceMembers,
  });
  const totalMembers = resolvedHousehold.totalMembers;
  const elderly = resolvedHousehold.elderlyCount;
  const minorChildrenExemption = resolvedHousehold.minorChildrenExemptionCount;
  const general = Math.max(0, totalMembers - elderly - minorChildrenExemption);
  const exemptions =
    general * rules.generalExemptionTwd +
    (elderly + minorChildrenExemption) * rules.seniorExemptionTwd;

  // 2. Standard Deduction
  const standardDeduction = inputs.marriedFilingJointly
    ? rules.standardDeductionMarriedTwd
    : rules.standardDeductionSingleTwd;

  // 2b. Itemized Deductions & Additional Special Deductions (if configured)
  const isSocialInsUncappedRule = rules.incomeYear >= 2026; // 115年度起：勞保/國保等社會保險比照健保無上限全額列舉

  const liveMortgageTwd = Math.max(0, toDollars(inputs.liveMortgageInterestMinor ?? 0n));
  const liveNhiTwd = Math.max(0, toDollars(inputs.liveHealthInsMinor ?? 0n));
  const liveLaborTwd = Math.max(0, toDollars(inputs.liveLaborInsMinor ?? 0n));

  const savingsInterestDeduction = cfg ? Math.min(270_000, Math.max(0, cfg.savingsInterestTwd)) : 0;

  const mortgageInterestRaw = cfg
    ? cfg.autoSyncMortgageInterest
      ? liveMortgageTwd
      : Math.max(0, cfg.mortgageInterestTwd)
    : 0;
  // Law: self-use mortgage interest must first subtract savings & investment special deduction, then cap at $300,000
  const mortgageInterestEffective = Math.min(
    300_000,
    Math.max(0, mortgageInterestRaw - savingsInterestDeduction),
  );

  const nhiTotal = cfg
    ? (cfg.autoSyncPayrollSocialInsurance ? liveNhiTwd : 0) + Math.max(0, cfg.nhiExtraTwd)
    : 0;
  const laborSocialInsRaw = cfg
    ? (cfg.autoSyncPayrollSocialInsurance ? liveLaborTwd : 0) + Math.max(0, cfg.laborInsExtraTwd)
    : 0;

  let commercialInsuranceRaw = 0;
  let commercialInsuranceEffective = 0;
  let laborSocialInsUncapped = 0;

  if (cfg) {
    const members = (cfg.insuranceMembers ?? []).filter((m) => {
      const rel = inferMemberRelation(m);
      if (!inputs.marriedFilingJointly && rel === "spouse") return false;
      const bd = normalizeBirthDate(m.birthDate);
      const by = bd ? Number(bd.slice(0, 4)) : normalizeBirthYear(m.birthYear);
      if (by !== null && by > rules.incomeYear) return false;
      return true;
    });
    for (let idx = 0; idx < members.length; idx += 1) {
      const m = members[idx]!;
      const linkedTwd = (m.linkedBudgetIds ?? []).reduce((sum, id) => {
        const amtMinor = inputs.linkedBudgetAmountById?.[id];
        return sum + (amtMinor ? Math.max(0, toDollars(amtMinor)) : 0);
      }, 0);
      const comm = Math.max(0, m.commercialTwd || 0) + linkedTwd;
      commercialInsuranceRaw += comm;
      if (isSocialInsUncappedRule) {
        // 2026+ (115年度起): commercial personal insurance independently enjoys $24,000/person cap
        commercialInsuranceEffective += Math.min(24_000, comm);
      } else {
        // <=2025 (114年度及以前): taxpayer's labor insurance shares the $24,000/person cap with commercial insurance
        const mergedWithLabor = idx === 0 ? comm + laborSocialInsRaw : comm;
        commercialInsuranceEffective += Math.min(24_000, mergedWithLabor);
      }
    }
    if (!isSocialInsUncappedRule && members.length === 0 && laborSocialInsRaw > 0) {
      commercialInsuranceEffective += Math.min(24_000, laborSocialInsRaw);
    }
    if (isSocialInsUncappedRule) {
      laborSocialInsUncapped = laborSocialInsRaw;
    }
  }

  const medicalTwd = cfg ? Math.max(0, cfg.medicalTwd) : 0;
  const donationGen = cfg ? Math.max(0, cfg.donationGeneralTwd) : 0;
  const donationUnlim = cfg ? Math.max(0, cfg.donationUnlimitedTwd) : 0;
  const donationRaw = donationGen + donationUnlim;
  const donationEffective = Math.min(donationGen, Math.floor(totalIncome * 0.2)) + donationUnlim;
  const disasterLossTwd = cfg ? Math.max(0, cfg.disasterLossTwd) : 0;

  const itemizedTotal = cfg
    ? mortgageInterestEffective +
      nhiTotal +
      laborSocialInsUncapped +
      commercialInsuranceEffective +
      medicalTwd +
      donationEffective +
      disasterLossTwd
    : 0;

  const mode: TaxDeductionMode = cfg?.mode ?? "standard";
  let appliedDeductionMethod: "standard" | "itemized" = "standard";
  if (cfg) {
    if (mode === "itemized") {
      appliedDeductionMethod = "itemized";
    } else if (mode === "auto" && itemizedTotal > standardDeduction) {
      appliedDeductionMethod = "itemized";
    }
  }
  const appliedGeneralDeduction =
    appliedDeductionMethod === "itemized" ? itemizedTotal : standardDeduction;

  // 3. Salary Deduction (taxpayer up to cap + spouse up to cap if spouse has salary)
  const taxpayerSalaryDed = Math.min(gross + bonus, rules.salaryDeductionCapTwd);
  const spouseSalaryDed =
    inputs.marriedFilingJointly && spouseSalary > 0
      ? Math.min(spouseSalary, rules.salaryDeductionCapTwd)
      : inputs.marriedFilingJointly && inputs.spouseHasSalary
        ? Math.min(Math.max(0, gross + bonus - taxpayerSalaryDed), rules.salaryDeductionCapTwd)
        : 0;
  const salaryDeduction = taxpayerSalaryDed + spouseSalaryDed;

  // 4. Preschool Child Deduction (6歲以下, 不排富: 1st $150k, 2nd+ $225k each)
  const kids = resolvedHousehold.youngChildrenCount;
  const childDeduction =
    kids === 0
      ? 0
      : rules.childDeductionFirstTwd + (kids - 1) * rules.childDeductionAdditionalTwd;

  // 4b. Other Special Deductions (身心障礙 / 大專教育學費 / 長照)
  const disabilityDeduction = cfg
    ? Math.max(0, Math.floor(cfg.disabilityCount || 0)) * rules.salaryDeductionCapTwd
    : 0;
  const educationDeduction = cfg
    ? Math.max(0, Math.floor(cfg.educationTuitionCount || 0)) * 25_000
    : 0;
  // Helper to compute progressive tax for a given net taxable income
  const computeBracketTax = (net: number) => {
    let m = rules.brackets[rules.brackets.length - 1]!;
    for (const b of rules.brackets) {
      if (b.maxNetTwd === null || net <= b.maxNetTwd) {
        m = b;
        break;
      }
    }
    return {
      ratePercent: m.ratePercent,
      progressiveDiff: m.progressiveDiffTwd,
      tax: Math.max(0, Math.round(net * (m.ratePercent / 100) - m.progressiveDiffTwd)),
    };
  };

  // Long-term care special deduction ($180,000/person from 114年度/2025+, $120,000 prior) is subject to wealth exclusion (marginal bracket >= 20%)
  const ltcPerPerson = rules.incomeYear >= 2025 ? 180_000 : 120_000;
  const ltcCount = cfg ? Math.max(0, Math.floor(cfg.longTermCareCount || 0)) : 0;
  const baseOtherSpecial = disabilityDeduction + educationDeduction;
  const prelimBasicLivingDiff = Math.max(
    0,
    totalMembers * rules.basicLivingExpensePerPersonTwd -
      (exemptions + appliedGeneralDeduction + savingsInterestDeduction + baseOtherSpecial + childDeduction),
  );
  const prelimNet = Math.max(
    0,
    totalIncome -
      (exemptions +
        appliedGeneralDeduction +
        salaryDeduction +
        childDeduction +
        savingsInterestDeduction +
        baseOtherSpecial +
        prelimBasicLivingDiff),
  );
  const prelimRate = computeBracketTax(prelimNet).ratePercent;
  const longTermCareDeduction = ltcCount > 0 && prelimRate < 20 ? ltcCount * ltcPerPerson : 0;
  const otherSpecialDeductions = baseOtherSpecial + longTermCareDeduction;

  // 5. Basic Living Expense Difference (納稅者權利保護法: 基本生活費總額 - [免稅額 + 標準或列舉扣除額 + 非薪資特別扣除額])
  const basicLivingTotal = totalMembers * rules.basicLivingExpensePerPersonTwd;
  const nonSalaryDeductionsForComparison =
    exemptions +
    appliedGeneralDeduction +
    savingsInterestDeduction +
    otherSpecialDeductions +
    childDeduction;
  const basicLivingDiff = Math.max(0, basicLivingTotal - nonSalaryDeductionsForComparison);

  const totalDeductions =
    exemptions +
    appliedGeneralDeduction +
    salaryDeduction +
    childDeduction +
    savingsInterestDeduction +
    otherSpecialDeductions +
    basicLivingDiff;

  // Net Taxable Income
  const netTaxableIncome = Math.max(0, totalIncome - totalDeductions);
  const bracketRes = computeBracketTax(netTaxableIncome);
  const bracketRatePercent = bracketRes.ratePercent;
  const bracketProgressiveDiff = bracketRes.progressiveDiff;
  const calculatedTax = bracketRes.tax;

  // Compare against standard deduction baseline so user sees exact tax savings from itemizing
  const stdBasicLivingDiff = Math.max(
    0,
    basicLivingTotal -
      (exemptions + standardDeduction + savingsInterestDeduction + otherSpecialDeductions + childDeduction),
  );
  const stdNet = Math.max(
    0,
    totalIncome -
      (exemptions +
        standardDeduction +
        salaryDeduction +
        childDeduction +
        savingsInterestDeduction +
        otherSpecialDeductions +
        stdBasicLivingDiff),
  );
  const stdTax = computeBracketTax(stdNet).tax;
  const taxSavedByItemized = Math.max(0, stdTax - calculatedTax);

  const effectiveTaxRatePct =
    totalIncome > 0 ? Number(((calculatedTax / totalIncome) * 100).toFixed(2)) : 0;

  const withheld = Math.max(0, toDollars(inputs.withheldTaxMinor));
  const taxDue = Math.max(0, Math.round(calculatedTax - withheld));
  const refund = Math.max(0, Math.round(withheld - calculatedTax));

  const periods = Math.max(1, inputs.installmentCount || 1);
  const installmentAmount = Math.round(taxDue / periods);

  const installmentMonths: number[] = [];
  const startMonth = Math.max(1, Math.min(12, inputs.installmentStartMonth || 5));
  for (let i = 0; i < periods; i++) {
    const m = ((startMonth - 1 + i) % 12) + 1;
    installmentMonths.push(m);
  }

  return {
    ruleSet: rules,
    resolvedHousehold,
    totalIncomeMinor: toMinor(totalIncome),
    exemptionsMinor: toMinor(exemptions),
    standardDeductionMinor: toMinor(standardDeduction),
    appliedGeneralDeductionMinor: toMinor(appliedGeneralDeduction),
    appliedDeductionMethod,
    itemizedBreakdown: {
      isSocialInsUncappedRule,
      mortgageInterestRawMinor: toMinor(mortgageInterestRaw),
      mortgageInterestEffectiveMinor: toMinor(mortgageInterestEffective),
      nhiMinor: toMinor(nhiTotal),
      laborSocialInsRawMinor: toMinor(laborSocialInsRaw),
      laborSocialInsUncappedMinor: toMinor(laborSocialInsUncapped),
      commercialInsuranceRawMinor: toMinor(commercialInsuranceRaw),
      commercialInsuranceEffectiveMinor: toMinor(commercialInsuranceEffective),
      medicalMinor: toMinor(medicalTwd),
      donationRawMinor: toMinor(donationRaw),
      donationEffectiveMinor: toMinor(donationEffective),
      disasterLossMinor: toMinor(disasterLossTwd),
      itemizedTotalMinor: toMinor(itemizedTotal),
      savingsInterestDeductionMinor: toMinor(savingsInterestDeduction),
      otherSpecialDeductionsMinor: toMinor(otherSpecialDeductions),
      appliedMethod: appliedDeductionMethod,
      appliedGeneralDeductionMinor: toMinor(appliedGeneralDeduction),
      itemizedAdvantageMinor: toMinor(itemizedTotal - standardDeduction),
      taxSavedByItemizedMinor: toMinor(taxSavedByItemized),
    },
    salaryDeductionMinor: toMinor(salaryDeduction),
    childDeductionMinor: toMinor(childDeduction),
    savingsInterestDeductionMinor: toMinor(savingsInterestDeduction),
    otherSpecialDeductionsMinor: toMinor(otherSpecialDeductions),
    basicLivingTotalMinor: toMinor(basicLivingTotal),
    basicLivingDiffMinor: toMinor(basicLivingDiff),
    totalDeductionsMinor: toMinor(totalDeductions),
    netTaxableIncomeMinor: toMinor(netTaxableIncome),
    bracketRatePercent,
    bracketProgressiveDifferenceMinor: toMinor(bracketProgressiveDiff),
    calculatedTaxMinor: toMinor(calculatedTax),
    effectiveTaxRatePct,
    taxDueMinor: toMinor(taxDue),
    refundMinor: toMinor(refund),
    installmentAmountMinor: toMinor(installmentAmount),
    installmentMonths,
  };
}
