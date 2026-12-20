"use client";

import React, { useEffect } from "react";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: number;
  zIndex?: number;
  disableClose?: boolean;
  bodyStyle?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Shared accessible modal shell with:
 * - Backdrop click-outside dismissal (`onMouseDown` target guard so text selection drag never closes)
 * - Capture-phase Escape key dismissal
 * - Unified dark-theme card surface & scrollable content body
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  footer,
  maxWidth = 520,
  zIndex = 9999,
  disableClose = false,
  bodyStyle,
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !disableClose) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, disableClose, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.72)",
        backdropFilter: "blur(3px)",
        zIndex,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !disableClose) {
          onClose();
        }
      }}
    >
      <div
        className="card"
        style={{
          width: "100%",
          maxWidth,
          maxHeight: "90vh",
          overflowY: "auto",
          background: "#161a24",
          border: "1px solid var(--border)",
          borderRadius: 12,
          boxShadow: "0 20px 50px rgba(0,0,0,0.65)",
          margin: 0,
          padding: 0,
          display: "flex",
          flexDirection: "column",
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {(title || headerRight) && (
          <div
            style={{
              padding: "16px 20px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              background: "rgba(255, 255, 255, 0.02)",
            }}
          >
            <div style={{ minWidth: 0 }}>
              {title && (
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--fg)" }}>
                  {title}
                </h3>
              )}
              {subtitle && (
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>{subtitle}</div>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
              {headerRight}
              <button
                type="button"
                onClick={onClose}
                disabled={disableClose}
                aria-label="關閉視窗"
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--muted)",
                  cursor: disableClose ? "not-allowed" : "pointer",
                  fontSize: 18,
                  padding: "4px 8px",
                  borderRadius: 6,
                  lineHeight: 1,
                }}
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <div style={{ padding: 20, ...bodyStyle }}>{children}</div>

        {footer && (
          <div
            style={{
              padding: "14px 20px",
              borderTop: "1px solid var(--border)",
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: 10,
              background: "rgba(255, 255, 255, 0.015)",
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
