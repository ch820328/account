"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SkeletonNetWorthPage } from "@/components/Skeleton";

export default function NetWorthRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/accounts?tab=networth");
  }, [router]);

  return <SkeletonNetWorthPage />;
}
