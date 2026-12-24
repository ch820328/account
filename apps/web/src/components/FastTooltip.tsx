"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

const SHOW_DELAY_MS = 250; // 0.25s — snappy yet avoids flicker when sweeping the cursor

type ActiveTooltip = {
  text: string;
  x: number;
  y: number;
};

/**
 * Global fast tooltip interceptor.
 * Replaces slow OS-native `title` tooltips (~1.2s–1.5s) with a dark glass
 * floating tooltip that appears within 0.25s, while keeping the DOM `title`
 * attribute clean on mouseout so React reconciliation stays in sync.
 * Also supports `data-fast-tooltip` (useful for SVG elements).
 */
export function FastTooltip() {
  const [tooltip, setTooltip] = useState<ActiveTooltip | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let trackedEl: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastX = 0;
    let lastY = 0;
    let isShowing = false;

    const restoreTracked = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (trackedEl) {
        const orig = trackedEl.getAttribute("data-fast-tooltip-orig");
        if (orig !== null) {
          // Only restore if React hasn't already written a new `title` attribute
          if (!trackedEl.hasAttribute("title")) {
            trackedEl.setAttribute("title", orig);
          }
          trackedEl.removeAttribute("data-fast-tooltip-orig");
        }
        trackedEl = null;
      }
      if (isShowing) {
        isShowing = false;
        setTooltip(null);
      }
    };

    const getTooltipTarget = (node: EventTarget | null): Element | null => {
      if (!(node instanceof Element)) return null;
      const candidate = node.closest("[title], [data-fast-tooltip], [data-fast-tooltip-orig]");
      if (!candidate) return null;
      // Ignore native <iframe> / <head> elements
      const tag = candidate.tagName.toLowerCase();
      if (tag === "iframe" || tag === "html" || tag === "body") return null;
      return candidate;
    };

    const handlePointerOver = (e: PointerEvent) => {
      // Skip touch pointers to avoid sticky tooltips on mobile taps
      if (e.pointerType === "touch") return;

      const el = getTooltipTarget(e.target);
      if (!el) {
        restoreTracked();
        return;
      }

      if (el === trackedEl) return;

      restoreTracked();

      const rawTitle = el.getAttribute("title");
      const rawData = el.getAttribute("data-fast-tooltip");
      const text = (rawTitle ?? rawData ?? "").trim();
      if (!text) return;

      if (rawTitle !== null) {
        el.setAttribute("data-fast-tooltip-orig", rawTitle);
        el.removeAttribute("title");
      }

      trackedEl = el;
      lastX = e.clientX;
      lastY = e.clientY;

      timer = setTimeout(() => {
        timer = null;
        if (trackedEl !== el) return;
        isShowing = true;
        setTooltip({ text, x: lastX, y: lastY });
      }, SHOW_DELAY_MS);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!trackedEl) return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (isShowing) {
        setTooltip((prev) => (prev ? { ...prev, x: lastX, y: lastY } : prev));
      }
    };

    const handlePointerOut = (e: PointerEvent) => {
      if (!trackedEl) return;
      const related = e.relatedTarget;
      if (related instanceof Node && trackedEl.contains(related)) return;
      restoreTracked();
    };

    const handleFocusIn = (e: FocusEvent) => {
      const el = getTooltipTarget(e.target);
      if (!el) return;
      if (el === trackedEl) return;

      restoreTracked();

      const rawTitle = el.getAttribute("title");
      const rawData = el.getAttribute("data-fast-tooltip");
      const text = (rawTitle ?? rawData ?? "").trim();
      if (!text) return;

      if (rawTitle !== null) {
        el.setAttribute("data-fast-tooltip-orig", rawTitle);
        el.removeAttribute("title");
      }

      const rect = el.getBoundingClientRect();
      trackedEl = el;
      lastX = rect.left + rect.width / 2;
      lastY = rect.bottom;
      isShowing = true;
      setTooltip({ text, x: lastX, y: lastY });
    };

    const handleFocusOut = (e: FocusEvent) => {
      if (!trackedEl) return;
      const related = e.relatedTarget;
      if (related instanceof Node && trackedEl.contains(related)) return;
      restoreTracked();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        restoreTracked();
      }
    };

    const handleDismiss = () => {
      restoreTracked();
    };

    document.addEventListener("pointerover", handlePointerOver, true);
    document.addEventListener("pointermove", handlePointerMove, true);
    document.addEventListener("pointerout", handlePointerOut, true);
    document.addEventListener("focusin", handleFocusIn, true);
    document.addEventListener("focusout", handleFocusOut, true);
    document.addEventListener("pointerdown", handleDismiss, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleDismiss, true);
    window.addEventListener("blur", handleDismiss);

    return () => {
      restoreTracked();
      document.removeEventListener("pointerover", handlePointerOver, true);
      document.removeEventListener("pointermove", handlePointerMove, true);
      document.removeEventListener("pointerout", handlePointerOut, true);
      document.removeEventListener("focusin", handleFocusIn, true);
      document.removeEventListener("focusout", handleFocusOut, true);
      document.removeEventListener("pointerdown", handleDismiss, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleDismiss, true);
      window.removeEventListener("blur", handleDismiss);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tooltip) {
      setPos(null);
      return;
    }
    const el = boxRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;
    const offsetX = 12;
    const offsetY = 16;

    const w = el ? el.offsetWidth : 240;
    const h = el ? el.offsetHeight : 36;

    let left = tooltip.x + offsetX;
    let top = tooltip.y + offsetY;

    if (left + w + pad > vw) {
      left = Math.max(pad, tooltip.x - w - offsetX);
    }
    if (top + h + pad > vh) {
      top = Math.max(pad, tooltip.y - h - offsetY);
    }

    setPos({ left, top });
  }, [tooltip]);

  if (!tooltip) return null;

  return (
    <div
      ref={boxRef}
      role="tooltip"
      style={{
        position: "fixed",
        left: pos ? pos.left : tooltip.x + 12,
        top: pos ? pos.top : tooltip.y + 16,
        zIndex: 99999,
        pointerEvents: "none",
        maxWidth: 340,
        padding: "6px 10px",
        borderRadius: 8,
        background: "rgba(15, 23, 42, 0.96)",
        border: "1px solid rgba(148, 163, 184, 0.28)",
        boxShadow: "0 10px 28px rgba(0, 0, 0, 0.52)",
        backdropFilter: "blur(8px)",
        color: "#f1f5f9",
        fontSize: 12,
        lineHeight: 1.45,
        whiteSpace: "pre-line",
        wordBreak: "break-word",
        opacity: pos ? 1 : 0,
        transition: "opacity 0.08s ease-out",
      }}
    >
      {tooltip.text}
    </div>
  );
}
