"use client";

import { useSession } from "@/lib/auth-client";
import { useInitialSession } from "@/lib/session-context";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Redirects to /login when unauthenticated. Returns `{ ready, session }`
 * where `ready` turns true immediately on mount when SSR pre-hydrated a valid
 * session (eliminating the auth -> tRPC double waterfall while preserving
 * identical SSR and initial client hydration trees).
 */
export function useAuthGuard() {
  const { data: clientSession, isPending } = useSession();
  const initialSession = useInitialSession();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const effectiveSession = clientSession ?? (isPending ? initialSession : null);

  useEffect(() => {
    if (mounted && !isPending && !clientSession?.user) router.replace("/login");
  }, [mounted, isPending, clientSession, router]);

  return {
    ready: mounted && !!effectiveSession?.user,
    session: effectiveSession,
    isPending: isPending && !initialSession,
  };
}
