import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FindingDetailClient } from "@/components/FindingDetailClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { isGitHubIssuesEnabled } from "@/flags";
import { SAMPLE_FINDINGS } from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Finding Detail | WebInspect AI",
  description:
    "Focused snippet-to-margin-note finding proof, all affected pages, resolution status, single-finding verification, and comments.",
};

export function generateStaticParams() {
  return SAMPLE_FINDINGS.map((finding) => ({ ruleId: finding.ruleId }));
}

async function FindingDetailContent({
  params,
  searchParams,
}: {
  params: Promise<{ ruleId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ ruleId }, sp] = await Promise.all([params, searchParams]);
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const [ctx, githubIssuesEnabled] = await Promise.all([
    loadWorkspaceContext({ auditId, forceSample }),
    isGitHubIssuesEnabled(),
  ]);
  const normalizedRuleId = decodeURIComponent(ruleId).toUpperCase();

  let occurrences = ctx.findings.filter(
    (f) => f.ruleId.toUpperCase() === normalizedRuleId
  );

  // If authenticated user opened a sample-specific rule link like /issues/A11Y-004 when
  // their latest audit did not trigger A11Y-004, fall back cleanly only when !auditId.
  let usedSample = ctx.isSample;
  if (occurrences.length === 0 && !auditId) {
    const sampleFallback = SAMPLE_FINDINGS.filter(
      (f) => f.ruleId.toUpperCase() === normalizedRuleId
    );
    if (sampleFallback.length > 0) {
      occurrences = sampleFallback.map((f, idx) => ({
        ...f,
        id: `sample-fallback-${idx}`,
        status: "open",
        commentCount: 0,
      }));
      usedSample = true;
    }
  }

  if (occurrences.length === 0) {
    notFound();
  }

  return (
    <FindingDetailClient
      ruleId={occurrences[0].ruleId}
      auditId={usedSample ? null : (ctx.audit?.id ?? null)}
      targetUrl={ctx.runSummary.targetUrl}
      isSample={usedSample}
      initialOccurrences={occurrences}
      initialComments={usedSample ? [] : ctx.comments}
      githubIssuesEnabled={githubIssuesEnabled}
    />
  );
}

export default async function FindingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ ruleId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 04">
      <Suspense fallback={<LoadingState label="LOADING FINDING DETAIL" rows={5} />}>
        <FindingDetailContent params={params} searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
