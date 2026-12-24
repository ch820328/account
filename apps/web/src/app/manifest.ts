import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Accounting 個人財務管理",
    short_name: "記帳",
    description: "自託管個人記帳：收支對帳、信用卡、房貸、GSU、10 年預算與淨資產",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0f14",
    theme_color: "#0b0f14",
    lang: "zh-TW",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon-192.svg",
        sizes: "192x192",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.svg",
        sizes: "512x512",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "3 秒快記",
        short_name: "快記",
        url: "/entry",
      },
      {
        name: "本月對帳",
        short_name: "對帳",
        url: "/reports",
      },
      {
        name: "淨資產與持倉",
        short_name: "淨資產",
        url: "/accounts?tab=networth",
      },
    ],
  };
}
