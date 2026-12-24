"use client";

import dynamic from "next/dynamic";
import { DatePicker } from "@/components/DatePicker";
import { SkeletonPayrollPage, SkeletonTabPanel } from "@/components/Skeleton";
import { useSession } from "@/lib/auth-client";

const PayrollTab = dynamic(
  () => import("@/components/schedule/PayrollTab").then((m) => m.PayrollTab),
  { loading: () => <SkeletonTabPanel rows={5} chartHeight={0} /> },
);
const RsuTab = dynamic(
  () => import("@/components/schedule/RsuTab").then((m) => m.RsuTab),
  { loading: () => <SkeletonTabPanel rows={5} chartHeight={140} /> },
);
import { trpc } from "@/lib/trpc";
import { computeHireDateProration, parsePerfCutoffMmdd } from "@acc/core/rsu-math";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { usePersistentTab } from "@/lib/use-persistent-tab";

type JobTab = "google_swe";
type SubTab = "payroll" | "rsu";

const VALID_JOB_TABS = ["google_swe"] as const;
const VALID_SUB_TABS = ["payroll", "rsu"] as const;

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const PAYDAY_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: "payroll", label: "薪資單" },
  { id: "rsu", label: "GSU 限制型股票" },
];

type SettingsDraft = {
  hireDate: string;
  cutoffMonth: number;
  cutoffDay: number;
  paydayDay: number;
  bonusRatePct: string;
  bonusMonth: number;
  annualRaisePct: string;
  raiseMonth: number;
  annualRefreshRsuUsd: string;
  refreshRsuStartYear: number;
  refreshRsuFirstVestMonth: number;
  refreshRsuRatios: [string, string, string, string];
};

function maxDaysInMonth(month: number): number {
  return new Date(Date.UTC(2025, month, 0)).getUTCDate();
}

export default function PayrollPage() {
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const utils = trpc.useUtils();

  const [jobTab, setJobTab] = usePersistentTab<JobTab>("tab:payroll:job", VALID_JOB_TABS, "google_swe");
  const [subTab, setSubTab] = usePersistentTab<SubTab>("tab:payroll", VALID_SUB_TABS, "payroll");

  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery(undefined, {
    enabled: !!session?.user,
  });

  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const saveSettingsMutation = trpc.budgets.setCompensationAssumptions.useMutation({
    onSuccess: async () => {
      setSaveError(null);
      await Promise.all([
        utils.budgets.invalidate(),
        utils.annualBudgets.invalidate(),
        utils.transactions.invalidate(),
        utils.accounts.invalidate(),
        utils.netWorth.invalidate(),
        utils.payroll.list.invalidate(),
        utils.rsu.list.invalidate(),
      ]);
      setDraft(null);
      setSavedNotice("已儲存 Google SWE 職位設定與發薪結算日，薪資單、GSU、月度／年度預算已同步重算");
      setTimeout(() => setSavedNotice(null), 4000);
    },
    onError: (err) => {
      setSaveError(err.message || "儲存職位設定失敗，請稍後再試");
    },
  });

  // Honor ?tab=rsu or ?tab=payroll deep links
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get("tab");
    if (t === "rsu" || t === "payroll") {
      setSubTab(t);
    }
  }, [setSubTab]);

  useEffect(() => {
    if (!isPending && !session?.user) router.replace("/login");
  }, [isPending, session, router]);

  const saved: SettingsDraft = useMemo(() => {
    const d = assumptionsQuery.data;
    const cutoff = parsePerfCutoffMmdd(d?.perfCutoffMmdd);
    const ratios = d?.refreshRsuRatios ?? [38, 32, 20, 10];
    return {
      hireDate: d?.hireDate ?? "",
      cutoffMonth: cutoff.month,
      cutoffDay: cutoff.day,
      paydayDay: d?.paydayDay ?? 25,
      bonusRatePct: String(d?.bonusRatePct ?? 15),
      bonusMonth: d?.bonusMonth ?? 3,
      annualRaisePct: String(d?.annualRaisePct ?? 0),
      raiseMonth: d?.raiseMonth ?? 3,
      annualRefreshRsuUsd: String(d?.annualRefreshRsuUsd ?? 0),
      refreshRsuStartYear: d?.refreshRsuStartYear ?? new Date().getFullYear() + 1,
      refreshRsuFirstVestMonth: d?.refreshRsuFirstVestMonth ?? 4,
      refreshRsuRatios: [String(ratios[0]), String(ratios[1]), String(ratios[2]), String(ratios[3])],
    };
  }, [assumptionsQuery.data]);

  const form = draft ?? saved;

  const updateForm = (patch: Partial<SettingsDraft>) => {
    setDraft((prev) => ({ ...(prev ?? saved), ...patch }));
  };

  const effectiveCutoffMmdd = `${String(form.cutoffMonth).padStart(2, "0")}-${String(
    Math.min(form.cutoffDay, maxDaysInMonth(form.cutoffMonth)),
  ).padStart(2, "0")}`;

  const ratioNums: [number, number, number, number] = [
    Math.max(0, Number(form.refreshRsuRatios[0]) || 0),
    Math.max(0, Number(form.refreshRsuRatios[1]) || 0),
    Math.max(0, Number(form.refreshRsuRatios[2]) || 0),
    Math.max(0, Number(form.refreshRsuRatios[3]) || 0),
  ];
  const ratioSum = ratioNums[0] + ratioNums[1] + ratioNums[2] + ratioNums[3];

  const isDirty = useMemo(() => {
    if (!draft) return false;
    return (
      draft.hireDate !== saved.hireDate ||
      draft.cutoffMonth !== saved.cutoffMonth ||
      draft.cutoffDay !== saved.cutoffDay ||
      draft.paydayDay !== saved.paydayDay ||
      draft.bonusRatePct !== saved.bonusRatePct ||
      draft.bonusMonth !== saved.bonusMonth ||
      draft.annualRaisePct !== saved.annualRaisePct ||
      draft.raiseMonth !== saved.raiseMonth ||
      draft.annualRefreshRsuUsd !== saved.annualRefreshRsuUsd ||
      draft.refreshRsuStartYear !== saved.refreshRsuStartYear ||
      draft.refreshRsuFirstVestMonth !== saved.refreshRsuFirstVestMonth ||
      draft.refreshRsuRatios.join(",") !== saved.refreshRsuRatios.join(",")
    );
  }, [draft, saved]);

  // Identify the first reward year that receives a prorated cycle based on hireDate & perfCutoffMmdd
  const { firstProrationYear, proration } = useMemo(() => {
    const hireDateStr = form.hireDate.trim();
    if (!hireDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(hireDateStr)) {
      const yr = form.refreshRsuStartYear;
      return {
        firstProrationYear: yr,
        proration: computeHireDateProration(null, yr, effectiveCutoffMmdd),
      };
    }
    const hireYear = Number(hireDateStr.slice(0, 4));
    for (const candidate of [hireYear, hireYear + 1, hireYear + 2]) {
      const p = computeHireDateProration(hireDateStr, candidate, effectiveCutoffMmdd);
      if (p.daysWorked > 0) {
        return { firstProrationYear: candidate, proration: p };
      }
    }
    return {
      firstProrationYear: hireYear + 1,
      proration: computeHireDateProration(hireDateStr, hireYear + 1, effectiveCutoffMmdd),
    };
  }, [form.hireDate, form.refreshRsuStartYear, effectiveCutoffMmdd]);

  const handleSave = () => {
    const clampedDay = Math.max(1, Math.min(maxDaysInMonth(form.cutoffMonth), Math.round(form.cutoffDay) || 1));
    const cutoffMmdd = `${String(form.cutoffMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
    const hireDateVal =
      form.hireDate.trim() && /^\d{4}-\d{2}-\d{2}$/.test(form.hireDate.trim())
        ? form.hireDate.trim()
        : null;
    saveSettingsMutation.mutate({
      hireDate: hireDateVal,
      perfCutoffMmdd: cutoffMmdd,
      paydayDay: Math.max(1, Math.min(31, Math.round(form.paydayDay) || 25)),
      bonusRatePct: Math.max(0, Math.min(100, Number(form.bonusRatePct) || 0)),
      bonusMonth: form.bonusMonth,
      annualRaisePct: Math.max(0, Math.min(50, Number(form.annualRaisePct) || 0)),
      raiseMonth: form.raiseMonth,
      annualRefreshRsuUsd: Math.max(0, Math.min(5_000_000, Number(form.annualRefreshRsuUsd.replace(/,/g, "")) || 0)),
      refreshRsuStartYear: firstProrationYear,
      refreshRsuFirstVestMonth: form.refreshRsuFirstVestMonth,
      refreshRsuRatios: ratioNums,
    });
  };

  if (isPending || !session?.user) {
    return (
      <>
        <SkeletonPayrollPage />
      </>
    );
  }

  const refreshUsdNum = Math.max(0, Number(form.annualRefreshRsuUsd.replace(/,/g, "")) || 0);

  const tileStyle: React.CSSProperties = {
    background: "rgba(0, 0, 0, 0.28)",
    border: "1px solid rgba(255, 255, 255, 0.09)",
    borderRadius: 10,
    padding: "11px 13px",
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    gap: 8,
  };

  const labelStyle: React.CSSProperties = {
    fontSize: 12,
    fontWeight: 700,
    color: "#bae6fd",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 6,
  };

  const numInputStyle: React.CSSProperties = {
    height: 34,
    padding: "4px 8px",
    fontFamily: "monospace",
    fontWeight: 800,
    fontSize: 13.5,
    borderRadius: 7,
    background: "rgba(0, 0, 0, 0.45)",
    border: "1px solid rgba(255, 255, 255, 0.16)",
    color: "#f8fafc",
    textAlign: "right",
  };

  const selectStyle: React.CSSProperties = {
    height: 34,
    padding: "4px 8px",
    fontFamily: "monospace",
    fontWeight: 700,
    fontSize: 13,
    borderRadius: 7,
    background: "rgba(0, 0, 0, 0.45)",
    border: "1px solid rgba(255, 255, 255, 0.16)",
    color: "#f8fafc",
  };

  return (
    <>
      <div className="container">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            flexWrap: "wrap",
            marginBottom: 16,
          }}
        >
          <h2 style={{ margin: 0, whiteSpace: "nowrap" }}>薪資管理</h2>

          {/* Level 1: Employer / Role Tab (Google SWE) */}
          <div className="seg" style={{ margin: 0 }}>
            <button
              type="button"
              className={jobTab === "google_swe" ? "active" : ""}
              onClick={() => setJobTab("google_swe")}
              style={{ fontWeight: 700, padding: "7px 16px" }}
            >
              Google SWE
            </button>
          </div>
        </div>

        {/* Google SWE Top-Level Compensation Rules Card */}
        {jobTab === "google_swe" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div
              className="card"
              style={{
                margin: 0,
                padding: "16px 18px",
                borderLeft: "4px solid #38bdf8",
                background:
                  "linear-gradient(135deg, rgba(56, 189, 248, 0.08) 0%, rgba(15, 23, 42, 0.94) 60%)",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              {/* Title + Save Action */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    fontSize: 16,
                    fontWeight: 800,
                    color: "#f8fafc",
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <span>Google SWE 薪酬規則設定</span>
                  <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                    每月 {form.paydayDay} 號發薪結算 · 考績結算 {form.cutoffMonth}/{form.cutoffDay} · {form.bonusMonth}月獎金 {form.bonusRatePct}% ·{" "}
                    {form.raiseMonth}月調薪 {form.annualRaisePct}% ·{" "}
                    {refreshUsdNum > 0
                      ? `${form.refreshRsuFirstVestMonth}月 Refresh US$${refreshUsdNum.toLocaleString()}`
                      : "Refresh 關閉"}
                  </span>
                </div>

                <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  {isDirty && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => setDraft(null)}
                      style={{ padding: "5px 10px", fontSize: 12 }}
                    >
                      還原
                    </button>
                  )}
                  <button
                    type="button"
                    className={isDirty ? "btn primary sm" : "btn ghost sm"}
                    disabled={saveSettingsMutation.isPending || !isDirty}
                    onClick={handleSave}
                    style={{
                      padding: "6px 14px",
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: isDirty ? undefined : "#94a3b8",
                      border: isDirty ? undefined : "1px solid rgba(255, 255, 255, 0.14)",
                    }}
                  >
                    {saveSettingsMutation.isPending ? "儲存中…" : "儲存職位設定"}
                  </button>
                </div>
              </div>

              {/* Clean 2-Zone Layout: Left = Vertical Date Criteria (2 rows) | Right = Top Cash (Bonus/Raise) + Bottom GSU (Amount+Month / Ratios) */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 12,
                  alignItems: "stretch",
                }}
              >
                {/* Left Column: Single Combined Box for Hire Date + Annual Performance Cutoff Date */}
                <div
                  style={{
                    ...tileStyle,
                    flex: "0.95 1 220px",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  {/* Hire Date */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={labelStyle}>
                      <span>入職日期</span>
                      {form.hireDate && (
                        <button
                          type="button"
                          className="btn ghost sm"
                          onClick={() => updateForm({ hireDate: "" })}
                          style={{ padding: "1px 7px", fontSize: 11 }}
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <DatePicker
                      fullWidth
                      value={form.hireDate}
                      onChange={(val) => updateForm({ hireDate: val })}
                    />
                  </div>

                  <div style={{ borderTop: "1px solid rgba(255, 255, 255, 0.08)" }} />

                  {/* Performance Cutoff Date (Calendar DatePicker storing MM-DD) */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={labelStyle}>
                      <span>考績結算日（每年）</span>
                    </div>
                    <DatePicker
                      fullWidth
                      value={`${(form.hireDate && /^\d{4}/.test(form.hireDate) ? form.hireDate.slice(0, 4) : String(new Date().getFullYear()))}-${effectiveCutoffMmdd}`}
                      displayValue={`每年 ${form.cutoffMonth} 月 ${form.cutoffDay} 日`}
                      onChange={(val) => {
                        const parts = val.split("-");
                        const m = Number(parts[1]);
                        const d = Number(parts[2]);
                        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
                          updateForm({
                            cutoffMonth: m,
                            cutoffDay: Math.min(d, maxDaysInMonth(m)),
                          });
                        }
                      }}
                    />
                  </div>

                  <div style={{ borderTop: "1px solid rgba(255, 255, 255, 0.08)" }} />

                  {/* Payday Cutoff Day (Accounting/Budget Cycle Boundary from 2027) */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ ...labelStyle, color: "#7dd3fc" }}>
                      <span>每月發薪／預算結算日</span>
                    </div>
                    <select
                      aria-label="每月發薪結算日"
                      value={form.paydayDay}
                      onChange={(e) => updateForm({ paydayDay: Number(e.target.value) || 25 })}
                      style={{ ...selectStyle, width: "100%" }}
                    >
                      {PAYDAY_DAYS.map((day) => (
                        <option key={day} value={day}>
                          每月 {day} 號（{day === 1 ? "同曆月 1～月底" : `${day} 日～隔月 ${day - 1} 日`}）
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Right Column: 2x2 Grid (Row 1: Bonus + Raise | Row 2: Refresh GSU Amount+Month + 4Y Ratios) */}
                <div
                  style={{
                    flex: "2.4 1 520px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  {/* Right Row 1: Bonus & Annual Raise */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
                      gap: 10,
                      flex: 1,
                    }}
                  >
                    {/* R1-1: Bonus % + Payout Month */}
                    <div style={tileStyle}>
                      <div style={{ ...labelStyle, color: "#fde68a" }}>
                        <span>獎金比例與發放月</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.5}
                          value={form.bonusRatePct}
                          onChange={(e) => updateForm({ bonusRatePct: e.target.value })}
                          style={{ ...numInputStyle, width: 76 }}
                        />
                        <span style={{ fontWeight: 700, color: "#fde68a", fontSize: 13 }}>%</span>
                        <select
                          value={form.bonusMonth}
                          onChange={(e) => updateForm({ bonusMonth: Number(e.target.value) || 3 })}
                          style={{ ...selectStyle, flex: 1 }}
                        >
                          {MONTHS.map((m) => (
                            <option key={m} value={m}>
                              {m} 月發放
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* R1-2: Annual Raise % + Effective Month */}
                    <div style={tileStyle}>
                      <div style={{ ...labelStyle, color: "#6ee7b7" }}>
                        <span>年度調薪與生效月</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step={0.5}
                          value={form.annualRaisePct}
                          onChange={(e) => updateForm({ annualRaisePct: e.target.value })}
                          style={{ ...numInputStyle, width: 76 }}
                        />
                        <span style={{ fontWeight: 700, color: "#6ee7b7", fontSize: 13 }}>%</span>
                        <select
                          value={form.raiseMonth}
                          onChange={(e) => updateForm({ raiseMonth: Number(e.target.value) || 3 })}
                          style={{ ...selectStyle, flex: 1 }}
                        >
                          {MONTHS.map((m) => (
                            <option key={m} value={m}>
                              {m} 月生效
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Right Row 2: Refresh GSU (Amount + Start Year/Month) & 4-Year Ratios */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
                      gap: 10,
                      flex: 1,
                    }}
                  >
                    {/* R2-1: Refresh GSU USD + Payout Month */}
                    <div style={tileStyle}>
                      <div style={{ ...labelStyle, color: "#d8b4fe" }}>
                        <span>每年 GSU 平均金額 (Refresh) 與發放月</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <span className="muted" style={{ fontSize: 12.5, fontWeight: 700 }}>
                          US$
                        </span>
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          title="填 0 即關閉每年模擬 Refresh GSU"
                          value={form.annualRefreshRsuUsd}
                          onChange={(e) => updateForm({ annualRefreshRsuUsd: e.target.value })}
                          style={{ ...numInputStyle, width: 108 }}
                        />
                        <select
                          aria-label="Refresh 發放月"
                          value={form.refreshRsuFirstVestMonth}
                          onChange={(e) => updateForm({ refreshRsuFirstVestMonth: Number(e.target.value) || 4 })}
                          style={{ ...selectStyle, flex: 1 }}
                        >
                          {MONTHS.map((m) => (
                            <option key={m} value={m}>
                              {m} 月發放
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* R2-2: GSU 4-Year Vesting Ratios */}
                    <div style={tileStyle}>
                      <div style={{ ...labelStyle, color: "#d8b4fe" }}>
                        <span>GSU 4 年歸屬比例（%）</span>
                        <span style={{ fontSize: 11.5, color: ratioSum === 100 ? "#34d399" : "#fbbf24" }}>
                          總和 {ratioSum}%
                        </span>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}>
                        {[0, 1, 2, 3].map((idx) => (
                          <div key={idx} style={{ position: "relative" }}>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              aria-label={`第${idx + 1}年比例`}
                              placeholder={`Y${idx + 1}`}
                              value={form.refreshRsuRatios[idx]}
                              onChange={(e) => {
                                const next = [...form.refreshRsuRatios] as [string, string, string, string];
                                next[idx] = e.target.value;
                                updateForm({ refreshRsuRatios: next });
                              }}
                              style={{ ...numInputStyle, textAlign: "center", width: "100%", padding: "4px 2px" }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Live First-Cycle Proration Banner */}
              <div
                style={{
                  fontSize: 12,
                  color: form.hireDate && proration.isProrated ? "#fbbf24" : "var(--muted)",
                  background:
                    form.hireDate && proration.isProrated
                      ? "rgba(245, 158, 11, 0.1)"
                      : "rgba(255, 255, 255, 0.03)",
                  border:
                    form.hireDate && proration.isProrated
                      ? "1px solid rgba(245, 158, 11, 0.3)"
                      : "1px solid rgba(255, 255, 255, 0.06)",
                  borderRadius: 8,
                  padding: "8px 12px",
                  lineHeight: 1.5,
                }}
              >
                {form.hireDate && proration.isProrated
                  ? `入職 ${form.hireDate} ～ 考績結算 ${form.cutoffMonth}/${form.cutoffDay}（在職 ${proration.daysWorked}/${proration.daysInYear} 天 ＝ ${(proration.factor * 100).toFixed(1)}%）→ ${firstProrationYear} 首次「${form.bonusMonth}月獎金」、「${form.raiseMonth}月調薪」、「${form.refreshRsuFirstVestMonth}月 Refresh GSU」皆自動折算為 ${(proration.factor * 100).toFixed(1)}%（${firstProrationYear + 1} 年起恢復 100% 全額）`
                  : form.hireDate
                    ? `入職日 ${form.hireDate} · 考績結算 ${form.cutoffMonth}/${form.cutoffDay}（已滿完整考核週期，100% 全額計算）`
                    : "尚未設定入職日期（設定後系統會依考績結算日自動折算首次獎金、調薪與 Refresh GSU）"}
              </div>

              {saveError && (
                <div style={{ fontSize: 12, fontWeight: 700, color: "#fca5a5" }}>
                  ⚠ {saveError}
                </div>
              )}

              {savedNotice && (
                <div style={{ fontSize: 12, fontWeight: 700, color: "#34d399" }}>
                  ✓ {savedNotice}
                </div>
              )}
            </div>

            {/* Level 2: Sub-tabs (2 Large Equal-Width Full-Row Buttons, matching Budgets page) */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: 12,
              }}
            >
              {SUB_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`chip${subTab === t.id ? " chip-on" : ""}`}
                  onClick={() => setSubTab(t.id)}
                  style={{
                    width: "100%",
                    fontSize: 15,
                    padding: "13px 20px",
                    fontWeight: 700,
                    borderRadius: 10,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {subTab === "payroll" && <PayrollTab />}
            {subTab === "rsu" && <RsuTab />}
          </div>
        )}
      </div>
    </>
  );
}
