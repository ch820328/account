export interface MonthAllocation {
  month: number;
  monthKey: string;
  isActual: boolean;
  actualMinor: bigint;
  allocatedMinor: bigint;
  effectiveMinor: bigint;
  isPaid?: boolean;
  hasUnpaidCredit?: boolean;
  txDateNote?: string | null;
  transactionId?: string | null;
}

export interface BudgetItem {
  id: string;
  year: number;
  name: string;
  icon: string | null;
  annualAmountMinor: bigint;
  currency?: string | null;
  fxRate?: number | null;
  baseAnnualAmountMinor?: bigint;
  baseSpentAmountMinor?: bigint;
  baseRemainingAmountMinor?: bigint;
  allocationType: "rolling" | "fixed_months";
  fundingSource?: "salary" | "bonus" | "stock";
  targetMonths: string | null;
  targetMonthsList: number[];
  accountId: string | null;
  accountName: string | null;
  accountType?: string | null;
  accountCurrency?: string | null;
  categoryId: string | null;
  categoryName: string | null;
  parentCategoryId?: string | null;
  parentCategoryName?: string | null;
  matchPattern: string | null;
  note: string | null;
  sortOrder?: number;
  isAutoLoan?: boolean;
  isAutoTax?: boolean;
  spentAmountMinor: bigint;
  remainingAmountMinor: bigint;
  remainingMonthsCount: number;
  baselineMonthlyMinor: bigint;
  dynamicFutureMonthlyMinor: bigint;
  months: MonthAllocation[];
}

export interface ForecastAccount {
  id: string;
  name: string;
  type: string;
  currency: string;
  currentBalanceMinor?: bigint;
}

export interface ForecastMonthAccountBreakdown {
  accountId: string;
  accountName: string;
  startingBalanceMinor: bigint;
  inflowMinor: bigint;
  fixedOutflowMinor: bigint;
  budgetOutflowMinor: bigint;
  netCashflowMinor: bigint;
  projectedBalanceMinor: bigint;
}

export interface ForecastMonthRow {
  month: number;
  monthKey: string;
  isCurrent: boolean;
  inflowMinor: bigint;
  fixedOutflowMinor: bigint;
  budgetOutflowMinor: bigint;
  netCashflowMinor: bigint;
  projectedBalanceMinor: bigint;
  accountsBreakdown: ForecastMonthAccountBreakdown[];
}

export interface MajorCategoryEnvelope {
  key: string;
  name: string;
  label: string;
  icon: string;
  desc: string;
  annualBudgetMinor: string;
  pastSpentMinor: string;
  futureFixedMinor: string;
  safeToSpendMinor: string;
  monthlySafeToSpendMinor: string;
  dailyBudgetMinor?: string;
  elapsedAmortizedSpentMinor?: string;
  itemsCount: number;
  fixedItemsCount: number;
  rollingItemsCount: number;
}
