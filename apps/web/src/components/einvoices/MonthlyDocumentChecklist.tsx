"use client";

import React, { useMemo, useRef, useState } from "react";
import { ImportCsvModal } from "@/components/ImportCsvModal";
import { SkeletonTabPanel } from "@/components/Skeleton";
import { FeedbackBanner } from "@/components/ui/FeedbackBanner";
import { fmt, toErrorMessage } from "@/lib/format";
import { trpc } from "@/lib/trpc";

interface AccountOption {
  id: string;
  name: string;
  type: string;
  currency: string;
  cardNumber?: string | null;
}

interface PendingUploadTarget {
  label: string;
  transactionId?: string;
  note: string;
}

interface MonthlyDocumentChecklistProps {
  accounts: AccountOption[];
  onImportEinvoiceFiles: (files: FileList | null) => Promise<void>;
  isImportingEinvoices: boolean;
  onJumpToEinvoiceMonth: (monthKey: string) => void;
}

function shortDate(iso: string | null): string {
  if (!iso) return "—";
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${parts[1]}/${parts[2]}`;
}

export function MonthlyDocumentChecklist({
  accounts,
  onImportEinvoiceFiles,
  isImportingEinvoices,
  onJumpToEinvoiceMonth,
}: MonthlyDocumentChecklistProps) {
  const utils = trpc.useUtils();
  const currentCalendarYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentCalendarYear);
  const [showFutureMonths, setShowFutureMonths] = useState<boolean>(false);
  const [uploadingLabel, setUploadingLabel] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [csvModalState, setCsvModalState] = useState<{
    open: boolean;
    accountId?: string;
    monthKey?: string;
  }>({ open: false });

  const uploadTargetRef = useRef<PendingUploadTarget | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const einvoiceInputRef = useRef<HTMLInputElement | null>(null);

  const checklistQuery = trpc.einvoices.monthlyChecklist.useQuery({ year: selectedYear });

  const refreshChecklist = async () => {
    await Promise.all([
      utils.einvoices.monthlyChecklist.invalidate({ year: selectedYear }),
      utils.attachments.list.invalidate(),
      utils.transactions.invalidate(),
      utils.einvoices.list.invalidate(),
    ]);
  };

  const triggerAttachmentUpload = (target: PendingUploadTarget) => {
    uploadTargetRef.current = target;
    setFeedback(null);
    attachmentInputRef.current?.click();
  };

  const handleAttachmentFileSelected = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    const target = uploadTargetRef.current;
    if (!file || !target) return;

    setUploadingLabel(target.label);
    setFeedback(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("note", target.note);
      if (target.transactionId) {
        formData.append("transactionId", target.transactionId);
      }
      const res = await fetch("/api/attachments", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || "上傳單據失敗");
      }
      setFeedback({ kind: "ok", text: `已上傳「${file.name}」至 ${target.label}` });
      await refreshChecklist();
    } catch (err: unknown) {
      setFeedback({ kind: "err", text: toErrorMessage(err, "上傳單據失敗") });
    } finally {
      setUploadingLabel(null);
      uploadTargetRef.current = null;
      if (attachmentInputRef.current) attachmentInputRef.current.value = "";
    }
  };

  const data = checklistQuery.data;

  const visibleMonths = useMemo(() => {
    if (!data) return [];
    if (showFutureMonths || selectedYear < currentCalendarYear) return data.months;
    return data.months.filter((m) => !m.isFutureMonth);
  }, [data, showFutureMonths, selectedYear, currentCalendarYear]);

  // Reverse chronological within the year so newest / current month is immediately visible at top
  const orderedMonths = useMemo(() => [...visibleMonths].reverse(), [visibleMonths]);

  const yearSummary = useMemo(() => {
    if (!data) return null;
    const activeMonths = data.months.filter((m) => !m.isFutureMonth);

    const cardLatest = data.cardColumns.map((col, idx) => {
      let latest: string | null = null;
      let totalTx = 0;
      for (const m of activeMonths) {
        const cell = m.cards[idx];
        if (!cell) continue;
        totalTx += cell.txCount;
        if (cell.latestRecordDate && (!latest || cell.latestRecordDate > latest)) {
          latest = cell.latestRecordDate;
        }
      }
      return { ...col, latest, totalTx };
    });

    let latestEinvoice: string | null = null;
    let totalEinvoices = 0;
    let totalPayroll = 0;
    let payrollWithPdf = 0;
    let totalVests = 0;
    let vestsWithPdf = 0;

    for (const m of activeMonths) {
      totalEinvoices += m.einvoice.totalCount;
      if (m.einvoice.latestRecordDate && (!latestEinvoice || m.einvoice.latestRecordDate > latestEinvoice)) {
        latestEinvoice = m.einvoice.latestRecordDate;
      }
      for (const pr of m.payroll.records) {
        totalPayroll++;
        if (pr.attachments.length > 0) payrollWithPdf++;
      }
      for (const v of m.rsu.vests) {
        totalVests++;
        if (v.attachments.length > 0) vestsWithPdf++;
      }
    }

    return {
      cardLatest,
      latestEinvoice,
      totalEinvoices,
      totalPayroll,
      payrollWithPdf,
      totalVests,
      vestsWithPdf,
    };
  }, [data]);

  const yearChoices = [currentCalendarYear - 1, currentCalendarYear, currentCalendarYear + 1];

  return (
    <div>
      {/* Hidden upload inputs */}
      <input
        ref={attachmentInputRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp,.heic"
        style={{ display: "none" }}
        onChange={(e) => void handleAttachmentFileSelected(e.target.files)}
      />
      <input
        ref={einvoiceInputRef}
        type="file"
        accept=".csv,text/csv"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          void onImportEinvoiceFiles(e.target.files).then(() => refreshChecklist());
          if (einvoiceInputRef.current) einvoiceInputRef.current.value = "";
        }}
      />

      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>📋 月度單據與帳務總整理</h1>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 3 }}>
            依自然月份盤點各月刷卡明細、載具發票、薪資單與 GSU 確認單；日期均為檔案內最後一筆紀錄時間（非上傳時間）
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div
            style={{
              display: "inline-flex",
              border: "1px solid var(--border)",
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            {yearChoices.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setSelectedYear(y)}
                style={{
                  padding: "6px 12px",
                  fontSize: 13,
                  fontWeight: y === selectedYear ? 700 : 500,
                  background: y === selectedYear ? "rgba(59, 130, 246, 0.2)" : "transparent",
                  color: y === selectedYear ? "#93c5fd" : "var(--muted)",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                {y}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn ghost"
            style={{ border: "1px solid var(--border)", fontSize: 12.5 }}
            onClick={() => setCsvModalState({ open: true })}
          >
            + 匯入刷卡 / 存摺 CSV
          </button>
          <button
            type="button"
            className="btn primary"
            style={{ fontSize: 12.5 }}
            disabled={isImportingEinvoices}
            onClick={() => einvoiceInputRef.current?.click()}
          >
            {isImportingEinvoices ? "匯入中…" : "+ 匯入載具 CSV"}
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <FeedbackBanner tone={feedback.kind === "ok" ? "success" : "error"}>
          {feedback.text}
        </FeedbackBanner>
      )}

      {checklistQuery.isLoading ? (
        <SkeletonTabPanel rows={6} chartHeight={80} />
      ) : checklistQuery.error ? (
        <div className="card" style={{ padding: 16, color: "#fca5a5" }}>
          載入失敗：{checklistQuery.error.message}
        </div>
      ) : !data || !yearSummary ? null : (
        <>
          {/* KPI Summary Cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
              gap: 10,
              marginBottom: 14,
            }}
          >
            {yearSummary.cardLatest.map((c) => (
              <div key={c.accountId} className="card" style={{ padding: "10px 14px" }}>
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>💳 {c.accountName}</div>
                <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
                  {c.latest ? `最新 ${c.latest}` : "尚無紀錄"}
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                  本年度 {c.totalTx} 筆交易
                </div>
              </div>
            ))}

            <div className="card" style={{ padding: "10px 14px" }}>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>🧾 電子發票載具</div>
              <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
                {yearSummary.latestEinvoice ? `最新 ${yearSummary.latestEinvoice}` : "尚無發票"}
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                本年度 {yearSummary.totalEinvoices} 張載具發票
              </div>
            </div>

            <div className="card" style={{ padding: "10px 14px" }}>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>💼 薪資單 PDF 歸檔</div>
              <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
                {yearSummary.totalPayroll > 0
                  ? `${yearSummary.payrollWithPdf} / ${yearSummary.totalPayroll} 期已附檔`
                  : "尚無薪資入帳"}
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                對應每月薪資交易紀錄
              </div>
            </div>

            <div className="card" style={{ padding: "10px 14px" }}>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>📈 GSU Release Confirm</div>
              <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
                {yearSummary.totalVests > 0
                  ? `${yearSummary.vestsWithPdf} / ${yearSummary.totalVests} 期已附檔`
                  : "本年度無歸屬"}
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                依 Vest 日期配對確認單 PDF
              </div>
            </div>
          </div>

          {/* Table Controls */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 8,
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              {uploadingLabel ? `⏳ 正在上傳：${uploadingLabel}…` : "點選已附單據標籤即可開啟預覽"}
            </div>
            {selectedYear === currentCalendarYear && (
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12.5,
                  color: "var(--muted)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={showFutureMonths}
                  onChange={(e) => setShowFutureMonths(e.target.checked)}
                />
                顯示尚未到的未來月份
              </label>
            )}
          </div>

          {/* Monthly Checklist Matrix */}
          <div className="card" style={{ padding: 0, overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 12.5,
                minWidth: 920,
              }}
            >
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid var(--border)",
                    background: "rgba(255, 255, 255, 0.025)",
                    textAlign: "left",
                    color: "var(--muted)",
                    fontSize: 12,
                  }}
                >
                  <th style={{ padding: "10px 12px", width: 96 }}>實際月份</th>
                  {data.cardColumns.map((col) => (
                    <th key={col.accountId} style={{ padding: "10px 12px" }}>
                      💳 {col.accountName}
                    </th>
                  ))}
                  <th style={{ padding: "10px 12px" }}>🧾 載具發票</th>
                  <th style={{ padding: "10px 12px" }}>💼 薪資單</th>
                  <th style={{ padding: "10px 12px" }}>📈 GSU 確認單</th>
                  <th style={{ padding: "10px 12px" }}>🏦 銀行明細 / 其他單據</th>
                </tr>
              </thead>
              <tbody>
                {orderedMonths.map((row) => {
                  const activeBanks = row.banks.filter(
                    (b) => b.txCount > 0 || b.attachments.length > 0,
                  );

                  return (
                    <tr
                      key={row.monthKey}
                      style={{
                        borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                        background: row.isCurrentMonth ? "rgba(59, 130, 246, 0.06)" : undefined,
                        opacity: row.isFutureMonth ? 0.55 : 1,
                        verticalAlign: "top",
                      }}
                    >
                      {/* Month */}
                      <td style={{ padding: "10px 12px", whiteSpace: "nowrap" }}>
                        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{row.monthKey}</div>
                        {row.isCurrentMonth && (
                          <span
                            style={{
                              display: "inline-block",
                              marginTop: 3,
                              fontSize: 10.5,
                              padding: "1px 6px",
                              borderRadius: 999,
                              background: "rgba(59, 130, 246, 0.2)",
                              color: "#93c5fd",
                            }}
                          >
                            本月
                          </span>
                        )}
                        {row.isFutureMonth && (
                          <span style={{ fontSize: 10.5, color: "var(--muted)" }}>未來月份</span>
                        )}
                      </td>

                      {/* Credit Cards */}
                      {row.cards.map((card) => (
                        <td key={card.accountId} style={{ padding: "10px 12px" }}>
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            {card.txCount > 0 ? (
                              <>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <span style={{ fontWeight: 700, color: "#e2e8f0" }}>
                                    最新 {shortDate(card.latestRecordDate)}
                                  </span>
                                  <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                                    ({card.txCount} 筆)
                                  </span>
                                </div>
                                {card.statementTaggedCount > 0 && (
                                  <span
                                    style={{
                                      fontSize: 11,
                                      color: "#86efac",
                                    }}
                                  >
                                    ✓ 帳單標記 {card.statementTaggedCount} 筆
                                  </span>
                                )}
                              </>
                            ) : (
                              <span style={{ color: "var(--muted)" }}>尚無消費明細</span>
                            )}

                            {card.attachments.map((att) => (
                              <a
                                key={att.id}
                                href={`/api/attachments/${att.id}`}
                                target="_blank"
                                rel="noreferrer"
                                title={att.filename}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 4,
                                  fontSize: 11,
                                  color: "#93c5fd",
                                  textDecoration: "none",
                                  maxWidth: 180,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                📄 {att.filename}
                              </a>
                            ))}

                            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                              <button
                                type="button"
                                className="btn ghost"
                                style={{ padding: "2px 6px", fontSize: 11, border: "1px solid var(--border)" }}
                                onClick={() =>
                                  setCsvModalState({
                                    open: true,
                                    accountId: card.accountId,
                                    monthKey: row.monthKey,
                                  })
                                }
                              >
                                + CSV
                              </button>
                              <button
                                type="button"
                                className="btn ghost"
                                style={{ padding: "2px 6px", fontSize: 11, border: "1px solid var(--border)" }}
                                onClick={() =>
                                  triggerAttachmentUpload({
                                    label: `${row.monthKey} ${card.accountName} 帳單`,
                                    note: `[帳單] ${row.monthKey} ${card.accountName}`,
                                  })
                                }
                              >
                                + 帳單PDF
                              </button>
                            </div>
                          </div>
                        </td>
                      ))}

                      {/* E-Invoice */}
                      <td style={{ padding: "10px 12px" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          {row.einvoice.totalCount > 0 ? (
                            <>
                              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                <span style={{ fontWeight: 700, color: "#e2e8f0" }}>
                                  最新 {shortDate(row.einvoice.latestRecordDate)}
                                </span>
                                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                                  ({row.einvoice.totalCount} 張)
                                </span>
                              </div>
                              <div style={{ fontSize: 11 }}>
                                {row.einvoice.unmatchedCount > 0 ? (
                                  <span style={{ color: "#fbbf24" }}>
                                    待核銷 {row.einvoice.unmatchedCount} 張
                                  </span>
                                ) : (
                                  <span style={{ color: "#86efac" }}>✓ 全部已配對</span>
                                )}
                              </div>
                            </>
                          ) : (
                            <span style={{ color: "var(--muted)" }}>尚無載具</span>
                          )}

                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                            <button
                              type="button"
                              className="btn ghost"
                              style={{ padding: "2px 6px", fontSize: 11, border: "1px solid var(--border)" }}
                              disabled={isImportingEinvoices}
                              onClick={() => einvoiceInputRef.current?.click()}
                            >
                              + CSV
                            </button>
                            {row.einvoice.totalCount > 0 && (
                              <button
                                type="button"
                                className="btn ghost"
                                style={{ padding: "2px 6px", fontSize: 11, border: "1px solid var(--border)" }}
                                onClick={() => onJumpToEinvoiceMonth(row.monthKey)}
                              >
                                檢視明細 →
                              </button>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Payroll */}
                      <td style={{ padding: "10px 12px" }}>
                        {row.payroll.records.length === 0 ? (
                          <span style={{ color: "var(--muted)" }}>無入帳紀錄</span>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            {row.payroll.records.map((pr) => (
                              <div key={pr.transactionId} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <span style={{ fontWeight: 700 }}>{shortDate(pr.paidDate)}</span>
                                  <span style={{ fontSize: 11.5, color: "#86efac" }}>
                                    {fmt(BigInt(pr.amountMinor), pr.currency)}
                                  </span>
                                </div>
                                {pr.attachments.length > 0 ? (
                                  pr.attachments.map((att) => (
                                    <a
                                      key={att.id}
                                      href={`/api/attachments/${att.id}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      style={{ fontSize: 11, color: "#93c5fd", textDecoration: "none" }}
                                    >
                                      ✅ {att.filename}
                                    </a>
                                  ))
                                ) : (
                                  <div>
                                    <button
                                      type="button"
                                      className="btn ghost"
                                      style={{
                                        padding: "2px 7px",
                                        fontSize: 11,
                                        border: "1px solid rgba(251, 191, 36, 0.45)",
                                        color: "#fbbf24",
                                      }}
                                      onClick={() =>
                                        triggerAttachmentUpload({
                                          label: `${pr.paidDate} 薪資單`,
                                          transactionId: pr.transactionId,
                                          note: `${row.monthKey} 薪資單`,
                                        })
                                      }
                                    >
                                      + 補傳薪資單 PDF
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      {/* GSU / RSU */}
                      <td style={{ padding: "10px 12px" }}>
                        {row.rsu.vests.length === 0 ? (
                          <span style={{ color: "var(--muted)" }}>本月無歸屬</span>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            {row.rsu.vests.map((v) => (
                              <div key={v.vestId} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <span style={{ fontWeight: 700 }}>{shortDate(v.vestDate)}</span>
                                  <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                                    {v.symbol} {v.quantity}股
                                  </span>
                                </div>
                                {v.attachments.length > 0 ? (
                                  v.attachments.map((att) => (
                                    <a
                                      key={att.id}
                                      href={`/api/attachments/${att.id}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      style={{ fontSize: 11, color: "#93c5fd", textDecoration: "none" }}
                                    >
                                      ✅ {att.filename}
                                    </a>
                                  ))
                                ) : (
                                  <div>
                                    <button
                                      type="button"
                                      className="btn ghost"
                                      style={{
                                        padding: "2px 7px",
                                        fontSize: 11,
                                        border: "1px solid rgba(251, 191, 36, 0.45)",
                                        color: "#fbbf24",
                                      }}
                                      onClick={() =>
                                        triggerAttachmentUpload({
                                          label: `${v.vestDate} ${v.symbol} GSU Release Confirm`,
                                          note: `GSU Release Confirm ${v.vestDate}`,
                                        })
                                      }
                                    >
                                      + 補傳 Confirm PDF
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      {/* Banks & Other Monthly Docs */}
                      <td style={{ padding: "10px 12px" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          {activeBanks.length > 0 ? (
                            activeBanks.map((b) => (
                              <div key={b.accountId} style={{ fontSize: 11.5 }}>
                                <span style={{ color: "#cbd5e1", fontWeight: 600 }}>
                                  {b.accountName.replace("銀行", "")}
                                </span>{" "}
                                {b.txCount > 0 ? (
                                  <span style={{ color: "var(--muted)" }}>
                                    最新 {shortDate(b.latestRecordDate)} ({b.txCount}筆)
                                  </span>
                                ) : (
                                  <span style={{ color: "var(--muted)" }}>已附對帳單</span>
                                )}
                                {b.attachments.map((att) => (
                                  <div key={att.id}>
                                    <a
                                      href={`/api/attachments/${att.id}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      style={{ fontSize: 11, color: "#93c5fd", textDecoration: "none" }}
                                    >
                                      📄 {att.filename}
                                    </a>
                                  </div>
                                ))}
                              </div>
                            ))
                          ) : (
                            <span style={{ color: "var(--muted)", fontSize: 11.5 }}>無銀行明細紀錄</span>
                          )}

                          {row.otherAttachments.map((att) => (
                            <a
                              key={att.id}
                              href={`/api/attachments/${att.id}`}
                              target="_blank"
                              rel="noreferrer"
                              title={att.note ?? att.filename}
                              style={{ fontSize: 11, color: "#93c5fd", textDecoration: "none" }}
                            >
                              📎 {att.filename}
                            </a>
                          ))}

                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                            {data.bankColumns.length > 0 && (
                              <button
                                type="button"
                                className="btn ghost"
                                style={{ padding: "2px 6px", fontSize: 11, border: "1px solid var(--border)" }}
                                onClick={() =>
                                  setCsvModalState({
                                    open: true,
                                    accountId: data.bankColumns[0]?.accountId,
                                    monthKey: row.monthKey,
                                  })
                                }
                              >
                                + 存摺CSV
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn ghost"
                              style={{ padding: "2px 6px", fontSize: 11, border: "1px solid var(--border)" }}
                              onClick={() =>
                                triggerAttachmentUpload({
                                  label: `${row.monthKey} 其他單據`,
                                  note: `[月度單據] ${row.monthKey}`,
                                })
                              }
                            >
                              + 單據PDF
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Statement CSV Import Modal */}
      <ImportCsvModal
        isOpen={csvModalState.open}
        onClose={() => setCsvModalState({ open: false })}
        onSuccess={() => void refreshChecklist()}
        accounts={accounts}
        defaultAccountId={csvModalState.accountId}
        defaultMonth={csvModalState.monthKey}
      />
    </div>
  );
}
