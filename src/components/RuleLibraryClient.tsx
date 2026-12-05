"use client";

import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { RULE_REGISTRY, RULE_REGISTRY_VERSION } from "@/analyzers/registry";
import type { RuleCategory } from "@/analyzers/types";
import {
  EmptyState,
  LedgerButton,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";

const CATEGORY_TABS: ReadonlyArray<{ id: RuleCategory | "all"; label: string }> = [
  { id: "all", label: "All Rules" },
  { id: "seo", label: "01 SEO" },
  { id: "performance", label: "02 Performance" },
  { id: "accessibility", label: "03 Accessibility" },
  { id: "links", label: "04 Links" },
  { id: "images", label: "05 Images" },
  { id: "content", label: "06 Content" },
  { id: "security", label: "Passive Security" },
] as const;

export function RuleLibraryClient() {
  const searchParams = useSearchParams();
  const [category, setCategory] = useState<RuleCategory | "all">("all");
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return RULE_REGISTRY.filter((rule) => {
      if (category !== "all" && rule.category !== category) return false;
      if (!q) return true;
      return (
        rule.ruleId.toLowerCase().includes(q) ||
        rule.title.toLowerCase().includes(q) ||
        rule.description.toLowerCase().includes(q) ||
        rule.category.toLowerCase().includes(q)
      );
    });
  }, [category, search]);

  return (
    <div className="space-y-8">
      <section
        aria-labelledby="rule-library-heading"
        className="border-b pb-6 space-y-4"
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              RULE REGISTRY // v{RULE_REGISTRY_VERSION} · {RULE_REGISTRY.length}{" "}
              DETERMINISTIC RULES
            </p>
            <h1
              id="rule-library-heading"
              className="text-2xl sm:text-3xl font-semibold tracking-tight"
            >
              Inspection Rule Library
            </h1>
            <p className="text-sm text-[var(--ink-muted)] max-w-[68ch]">
              Every rule is implemented as a pure function with deterministic passing
              and failing fixtures across Technical SEO, Performance &amp; Resources,
              Broken Links, Images, Content, WCAG 2.2 AA Accessibility, and Passive
              Security Hygiene.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-[var(--ink)] bg-[var(--paper-elevated)] px-2 py-0.5 font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink)]">
              ALL 6 SCORED CATEGORIES ACTIVE
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-end">
          <div className="md:col-span-5">
            <label
              htmlFor="rule-search"
              className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] mb-1"
            >
              Filter by rule ID, category, or keyword
            </label>
            <input
              id="rule-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="e.g. SEO-001, alt, unverified, contrast"
              className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs"
            />
          </div>

          <div
            className="md:col-span-7 flex flex-wrap gap-1.5"
            role="group"
            aria-label="Rule categories"
          >
            {CATEGORY_TABS.map((tab) => {
              const active = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(tab.id)}
                  className={`ledger-btn min-h-[40px] border px-2.5 py-1 font-mono-ledger text-xs uppercase tracking-wider rounded-[2px] ${
                    active
                      ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                      : "bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-elevated)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <p className="font-mono-ledger text-xs text-[var(--ink-muted)] tabular-nums">
          SHOWING {filtered.length} OF {RULE_REGISTRY.length} REGISTERED RULES
        </p>
      </section>

      {filtered.length === 0 ? (
        <EmptyState
          title="No rules match that filter"
          description="Clear the search box or switch back to All Rules."
          action={
            <LedgerButton
              variant="secondary"
              onClick={() => {
                setSearch("");
                setCategory("all");
              }}
            >
              Reset Rule Filter
            </LedgerButton>
          }
        />
      ) : (
        <div className="space-y-4">
          {filtered.map((rule) => (
            <article
              key={rule.ruleId}
              id={rule.ruleId}
              className="border bg-[var(--paper-elevated)] p-5 rounded-[2px] space-y-4"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-ledger text-xs font-semibold border border-[var(--ink)] px-2 py-0.5 rounded-[2px] bg-[var(--paper)]">
                    {rule.ruleId}
                  </span>
                  <SeverityMark severity={rule.defaultSeverity} />
                  <span className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                    {rule.category} · v{rule.version} · effort:{rule.effort}
                  </span>
                  {!rule.isScored && (
                    <span className="font-mono-ledger text-[10px] uppercase border border-[var(--rule)] px-1.5 py-0.5 rounded-[2px] text-[var(--ink-muted)]">
                      UNSCORED INFORMATIONAL
                    </span>
                  )}
                  {rule.automated && (
                    <span className="font-mono-ledger text-[10px] uppercase border border-[var(--rule)] px-1.5 py-0.5 rounded-[2px] text-[var(--ink-muted)]">
                      AUTOMATED CHECK
                    </span>
                  )}
                </div>

                <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                  Target: {rule.fixtures.targetNote}
                </span>
              </div>

              <div className="space-y-2">
                <h2 className="text-lg font-semibold tracking-tight text-[var(--ink)]">
                  {rule.title}
                </h2>
                <p className="text-sm leading-relaxed text-[var(--ink)]">
                  {rule.description}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
                <div className="border bg-[var(--paper)] p-3 rounded-[2px] space-y-1">
                  <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                    Why it matters
                  </p>
                  <p className="leading-relaxed">{rule.whyItMatters}</p>
                </div>
                <div className="border bg-[var(--paper)] p-3 rounded-[2px] space-y-1">
                  <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                    How to fix
                  </p>
                  <p className="leading-relaxed">{rule.howToFix}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
                <div className="space-y-1">
                  <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                    Passing Fixture Example
                  </p>
                  <pre
                    tabIndex={0}
                    className="overflow-x-auto border bg-[var(--paper)] p-2.5 rounded-[2px] font-mono-ledger text-[11px]"
                  >
                    <code>{rule.fixtures.passingHtmlOrHeader}</code>
                  </pre>
                </div>
                <div className="space-y-1">
                  <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--signal)]">
                    Failing Fixture Example
                  </p>
                  <pre
                    tabIndex={0}
                    className="overflow-x-auto border border-[var(--signal)]/50 bg-[var(--paper)] p-2.5 rounded-[2px] font-mono-ledger text-[11px]"
                  >
                    <code>{rule.fixtures.failingHtmlOrHeader}</code>
                  </pre>
                </div>
              </div>

              {rule.manualReviewNotes.length > 0 && (
                <div className="border-t pt-2.5 space-y-1">
                  <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                    Manual Review Scope
                  </p>
                  <ul className="space-y-0.5 text-xs text-[var(--ink-muted)]">
                    {rule.manualReviewNotes.map((note) => (
                      <li key={note}>• {note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
