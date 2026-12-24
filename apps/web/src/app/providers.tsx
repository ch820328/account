"use client";

import { TRPCProvider } from "@/lib/trpc";
import {
  InitialSessionProvider,
  type InitialAuthSession,
} from "@/lib/session-context";

export function Providers({
  initialSession = null,
  children,
}: {
  initialSession?: InitialAuthSession | null;
  children: React.ReactNode;
}) {
  return (
    <InitialSessionProvider initialSession={initialSession}>
      <TRPCProvider>{children}</TRPCProvider>
    </InitialSessionProvider>
  );
}
