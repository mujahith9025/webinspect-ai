import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EvidenceBlock, MarginNote } from "@/components/ledger/LedgerDataDisplay";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import {
  EmptyState,
  NotMeasuredBadge,
  SampleBanner,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { findSamplePageBySlug, pagePathToSlug } from "@/lib/page-slug";
import {
  SAMPLE_FINDINGS,
  SAMPLE_INSPECTION_RUN,
  SAMPLE_PAGES,
} from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Page Detail | WebInspect AI",
  description:
    "Single-page inspection sheet listing HTTP status, measurement completeness, and attached findings.",
};

export function generateStaticParams() {
  return SAMPLE_PAGES.map((page) => ({ slug: pagePathToSlug(page.path) }));
}

export default async function PageDetailRoute({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const page = findSamplePageBySlug(slug);

  if (!page) {
    notFound();
  }

  const pageFindings = SAMPLE_FINDINGS.filter((f) => f.pageUrl === page.url);

  return (
    <LedgerShell sheetCode={`SHEET 05 // ${page.path}`}>
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${page.url} · HTTP ${page.httpStatus ?? "N/A"}`}
        />

        <nav
          aria-label="Breadcrumb"
          className="font-mono-ledger text-xs text-[var(--ink-muted)]"
        >
          <Link
            href="/overview"
            className="underline underline-offset-4 hover:text-[var(--ink)]"
          >
            Overview
          </Link>{" "}
          / <span>{page.path}</span>
        </nav>

        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              05 // PAGE LEDGER SHEET
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight font-mono-ledger">
              {page.path}
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
              Full target: <span className="font-mono-ledger">{page.url}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {page.status === "not_measured" || page.status === "queued" ? (
              <NotMeasuredBadge label={page.status.replace("_", " ").toUpperCase()} />
            ) : (
              <span className="border px-2.5 py-1 font-mono-ledger text-xs uppercase">
                STATUS: {page.status.toUpperCase()} · HTTP {page.httpStatus ?? "—"}
              </span>
            )}
            <Link
              href="/overview"
              className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              Overview
            </Link>
          </div>
        </header>

        <section
          aria-label="Page crawl telemetry summary"
          className="grid grid-cols-2 gap-4 sm:grid-cols-4 border-b pb-6"
        >
          <div className="border p-3 bg-[var(--paper-elevated)]">
            <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
              HTTP Status
            </p>
            <p className="ledger-numeral mt-1 text-xl font-semibold">
              {page.httpStatus ?? "N/A"}
            </p>
          </div>
          <div className="border p-3 bg-[var(--paper-elevated)]">
            <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
              Findings
            </p>
            <p className="ledger-numeral mt-1 text-xl font-semibold">
              {pageFindings.length}
            </p>
          </div>
          <div className="border p-3 bg-[var(--paper-elevated)]">
            <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
              Critical
            </p>
            <p className="ledger-numeral mt-1 text-xl font-semibold">
              {page.criticalCount}
            </p>
          </div>
          <div className="border p-3 bg-[var(--paper-elevated)]">
            <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
              Measured At
            </p>
            <p className="font-mono-ledger mt-1 text-xs">
              {page.measuredAt ?? "Not measured"}
            </p>
          </div>
        </section>

        <section aria-labelledby="page-findings-heading" className="space-y-6">
          <h2
            id="page-findings-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            ATTACHED FINDINGS ({pageFindings.length})
          </h2>

          {page.status === "not_measured" ? (
            <EmptyState
              title="Page stayed Not measured"
              description="This endpoint returned non-HTML or HTTP 403/disallowed status, so DOM analyzers did not run and never report a pass."
              action={
                <Link
                  href="/issues"
                  className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase"
                >
                  Browse Site Findings
                </Link>
              }
            />
          ) : pageFindings.length === 0 ? (
            <EmptyState
              title="Zero recorded defects on measured checks"
              description="Measured static SEO, link, image, and accessibility checks found no failures on this route in the sample ledger."
              action={
                <Link
                  href="/overview"
                  className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase"
                >
                  Inspect Other Pages
                </Link>
              }
            />
          ) : (
            pageFindings.map((finding) => (
              <div
                key={finding.ruleId}
                className="grid grid-cols-1 gap-6 lg:grid-cols-12 border-t pt-6"
              >
                <div className="lg:col-span-7 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <SeverityMark severity={finding.severity} />
                    <Link
                      href={`/issues/${finding.ruleId}`}
                      className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
                    >
                      Open {finding.ruleId} Detail
                    </Link>
                  </div>
                  <EvidenceBlock
                    pageUrl={finding.pageUrl}
                    selector={finding.selector}
                    snippet={finding.snippet}
                    evidence={finding.evidence}
                  />
                </div>
                <div className="lg:col-span-5">
                  <MarginNote
                    pointLeft
                    label={`PAGE NOTE // ${finding.ruleId}`}
                    title={finding.category.toUpperCase()}
                    whyItMatters={finding.whyItMatters}
                    howToFix={finding.howToFix}
                    codePatch={finding.codePatch}
                    critical={finding.severity === "critical"}
                  />
                </div>
              </div>
            ))
          )}
        </section>

        <section
          aria-labelledby="adjacent-routes-heading"
          className="border-t pt-6 space-y-3"
        >
          <h2
            id="adjacent-routes-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            OTHER INSPECTED SAMPLE ROUTES ({SAMPLE_INSPECTION_RUN.pages.length})
          </h2>
          <div className="flex flex-wrap gap-2">
            {SAMPLE_PAGES.slice(0, 10).map((entry) => (
              <Link
                key={entry.path}
                href={`/pages/${pagePathToSlug(entry.path)}`}
                className={`border px-2.5 py-1 font-mono-ledger text-xs ${
                  entry.path === page.path
                    ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                    : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
                }`}
              >
                {entry.path}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </LedgerShell>
  );
}
