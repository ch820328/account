"use client";

import { useSession } from "@/lib/auth-client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Redirects to /login when unauthenticated. Returns `{ ready, session }`
 * where `ready` is true once mounted on the client and a logged-in session is
 * confirmed — keeping SSR and initial client hydration trees identical.
 */
export function useAuthGuard() {
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isPending && !session?.user) router.replace("/login");
  }, [mounted, isPending, session, router]);

  return { ready: mounted && !isPending && !!session?.user, session, isPending };
}
