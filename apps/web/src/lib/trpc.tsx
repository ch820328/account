"use client";

import type { AppRouter } from "@/server/routers";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { createTRPCReact } from "@trpc/react-query";
import { useState } from "react";
import superjson from "superjson";
import { niceToast } from "@/lib/confirm";

export const trpc = createTRPCReact<AppRouter>();

export function TRPCProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        mutationCache: new MutationCache({
          onError: (error, _variables, _context, mutation) => {
            const meta = mutation.options.meta as { skipGlobalErrorToast?: boolean } | undefined;
            if (meta?.skipGlobalErrorToast) return;
            // Let mutations with explicit onError handlers display their custom UI/toast without double-firing
            if (typeof mutation.options.onError === "function") return;
            const message =
              error instanceof Error && error.message
                ? error.message
                : "操作失敗，請稍後再試";
            void niceToast(`操作失敗：${message}`, "error");
          },
        }),
        defaultOptions: {
          queries: {
            // Serve cached data instantly on navigation, revalidate in background.
            staleTime: 60_000,
            gcTime: 15 * 60_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );
  const [trpcClient] = useState(() =>
    trpc.createClient({
      links: [
        httpBatchLink({
          url: "/api/trpc",
          transformer: superjson,
        }),
      ],
    }),
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}
