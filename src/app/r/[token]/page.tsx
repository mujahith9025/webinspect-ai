import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getRuleMeta } from "@/analyzers/registry";
import { ExecutiveSummaryPanel } from "@/components/ExecutiveSummaryPanel";
import {
  LedgerWordmark,
  LoadingState,
  NotMeasuredBadge,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { generateGroundedExecutiveSummary } from "@/features/ai/explainer";
import { buildGroundedExecutiveInput } from "@/features/ai/store";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import { resolveActiveShareByToken } from "@/features/reports/shares";
import { hydrateWorkspaceFromAudit } from "@/features/workspace/loader";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Private Shared Report | WebInspect AI",
  description: "Private revocable Inspection Ledger web report.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      "max-snippet": 0,
    },
  },
};

function RevokedOrExpiredNotice({
  reason,
}: {
  reason: "not_found" | "revoked" | "expired";
}) {
  const headline =
    reason === "revoked"
      ? "Share link revoked"
      : reason === "expired"
        ? "Share link expired"
        : "Private report unavailable";
  const detail =
    reason === "revoked"
      ? "Access to this inspection report was revoked by the report owner."
      : reason === "expired"
        ? "This expiring report link has passed its validity window."
        : "This private report URL does not exist or is no longer active.";

  return (
    <main className="min-h-screen bg-[var(--paper)] text-[var(--ink)] px-4 py-16">
      <div className="max-w-xl mx-auto border-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-6 sm:p-8 space-y-5">
        <div className="flex items-center justify-between border-b pb-4">
          <LedgerWordmark />
          <span className="border border-[var(--signal)] px-2 py-0.5 font-mono-ledger text-[11px] uppercase text-[var(--signal)]">
            {reason.toUpperCase()}
          </span>
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">{headline}</h1>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">{detail}</p>
        </div>
        <div className="border-t pt-4 flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>ROBOTS: NOINDEX, NOFOLLOW</span>
          <Link href="/" className="underline text-[var(--ink)]">
            Return to WebInspect AI
          </Link>
        </div>
      </div>
    </main>
  );
}

async function SharedReportContent({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return <RevokedOrExpiredNotice reason="not_found" />;
  }

  const resolved = await resolveActiveShareByToken({ admin, rawToken: token });
  if (!resolved.ok) {
    return <RevokedOrExpiredNotice reason={resolved.reason} />;
  }

  const store = createSupabaseAuditStore(admin);
  const audit = await store.getAudit(resolved.share.auditId);
  if (!audit) {
    return <RevokedOrExpiredNotice reason="not_found" />;
  }

  const workspace = await hydrateWorkspaceFromAudit(store, audit);
  let executiveSummary = null;

  if (resolved.share.includeAi) {
    try {
      const execInput = buildGroundedExecutiveInput({
        audit,
        runSummary: workspace.runSummary,
      });
      // Read-only shared view always relies on deterministic grounded synthesis or already cached data without billing external gateway tokens anonymously.
      const res = await generateGroundedExecutiveSummary({
        input: execInput,
        userId: null,
        guestTokenHash: null,
      });
      executiveSummary = res.data;
    } catch {
      executiveSummary = null;
    }
  }

  const openFindings = workspace.runSummary.findings.filter(
    (f) => f.status !== "fixed" && f.status !== "ignored"
  );

  return (
    <main className="min-h-screen bg-[var(--paper)] text-[var(--ink)] px-4 sm:px-8 py-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <header className="border-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
            <LedgerWordmark />
            <div className="flex flex-wrap items-center gap-2 font-mono-ledger text-[11px] uppercase">
              <span className="border px-2 py-0.5 bg-[var(--paper)]">
                PRIVATE SHARED DOSSIER
              </span>
              <span className="border border-[var(--signal)] px-2 py-0.5 text-[var(--signal)]">
                NOINDEX · EXPIRES {resolved.share.expiresAt.slice(0, 10)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-12 items-end">
            <div className="md:col-span-8 space-y-2">
              <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                {resolved.share.label}
              </p>
              <h1 className="font-mono-ledger text-2xl sm:text-3xl font-semibold break-all">
                {workspace.runSummary.targetUrl}
              </h1>
              <p className="text-xs font-mono-ledger text-[var(--ink-muted)]">
                Scoring: {audit.scoring_version} · Lighthouse:{" "}
                {audit.lighthouse_version} · Crawled {audit.pages_crawled}/
                {audit.max_pages} pages
              </p>
            </div>
            <div className="md:col-span-4 border bg-[var(--paper)] p-4">
              <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                MEASURED SITE CORE
              </p>
              <p className="ledger-numeral text-4xl font-semibold mt-1">
                {workspace.runSummary.overallScore ?? "--"}
                <span className="text-base font-normal text-[var(--ink-muted)]">
                  /100
                </span>
              </p>
            </div>
          </div>
        </header>

        {executiveSummary && (
          <ExecutiveSummaryPanel
            isPersisted={false}
            initialSummary={executiveSummary}
          />
        )}

        <section aria-label="Weighted category scores" className="space-y-3">
          <h2 className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            01 // WEIGHTED CATEGORY SCORES
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {workspace.runSummary.categories.map((cat) => (
              <div
                key={cat.category}
                className="border bg-[var(--paper)] p-4 space-y-2"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{cat.label}</span>
                  <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                    {cat.weight}%
                  </span>
                </div>
                {cat.status === "measured" ? (
                  <p className="ledger-numeral text-2xl font-semibold">
                    {cat.score}/100
                  </p>
                ) : (
                  <NotMeasuredBadge />
                )}
              </div>
            ))}
          </div>
        </section>

        <section aria-label="Findings with evidence" className="space-y-3">
          <h2 className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            02 // RECORDED FINDINGS WITH EVIDENCE ({openFindings.length})
          </h2>
          {openFindings.length === 0 ? (
            <div className="border p-6 text-sm text-[var(--ink-muted)]">
              No open defects recorded in this inspection snapshot.
            </div>
          ) : (
            <div className="border divide-y">
              {openFindings.slice(0, 60).map((f) => {
                const meta = getRuleMeta(f.ruleId);
                return (
                  <article
                    key={f.id ?? `${f.ruleId}-${f.pageUrl}`}
                    className="p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityMark severity={f.severity} />
                        <span className="font-mono-ledger text-xs font-semibold">
                          {f.ruleId}
                        </span>
                        <span className="text-sm font-medium">
                          {meta?.title ?? f.ruleId}
                        </span>
                      </div>
                      <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                        {f.pageUrl}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink)]">{f.evidence}</p>
                    {f.snippet && (
                      <pre className="border bg-[var(--paper-elevated)] p-2 font-mono-ledger text-[11px] overflow-x-auto whitespace-pre-wrap">
                        {f.snippet}
                      </pre>
                    )}
                    <p className="text-xs text-[var(--ink-muted)]">
                      <strong className="font-mono-ledger text-[10px] uppercase mr-1.5">
                        Fix:
                      </strong>
                      {f.howToFix}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <footer className="border-t pt-4 flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>WEBINSPECT AI · READ-ONLY PRIVATE REPORT · REVOCABLE BY OWNER</span>
          <span>NOINDEX · UNMEASURED RULES NEVER REPORT AS PASSED</span>
        </footer>
      </div>
    </main>
  );
}

export default function SharedWebReportPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="max-w-4xl mx-auto px-4 py-16">
          <LoadingState label="VERIFYING PRIVATE REPORT TOKEN" rows={4} />
        </div>
      }
    >
      <SharedReportContent params={params} />
    </Suspense>
  );
}
