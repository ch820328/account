import React from "react";

/** Shimmer placeholder block shown while data loads. */
export function Skeleton({
  width = "100%",
  height = 16,
  radius = 8,
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number;
  style?: React.CSSProperties;
}) {
  return (
    <span
      className="skeleton"
      style={{ display: "inline-block", width, height, borderRadius: radius, ...style }}
      aria-hidden
    />
  );
}

/** Subtle inline pulsing indicator shown while refreshing data with cached content still visible. */
export function InlineFetchingBadge({ label = "更新中…" }: { label?: string }) {
  return (
    <span className="fetching-pill" role="status" aria-live="polite">
      <span className="loading-dot" />
      <span>{label}</span>
    </span>
  );
}

/** A card-shaped skeleton with a title line and a large stat line. */
export function SkeletonCard({ height }: { height?: number }) {
  return (
    <div
      className="ff3-card"
      style={{
        padding: "16px 18px",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        ...(height ? { minHeight: height } : {}),
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Skeleton width={96} height={13} />
        <Skeleton width={52} height={18} radius={5} />
      </div>
      <Skeleton width="62%" height={26} />
      <Skeleton width="78%" height={12} />
    </div>
  );
}

/** A few skeleton list rows. */
export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="list" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          className="ff3-card"
          key={i}
          style={{
            padding: "12px 16px",
            border: "1px solid rgba(255, 255, 255, 0.06)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1, minWidth: 0 }}>
            <Skeleton width={i % 2 === 0 ? "48%" : "36%"} height={15} />
            <Skeleton width={i % 2 === 0 ? "30%" : "22%"} height={11} />
          </div>
          <Skeleton width={88} height={18} />
        </div>
      ))}
    </div>
  );
}

/** Tab panel skeleton used as dynamic import loading fallback. */
export function SkeletonTabPanel({ rows = 5, chartHeight = 220 }: { rows?: number; chartHeight?: number }) {
  return (
    <div
      className="ff3-card"
      style={{
        padding: "20px 22px",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Skeleton width={210} height={18} />
          <Skeleton width={300} height={12} />
        </div>
        <Skeleton width={130} height={32} radius={7} />
      </div>
      {chartHeight > 0 && <Skeleton width="100%" height={chartHeight} radius={10} />}
      <SkeletonList rows={rows} />
    </div>
  );
}

/** Standard glass page header banner skeleton. */
export function SkeletonPageHeader({ rightWidth = 180 }: { rightWidth?: number }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 16,
        marginBottom: 18,
        padding: "16px 20px",
        background: "rgba(255, 255, 255, 0.03)",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        borderRadius: 12,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <Skeleton width={220} height={24} />
        <Skeleton width={320} height={13} />
      </div>
      <Skeleton width={rightWidth} height={36} radius={8} />
    </div>
  );
}

/** Responsive KPI card grid skeleton. */
export function SkeletonStatGrid({
  count = 4,
  minWidth = 200,
}: {
  count?: number;
  minWidth?: number;
}) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(auto-fit, minmax(${minWidth}px, 1fr))`,
        gap: 12,
        marginBottom: 18,
      }}
    >
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}

/** Dashboard (/) full-layout skeleton matching actual layout: header + 6-col pending strip + 3 KPI cards + Sankey + Accounts + Dual transactions. */
export function SkeletonDashboard() {
  return (
    <div style={{ width: "100%", margin: "0 auto", padding: "20px 4px 90px" }}>
      {/* Page Title & Month/Currency Bar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Skeleton width={230} height={26} />
          <Skeleton width={210} height={13} />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Skeleton width={120} height={36} radius={8} />
          <Skeleton width={170} height={38} radius={8} />
          <Skeleton width={110} height={38} radius={8} />
        </div>
      </div>

      {/* Pending Fixed Expenses Strip (6-col grid) */}
      <div
        className="ff3-card"
        style={{
          marginBottom: 20,
          border: "1px solid rgba(245, 158, 11, 0.22)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Skeleton width={190} height={18} />
            <Skeleton width={70} height={20} radius={10} />
          </div>
          <Skeleton width={250} height={13} />
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))",
            gap: 10,
          }}
        >
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              style={{
                padding: "11px 13px",
                borderRadius: 10,
                background: "rgba(255, 255, 255, 0.025)",
                border: "1px solid rgba(255, 255, 255, 0.07)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Skeleton width={76} height={15} />
                <Skeleton width={56} height={16} />
              </div>
              <Skeleton width="68%" height={11} />
              <Skeleton width="55%" height={11} />
            </div>
          ))}
        </div>
      </div>

      {/* 3 KPI Stat Cards (Expense, Income, Projected Balance) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 12,
          marginBottom: 20,
        }}
      >
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="ff3-card"
            style={{
              padding: "12px 14px",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Skeleton width={135} height={15} />
              <Skeleton width={96} height={22} />
            </div>
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                borderRadius: 6,
                padding: "7px 10px",
                display: "flex",
                flexDirection: "column",
                gap: 7,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <Skeleton width={108} height={12} />
                <Skeleton width={70} height={12} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <Skeleton width={116} height={12} />
                <Skeleton width={74} height={12} />
              </div>
            </div>
            <Skeleton width="100%" height={4} radius={2} />
          </div>
        ))}
      </div>

      {/* Full-Width Cashflow Sankey & Major Category Breakdown */}
      <div
        className="ff3-card"
        style={{
          marginBottom: 24,
          border: "1px solid rgba(255, 255, 255, 0.08)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <Skeleton width={260} height={18} />
          <Skeleton width={140} height={28} radius={6} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}>
          <Skeleton width="100%" height={54} radius={8} />
          <Skeleton width="100%" height={54} radius={8} />
          <Skeleton width="100%" height={54} radius={8} />
          <Skeleton width="100%" height={54} radius={8} />
        </div>
        <Skeleton width="100%" height={260} radius={10} />
      </div>

      {/* Dual-Column Recent Transactions Preview */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))", gap: 20 }}>
        <div className="ff3-card" style={{ margin: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <Skeleton width={160} height={18} />
          <SkeletonList rows={4} />
        </div>
        <div className="ff3-card" style={{ margin: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <Skeleton width={170} height={18} />
          <SkeletonList rows={4} />
        </div>
      </div>
    </div>
  );
}

/** Budgets (/budgets) skeleton: header + 6 KPI strip + 6-tab bar + panel area. */
export function SkeletonBudgetsPage() {
  return (
    <div className="container" style={{ maxWidth: 1480, paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={190} />
      <SkeletonStatGrid count={6} minWidth={195} />

      {/* 6 Annual Tabs */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 10,
          marginBottom: 18,
        }}
      >
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} width="100%" height={42} radius={9} />
        ))}
      </div>

      <SkeletonTabPanel rows={4} chartHeight={260} />
    </div>
  );
}

/** Payroll (/payroll) skeleton: header + 2-zone Compensation Rules panel + 2 tabs + content. */
export function SkeletonPayrollPage() {
  return (
    <div className="container" style={{ maxWidth: 1400, paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={150} />

      {/* 2-Zone Google SWE Compensation Rules Panel */}
      <div
        className="ff3-card"
        style={{
          padding: "16px 18px",
          marginBottom: 18,
          border: "1px solid rgba(56, 189, 248, 0.2)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Skeleton width={230} height={18} />
          <Skeleton width={110} height={32} radius={7} />
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: 12,
          }}
        >
          <Skeleton width="100%" height={138} radius={10} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Skeleton width="100%" height={64} radius={10} />
            <Skeleton width="100%" height={64} radius={10} />
            <Skeleton width="100%" height={64} radius={10} />
            <Skeleton width="100%" height={64} radius={10} />
          </div>
        </div>
      </div>

      {/* 2 Sub-Tabs (薪資單 / GSU 限制型股票) */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <Skeleton width={120} height={38} radius={8} />
        <Skeleton width={150} height={38} radius={8} />
      </div>

      <SkeletonList rows={5} />
    </div>
  );
}

/** Reports (/reports) skeleton: header + 2 mode tabs + 5 KPI cards + chart + breakdown. */
export function SkeletonReportsPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={210} />

      {/* 2 Report Mode Tabs */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 18 }}>
        <Skeleton width="100%" height={42} radius={10} />
        <Skeleton width="100%" height={42} radius={10} />
      </div>

      <SkeletonStatGrid count={5} minWidth={200} />

      <div
        className="ff3-card"
        style={{
          padding: "20px 24px",
          marginBottom: 18,
          border: "1px solid rgba(255, 255, 255, 0.08)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Skeleton width={250} height={20} />
          <Skeleton width={170} height={32} radius={8} />
        </div>
        <Skeleton width="100%" height={240} radius={10} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
        <SkeletonCard height={220} />
        <SkeletonCard height={220} />
      </div>
    </div>
  );
}

/** Audit (/audit) skeleton: header + 4 KPI cards + filter bar + duplicate group cards. */
export function SkeletonAuditPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={260} />
      <SkeletonStatGrid count={4} minWidth={190} />

      <div
        className="ff3-card"
        style={{
          padding: "12px 16px",
          marginBottom: 16,
          border: "1px solid rgba(255, 255, 255, 0.08)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", gap: 8 }}>
          <Skeleton width={80} height={28} radius={6} />
          <Skeleton width={90} height={28} radius={6} />
          <Skeleton width={120} height={28} radius={6} />
        </div>
        <Skeleton width={230} height={30} radius={6} />
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Skeleton width={110} height={24} radius={6} />
                <Skeleton width={84} height={22} />
                <Skeleton width={64} height={20} radius={5} />
              </div>
              <Skeleton width={110} height={26} radius={6} />
            </div>
            <SkeletonList rows={2} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Transactions (/transactions) skeleton: header + filter toolbar + 2-column split list. */
export function SkeletonTransactionsPage() {
  return (
    <div className="container" style={{ maxWidth: 1480, paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={220} />

      <div
        className="ff3-card"
        style={{
          padding: "12px 16px",
          marginBottom: 16,
          border: "1px solid rgba(255, 255, 255, 0.08)",
          display: "flex",
          gap: 10,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <Skeleton width={130} height={34} radius={7} />
        <Skeleton width={140} height={34} radius={7} />
        <Skeleton width={200} height={34} radius={7} />
        <Skeleton width={110} height={34} radius={7} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))", gap: 16 }}>
        <div
          className="ff3-card"
          style={{
            padding: "16px 18px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <Skeleton width={160} height={18} />
          <SkeletonList rows={5} />
        </div>
        <div
          className="ff3-card"
          style={{
            padding: "16px 18px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <Skeleton width={180} height={18} />
          <SkeletonList rows={5} />
        </div>
      </div>
    </div>
  );
}

/** Accounts (/accounts) skeleton: header + summary cards + bank/card group grid. */
export function SkeletonAccountsPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={150} />
      <SkeletonStatGrid count={3} minWidth={220} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
        <SkeletonCard height={180} />
        <SkeletonCard height={180} />
        <SkeletonCard height={180} />
        <SkeletonCard height={180} />
      </div>
    </div>
  );
}

/** Net Worth (/net-worth) skeleton: header + 3 tabs + Hero Net Worth + 3 buckets + trend chart. */
export function SkeletonNetWorthPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={160} />

      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
        <Skeleton width={120} height={36} radius={8} />
        <Skeleton width={140} height={36} radius={8} />
        <Skeleton width={140} height={36} radius={8} />
      </div>

      {/* Hero Net Worth Card */}
      <div
        className="ff3-card"
        style={{
          padding: "20px 24px",
          marginBottom: 16,
          border: "1px solid rgba(99, 102, 241, 0.2)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 16,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Skeleton width={140} height={14} />
          <Skeleton width={240} height={34} />
          <Skeleton width={190} height={12} />
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <Skeleton width={120} height={54} radius={8} />
          <Skeleton width={120} height={54} radius={8} />
        </div>
      </div>

      <SkeletonStatGrid count={3} minWidth={210} />

      <div className="ff3-card" style={{ padding: "18px 20px", marginBottom: 16 }}>
        <Skeleton width={180} height={18} style={{ marginBottom: 12 }} />
        <Skeleton width="100%" height={220} radius={10} />
      </div>

      <SkeletonList rows={4} />
    </div>
  );
}

/** Lending & Loans (/lending) skeleton: header + 2 tabs + summary KPIs + entries list. */
export function SkeletonLendingPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={150} />
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <Skeleton width={160} height={38} radius={8} />
        <Skeleton width={170} height={38} radius={8} />
      </div>
      <SkeletonStatGrid count={3} minWidth={210} />
      <SkeletonList rows={5} />
    </div>
  );
}

/** Attachments (/attachments) skeleton: header + upload dropzone + search bar + attachment cards. */
export function SkeletonAttachmentsPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={140} />
      <div
        className="ff3-card"
        style={{
          padding: "20px 22px",
          marginBottom: 16,
          border: "1px dashed rgba(255, 255, 255, 0.14)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <Skeleton width={160} height={18} />
        <Skeleton width="100%" height={84} radius={10} />
      </div>
      <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
        <Skeleton width={260} height={34} radius={7} />
        <Skeleton width={110} height={34} radius={7} />
      </div>
      <SkeletonList rows={5} />
    </div>
  );
}

/** Categories & Rules (/categories) skeleton: header + 3 tabs + 2-column pillar tree. */
export function SkeletonCategoriesPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={150} />
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <Skeleton width={110} height={36} radius={8} />
        <Skeleton width={130} height={36} radius={8} />
        <Skeleton width={110} height={36} radius={8} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
        <div className="ff3-card" style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
          <Skeleton width={180} height={18} />
          <SkeletonList rows={6} />
        </div>
        <div className="ff3-card" style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
          <Skeleton width={140} height={18} />
          <SkeletonList rows={4} />
        </div>
      </div>
    </div>
  );
}

/** Settings (/settings) skeleton: header + radar, API tokens, trash, password cards. */
export function SkeletonSettingsPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={160} />
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <SkeletonCard height={110} />
        <SkeletonCard height={140} />
        <SkeletonCard height={160} />
        <SkeletonCard height={210} />
      </div>
    </div>
  );
}

/** Quick Entry (/entry) skeleton: header + entry form card + recent list. */
export function SkeletonEntryPage() {
  return (
    <div className="container" style={{ maxWidth: 720, paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={120} />
      <div className="ff3-card" style={{ padding: "20px 22px", marginBottom: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Skeleton width="100%" height={36} radius={8} />
          <Skeleton width="100%" height={36} radius={8} />
          <Skeleton width="100%" height={36} radius={8} />
        </div>
        <Skeleton width="100%" height={48} radius={8} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Skeleton width="100%" height={38} radius={8} />
          <Skeleton width="100%" height={38} radius={8} />
        </div>
        <Skeleton width="100%" height={42} radius={8} />
      </div>
      <SkeletonList rows={4} />
    </div>
  );
}
