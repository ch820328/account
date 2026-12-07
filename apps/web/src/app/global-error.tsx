"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-Hant">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0b0f17",
          color: "#f8fafc",
          fontFamily: "system-ui, -apple-system, sans-serif",
          padding: 24,
        }}
      >
        <div
          style={{
            maxWidth: 460,
            width: "100%",
            padding: 24,
            borderRadius: 12,
            border: "1px solid rgba(239, 68, 68, 0.35)",
            background: "#121826",
          }}
        >
          <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>系統發生嚴重錯誤</h2>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: "#94a3b8", lineHeight: 1.6 }}>
            {error?.message || "應用程式載入異常，請嘗試重新整理頁面。"}
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                border: "1px solid rgba(255,255,255,0.15)",
                background: "transparent",
                color: "#f8fafc",
                cursor: "pointer",
              }}
            >
              重新整理
            </button>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: "8px 16px",
                borderRadius: 8,
                border: "none",
                background: "#6366f1",
                color: "#fff",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              重試
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
