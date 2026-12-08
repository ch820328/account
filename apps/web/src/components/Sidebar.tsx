"use client";

import { signOut, useSession } from "@/lib/auth-client";
import { todayYearMonth } from "@/lib/labels";
import { trpc } from "@/lib/trpc";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = useSession();
  const utils = trpc.useUtils();
  const [isCollapsed, setIsCollapsed] = useState(false);

  const fxQuery = trpc.accounts.activeFxRates.useQuery(undefined, {
    enabled: !!session?.user,
    staleTime: 60 * 60 * 1000,
  });

  // Warm React Query cache on hover so clicking a sidebar link renders instantaneously
  const prefetchRouteData = useCallback(
    (href: string) => {
      if (!session?.user) return;
      const month = todayYearMonth();
      const year = new Date().getFullYear();
      switch (href) {
        case "/":
          void utils.accounts.listWithBalances.prefetch({ month });
          void utils.transactions.monthlyBreakdown.prefetch({ month, baseCurrency: "TWD" });
          break;
        case "/transactions":
          void utils.accounts.list.prefetch();
          void utils.categories.list.prefetch();
          break;
        case "/budgets":
          void utils.annualBudgets.list.prefetch({ year });
          break;
        case "/payroll":
          void utils.budgets.getCompensationAssumptions.prefetch();
          void utils.payroll.list.prefetch();
          break;
        case "/tax":
          void utils.annualBudgets.getTaxWorkspace.prefetch({ year });
          break;
        case "/accounts":
          void utils.accounts.listWithBalances.prefetch();
          break;
        case "/net-worth":
          void utils.netWorth.summary.prefetch();
          void utils.netWorth.deltas.prefetch();
          break;
        case "/lending":
          void utils.personalLoans.summary.prefetch();
          break;
        case "/reports":
          void utils.transactions.annualBreakdown.prefetch({ year });
          break;
        case "/attachments":
          void utils.attachments.list.prefetch();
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
    [session?.user, utils],
  );

  useEffect(() => {
    try {
      const saved = localStorage.getItem("sidebar:collapsed");
      if (saved !== null) {
        setIsCollapsed(saved === "true");
      }
    } catch {
      // ignore SSR or localStorage access issues
    }
  }, []);

  if (pathname === "/login") return null;

  const toggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("sidebar:collapsed", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const navItems = [
    { label: "儀表板", href: "/", icon: "📊" },
    { label: "交易紀錄", href: "/transactions", icon: "💸" },
    { label: "預算管理", href: "/budgets", icon: "📅" },
    { label: "薪資管理", href: "/payroll", icon: "💼" },
    { label: "所得稅試算", href: "/tax", icon: "🧾" },
    { label: "帳戶管理", href: "/accounts", icon: "🏦" },
    { label: "資產組合", href: "/net-worth", icon: "📈" },
    { label: "借貸管理", href: "/lending", icon: "🤝" },
    { label: "年度報告", href: "/reports", icon: "📋" },
    { label: "查帳稽核", href: "/audit", icon: "🔎" },
    { label: "單據管理", href: "/attachments", icon: "📎" },
    { label: "分類規則", href: "/categories", icon: "🏷️" },
    { label: "系統設定", href: "/settings", icon: "⚙️" },
  ];

  return (
    <aside className={`sidebar-nav ${isCollapsed ? "collapsed" : ""}`}>
      <div className="sidebar-brand">
        {!isCollapsed && (
          <div className="sidebar-brand-content">
            <div className="brand-logo">🔥</div>
            <div>
              <div className="brand-title">Accounting</div>
              <div className="brand-subtitle">個人財務系統</div>
            </div>
          </div>
        )}

        {isCollapsed && (
          <div className="brand-logo" style={{ margin: "0 auto" }}>
            🔥
          </div>
        )}

        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={toggleCollapse}
          title={isCollapsed ? "展開側邊欄" : "縮小側邊欄"}
          style={isCollapsed ? { position: "absolute", bottom: -12, right: -4, zIndex: 10 } : undefined}
        >
          {isCollapsed ? "▶" : "◀"}
        </button>
      </div>

      <nav className="sidebar-menu">
        {navItems.map((item) => {
          const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}`));
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch
              onMouseEnter={() => prefetchRouteData(item.href)}
              className={`sidebar-link ${isActive ? "active" : ""}`}
              title={isCollapsed ? item.label : undefined}
            >
              <span className="sidebar-icon">{item.icon}</span>
              {!isCollapsed && <span className="sidebar-label">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      <div className="sidebar-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {!isCollapsed && session?.user && fxQuery.data && fxQuery.data.rates.length > 0 && (
          <div
            style={{
              fontSize: 11,
              color: "var(--muted)",
              background: "rgba(255, 255, 255, 0.03)",
              padding: "6px 8px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.06)",
              display: "flex",
              flexDirection: "column",
              gap: 2,
            }}
          >
            <span style={{ fontWeight: 600, fontSize: 10.5, opacity: 0.8 }}>即時匯率</span>
            {fxQuery.data.rates.map((r) => (
              <span key={r.currency} className="number-mono">
                {r.currency}/{fxQuery.data.base}: {r.rate.toFixed(4)}
              </span>
            ))}
          </div>
        )}

        {session?.user && (
          <button
            type="button"
            className="sidebar-link"
            style={{ width: "100%", border: "none", background: "transparent", cursor: "pointer", textAlign: "left" }}
            title="登出"
            onClick={async () => {
              await signOut();
              router.push("/login");
              router.refresh();
            }}
          >
            <span className="sidebar-icon">🚪</span>
            {!isCollapsed && <span className="sidebar-label">登出</span>}
          </button>
        )}
      </div>
    </aside>
  );
}
