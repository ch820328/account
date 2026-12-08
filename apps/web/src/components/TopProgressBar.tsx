"use client";

import { useIsFetching } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * Slim top loading progress bar reacting to both Next.js route changes
 * and active TanStack Query / tRPC network fetches.
 */
export function TopProgressBar() {
  const pathname = usePathname();
  const isFetching = useIsFetching();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hideRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delayRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (hideRef.current) {
      clearTimeout(hideRef.current);
      hideRef.current = null;
    }
    if (delayRef.current) {
      clearTimeout(delayRef.current);
      delayRef.current = null;
    }
  };

  // Brief celebratory completion pulse on route change
  useEffect(() => {
    clearTimers();
    setVisible(true);
    setProgress(70);
    hideRef.current = setTimeout(() => {
      setProgress(100);
      hideRef.current = setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 220);
    }, 120);
    return clearTimers;
  }, [pathname]);

  // Show progress bar when background/page queries take > 100ms
  useEffect(() => {
    if (isFetching > 0) {
      if (hideRef.current) {
        clearTimeout(hideRef.current);
        hideRef.current = null;
      }
      if (!visible) {
        delayRef.current = setTimeout(() => {
          setVisible(true);
          setProgress(28);
          timerRef.current = setInterval(() => {
            setProgress((p) => (p >= 88 ? p : p + Math.max(2, (90 - p) * 0.18)));
          }, 180);
        }, 100);
      } else if (!timerRef.current) {
        timerRef.current = setInterval(() => {
          setProgress((p) => (p >= 88 ? p : p + Math.max(2, (90 - p) * 0.18)));
        }, 180);
      }
    } else {
      if (delayRef.current) {
        clearTimeout(delayRef.current);
        delayRef.current = null;
      }
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (visible) {
        setProgress(100);
        hideRef.current = setTimeout(() => {
          setVisible(false);
          setProgress(0);
        }, 220);
      }
    }
    return () => {
      if (delayRef.current) clearTimeout(delayRef.current);
    };
  }, [isFetching, visible]);

  if (!visible) return null;

  return (
    <div className="top-progress-track" role="progressbar" aria-label="載入中" aria-valuenow={Math.round(progress)}>
      <div
        className="top-progress-bar"
        style={{
          width: `${progress}%`,
          opacity: progress >= 100 ? 0 : 1,
        }}
      />
    </div>
  );
}
