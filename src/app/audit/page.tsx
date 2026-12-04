import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveAuditSimulator } from "@/components/LiveAuditSimulator";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";

export const metadata: Metadata = {
  title: "Live Audit | WebInspect AI",
  description:
    "Live inspection progress queue and Page Field crawl stream in Phase 1 design preview.",
};

async function LiveAuditContent({
  searchParams,
}: {
  searchParams: Promise<{ target?: string }>;
}) {
  const params = await searchParams;
  return <LiveAuditSimulator initialTarget={params.target} />;
}

export default function LiveAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ target?: string }>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 01">
      <Suspense
        fallback={
          <LoadingState label="LOADING LIVE AUDIT SIMULATOR" rows={4} />
        }
      >
        <LiveAuditContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
