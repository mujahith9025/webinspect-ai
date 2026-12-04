import type { Metadata } from "next";
import { Suspense } from "react";
import { HistoryTrendClient, type HistoryPoint } from "@/components/HistoryTrendClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { loadWorkspaceContext } from "@/features/workspace/loader";

export const metadata: Metadata = {
  title: "History | WebInspect AI",
  description:
    "Health score over time with explicit annotations when scoring or Lighthouse engine versions change.",
};

const SAMPLE_HISTORY: HistoryPoint[] = [
  {
    id: "sample-run-001",
    label: "Run 001",
    dateLabel: "Nov 14 · ledger-v1.0.0",
    targetUrl: "https://northwind-press.example",
    status: "done",
    score: 64,
    pagesCrawled: 12,
    scoringVersion: "ledger-v1.0.0",
    lighthouseVersion: "12.2.0",
    versionChanged: false,
    versionChangeNote: null,
    isSamplePoint: true,
  },
  {
    id: "sample-run-002",
    label: "Run 002",
    dateLabel: "Nov 21 · ledger-v1.0.0",
    targetUrl: "https://northwind-press.example",
    status: "done",
    score: 71,
    pagesCrawled: 12,
    scoringVersion: "ledger-v1.0.0",
    lighthouseVersion: "12.2.0",
    versionChanged: false,
    versionChangeNote: null,
    isSamplePoint: true,
  },
  {
    id: "sample-run-003",
    label: "Run 003",
    dateLabel: "Nov 29 · ledger-v1.1.0",
    targetUrl: "https://northwind-press.example",
    status: "done",
    score: 76,
    pagesCrawled: 12,
    scoringVersion: "ledger-v1.1.0",
    lighthouseVersion: "12.4.0",
    versionChanged: true,
    versionChangeNote: "Scoring updated to ledger-v1.1.0 & Lighthouse 12.4.0",
    isSamplePoint: true,
  },
  {
    id: "sample-run-004",
    label: "Run 004",
    dateLabel: "Dec 04 · ledger-v1.1.0",
    targetUrl: "https://northwind-press.example",
    status: "partial",
    score: 78,
    pagesCrawled: 12,
    scoringVersion: "ledger-v1.1.0",
    lighthouseVersion: "12.4.0",
    versionChanged: false,
    versionChangeNote: null,
    isSamplePoint: true,
  },
];

async function HistoryContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const ctx = await loadWorkspaceContext({ auditId, forceSample: sp.sample === "1" });

  if (ctx.isSample || ctx.historyAudits.length === 0) {
    return <HistoryTrendClient points={SAMPLE_HISTORY} isSample={true} />;
  }

  const points: HistoryPoint[] = ctx.historyAudits.map((a, idx) => {
    const prev = idx > 0 ? ctx.historyAudits[idx - 1] : null;
    const svChanged = prev ? prev.scoring_version !== a.scoring_version : false;
    const lhChanged = prev ? prev.lighthouse_version !== a.lighthouse_version : false;
    const notes: string[] = [];
    if (svChanged && prev) {
      notes.push(`Scoring ${prev.scoring_version} -> ${a.scoring_version}`);
    }
    if (lhChanged && prev) {
      notes.push(`Lighthouse ${prev.lighthouse_version} -> ${a.lighthouse_version}`);
    }
    return {
      id: a.id,
      label: `Run #${idx + 1} (${a.id.slice(0, 6)})`,
      dateLabel: new Date(a.created_at).toLocaleDateString(),
      targetUrl: a.target_url,
      status: a.status,
      score: a.overall_score,
      pagesCrawled: a.pages_crawled,
      scoringVersion: a.scoring_version,
      lighthouseVersion: a.lighthouse_version,
      versionChanged: svChanged || lhChanged,
      versionChangeNote: notes.length > 0 ? notes.join("; ") : null,
    };
  });

  return <HistoryTrendClient points={points} isSample={false} />;
}

export default function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 06">
      <Suspense fallback={<LoadingState label="LOADING SCORE HISTORY" rows={4} />}>
        <HistoryContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
