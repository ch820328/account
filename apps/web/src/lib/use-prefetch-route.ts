"use client";

import { useCallback } from "react";
import { useSession } from "@/lib/auth-client";
import { todayAccountingYearMonth } from "@/lib/labels";
import { trpc } from "@/lib/trpc";

/**
 * Shared route-data prefetcher used by desktop Sidebar (hover) and mobile BottomNav (touch/hover).
 */
export function usePrefetchRoute() {
  const { data: session } = useSession();
  const utils = trpc.useUtils();

  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery(undefined, {
    enabled: !!session?.user,
    staleTime: 5 * 60 * 1000,
  });
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;

  return useCallback(
    (href: string) => {
      if (!session?.user) return;
      const basePath = href.split("?")[0] || href;
      const month = todayAccountingYearMonth(paydayDay);
      const acctYear = Number(month.slice(0, 4)) || new Date().getFullYear();
      const taxYear = Math.max(2027, new Date().getFullYear());

      switch (basePath) {
        case "/":
          void utils.accounts.listWithBalances.prefetch({ month });
          void utils.transactions.monthlyBreakdown.prefetch({ month, baseCurrency: "TWD" });
          break;
        case "/transactions":
          void utils.accounts.list.prefetch();
          void utils.categories.list.prefetch();
          break;
        case "/einvoices":
          void utils.einvoices.list.prefetch({ matchFilter: "all" });
          void utils.einvoices.monthlyChecklist.prefetch();
          void utils.attachments.list.prefetch();
          break;
        case "/allowance":
          void utils.transactions.allowanceBreakdown.prefetch({ month, range: "month" });
          break;
        case "/budgets":
          void utils.annualBudgets.list.prefetch({ year: acctYear });
          void utils.budgets.list.prefetch({ month });
          break;
        case "/payroll":
          void utils.budgets.getCompensationAssumptions.prefetch();
          void utils.payroll.list.prefetch();
          break;
        case "/tax":
          void utils.annualBudgets.getTaxWorkspace.prefetch({ year: taxYear });
          break;
        case "/accounts":
          void utils.accounts.listWithBalances.prefetch();
          break;
        case "/reports":
          void utils.transactions.annualBreakdown.prefetch({ year: acctYear });
          break;
        case "/categories":
          void utils.categories.list.prefetch();
          break;
        case "/settings":
          void utils.security.radarPreview.prefetch();
          void utils.security.listTokens.prefetch();
          break;
      }
    },
    [session?.user, utils, paydayDay],
  );
}
