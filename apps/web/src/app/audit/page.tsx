"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SkeletonAuditPage } from "@/components/Skeleton";

export default function AuditRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/reports?tab=audit");
  }, [router]);

  return <SkeletonAuditPage />;
}
