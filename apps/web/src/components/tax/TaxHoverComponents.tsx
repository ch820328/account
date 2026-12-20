"use client";

import React, { useState } from "react";

export interface WaterfallDetailLine {
  label: string;
  sub?: string;
  value: string;
  color?: string;
}

export function WaterfallHoverRow({
  label,
  value,
  valueColor,
  labelColor,
  bold,
  topBorder,
  indent,
  detailsTitle,
  details,
  footerNote,
}: {
  label: string;
  value: string;
  valueColor?: string;
  labelColor?: string;
  bold?: boolean;
  topBorder?: boolean;
  indent?: boolean;
  detailsTitle: string;
  details: WaterfallDetailLine[];
  footerNote?: string;
}) {
  const [open, setOpen] = useState(false);
  const hasDetails = details.length > 0;

  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 8,
        paddingTop: topBorder ? 6 : 1,
        marginTop: topBorder ? 2 : 0,
        paddingLeft: indent ? 10 : 0,
        borderTop: topBorder ? "1px dashed rgba(255,255,255,0.1)" : undefined,
        fontWeight: bold ? 700 : 500,
        cursor: hasDetails ? "help" : "default",
      }}
      onMouseEnter={() => hasDetails && setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <span
        style={{
          color: labelColor ?? (bold ? "#f8fafc" : "#34d399"),
          borderBottom: hasDetails ? "1px dashed rgba(255, 255, 255, 0.22)" : undefined,
        }}
      >
        {label}
      </span>
      <span style={{ color: valueColor ?? labelColor ?? (bold ? "#f8fafc" : "#34d399") }}>
        {value}
      </span>

      {open && hasDetails && (
        <div
          style={{
            position: "absolute",
            bottom: "calc(100% + 6px)",
            right: 0,
            zIndex: 90,
            width: 315,
            maxWidth: "85vw",
            padding: "10px 12px",
            borderRadius: 9,
            background: "rgba(15, 23, 42, 0.98)",
            border: "1px solid rgba(56, 189, 248, 0.45)",
            boxShadow: "0 12px 28px rgba(0, 0, 0, 0.58)",
            color: "#e2e8f0",
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: 1.45,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              paddingBottom: 5,
              marginBottom: 6,
              borderBottom: "1px solid rgba(255, 255, 255, 0.1)",
              fontWeight: 700,
              color: "#7dd3fc",
            }}
          >
            {detailsTitle}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {details.map((d, i) => (
              <div
                key={`${d.label}-${i}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ color: "#f1f5f9" }}>{d.label}</div>
                  {d.sub && (
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>{d.sub}</div>
                  )}
                </div>
                <span
                  style={{
                    fontFamily: "monospace",
                    fontWeight: 700,
                    color: d.color ?? "#e2e8f0",
                    whiteSpace: "nowrap",
                  }}
                >
                  {d.value}
                </span>
              </div>
            ))}
          </div>
          {footerNote && (
            <div
              style={{
                marginTop: 6,
                paddingTop: 5,
                borderTop: "1px dashed rgba(255, 255, 255, 0.1)",
                fontSize: 10.5,
                color: "var(--muted)",
              }}
            >
              {footerNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
