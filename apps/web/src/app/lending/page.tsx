"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SkeletonLendingPage } from "@/components/Skeleton";

export default function LendingRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/accounts?tab=lending");
  }, [router]);

  return <SkeletonLendingPage />;
}
