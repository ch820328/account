"use client";

import React, { useRef } from "react";

export interface TabOption<T extends string> {
  id: T;
  label: React.ReactNode;
  accent?: "blue" | "indigo" | "amber" | "teal";
}

export interface TabsProps<T extends string> {
  options: readonly TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  variant?: "grid" | "pills";
  ariaLabel?: string;
  style?: React.CSSProperties;
}

const ACCENT_STYLES: Record<
  NonNullable<TabOption<string>["accent"]>,
  { border: string; background: string; color: string }
> = {
  blue: {
    border: "rgba(56, 189, 248, 0.55)",
    background: "rgba(56, 189, 248, 0.14)",
    color: "#e0f2fe",
  },
  indigo: {
    border: "rgba(99, 102, 241, 0.55)",
    background: "rgba(99, 102, 241, 0.16)",
    color: "#e0e7ff",
  },
  amber: {
    border: "rgba(245, 158, 11, 0.55)",
    background: "rgba(245, 158, 11, 0.14)",
    color: "#fde68a",
  },
  teal: {
    border: "rgba(20, 184, 166, 0.55)",
    background: "rgba(20, 184, 166, 0.15)",
    color: "#ccfbf1",
  },
};

/**
 * Accessible shared Tab switcher supporting grid-cards and compact pill layouts
 * with Left/Right/Home/End keyboard navigation.
 */
export function Tabs<T extends string>({
  options,
  value,
  onChange,
  variant = "grid",
  ariaLabel,
  style,
}: TabsProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % options.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + options.length) % options.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = options.length - 1;

    if (nextIdx === null) return;
    e.preventDefault();
    const targetOpt = options[nextIdx];
    if (!targetOpt) return;
    onChange(targetOpt.id);
    buttonRefs.current[nextIdx]?.focus();
  };

  if (variant === "pills") {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        style={{
          display: "flex",
          gap: 8,
          marginBottom: 18,
          borderBottom: "1px solid var(--border)",
          paddingBottom: 12,
          flexWrap: "wrap",
          ...style,
        }}
      >
        {options.map((opt, idx) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              ref={(el) => {
                buttonRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              className={`chip${active ? " chip-on" : ""}`}
              onClick={() => onChange(opt.id)}
              onKeyDown={(e) => handleKeyDown(idx, e)}
              style={{ fontSize: 13.5, padding: "7px 14px", fontWeight: active ? 700 : 500 }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(auto-fit, minmax(${options.length >= 3 ? 180 : 200}px, 1fr))`,
        gap: 8,
        marginBottom: 18,
        ...style,
      }}
    >
      {options.map((opt, idx) => {
        const active = value === opt.id;
        const accent = ACCENT_STYLES[opt.accent ?? "blue"];
        return (
          <button
            key={opt.id}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.id)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            style={{
              width: "100%",
              padding: "10px 16px",
              borderRadius: 10,
              border: "1px solid",
              borderColor: active ? accent.border : "rgba(255, 255, 255, 0.08)",
              background: active ? accent.background : "rgba(255, 255, 255, 0.025)",
              color: active ? accent.color : "var(--muted)",
              fontSize: 13.5,
              fontWeight: 700,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              transition: "background-color 140ms ease, border-color 140ms ease, color 140ms ease",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
