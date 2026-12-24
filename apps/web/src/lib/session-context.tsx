"use client";

import { createContext, useContext } from "react";

export interface InitialAuthSession {
  user: {
    id: string;
    email?: string | null;
    name?: string | null;
  };
}

const InitialSessionContext = createContext<InitialAuthSession | null>(null);

export function InitialSessionProvider({
  initialSession,
  children,
}: {
  initialSession: InitialAuthSession | null;
  children: React.ReactNode;
}) {
  return (
    <InitialSessionContext.Provider value={initialSession}>
      {children}
    </InitialSessionContext.Provider>
  );
}

export function useInitialSession(): InitialAuthSession | null {
  return useContext(InitialSessionContext);
}
