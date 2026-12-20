import { router } from "../trpc";
import { accountsRouter } from "./accounts";
import { budgetsRouter } from "./budgets";
import { categoriesRouter } from "./categories";
import { holdingsRouter } from "./holdings";
import { loanPaymentsRouter } from "./loan-payments";
import { netWorthRouter } from "./net-worth";
import { payrollRouter } from "./payroll";
import { personalLoansRouter } from "./personal-loans";
import { rsuRouter } from "./rsu";
import { securityRouter } from "./security";
import { transactionsRouter } from "./transactions";
import { dcaRouter } from "./dca";
import { attachmentsRouter } from "./attachments";
import { quickButtonsRouter } from "./quick-buttons";
import { annualBudgetsRouter } from "./annual-budgets";
import { rulesRouter } from "./rules";
import { tagsRouter } from "./tags";
import { sinkingFundsRouter } from "./sinking-funds";
import { einvoicesRouter } from "./einvoices";

export const appRouter = router({
  accounts: accountsRouter,
  budgets: budgetsRouter,
  categories: categoriesRouter,
  holdings: holdingsRouter,
  loanPayments: loanPaymentsRouter,
  netWorth: netWorthRouter,
  payroll: payrollRouter,
  personalLoans: personalLoansRouter,
  rsu: rsuRouter,
  security: securityRouter,
  transactions: transactionsRouter,
  dca: dcaRouter,
  attachments: attachmentsRouter,
  quickButtons: quickButtonsRouter,
  annualBudgets: annualBudgetsRouter,
  rules: rulesRouter,
  tags: tagsRouter,
  sinkingFunds: sinkingFundsRouter,
  einvoices: einvoicesRouter,
});

export type AppRouter = typeof appRouter;
