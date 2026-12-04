"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { PageField } from "@/components/PageField";
import { SiteCore } from "@/components/SiteCore";
import {
  EvidenceBlock,
  FilterBar,
  FindingRow,
  MarginNote,
} from "@/components/ledger/LedgerDataDisplay";
import {
  LedgerDrawer,
  LedgerToast,
} from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  LedgerButton,
  PartialState,
  SampleBanner,
} from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import type {
  FindingSeverity,
  InspectionCategory,
  InspectionRunSummary,
} from "@/types/inspection";

export function InspectionLedgerWorkspace({
  run,
  showBanner = true,
  compact = false,
}: {
  run: InspectionRunSummary;
  showBanner?: boolean;
  compact?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<InspectionCategory | "all">("all");
  const [severity, setSeverity] = useState<FindingSeverity | "all">("all");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string>(
    run.findings[0]?.ruleId ?? ""
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const filteredFindings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return run.findings.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (severity !== "all" && item.severity !== severity) return false;
      if (selectedPath) {
        try {
          if (new URL(item.pageUrl).pathname !== selectedPath) return false;
        } catch {
          if (!item.pageUrl.includes(selectedPath)) return false;
        }
      }
      if (q) {
        const hay =
          `${item.ruleId} ${item.selector} ${item.evidence} ${item.pageUrl}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [run.findings, category, severity, selectedPath, search]);

  const activeFinding =
    filteredFindings.find((f) => f.ruleId === selectedFindingId) ??
    filteredFindings[0] ??
    run.findings[0];

  const measuredCount = run.categories.filter(
    (c) => c.status === "measured"
  ).length;

  return (
    <div className="space-y-8">
      {showBanner && (
        <SampleBanner
          stamp={
            run.isSample
              ? LEDGER_STATE_COPY.sampleStamp
              : LEDGER_STATE_COPY.samplePreviewBanner
          }
          meta={`${run.targetUrl} · ${run.pages.length} pages · ${run.findings.length} findings`}
        />
      )}

      {measuredCount < run.categories.length && (
        <PartialState
          measuredCount={measuredCount}
          totalCount={run.categories.length}
          detail="Content & Structure awaits Phase 2 static readability rules and is marked Not measured rather than passed."
        />
      )}

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
        <div className="lg:col-span-8 space-y-10">
          <SiteCore
            overallScore={run.overallScore}
            overallStatus={run.overallStatus}
            categories={run.categories}
          />

          <PageField
            pages={run.pages}
            selectedPath={selectedPath}
            onSelectPath={(path) => {
              setSelectedPath(path);
              setToastMessage(
                path
                  ? `Filtered findings to route ${path}.`
                  : "Cleared route filter."
              );
            }}
          />

          {/* Ranked Findings Ledger */}
          <section aria-labelledby="findings-heading" className="border-t pt-6 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b">
              <div>
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                  04 // PRIORITIZED FINDINGS
                </p>
                <h2
                  id="findings-heading"
                  className="mt-1 text-xl font-semibold tracking-tight"
                >
                  Ranked Defects &amp; Evidence
                </h2>
              </div>
              <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                Showing {filteredFindings.length} of {run.findings.length}
              </span>
            </div>

            {!compact && (
              <FilterBar
                search={search}
                onSearchChange={setSearch}
                category={category}
                onCategoryChange={setCategory}
                severity={severity}
                onSeverityChange={setSeverity}
                pageFilter={selectedPath}
                onClearPageFilter={() => setSelectedPath(null)}
              />
            )}

            {toastMessage && (
              <LedgerToast
                open={true}
                message={toastMessage}
                onDismiss={() => setToastMessage(null)}
              />
            )}

            {filteredFindings.length === 0 ? (
              <EmptyState
                title="NO FINDINGS MATCH CURRENT FILTERS"
                description={
                  selectedPath
                    ? `Route ${selectedPath} recorded zero findings in this sample fixture, or active severity/category filters excluded them.`
                    : "Clear search or category filters to inspect all recorded findings."
                }
                action={
                  <LedgerButton
                    variant="secondary"
                    onClick={() => {
                      setSearch("");
                      setCategory("all");
                      setSeverity("all");
                      setSelectedPath(null);
                    }}
                  >
                    Reset all filters
                  </LedgerButton>
                }
              />
            ) : (
              <div className="border-t">
                {filteredFindings.map((finding) => (
                  <FindingRow
                    key={finding.ruleId}
                    finding={finding}
                    selected={activeFinding?.ruleId === finding.ruleId}
                    onSelect={(item) => {
                      setSelectedFindingId(item.ruleId);
                      setDrawerOpen(true);
                    }}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Margin Notes Column */}
        <aside
          aria-labelledby="margin-notes-heading"
          className="lg:col-span-4 border-t lg:border-t-0 lg:border-l pt-6 lg:pt-0 lg:pl-6 space-y-5"
        >
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              05 // MARGIN NOTES
            </p>
            <h2
              id="margin-notes-heading"
              className="mt-1 text-xl font-semibold tracking-tight"
            >
              Evidence-to-Fix Annotation
            </h2>
          </div>

          {activeFinding && (
            <>
              <MarginNote
                label={`FINDING // ${activeFinding.ruleId}`}
                title={activeFinding.severity.toUpperCase()}
                critical={activeFinding.severity === "critical"}
                whyItMatters={activeFinding.whyItMatters}
                howToFix={activeFinding.howToFix}
                codePatch={activeFinding.codePatch}
              />

              <EvidenceBlock
                pageUrl={activeFinding.pageUrl}
                selector={activeFinding.selector}
                snippet={activeFinding.snippet}
                evidence={activeFinding.evidence}
              />

              <div className="flex flex-wrap gap-2">
                <Link
                  href={`/issues/${encodeURIComponent(activeFinding.ruleId)}`}
                  className="ledger-btn min-h-[44px] inline-flex items-center px-3 py-2 border border-[var(--ink)] font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
                >
                  Open Finding Detail
                </Link>
                <LedgerButton
                  variant="ghost"
                  onClick={() => setDrawerOpen(true)}
                >
                  Open Drawer
                </LedgerButton>
              </div>
            </>
          )}
        </aside>
      </div>

      <LedgerDrawer
        open={drawerOpen && Boolean(activeFinding)}
        title={
          activeFinding
            ? `${activeFinding.ruleId} — ${activeFinding.category.toUpperCase()}`
            : "Finding Detail"
        }
        onClose={() => setDrawerOpen(false)}
      >
        {activeFinding && (
          <div className="space-y-4">
            <EvidenceBlock
              pageUrl={activeFinding.pageUrl}
              selector={activeFinding.selector}
              snippet={activeFinding.snippet}
              evidence={activeFinding.evidence}
            />
            <MarginNote
              pointLeft={false}
              label="REMEDIATION"
              title={`${activeFinding.confidence.toUpperCase()} CONF · ${activeFinding.effort.toUpperCase()} EFFORT`}
              critical={activeFinding.severity === "critical"}
              whyItMatters={activeFinding.whyItMatters}
              howToFix={activeFinding.howToFix}
              codePatch={activeFinding.codePatch}
            />
          </div>
        )}
      </LedgerDrawer>
    </div>
  );
}
