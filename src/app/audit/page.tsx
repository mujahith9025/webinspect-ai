import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveAuditSimulator } from "@/components/LiveAuditSimulator";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";

export const metadata: Metadata = {
  title: "Live Website Check | WebInspect AI",
  description:
    "Live website check progress, real-time page discovery, and step-by-step fix readiness.",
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
        fallback={<LoadingState label="LOADING LIVE AUDIT SIMULATOR" rows={4} />}
      >
        <LiveAuditContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
