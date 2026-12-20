"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/lib/auth-client";
import { usePrefetchRoute } from "@/lib/use-prefetch-route";
import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = { href: string; label: string; icon: string };

const PRIMARY_ITEMS: Item[] = [
  { href: "/", label: "看板", icon: "📊" },
  { href: "/entry", label: "快記", icon: "⚡" },
  { href: "/transactions", label: "明細", icon: "💸" },
  { href: "/accounts", label: "帳戶", icon: "🏦" },
];

const MORE_ITEMS: Item[] = [
  { href: "/budgets", label: "預算管理", icon: "📅" },
  { href: "/reports", label: "報表對帳", icon: "📋" },
  { href: "/reports?tab=audit", label: "重複查帳", icon: "🔎" },
  { href: "/einvoices", label: "載具發票", icon: "🧾" },
  { href: "/einvoices?tab=checklist", label: "單據總整理", icon: "📋" },
  { href: "/einvoices?tab=attachments", label: "單據附件", icon: "📎" },
  { href: "/accounts?tab=lending", label: "房貸借貸", icon: "🏠" },
  { href: "/accounts?tab=networth", label: "淨值持股", icon: "📈" },
  { href: "/allowance", label: "個人明細", icon: "👛" },
  { href: "/payroll", label: "薪資管理", icon: "💼" },
  { href: "/tax", label: "稅金試算", icon: "🧮" },
  { href: "/categories", label: "分類規則", icon: "🏷️" },
  { href: "/settings", label: "系統設定", icon: "⚙️" },
];

export function BottomNav() {
  const { data: session } = useSession();
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const prefetchRouteData = usePrefetchRoute();

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [moreOpen]);

  if (!session?.user || pathname === "/login") return null;

  const isMoreRouteActive = MORE_ITEMS.some((it) => {
    const base = it.href.split("?")[0]!;
    return base !== "/accounts" && pathname === base;
  });

  return (
    <>
      {moreOpen && (
        <div
          className="bottom-nav-sheet-backdrop"
          onClick={() => setMoreOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="行動端完整功能選單"
        >
          <div className="bottom-nav-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="bottom-nav-sheet-header">
              <span>所有功能頁面</span>
              <button
                type="button"
                className="bottom-nav-sheet-close"
                onClick={() => setMoreOpen(false)}
                aria-label="關閉選單"
              >
                ✕
              </button>
            </div>
            <div className="bottom-nav-sheet-grid">
              {MORE_ITEMS.map((it) => (
                <Link
                  key={it.href}
                  href={it.href}
                  onMouseEnter={() => prefetchRouteData(it.href)}
                  onTouchStart={() => prefetchRouteData(it.href)}
                  onClick={() => setMoreOpen(false)}
                  className="bottom-nav-sheet-link"
                >
                  <span style={{ fontSize: 18 }}>{it.icon}</span>
                  <span>{it.label}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      <nav className="bottom-nav" aria-label="行動端主導覽">
        {PRIMARY_ITEMS.map((it) => {
          const isActive = pathname === it.href;
          return (
            <Link
              key={it.href}
              href={it.href}
              onMouseEnter={() => prefetchRouteData(it.href)}
              onTouchStart={() => prefetchRouteData(it.href)}
              className={`bn-item ${isActive ? "active" : ""}`}
            >
              <span className="bn-icon">{it.icon}</span>
              <span className="bn-label">{it.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          className={`bn-item ${moreOpen || isMoreRouteActive ? "active" : ""}`}
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
          style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }}
        >
          <span className="bn-icon">☰</span>
          <span className="bn-label">更多</span>
        </button>
      </nav>
    </>
  );
}
