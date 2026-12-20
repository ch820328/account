"use client";

import { useEffect } from "react";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[AppError boundary]", error);
  }, [error]);

  return (
    <div
      style={{
        minHeight: "65vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <div
        className="card"
        style={{
          maxWidth: 480,
          width: "100%",
          padding: 24,
          border: "1px solid rgba(239, 68, 68, 0.35)",
          background: "rgba(239, 68, 68, 0.05)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <span style={{ color: "#ef4444", fontSize: 12 }}>●</span>
          <h2 style={{ margin: 0, fontSize: 18 }}>頁面發生未預期錯誤</h2>
        </div>
        <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, marginTop: 0 }}>
          系統在渲染此頁面時發生異常，您的資料庫與帳務資料未受影響。請嘗試重新載入此區塊，或返回收支看板。
        </p>
        {error?.message && (
          <pre
            style={{
              fontSize: 11.5,
              padding: "8px 10px",
              borderRadius: 6,
              background: "rgba(0, 0, 0, 0.35)",
              color: "#fca5a5",
              overflowX: "auto",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              marginBottom: 16,
            }}
          >
            {error.message}
          </pre>
        )}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              window.location.href = "/";
            }}
          >
            返回收支看板
          </button>
          <button type="button" className="btn" onClick={() => reset()}>
            重試
          </button>
        </div>
      </div>
    </div>
  );
}
