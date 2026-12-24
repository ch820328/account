"use client";

import { useState, useEffect, useCallback } from "react";

/**
 * Custom hook to persist tab selection across page reloads and navigation.
 * Uses URL query parameter (?tab=...) with localStorage as fallback.
 * Automatically syncs with browser history (popstate) and preserves position on refresh.
 */
export function usePersistentTab<T extends string>(
  storageKey: string,
  validTabs: readonly T[],
  defaultTab: T,
  paramName = "tab",
  enabled = true,
  aliases?: Readonly<Record<string, T>>,
): [T, (newTab: T) => void] {
  const resolveTab = useCallback(
    (raw: string | null): T | null => {
      if (!raw) return null;
      const mapped = aliases?.[raw] ?? (raw as T);
      return validTabs.includes(mapped) ? mapped : null;
    },
    [validTabs, aliases],
  );

  const [tab, setTabState] = useState<T>(() => {
    if (typeof window !== "undefined") {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const urlResolved = resolveTab(urlParams.get(paramName));
        if (urlResolved) return urlResolved;
        const storedResolved = resolveTab(localStorage.getItem(storageKey));
        if (storedResolved) return storedResolved;
      } catch {
        // ignore storage/url errors
      }
    }
    return defaultTab;
  });

  useEffect(() => {
    if (!enabled) return;
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const rawUrl = urlParams.get(paramName);
      const urlResolved = resolveTab(rawUrl);
      if (urlResolved) {
        setTabState(urlResolved);
        localStorage.setItem(storageKey, urlResolved);
        // Normalize legacy alias in URL (e.g. ?tab=categories -> ?tab=envelopes)
        if (rawUrl && rawUrl !== urlResolved) {
          const url = new URL(window.location.href);
          url.searchParams.set(paramName, urlResolved);
          window.history.replaceState(null, "", url.toString());
        }
      } else {
        const storedResolved = resolveTab(localStorage.getItem(storageKey));
        if (storedResolved) {
          setTabState(storedResolved);
          const url = new URL(window.location.href);
          url.searchParams.set(paramName, storedResolved);
          window.history.replaceState(null, "", url.toString());
        }
      }
    } catch {
      // ignore
    }

    const handlePopState = () => {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const urlResolved = resolveTab(urlParams.get(paramName));
        if (urlResolved) {
          setTabState(urlResolved);
          localStorage.setItem(storageKey, urlResolved);
        }
      } catch {
        // ignore
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [storageKey, validTabs, defaultTab, paramName, enabled, resolveTab]);

  const setTab = useCallback(
    (newTab: T) => {
      setTabState(newTab);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(storageKey, newTab);
          const url = new URL(window.location.href);
          url.searchParams.set(paramName, newTab);
          window.history.replaceState(null, "", url.toString());
        } catch {
          // ignore
        }
      }
    },
    [storageKey, paramName]
  );

  return [tab, setTab];
}
