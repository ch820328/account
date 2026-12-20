"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SkeletonAttachmentsPage } from "@/components/Skeleton";

export default function AttachmentsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/einvoices?tab=attachments");
  }, [router]);

  return <SkeletonAttachmentsPage />;
}
