import type { Metadata } from "next";
import { Suspense } from "react";
import { OverviewWorkspaceClient } from "@/components/OverviewWorkspaceClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { getAllV2FlagStates, isAskYourAuditEnabled } from "@/flags";

export const metadata: Metadata = {
  title: "Overview | WebInspect AI",
  description:
    "Site Core composite score, six category delta lines, Top 5 Fix First, Page Field, and audit facts.",
};

async function OverviewContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const [ctx, v2Flags, askYourAuditEnabled] = await Promise.all([
    loadWorkspaceContext({ auditId, forceSample }),
    getAllV2FlagStates(),
    isAskYourAuditEnabled(),
  ]);

  return (
    <OverviewWorkspaceClient
      run={ctx.runSummary}
      audit={ctx.audit}
      previousAudit={ctx.previousAudit}
      categoryDeltas={ctx.categoryDeltas}
      performanceMetrics={ctx.performanceMetrics}
      isSample={ctx.isSample}
      v2Flags={v2Flags}
      askYourAuditEnabled={askYourAuditEnabled}
    />
  );
}

export default function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 03">
      <Suspense fallback={<LoadingState label="LOADING OVERVIEW WORKSPACE" rows={5} />}>
        <OverviewContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
