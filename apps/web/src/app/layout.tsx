import type { Metadata, Viewport } from "next";
import { Sidebar } from "@/components/Sidebar";
import { BottomNav } from "@/components/BottomNav";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";
import { TopProgressBar } from "@/components/TopProgressBar";
import { FastTooltip } from "@/components/FastTooltip";
import { CommandPalette } from "@/components/CommandPalette";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Accounting - Personal Finance Suite",
  description: "自託管個人財務與記帳：收支、房貸、GSU、外幣、預算與淨資產",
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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const buildTime = process.env.NEXT_PUBLIC_BUILD_TIME;

  return (
    <html lang="zh-TW">
      <body>
        <Providers>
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
            <div className="build-time">
              Build: {buildTime}
            </div>
          )}
        </Providers>
      </body>
    </html>
  );
}
