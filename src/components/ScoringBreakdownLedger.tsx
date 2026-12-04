"use client";

import { useState } from "react";
import type { ScoringBreakdownLedger } from "@/analyzers/types";
import { NotMeasuredBadge, SeverityMark } from "@/components/ledger/LedgerPrimitives";

export function ScoringBreakdownLedgerView({
  breakdown,
  onSelectRuleOrUrl,
}: {
  breakdown: ScoringBreakdownLedger;
  onSelectRuleOrUrl?: (pageUrl: string, ruleId: string) => void;
}) {
  const [expandedRuleId, setExpandedRuleId] = useState<string | null>(
    breakdown.fixFirst[0]?.ruleId ?? null
  );

  return (
    <div className="space-y-8">
      {/* Section A: How this score was calculated */}
      <section
        aria-labelledby="how-calculated-heading"
        className="border bg-[var(--paper)] p-5 rounded-[2px] space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
          <div className="space-y-1">
            <h2
              id="how-calculated-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              HOW THIS SCORE WAS CALCULATED
            </h2>
            <p className="text-sm text-[var(--ink-muted)]">
              Formula: category = max(0, 100 - sum(severity penalty × affected page
              share)), weighted across 6 layers (25/25/20/10/10/10). Penalties: critical
              40, high 20, medium 10, low 4.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono-ledger text-xs tabular-nums">
            <span className="border px-2 py-0.5 rounded-[2px] bg-[var(--paper-elevated)]">
              ENGINE {breakdown.scoringVersion}
            </span>
            {breakdown.lighthouseVersion && (
              <span className="border px-2 py-0.5 rounded-[2px] bg-[var(--paper-elevated)]">
                LH v{breakdown.lighthouseVersion}
              </span>
            )}
            <span className="border border-[var(--ink)] px-2.5 py-0.5 rounded-[2px] font-semibold">
              FINAL: {breakdown.overallScore ?? "—"}/100
            </span>
          </div>
        </div>

        {breakdown.siteBlockerTriggered && breakdown.siteBlockerReason && (
          <div
            role="status"
            className="border-l-2 border-[var(--signal)] bg-[var(--paper-elevated)] p-3 rounded-[2px] text-sm space-y-0.5"
          >
            <p className="font-mono-ledger text-xs font-semibold uppercase text-[var(--signal)]">
              SITE-WIDE BLOCKER CAP APPLIED (MAX SCORE 50)
            </p>
            <p className="text-[var(--ink)]">{breakdown.siteBlockerReason}</p>
          </div>
        )}

        {breakdown.reweighted && (
          <div
            role="status"
            className="border-l-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-3 rounded-[2px] text-xs font-mono-ledger text-[var(--ink)]"
          >
            REWEIGHTED LEDGER: Unmeasured category excluded. Remaining{" "}
            {breakdown.measuredBaseWeightSum}% base weights scaled proportionally to
            100%.
          </div>
        )}

        <div
          className="overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label="Category score calculation table"
        >
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                <th className="py-2 pr-4">Category</th>
                <th className="py-2 pr-4">Base Wt</th>
                <th className="py-2 pr-4">Effective Wt</th>
                <th className="py-2 pr-4">Deduction Ledger</th>
                <th className="py-2 text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {breakdown.categories.map((cat) => (
                <tr key={cat.category} className="align-top">
                  <td className="py-2.5 pr-4 font-medium whitespace-nowrap">
                    {cat.label}
                  </td>
                  <td className="py-2.5 pr-4 font-mono-ledger text-xs tabular-nums">
                    {cat.baseWeight}%
                  </td>
                  <td className="py-2.5 pr-4 font-mono-ledger text-xs tabular-nums">
                    {cat.status === "measured" ? `${cat.effectiveWeight}%` : "0%"}
                  </td>
                  <td className="py-2.5 pr-4 text-xs">
                    {cat.status === "not_measured" ? (
                      <div className="space-y-1">
                        <NotMeasuredBadge label="NOT MEASURED" />
                        <p className="text-[var(--ink-muted)]">
                          {cat.notMeasuredReason}
                        </p>
                      </div>
                    ) : cat.category === "performance" ? (
                      <span className="font-mono-ledger text-[var(--ink-muted)]">
                        Lighthouse Performance Lab Score ({cat.score ?? "—"}/100)
                      </span>
                    ) : cat.deductions.length === 0 ? (
                      <span className="font-mono-ledger text-[var(--ink-muted)]">
                        No scored deductions (100 - 0)
                      </span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {cat.deductions.map((d) => (
                          <span
                            key={d.ruleId}
                            className="inline-flex items-center gap-1 border bg-[var(--paper-elevated)] px-1.5 py-0.5 rounded-[2px] font-mono-ledger text-[11px] tabular-nums"
                          >
                            {d.ruleId}: -{d.deductionPoints} ({d.penaltyWeight}×
                            {d.affectedPages}/{d.totalPages})
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 text-right font-mono-ledger text-sm font-semibold tabular-nums whitespace-nowrap">
                    {cat.status === "measured" && cat.score !== null
                      ? `${cat.score}/100`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[var(--ink)] font-mono-ledger text-xs">
                <td className="py-2.5 pr-4 font-semibold" colSpan={3}>
                  RAW WEIGHTED COMPOSITE:{" "}
                  {breakdown.rawWeightedScore !== null
                    ? `${breakdown.rawWeightedScore}/100`
                    : "Not measured"}
                </td>
                <td className="py-2.5 pr-4 text-[var(--ink-muted)]">
                  {breakdown.siteBlockerTriggered
                    ? "Capped at 50 due to site-wide blocker"
                    : "Rounded to nearest whole score"}
                </td>
                <td className="py-2.5 text-right text-sm font-semibold tabular-nums">
                  {breakdown.overallScore !== null
                    ? `${breakdown.overallScore}/100`
                    : "—"}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Section B: Numbered Fix First list */}
      <section
        aria-labelledby="fix-first-heading"
        className="border bg-[var(--paper)] p-5 rounded-[2px] space-y-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
          <div>
            <h2
              id="fix-first-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              FIX FIRST // PRIORITY ACTION LEDGER ({breakdown.fixFirst.length} GROUPED{" "}
              {breakdown.fixFirst.length === 1 ? "TASK" : "TASKS"})
            </h2>
            <p className="text-sm text-[var(--ink-muted)] mt-1">
              Identical rule violations across multiple pages are grouped into one
              remediation task ranked by Priority = penalty × reach × confidence ÷
              effort.
            </p>
          </div>
        </div>

        {breakdown.fixFirst.length === 0 ? (
          <p className="font-mono-ledger text-xs text-[var(--ink-muted)] py-3">
            No scored remediation tasks remain across evaluated categories.
          </p>
        ) : (
          <ol className="divide-y">
            {breakdown.fixFirst.map((task) => {
              const isOpen = expandedRuleId === task.ruleId;
              return (
                <li key={task.ruleId} className="py-4 space-y-2.5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-ledger text-xs font-semibold border border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] px-2 py-0.5 rounded-[2px] tabular-nums">
                          #{task.rank}
                        </span>
                        <span className="font-mono-ledger text-xs font-semibold">
                          {task.ruleId}
                        </span>
                        <SeverityMark
                          severity={task.severity === "info" ? "low" : task.severity}
                        />
                        <span className="font-mono-ledger text-[11px] uppercase border px-1.5 py-0.5 rounded-[2px] bg-[var(--paper-elevated)]">
                          EFFORT: {task.effort}
                        </span>
                        <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)] tabular-nums">
                          {task.affectedCount}{" "}
                          {task.affectedCount === 1 ? "LOCATION" : "LOCATIONS"} (
                          {Math.round(task.reach * 100)}% REACH)
                        </span>
                      </div>

                      <h3 className="text-sm font-semibold text-[var(--ink)]">
                        {task.title}
                      </h3>
                      <p className="text-xs text-[var(--ink-muted)]">
                        <strong className="text-[var(--ink)]">Expected effect:</strong>{" "}
                        {task.expectedEffect}
                      </p>
                      <p className="text-xs text-[var(--ink-muted)]">
                        <strong className="text-[var(--ink)]">Action:</strong>{" "}
                        {task.howToFix}
                      </p>
                    </div>

                    <div className="flex sm:flex-col items-end gap-2 shrink-0">
                      <span className="font-mono-ledger text-xs tabular-nums border px-2 py-0.5 rounded-[2px] bg-[var(--paper-elevated)]">
                        PRIORITY {task.priorityScore.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedRuleId((prev) =>
                            prev === task.ruleId ? null : task.ruleId
                          )
                        }
                        className="ledger-btn border px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] hover:bg-[var(--paper-elevated)] cursor-pointer"
                      >
                        {isOpen
                          ? "Hide Locations"
                          : `View ${task.locations.length} Location${task.locations.length === 1 ? "" : "s"}`}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="border bg-[var(--paper-elevated)] p-3 rounded-[2px] space-y-2">
                      <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                        AFFECTED LOCATIONS ({task.locations.length})
                      </p>
                      <ul className="space-y-1.5 max-h-56 overflow-y-auto">
                        {task.locations.map((loc, idx) => (
                          <li
                            key={`${loc.pageUrl}-${loc.selector}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-2 border-b last:border-b-0 pb-1.5 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-mono-ledger break-all text-[var(--ink)]">
                                {loc.pageUrl}
                              </p>
                              <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)] truncate max-w-[65ch]">
                                {loc.selector} · {loc.evidence}
                              </p>
                            </div>
                            {onSelectRuleOrUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectRuleOrUrl(loc.pageUrl, task.ruleId)
                                }
                                className="font-mono-ledger text-[11px] underline underline-offset-4 hover:text-[var(--signal)] shrink-0 cursor-pointer"
                              >
                                Inspect Evidence
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
