"use client";

import React from "react";

export type FeedbackTone = "error" | "success" | "warning" | "info";

interface FeedbackBannerProps {
  tone?: FeedbackTone;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

const TONE_CLASS: Record<FeedbackTone, string> = {
  error: "feedback-banner--error",
  success: "feedback-banner--success",
  warning: "feedback-banner--warning",
  info: "feedback-banner--info",
};

/** Shared inline status/feedback banner replacing ad-hoc rgba alert boxes. */
export function FeedbackBanner({
  tone = "info",
  children,
  className,
  style,
}: FeedbackBannerProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`feedback-banner ${TONE_CLASS[tone]}${className ? ` ${className}` : ""}`}
      style={style}
    >
      {children}
    </div>
  );
}
