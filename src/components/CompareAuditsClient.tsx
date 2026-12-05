"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { LedgerTable, type LedgerColumn } from "@/components/ledger/LedgerDataDisplay";
import {
  EmptyState,
  NotMeasuredBadge,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import type { AuditRecord } from "@/features/crawler/jobs";
import type {
  AuditComparisonResult,
  CompareCategoryDelta,
  CompareDiffClassification,
  CompareFindingDiffItem,
} from "@/features/workspace/compare";

const DIFF_LABELS: Record<CompareDiffClassification, string> = {
  new: "NEW",
  fixed: "FIXED",
  persisting: "PERSISTING",
  returning: "RETURNING",
};

export function CompareAuditsClient({
  availableAudits,
  comparison,
}: {
  availableAudits: AuditRecord[];
  comparison: AuditComparisonResult | null;
}) {
  const router = useRouter();
  const [filterClass, setFilterClass] = useState<CompareDiffClassification | "all">(
    "all"
  );

  const [selectedBaseId, setSelectedBaseId] = useState(
    comparison?.baselineAudit.id ?? availableAudits[1]?.id ?? ""
  );
  const [selectedCurrId, setSelectedCurrId] = useState(
    comparison?.currentAudit.id ?? availableAudits[0]?.id ?? ""
  );

  const filteredItems = useMemo(() => {
    if (!comparison) return [];
    if (filterClass === "all") return comparison.items;
    return comparison.items.filter((i) => i.classification === filterClass);
  }, [comparison, filterClass]);

  function handleApplyPair() {
    if (!selectedBaseId || !selectedCurrId) return;
    router.push(
      `/compare?baseline=${encodeURIComponent(
        selectedBaseId
      )}&current=${encodeURIComponent(selectedCurrId)}`
    );
  }

  const categoryColumns: LedgerColumn<CompareCategoryDelta>[] = [
    {
      key: "label",
      header: "Layer",
      render: (r) => <span className="font-medium">{r.label}</span>,
    },
    {
      key: "weight",
      header: "Weight",
      align: "right",
      render: (r) => (
        <span className="font-mono-ledger text-xs tabular-nums">{r.weight}%</span>
      ),
    },
    {
      key: "baseline",
      header: "Baseline",
      align: "right",
      render: (r) =>
        r.baselineScore !== null ? (
          <span className="ledger-numeral text-sm">{r.baselineScore}/100</span>
        ) : (
          <NotMeasuredBadge />
        ),
    },
    {
      key: "current",
      header: "Current",
      align: "right",
      render: (r) =>
        r.currentScore !== null ? (
          <span className="ledger-numeral text-sm font-semibold">
            {r.currentScore}/100
          </span>
        ) : (
          <NotMeasuredBadge />
        ),
    },
    {
      key: "delta",
      header: "Delta",
      align: "right",
      render: (r) => {
        if (r.delta === null) {
          return <span className="font-mono-ledger text-xs">—</span>;
        }
        const sign = r.delta > 0 ? `+${r.delta}` : `${r.delta}`;
        return (
          <span
            className={`font-mono-ledger text-xs font-semibold tabular-nums ${
              r.delta < 0 ? "text-[var(--signal)]" : "text-[var(--ink)]"
            }`}
          >
            {sign} pts
          </span>
        );
      },
    },
  ];

  const diffColumns: LedgerColumn<CompareFindingDiffItem>[] = [
    {
      key: "class",
      header: "Diff",
      render: (r) => (
        <span
          className={`font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5 rounded-[2px] ${
            r.classification === "fixed"
              ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
              : r.classification === "new" || r.classification === "returning"
                ? "border-[var(--signal)] text-[var(--signal)] font-semibold"
                : "border-[var(--ink-muted)] text-[var(--ink-muted)]"
          }`}
        >
          {DIFF_LABELS[r.classification]}
        </span>
      ),
    },
    {
      key: "rule",
      header: "Rule",
      render: (r) => (
        <Link
          href={`/issues/${encodeURIComponent(r.ruleId)}${
            comparison
              ? `?auditId=${encodeURIComponent(comparison.currentAudit.id)}`
              : ""
          }`}
          className="font-mono-ledger text-xs font-semibold underline underline-offset-4 hover:text-[var(--signal)]"
        >
          {r.ruleId}
        </Link>
      ),
    },
    {
      key: "sev",
      header: "Severity",
      render: (r) => (
        <SeverityMark severity={r.severity === "info" ? "low" : r.severity} />
      ),
    },
    {
      key: "route",
      header: "Route & Evidence",
      render: (r) => (
        <div className="space-y-0.5 text-xs">
          <span className="font-mono-ledger text-[var(--ink-muted)] block">
            {r.path}
          </span>
          <span>{r.evidence}</span>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <section
        aria-labelledby="compare-heading"
        className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
      >
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            07 // SIDE-BY-SIDE AUDIT COMPARISON
          </p>
          <h1
            id="compare-heading"
            className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight"
          >
            Compare Baseline vs Current Run
          </h1>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
            Inspect category deltas and classify every finding as new, fixed,
            persisting, or returning across two saved inspections.
          </p>
        </div>

        <Link
          href="/overview"
          className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start md:self-auto"
        >
          Back to Overview
        </Link>
      </section>

      {availableAudits.length >= 2 && (
        <section
          aria-label="Select audits to compare"
          className="border bg-[var(--paper-elevated)] p-4 rounded-[2px] flex flex-wrap items-end gap-3"
        >
          <div>
            <label
              htmlFor="compare-baseline-select"
              className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
            >
              Baseline Run
            </label>
            <select
              id="compare-baseline-select"
              value={selectedBaseId}
              onChange={(e) => setSelectedBaseId(e.target.value)}
              className="min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 text-xs font-mono-ledger rounded-[2px]"
            >
              {availableAudits.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id.slice(0, 8)} · {new Date(a.created_at).toLocaleDateString()} ·{" "}
                  {a.overall_score ?? "—"}/100 ({a.pages_crawled}p)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="compare-current-select"
              className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
            >
              Current Run
            </label>
            <select
              id="compare-current-select"
              value={selectedCurrId}
              onChange={(e) => setSelectedCurrId(e.target.value)}
              className="min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 text-xs font-mono-ledger rounded-[2px]"
            >
              {availableAudits.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id.slice(0, 8)} · {new Date(a.created_at).toLocaleDateString()} ·{" "}
                  {a.overall_score ?? "—"}/100 ({a.pages_crawled}p)
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleApplyPair}
            className="ledger-btn min-h-[38px] border border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] px-3.5 font-mono-ledger text-xs uppercase rounded-[2px] cursor-pointer"
          >
            Compare Selected
          </button>
        </section>
      )}

      {!comparison ? (
        <EmptyState
          title="Need at least two completed inspections to compare"
          description="Re-run an audit from Overview or Live Audit to establish a baseline and current run pair."
          action={
            <Link
              href="/overview"
              className="ledger-btn border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2 font-mono-ledger text-xs uppercase rounded-[2px]"
            >
              Go to Overview
            </Link>
          }
        />
      ) : (
        <>
          {comparison.coverageDiff.differs && (
            <div
              role="status"
              className="border-l-2 border-[var(--signal)] bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-1.5"
            >
              <p className="font-mono-ledger text-xs font-semibold uppercase text-[var(--signal)]">
                CRAWL COVERAGE OR ENGINE DIFFERENCE DETECTED
              </p>
              <ul className="list-disc pl-5 text-xs space-y-0.5 text-[var(--ink)]">
                {comparison.coverageDiff.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 border bg-[var(--paper)] rounded-[2px] divide-y sm:divide-y-0 sm:divide-x">
            <div className="p-4">
              <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                Baseline Overall
              </p>
              <p className="ledger-numeral text-3xl mt-1 font-semibold">
                {comparison.baselineAudit.overall_score ?? "—"}
              </p>
            </div>
            <div className="p-4">
              <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                Current Overall
              </p>
              <p className="ledger-numeral text-3xl mt-1 font-semibold">
                {comparison.currentAudit.overall_score ?? "—"}
              </p>
            </div>
            <div className="p-4">
              <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                Net Health Change
              </p>
              <p
                className={`ledger-numeral text-3xl mt-1 font-semibold ${
                  (comparison.overallDelta ?? 0) < 0 ? "text-[var(--signal)]" : ""
                }`}
              >
                {comparison.overallDelta !== null
                  ? comparison.overallDelta > 0
                    ? `+${comparison.overallDelta}`
                    : `${comparison.overallDelta}`
                  : "—"}
              </p>
            </div>
          </div>

          <LedgerTable
            caption="Layer-by-layer score comparison"
            columns={categoryColumns}
            rows={comparison.categoryDeltas}
            rowKey={(r) => r.category}
          />

          <section aria-labelledby="compare-diff-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2
                id="compare-diff-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                ISSUE STATUS CHANGES
              </h2>

              <div
                role="group"
                aria-label="Filter diff classification"
                className="flex flex-wrap gap-1.5"
              >
                {(
                  [
                    { id: "all", label: `All (${comparison.items.length})` },
                    { id: "new", label: `New (${comparison.counts.new})` },
                    { id: "fixed", label: `Fixed (${comparison.counts.fixed})` },
                    {
                      id: "persisting",
                      label: `Persisting (${comparison.counts.persisting})`,
                    },
                    {
                      id: "returning",
                      label: `Returning (${comparison.counts.returning})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={filterClass === tab.id}
                    onClick={() => setFilterClass(tab.id)}
                    className={`min-h-[36px] border px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] cursor-pointer ${
                      filterClass === tab.id
                        ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                        : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <p className="border bg-[var(--paper)] p-4 rounded-[2px] font-mono-ledger text-xs text-[var(--ink-muted)]">
                No findings matched this diff filter.
              </p>
            ) : (
              <LedgerTable
                caption="Comparison finding diffs"
                columns={diffColumns}
                rows={filteredItems}
                rowKey={(r, i) => `${r.classification}-${r.ruleId}-${r.path}-${i}`}
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}
