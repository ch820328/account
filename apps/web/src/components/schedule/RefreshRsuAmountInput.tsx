"use client";

import React, { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";

interface RefreshRsuAmountInputProps {
  currentUsd: number;
  label?: string;
}

/**
 * Shared inline editor for `forecast_settings.annual_refresh_rsu_usd` ("每年 GSU 平均金額 (Refresh)").
 * Auto-saves on blur / Enter and invalidates compensation, budgets, tax, and RSU queries.
 */
export function RefreshRsuAmountInput({
  currentUsd,
  label = "GSU 平均金額（每年 Refresh）",
}: RefreshRsuAmountInputProps) {
  const utils = trpc.useUtils();
  const [draft, setDraft] = useState<string>(String(Math.round(currentUsd || 0)));
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(String(Math.round(currentUsd || 0)));
  }, [currentUsd]);

  const updateMutation = trpc.budgets.setCompensationAssumptions.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.budgets.getCompensationAssumptions.invalidate(),
        utils.budgets.list.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.annualBudgets.getTaxWorkspace.invalidate(),
        utils.rsu.list.invalidate(),
      ]);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    },
  });

  const commit = () => {
    const parsed = Math.max(0, Math.min(5_000_000, Math.round(Number(draft.replace(/,/g, "")) || 0)));
    setDraft(String(parsed));
    if (parsed !== Math.round(currentUsd || 0)) {
      updateMutation.mutate({ annualRefreshRsuUsd: parsed });
    }
  };

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <span style={{ fontSize: 11.5, fontWeight: 700, color: "#e9d5ff" }}>{label}：</span>
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          background: "rgba(0, 0, 0, 0.35)",
          border: "1px solid rgba(192, 132, 252, 0.4)",
          borderRadius: 6,
          padding: "2px 7px",
        }}
      >
        <span style={{ fontSize: 11, color: "#c084fc", fontWeight: 700 }}>US$</span>
        <input
          type="number"
          min={0}
          step={1000}
          aria-label={label}
          title="調整每年模擬 Refresh GSU 基準金額（US$），填 0 即關閉；首年會依入職日自動折算"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
          style={{
            width: 82,
            background: "transparent",
            border: "none",
            color: "#f8fafc",
            fontFamily: "monospace",
            fontSize: 12.5,
            fontWeight: 700,
            textAlign: "right",
            outline: "none",
          }}
        />
      </div>
      {updateMutation.isPending && (
        <span style={{ fontSize: 10.5, color: "#93c5fd", fontWeight: 600 }}>儲存中…</span>
      )}
      {savedNotice && !updateMutation.isPending && (
        <span style={{ fontSize: 10.5, color: "#34d399", fontWeight: 600 }}>✓ 已儲存</span>
      )}
    </div>
  );
}
