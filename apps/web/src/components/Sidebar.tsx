"use client";

import { signOut, useSession } from "@/lib/auth-client";
import { usePrefetchRoute } from "@/lib/use-prefetch-route";
import { OPEN_COMMAND_PALETTE_EVENT } from "@/components/CommandPalette";
import { trpc } from "@/lib/trpc";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = useSession();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const prefetchRouteData = usePrefetchRoute();

  const fxQuery = trpc.accounts.activeFxRates.useQuery(undefined, {
    enabled: !!session?.user,
    staleTime: 60 * 60 * 1000,
  });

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

  const SETTINGS_SUB_ROUTES = ["/categories"];
  const navGroups = [
    {
      title: "日常記帳",
      items: [
        { label: "收支看板", href: "/", icon: "📊" },
        { label: "交易紀錄", href: "/transactions", icon: "💸" },
        { label: "個人明細", href: "/allowance", icon: "👛" },
        { label: "單據管理", href: "/einvoices", icon: "🧾" },
      ],
    },
    {
      title: "預算與薪稅",
      items: [
        { label: "預算管理", href: "/budgets", icon: "📅" },
        { label: "薪資管理", href: "/payroll", icon: "💼" },
        { label: "稅金試算", href: "/tax", icon: "🧮" },
      ],
    },
    {
      title: "帳戶與報表",
      items: [
        { label: "帳戶資產", href: "/accounts", icon: "🏦" },
        { label: "報表查帳", href: "/reports", icon: "📋" },
        { label: "系統設定", href: "/settings", icon: "⚙️" },
      ],
    },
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
        {session?.user && (
          <button
            type="button"
            className="sidebar-link sidebar-cmd-btn"
            onClick={() => window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT))}
            title="快速跳轉 (⌘K / Ctrl+K)"
            style={{ justifyContent: isCollapsed ? "center" : "space-between" }}
          >
            <span className="sidebar-cmd-btn-left">
              <span className="sidebar-icon">🔎</span>
              {!isCollapsed && <span className="sidebar-label">快速跳轉</span>}
            </span>
            {!isCollapsed && <kbd className="sidebar-kbd">⌘K</kbd>}
          </button>
        )}
        {navGroups.map((group, gIdx) => (
          <div key={group.title} style={{ marginTop: gIdx === 0 ? 0 : 10 }}>
            {!isCollapsed && <div className="sidebar-group-title">{group.title}</div>}
            {group.items.map((item) => {
              const isSettingsSub =
                item.href === "/settings" &&
                SETTINGS_SUB_ROUTES.some((r) => pathname.startsWith(r));
              const isActive =
                pathname === item.href ||
                (item.href !== "/" && pathname.startsWith(`${item.href}`)) ||
                isSettingsSub;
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
          </div>
        ))}
      </nav>

      <div className="sidebar-footer sidebar-footer-stack">
        {!isCollapsed && session?.user && fxQuery.data && fxQuery.data.rates.length > 0 && (
          <div className="sidebar-fx-card">
            <span className="sidebar-fx-title">即時匯率</span>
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
            className="sidebar-link sidebar-logout-btn"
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
