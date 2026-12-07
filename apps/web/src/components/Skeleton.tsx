import React from "react";

/** Shimmer placeholder blocks shown while data loads. */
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
            <Skeleton width={i % 2 === 0 ? "45%" : "36%"} height={15} />
            <Skeleton width={i % 2 === 0 ? "28%" : "22%"} height={11} />
          </div>
          <Skeleton width={88} height={18} />
        </div>
      ))}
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
        <Skeleton width={230} height={24} />
        <Skeleton width={340} height={13} />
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

/** Dashboard (/) full-layout skeleton: month bar + 4 KPI cards + Bento Sankey/Sidebar grid. */
export function SkeletonDashboard() {
  return (
    <div style={{ maxWidth: 1540, margin: "0 auto", padding: "16px 20px 48px" }}>
      {/* Month & Quick Action Bar */}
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
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Skeleton width={160} height={34} radius={8} />
          <Skeleton width={110} height={28} radius={6} />
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Skeleton width={96} height={34} radius={8} />
          <Skeleton width={96} height={34} radius={8} />
        </div>
      </div>

      {/* 4 Stat Cards (Expense, Income, Credit, Net Worth) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 12,
          marginBottom: 16,
        }}
      >
        {Array.from({ length: 4 }).map((_, i) => (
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
              <Skeleton width={120} height={14} />
              <Skeleton width={92} height={22} />
            </div>
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                borderRadius: 6,
                padding: "8px 10px",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <Skeleton width={100} height={12} />
                <Skeleton width={68} height={12} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <Skeleton width={108} height={12} />
                <Skeleton width={76} height={12} />
              </div>
            </div>
            <Skeleton width="100%" height={4} radius={2} />
          </div>
        ))}
      </div>

      {/* Main Bento Grid: Sankey Left + Accounts & Pending Right */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1.55fr) minmax(300px, 1fr)",
          gap: 16,
          alignItems: "start",
        }}
      >
        <div
          className="ff3-card"
          style={{
            padding: "18px 20px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Skeleton width={190} height={20} />
            <Skeleton width={140} height={28} radius={6} />
          </div>
          <Skeleton width="100%" height={340} radius={10} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div
            className="ff3-card"
            style={{
              padding: "16px 18px",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <Skeleton width={140} height={18} />
            <SkeletonList rows={3} />
          </div>
          <div
            className="ff3-card"
            style={{
              padding: "16px 18px",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <Skeleton width={150} height={18} />
            <SkeletonList rows={3} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Budgets (/budgets) skeleton: header + 6 KPI strip + 4-tab bar + Sankey/panel area. */
export function SkeletonBudgetsPage() {
  return (
    <div className="container" style={{ maxWidth: 1480, paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={220} />
      <SkeletonStatGrid count={6} minWidth={185} />

      {/* 4 Annual Tabs */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
          gap: 8,
          marginBottom: 16,
        }}
      >
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} width="100%" height={40} radius={9} />
        ))}
      </div>

      {/* Main Sankey / Content Card */}
      <div
        className="ff3-card"
        style={{
          padding: "20px 22px",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Skeleton width={220} height={20} />
          <Skeleton width={160} height={30} radius={7} />
        </div>
        <Skeleton width="100%" height={300} radius={10} />
      </div>
    </div>
  );
}

/** Payroll (/payroll) skeleton: header + 2-zone Compensation Rules panel + 3 tabs + content. */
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
          border: "1px solid rgba(56, 189, 248, 0.22)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Skeleton width={240} height={18} />
          <Skeleton width={110} height={32} radius={7} />
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(250px, 1fr) minmax(0, 2.2fr)",
            gap: 12,
          }}
        >
          <Skeleton width="100%" height={154} radius={10} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Skeleton width="100%" height={72} radius={10} />
            <Skeleton width="100%" height={72} radius={10} />
            <Skeleton width="100%" height={72} radius={10} />
            <Skeleton width="100%" height={72} radius={10} />
          </div>
        </div>
      </div>

      {/* 3 Sub-Tabs */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <Skeleton width={130} height={36} radius={8} />
        <Skeleton width={130} height={36} radius={8} />
        <Skeleton width={130} height={36} radius={8} />
      </div>

      <SkeletonList rows={4} />
    </div>
  );
}

/** Reports (/reports) skeleton: header + 5 KPI cards + 12-month chart + 2-col breakdown. */
export function SkeletonReportsPage() {
  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      <SkeletonPageHeader rightWidth={180} />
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
        <SkeletonCard height={240} />
        <SkeletonCard height={240} />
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
