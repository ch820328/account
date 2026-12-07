"use client";

import { QuickEntry } from "@/components/QuickEntry";
import { TopBar } from "@/components/TopBar";
import { Skeleton, SkeletonList } from "@/components/Skeleton";
import { useSession } from "@/lib/auth-client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

function EntryInner() {
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const presetAmount = params.get("amount");
  const presetNote = params.get("note");

  useEffect(() => {
    if (!isPending && !session?.user) router.replace("/login");
  }, [isPending, session, router]);

  if (isPending || !session?.user) {
    return (
      <>
        <TopBar />
        <div className="container">
          <Skeleton width={120} height={28} style={{ marginBottom: 20 }} />
          <SkeletonList rows={3} />
        </div>
      </>
    );
  }

  return (
    <>
      <TopBar />
      <div className="container" style={{ maxWidth: 560, paddingBottom: 88 }}>
        <h2 style={{ marginTop: 0, marginBottom: 6 }}>⚡ 3 秒快速記帳</h2>
        {(presetAmount || presetNote) && (
          <div
            className="card"
            style={{
              marginBottom: 12,
              padding: "10px 14px",
              fontSize: 13,
              background: "rgba(56,189,248,0.1)",
              borderColor: "rgba(56,189,248,0.35)",
            }}
          >
            來自捷徑參數：{presetNote ? `「${presetNote}」` : ""}
            {presetAmount ? ` NT$${presetAmount}` : ""}
          </div>
        )}
        <QuickEntry onDone={() => router.push("/")} />
      </div>
    </>
  );
}

export default function EntryPage() {
  return (
    <Suspense
      fallback={
        <>
          <TopBar />
          <div className="container">
            <SkeletonList rows={3} />
          </div>
        </>
      }
    >
      <EntryInner />
    </Suspense>
  );
}
