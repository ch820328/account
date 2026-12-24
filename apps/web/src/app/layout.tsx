import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Sidebar } from "@/components/Sidebar";
import { BottomNav } from "@/components/BottomNav";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";
import { TopProgressBar } from "@/components/TopProgressBar";
import { FastTooltip } from "@/components/FastTooltip";
import { CommandPalette } from "@/components/CommandPalette";
import { auth } from "@/server/auth";
import type { InitialAuthSession } from "@/lib/session-context";
import { Providers } from "./providers";
import "./globals.css";

// Prevent protected app routes from being statically prerendered with public long-term cache headers.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Accounting - Personal Finance Suite",
  description: "自託管個人財務與記帳：收支、房貸、GSU、外幣、預算與淨資產",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "記帳",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0f14",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const buildTime = process.env.NEXT_PUBLIC_BUILD_TIME;

  // Server-side session pre-hydration (uses BetterAuth cookieCache to avoid extra DB round-trip — T6-5)
  let initialSession: InitialAuthSession | null = null;
  try {
    const reqHeaders = await headers();
    const res = await auth.api.getSession({ headers: reqHeaders });
    if (res?.user) {
      initialSession = {
        user: {
          id: res.user.id,
          email: res.user.email,
          name: res.user.name,
        },
      };
    }
  } catch {
    initialSession = null;
  }

  return (
    <html lang="zh-TW">
      <body>
        <Providers initialSession={initialSession}>
          <TopProgressBar />
          <FastTooltip />
          <div className="app-layout">
            <Sidebar />
            <main className="app-content">
              {children}
            </main>
          </div>
          <BottomNav />
          <CommandPalette />
          <ServiceWorkerRegister />
          {buildTime && (
            <footer className="build-time" aria-label="建置資訊">
              Build: {buildTime}
            </footer>
          )}
        </Providers>
      </body>
    </html>
  );
}
