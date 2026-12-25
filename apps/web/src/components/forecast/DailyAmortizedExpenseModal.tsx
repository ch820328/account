"use client";

import React, { useState } from "react";
import { Amount } from "@/components/Amount";
import { ModalDialog } from "@/components/ModalDialog";
import { stripCategoryIcon } from "@acc/core/pillars";
import { currencyExponent } from "@acc/money";
import type { BudgetItem, MajorCategoryEnvelope } from "./types";

export interface DailyAmortizedSummaryData {
  daysInYear: number;
  elapsedDays: number;
  dailyBudgetMinor: string;
  elapsedAmortizedSpentMinor: string;
}

export interface DailyAmortizedExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetYear: number;
  totalAnnualBudgetMinor: bigint;
  dailyAmortized?: DailyAmortizedSummaryData;
  budgetItems: BudgetItem[];
  majorCategoryEnvelopes: MajorCategoryEnvelope[];
  onStartEdit?: (item: BudgetItem) => void;
}

export function DailyAmortizedExpenseModal({
  isOpen,
  onClose,
  targetYear,
  totalAnnualBudgetMinor,
  dailyAmortized,
  budgetItems,
  majorCategoryEnvelopes,
  onStartEdit,
}: DailyAmortizedExpenseModalProps) {
  const [activeTab, setActiveTab] = useState<"categories" | "rankings">("categories");
  const [expandedCatKey, setExpandedCatKey] = useState<string | null>(null);

  if (!isOpen) return null;

  // Leap year and elapsed days calculation
  const isLeap = (targetYear % 4 === 0 && targetYear % 100 !== 0) || (targetYear % 400 === 0);
  const daysInYear = dailyAmortized?.daysInYear ?? (isLeap ? 366 : 365);

  const now = new Date();
  const taiwanNow = new Date(now.getTime() + 8 * 3600 * 1000);
  const currentCalendarYear = taiwanNow.getUTCFullYear();

  let fallbackElapsed = daysInYear;
  if (targetYear === currentCalendarYear) {
    const startOfYear = Date.UTC(targetYear, 0, 1);
    const currentUtcDay = Date.UTC(taiwanNow.getUTCFullYear(), taiwanNow.getUTCMonth(), taiwanNow.getUTCDate());
    fallbackElapsed = Math.max(1, Math.min(daysInYear, Math.floor((currentUtcDay - startOfYear) / (86400 * 1000)) + 1));
  } else if (targetYear > currentCalendarYear) {
    fallbackElapsed = 0;
  }

  const elapsedDays = dailyAmortized?.elapsedDays ?? fallbackElapsed;
  const elapsedPercent = Math.min(100, Math.round((elapsedDays / daysInYear) * 100));

  const dailyBudgetMinor = dailyAmortized?.dailyBudgetMinor
    ? BigInt(dailyAmortized.dailyBudgetMinor)
    : totalAnnualBudgetMinor / BigInt(daysInYear);

  const elapsedAmortizedSpentMinor = dailyAmortized?.elapsedAmortizedSpentMinor
    ? BigInt(dailyAmortized.elapsedAmortizedSpentMinor)
    : dailyBudgetMinor * BigInt(elapsedDays);

  // Hourly and monthly equivalents
  const hourlyBudgetMinor = dailyBudgetMinor / 24n;
  const monthlyEquivalentMinor = (dailyBudgetMinor * 365n) / 12n;

  // Process all items for ranking (convert foreign currency to TWD minor units before ranking — T3-4)
  const sortedItems = [...budgetItems]
    .map((item) => {
      const itemCur = (item.currency || "TWD").toUpperCase();
      const itemExp = currencyExponent(itemCur);
      const isForeign = itemCur !== "TWD";
      const rate = isForeign ? (item.fxRate && item.fxRate > 0 ? item.fxRate : 1) : 1;
      const annualBaseMinor = isForeign
        ? BigInt(Math.round((Number(item.annualAmountMinor) / 10 ** itemExp) * rate * 100))
        : item.annualAmountMinor;
      const itemDailyMinor = annualBaseMinor / BigInt(daysInYear);
      const itemElapsedMinor = itemDailyMinor * BigInt(elapsedDays);
      const sharePct =
        dailyBudgetMinor > 0n
          ? Number((itemDailyMinor * 10000n) / dailyBudgetMinor) / 100
          : 0;
      return {
        ...item,
        annualBaseMinor,
        dailyMinor: itemDailyMinor,
        elapsedMinor: itemElapsedMinor,
        sharePct,
      };
    })
    .sort((a, b) => (b.dailyMinor > a.dailyMinor ? 1 : b.dailyMinor < a.dailyMinor ? -1 : 0));

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={`${targetYear} 年度每日生活成本統計`}
    >
      <div
        className="ff3-card"
        style={{
          width: "100%",
          maxWidth: 920,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          borderRadius: 16,
          boxShadow: "0 25px 60px -15px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.1)",
          background: "linear-gradient(180deg, #181924 0%, #12131a 100%)",
          color: "var(--fg)",
          overflow: "hidden",
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: "20px 24px",
            borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 16,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              
              <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0, color: "var(--fg)" }}>
                {targetYear} 年度預期開銷 · 每日生活成本統計
              </h2>
              <span
                style={{
                  fontSize: 11,
                  padding: "2px 8px",
                  borderRadius: 12,
                  background: "rgba(245, 158, 11, 0.15)",
                  color: "#fbbf24",
                  fontWeight: 700,
                  border: "1px solid rgba(245, 158, 11, 0.3)",
                }}
              >
                年度均攤維度
              </span>
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
              依照 <strong>{targetYear} 全年預算總額均攤至 365 天</strong>，精準呈現每天張開眼基本已發生多少開銷，以及截至今日已累計均攤的生活成本流逝。
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn ghost"
            style={{ fontSize: 18, width: 36, height: 36, padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}
            aria-label="關閉"
          >
            ✕
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div style={{ padding: "20px 24px", overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Top 3 Highlight Cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 14,
            }}
          >
            {/* Daily Burn Rate Card */}
            <div
              style={{
                padding: "16px 18px",
                borderRadius: 12,
                background: "linear-gradient(135deg, rgba(245, 158, 11, 0.12) 0%, rgba(245, 158, 11, 0.02) 100%)",
                border: "1px solid rgba(245, 158, 11, 0.3)",
                boxShadow: "0 4px 16px rgba(245, 158, 11, 0.08)",
              }}
            >
              <div style={{ fontSize: 12, color: "#fbbf24", fontWeight: 700, marginBottom: 6 }}>
                每日預期生活成本
              </div>
              <div style={{ fontSize: 26, fontWeight: 900, fontFamily: "monospace", color: "#fbbf24" }}>
                <Amount value={dailyBudgetMinor} currency="TWD" />
                <span style={{ fontSize: 13, fontWeight: 500, color: "var(--muted)" }}> / 天</span>
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6, display: "flex", gap: 10 }}>
                <span>每小時約 <Amount value={hourlyBudgetMinor} currency="TWD" /></span>
                <span>·</span>
                <span>每月約 <Amount value={monthlyEquivalentMinor} currency="TWD" /></span>
              </div>
            </div>

            {/* Elapsed Amortized Spent Card */}
            <div
              style={{
                padding: "16px 18px",
                borderRadius: 12,
                background: "linear-gradient(135deg, rgba(56, 189, 248, 0.12) 0%, rgba(56, 189, 248, 0.02) 100%)",
                border: "1px solid rgba(56, 189, 248, 0.3)",
              }}
            >
              <div style={{ fontSize: 12, color: "#38bdf8", fontWeight: 700, marginBottom: 6 }}>
                截至今日均攤累計已花費
              </div>
              <div style={{ fontSize: 26, fontWeight: 900, fontFamily: "monospace", color: "#38bdf8" }}>
                <Amount value={elapsedAmortizedSpentMinor} currency="TWD" />
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
                今年已過 <strong>{elapsedDays} 天</strong> / {daysInYear} 天 ({elapsedPercent}%)
              </div>
            </div>

            {/* Total Annual Budget Scale */}
            <div
              style={{
                padding: "16px 18px",
                borderRadius: 12,
                background: "linear-gradient(135deg, rgba(99, 102, 241, 0.12) 0%, rgba(99, 102, 241, 0.02) 100%)",
                border: "1px solid rgba(99, 102, 241, 0.3)",
              }}
            >
              <div style={{ fontSize: 12, color: "#a5b4fc", fontWeight: 700, marginBottom: 6 }}>
                全年度總預算總額
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, fontFamily: "monospace", color: "var(--fg)" }}>
                <Amount value={totalAnnualBudgetMinor} currency="TWD" />
                <span style={{ fontSize: 13, fontWeight: 500, color: "var(--muted)" }}> / 年</span>
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
                共計 {budgetItems.length} 項預期支出與固定扣款排程
              </div>
            </div>
          </div>

          {/* Timeline Bar */}
          <div
            style={{
              padding: "12px 16px",
              borderRadius: 10,
              background: "rgba(255, 255, 255, 0.03)",
              border: "1px solid rgba(255, 255, 255, 0.06)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
              <span>1月1日 (年初)</span>
              <span style={{ color: "#38bdf8", fontWeight: 700 }}>
                今天：第 {elapsedDays} 天 ({elapsedPercent}%)
              </span>
              <span>12月31日 ({daysInYear}天) </span>
            </div>
            <div
              style={{
                height: 8,
                width: "100%",
                background: "rgba(255, 255, 255, 0.08)",
                borderRadius: 4,
                overflow: "hidden",
                display: "flex",
              }}
            >
              <div
                style={{
                  width: `${elapsedPercent}%`,
                  background: "linear-gradient(90deg, #38bdf8, #6366f1)",
                  transition: "width 0.4s ease",
                }}
              />
            </div>
          </div>

          {/* View Mode Toggle Tabs */}
          <div
            style={{
              display: "flex",
              gap: 8,
              borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
              paddingBottom: 8,
            }}
          >
            <button
              type="button"
              className={`chip${activeTab === "categories" ? " chip-on" : ""}`}
              onClick={() => setActiveTab("categories")}
              style={{ fontSize: 13, padding: "6px 16px", fontWeight: 700 }}
            >
              食衣住行育樂 · 七大生活維度每日均攤
            </button>
            <button
              type="button"
              className={`chip${activeTab === "rankings" ? " chip-on" : ""}`}
              onClick={() => setActiveTab("rankings")}
              style={{ fontSize: 13, padding: "6px 16px", fontWeight: 700 }}
            >
              全部預算項目日均開銷排行榜 ({sortedItems.length})
            </button>
          </div>

          {/* View Tab 1: Major Category Pillars */}
          {activeTab === "categories" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 2 }}>
                點擊任一分類卡片可<strong>展開查看該類別下的各預算細項</strong>每日均攤金額與佔比：
              </div>

              {majorCategoryEnvelopes.map((env) => {
                const catDailyMinor = env.dailyBudgetMinor
                  ? BigInt(env.dailyBudgetMinor)
                  : BigInt(env.annualBudgetMinor) / BigInt(daysInYear);

                const catElapsedMinor = env.elapsedAmortizedSpentMinor
                  ? BigInt(env.elapsedAmortizedSpentMinor)
                  : catDailyMinor * BigInt(elapsedDays);

                const sharePct =
                  dailyBudgetMinor > 0n
                    ? Number((catDailyMinor * 10000n) / dailyBudgetMinor) / 100
                    : 0;

                const isExpanded = expandedCatKey === env.key;

                const envClean = stripCategoryIcon(env.name);
                const matchedItems = sortedItems.filter((b) => {
                  const p = stripCategoryIcon(b.parentCategoryName || "");
                  const c = stripCategoryIcon(b.categoryName || "");
                  return p === envClean || c === envClean;
                });

                return (
                  <div
                    key={env.key}
                    style={{
                      borderRadius: 12,
                      background: isExpanded ? "rgba(255, 255, 255, 0.04)" : "rgba(255, 255, 255, 0.02)",
                      border: isExpanded
                        ? "1px solid rgba(245, 158, 11, 0.35)"
                        : "1px solid rgba(255, 255, 255, 0.08)",
                      overflow: "hidden",
                      transition: "all 0.2s ease",
                    }}
                  >
                    {/* Category Summary Row */}
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedCatKey(isExpanded ? null : env.key)}
                      style={{
                        width: "100%",
                        background: "transparent",
                        border: "none",
                        color: "inherit",
                        textAlign: "left",
                        padding: "14px 18px",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 12,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 200 }}>
                        <span style={{ fontSize: 26 }}>{env.icon}</span>
                        <div>
                          <div style={{ fontSize: 16, fontWeight: 800, display: "flex", alignItems: "center", gap: 8 }}>
                            <span>{env.name}</span>
                            <span
                              style={{
                                fontSize: 11,
                                padding: "1px 6px",
                                borderRadius: 4,
                                background: "rgba(255, 255, 255, 0.08)",
                                color: "var(--muted)",
                                fontWeight: 500,
                              }}
                            >
                              {matchedItems.length} 項預算
                            </span>
                          </div>
                          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                            {env.desc}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 20, textAlign: "right" }}>
                        <div>
                          <div style={{ fontSize: 11, color: "#fbbf24", fontWeight: 700 }}>
                            每日均攤花費
                          </div>
                          <div style={{ fontSize: 20, fontWeight: 900, fontFamily: "monospace", color: "#fbbf24" }}>
                            <Amount value={catDailyMinor} currency="TWD" />
                            <span style={{ fontSize: 11, fontWeight: 400, color: "var(--muted)" }}> / 天</span>
                          </div>
                          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                            佔總生活成本 <strong>{sharePct.toFixed(1)}%</strong>
                          </div>
                        </div>

                        <div style={{ borderLeft: "1px solid rgba(255, 255, 255, 0.08)", paddingLeft: 16, minWidth: 150 }}>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>
                            截至今日均攤累計已花
                          </div>
                          <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "monospace", color: "#38bdf8" }}>
                            <Amount value={catElapsedMinor} currency="TWD" />
                          </div>
                          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                            全年總預算: <Amount value={BigInt(env.annualBudgetMinor)} currency="TWD" />
                          </div>
                        </div>

                        <span
                          style={{
                            fontSize: 14,
                            color: "var(--muted)",
                            transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)",
                            transition: "transform 0.2s ease",
                          }}
                        >
                          ▼
                        </span>
                      </div>
                    </button>

                    {/* Category Share Bar */}
                    <div style={{ padding: "0 18px 10px" }}>
                      <div
                        style={{
                          height: 5,
                          width: "100%",
                          background: "rgba(255, 255, 255, 0.06)",
                          borderRadius: 3,
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, sharePct)}%`,
                            height: "100%",
                            background: sharePct > 30 ? "#f59e0b" : sharePct > 10 ? "#38bdf8" : "#a5b4fc",
                          }}
                        />
                      </div>
                    </div>

                    {/* Expanded Items List */}
                    {isExpanded && (
                      <div
                        style={{
                          borderTop: "1px solid rgba(255, 255, 255, 0.08)",
                          background: "rgba(0, 0, 0, 0.25)",
                          padding: "14px 18px",
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 4 }}>
                          {env.name} 分類下的預算細項每日均攤明細：
                        </div>

                        {matchedItems.length === 0 ? (
                          <div style={{ fontSize: 12, color: "var(--muted)", padding: "8px 0" }}>
                            目前尚無項目歸屬於此分類。
                          </div>
                        ) : (
                          matchedItems.map((item) => (
                            <div
                              key={item.id}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "10px 14px",
                                borderRadius: 8,
                                background: "rgba(255, 255, 255, 0.03)",
                                border: "1px solid rgba(255, 255, 255, 0.05)",
                                flexWrap: "wrap",
                                gap: 10,
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                <div>
                                  <div style={{ fontSize: 14, fontWeight: 700, color: "var(--fg)" }}>
                                    {item.name}
                                  </div>
                                  <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2, display: "flex", gap: 8 }}>
                                    <span>
                                      {item.allocationType === "fixed_months" ? "固定排程扣款" : "滾動日常預算"}
                                    </span>
                                    {item.categoryName && <span>· {item.categoryName}</span>}
                                  </div>
                                </div>
                              </div>

                              <div style={{ display: "flex", alignItems: "center", gap: 16, textAlign: "right" }}>
                                <div>
                                  <div style={{ fontSize: 11, color: "#fbbf24" }}>每日均攤</div>
                                  <div style={{ fontSize: 16, fontWeight: 800, fontFamily: "monospace", color: "#fbbf24" }}>
                                    <Amount value={item.dailyMinor} currency="TWD" />
                                    <span style={{ fontSize: 10, fontWeight: 400, color: "var(--muted)" }}> / 天</span>
                                  </div>
                                </div>

                                <div style={{ minWidth: 130 }}>
                                  <div style={{ fontSize: 11, color: "var(--muted)" }}>累計已花費 ({elapsedDays}天)</div>
                                  <div style={{ fontSize: 14, fontWeight: 700, fontFamily: "monospace", color: "#38bdf8" }}>
                                    <Amount value={item.elapsedMinor} currency="TWD" />
                                  </div>
                                </div>

                                <div style={{ minWidth: 120 }}>
                                  <div style={{ fontSize: 11, color: "var(--muted)" }}>全年總預算</div>
                                  <div style={{ fontSize: 14, fontWeight: 700, fontFamily: "monospace", color: "var(--fg)" }}>
                                    <Amount value={item.annualAmountMinor} currency={item.currency || "TWD"} />
                                  </div>
                                </div>

                                {onStartEdit && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onStartEdit(item);
                                    }}
                                    className="btn ghost"
                                    style={{ fontSize: 11, padding: "4px 8px" }}
                                  >
                                    編輯
                                  </button>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* View Tab 2: Item Burn Rate Rankings */}
          {activeTab === "rankings" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 2 }}>
                按<strong>每日均攤花費最高到最低</strong>排序，一眼看清吃掉每天最多預算的開銷排行榜：
              </div>

              {sortedItems.map((item, idx) => {
                const rank = idx + 1;
                const isTop3 = rank <= 3;
                const medal = `#${rank}`;
                const rankColor =
                  rank === 1 ? "#fbbf24" : rank === 2 ? "#e2e8f0" : rank === 3 ? "#f59e0b" : "var(--muted)";

                return (
                  <div
                    key={item.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "12px 16px",
                      borderRadius: 10,
                      background: isTop3 ? "rgba(245, 158, 11, 0.05)" : "rgba(255, 255, 255, 0.02)",
                      border: isTop3 ? "1px solid rgba(245, 158, 11, 0.25)" : "1px solid rgba(255, 255, 255, 0.06)",
                      flexWrap: "wrap",
                      gap: 12,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span
                        style={{
                          fontSize: isTop3 ? 15 : 12,
                          fontWeight: 800,
                          width: 32,
                          textAlign: "center",
                          color: rankColor,
                        }}
                      >
                        {medal}
                      </span>
                      <div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: "var(--fg)" }}>
                          {item.name}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2, display: "flex", gap: 8 }}>
                          <span>{item.parentCategoryName || item.categoryName || "未分類"}</span>
                          <span>·</span>
                          <span>佔每日生活費 {item.sharePct.toFixed(1)}%</span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 20, textAlign: "right" }}>
                      <div>
                        <div style={{ fontSize: 11, color: "#fbbf24", fontWeight: 700 }}>每日均攤</div>
                        <div style={{ fontSize: 18, fontWeight: 900, fontFamily: "monospace", color: "#fbbf24" }}>
                          <Amount value={item.dailyMinor} currency="TWD" />
                          <span style={{ fontSize: 11, fontWeight: 400, color: "var(--muted)" }}> / 天</span>
                        </div>
                      </div>

                      <div style={{ minWidth: 140 }}>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>截至今日已花 ({elapsedDays}天)</div>
                        <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "monospace", color: "#38bdf8" }}>
                          <Amount value={item.elapsedMinor} currency="TWD" />
                        </div>
                      </div>

                      <div style={{ minWidth: 130 }}>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>全年總預算</div>
                        <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "monospace", color: "var(--fg)" }}>
                          <Amount value={item.annualAmountMinor} currency={item.currency || "TWD"} />
                        </div>
                      </div>

                      {onStartEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onStartEdit(item);
                          }}
                          className="btn ghost"
                          style={{ fontSize: 11, padding: "4px 8px" }}
                        >
                          編輯
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: "14px 24px",
            borderTop: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            background: "rgba(0, 0, 0, 0.2)",
          }}
        >
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            每天基本生活成本包含房貸本息、日常伙食、水電管理費、稅金保險等全年度規劃。
          </div>
          <button
            type="button"
            className="btn"
            onClick={onClose}
            style={{ fontSize: 13, padding: "6px 18px", fontWeight: 700 }}
          >
            確定關閉
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
