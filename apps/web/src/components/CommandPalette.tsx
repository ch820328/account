"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";

interface CommandRouteItem {
  id: string;
  label: string;
  description: string;
  href: string;
  icon: string;
  keywords: string;
}

const COMMAND_ITEMS: readonly CommandRouteItem[] = [
  { id: "entry", label: "快速記帳", description: "新增支出、收入或轉帳", href: "/entry", icon: "⚡", keywords: "entry quick add transaction 記帳 新增" },
  { id: "home", label: "收支看板", description: "當月現金流、待確認支出與 Sankey", href: "/", icon: "📊", keywords: "dashboard home sankey 看板 首頁" },
  { id: "transactions", label: "交易紀錄", description: "瀏覽與篩選全部帳戶收支明細", href: "/transactions", icon: "💸", keywords: "transactions list 明細 交易" },
  { id: "allowance", label: "個人明細", description: "零用金水桶與日常消費追蹤", href: "/allowance", icon: "👛", keywords: "allowance cash 零用金 個人" },
  { id: "einvoices", label: "電子發票載具", description: "載具 CSV 匯入與自動配對", href: "/einvoices", icon: "🧾", keywords: "einvoice invoice 載具 發票" },
  { id: "einvoices-checklist", label: "月度單據總整理", description: "按月盤點信用卡、載具、薪資單與 GSU 進度", href: "/einvoices?tab=checklist", icon: "📋", keywords: "checklist monthly 總整理 帳單 薪資單 gsu" },
  { id: "attachments", label: "單據與帳單附件", description: "上傳水電帳單 PDF 與交易串聯", href: "/einvoices?tab=attachments", icon: "📎", keywords: "attachments pdf receipt 單據 附件 帳單" },
  { id: "budgets", label: "預算管理", description: "大類預算、年度預算與儲蓄水庫", href: "/budgets", icon: "📅", keywords: "budget annual sinking fund 預算" },
  { id: "payroll", label: "薪資管理", description: "月薪發薪日、獎金與 RSU", href: "/payroll", icon: "💼", keywords: "payroll salary bonus rsu 薪資 發薪日" },
  { id: "tax", label: "稅金試算", description: "綜所稅、補充保費與房屋地價稅", href: "/tax", icon: "🧮", keywords: "tax income property 稅 試算" },
  { id: "accounts", label: "活存與信用卡", description: "銀行餘額、信用卡帳單與調撥", href: "/accounts", icon: "🏦", keywords: "accounts bank credit card 帳戶 銀行 信用卡" },
  { id: "lending", label: "房貸與借貸", description: "房貸本息試算與親友借貸往來", href: "/accounts?tab=lending", icon: "🏠", keywords: "lending mortgage loan 房貸 借貸" },
  { id: "networth", label: "淨值與投資持股", description: "總淨資產趨勢、持股再平衡與 DCA", href: "/accounts?tab=networth", icon: "📈", keywords: "net worth stock dca 淨值 投資 持股" },
  { id: "reports", label: "月度對帳與年度報表", description: "月度核對編輯與全年度決算", href: "/reports", icon: "📋", keywords: "reports monthly annual 報表 對帳 年度" },
  { id: "audit", label: "疑似重複查帳", description: "掃描同金額同分類與跨帳戶重複消費", href: "/reports?tab=audit", icon: "🔎", keywords: "audit duplicate 查帳 重複" },
  { id: "categories", label: "分類與自動規則", description: "大類子分類與關鍵字規則設定", href: "/categories", icon: "🏷️", keywords: "categories rules 分類 規則" },
  { id: "settings", label: "系統設定", description: "安全防護、匯出備份與 Token", href: "/settings", icon: "⚙️", keywords: "settings export token 設定" },
];

export const OPEN_COMMAND_PALETTE_EVENT = "acc:open-command-palette";

export function CommandPalette() {
  const { data: session } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COMMAND_ITEMS;
    return COMMAND_ITEMS.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q) ||
        it.keywords.toLowerCase().includes(q),
    );
  }, [query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!session?.user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (next) setQuery("");
          return next;
        });
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    const onCustomOpen = () => {
      setQuery("");
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    };
  }, [session?.user, open]);

  useEffect(() => {
    if (open) {
      const id = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(id);
    }
  }, [open]);

  if (!open || !session?.user) return null;

  const navigateTo = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (filtered.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const picked = filtered[activeIdx];
      if (picked) navigateTo(picked.href);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="快速跳轉指令列"
      onClick={() => setOpen(false)}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(4, 8, 15, 0.72)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "min(14vh, 110px) 16px 24px",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 520,
          borderRadius: 14,
          background: "#111827",
          border: "1px solid rgba(148, 163, 184, 0.24)",
          boxShadow: "0 20px 50px rgba(0, 0, 0, 0.65)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 14px",
            borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
          }}
        >
          <span style={{ fontSize: 15, opacity: 0.75 }}>🔎</span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="輸入頁面名稱或關鍵字（例如：房貸、查帳、載具、預算）..."
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "#f8fafc",
              fontSize: 14,
              padding: 0,
            }}
          />
          <kbd
            style={{
              fontSize: 11,
              color: "var(--muted)",
              padding: "2px 6px",
              borderRadius: 5,
              border: "1px solid rgba(255,255,255,0.14)",
              background: "rgba(255,255,255,0.04)",
            }}
          >
            Esc
          </kbd>
        </div>

        <div style={{ maxHeight: 360, overflowY: "auto", padding: 6 }}>
          {filtered.length === 0 ? (
            <div style={{ padding: "24px 12px", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
              找不到符合「{query}」的功能頁面
            </div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => navigateTo(item.href)}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "9px 11px",
                    borderRadius: 8,
                    border: "none",
                    cursor: "pointer",
                    background: selected ? "rgba(56, 189, 248, 0.16)" : "transparent",
                    color: selected ? "#f8fafc" : "var(--text)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span style={{ fontSize: 16, flexShrink: 0 }}>{item.icon}</span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>{item.label}</div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: "var(--muted)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {item.description}
                      </div>
                    </div>
                  </div>
                  <span style={{ fontSize: 11, fontFamily: "monospace", color: selected ? "#7dd3fc" : "var(--muted)", flexShrink: 0 }}>
                    {item.href}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
