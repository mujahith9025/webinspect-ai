"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  EvidenceBlock,
  FilterBar,
  FindingRow,
  MarginNote,
} from "@/components/ledger/LedgerDataDisplay";
import { LedgerDrawer } from "@/components/ledger/LedgerOverlays";
import { EmptyState, LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { pagePathToSlug } from "@/lib/page-slug";
import type {
  Finding,
  FindingSeverity,
  InspectionCategory,
} from "@/types/inspection";

export function IssuesExplorerClient({ findings }: { findings: Finding[] }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<InspectionCategory | "all">("all");
  const [severity, setSeverity] = useState<FindingSeverity | "all">("all");
  const [pageFilter, setPageFilter] = useState<string | null>(null);
  const [selectedRuleId, setSelectedRuleId] = useState<string>(
    findings[0]?.ruleId ?? ""
  );
  const [drawerOpen, setDrawerOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return findings.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (severity !== "all" && item.severity !== severity) return false;
      if (pageFilter) {
        try {
          if (new URL(item.pageUrl).pathname !== pageFilter) return false;
        } catch {
          if (!item.pageUrl.includes(pageFilter)) return false;
        }
      }
      if (q) {
        const hay =
          `${item.ruleId} ${item.selector} ${item.evidence} ${item.pageUrl}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [findings, category, severity, pageFilter, search]);

  const active =
    filtered.find((f) => f.ruleId === selectedRuleId) ??
    filtered[0] ??
    findings[0];

  function getPageSlugFromUrl(pageUrl: string): string {
    try {
      return pagePathToSlug(new URL(pageUrl).pathname);
    } catch {
      return "home";
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <FilterBar
          search={search}
          onSearchChange={setSearch}
          category={category}
          onCategoryChange={setCategory}
          severity={severity}
          onSeverityChange={setSeverity}
          pageFilter={pageFilter}
          onClearPageFilter={() => setPageFilter(null)}
        />
        <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
          Showing {filtered.length} of {findings.length} recorded findings
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 space-y-2">
          {filtered.length === 0 ? (
            <EmptyState
              title="No matching findings"
              description="Clear the search string or reset category/severity filters to view all inspection evidence."
              action={
                <LedgerButton
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setCategory("all");
                    setSeverity("all");
                  }}
                >
                  Reset Filters
                </LedgerButton>
              }
            />
          ) : (
            filtered.map((item) => (
              <FindingRow
                key={item.ruleId}
                finding={item}
                selected={active?.ruleId === item.ruleId}
                onSelect={() => setSelectedRuleId(item.ruleId)}
              />
            ))
          )}
        </div>

        <aside
          aria-label="Selected finding proof and margin note"
          className="lg:col-span-5 space-y-4 lg:sticky lg:top-20"
        >
          {active && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <span className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  EVIDENCE // {active.ruleId}
                </span>
                <div className="flex items-center gap-3">
                  <Link
                    href={`/pages/${getPageSlugFromUrl(active.pageUrl)}`}
                    className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
                  >
                    Page Sheet
                  </Link>
                  <Link
                    href={`/issues/${active.ruleId}`}
                    className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
                  >
                    Full Detail Sheet
                  </Link>
                </div>
              </div>

              <EvidenceBlock
                pageUrl={active.pageUrl}
                selector={active.selector}
                snippet={active.snippet}
                evidence={active.evidence}
              />

              <MarginNote
                label={`MARGIN NOTE // ${active.ruleId}`}
                title={`${active.category.toUpperCase()} · ${active.effort.toUpperCase()} EFFORT`}
                whyItMatters={active.whyItMatters}
                howToFix={active.howToFix}
                codePatch={active.codePatch}
                critical={active.severity === "critical"}
              />

              <LedgerButton
                variant="secondary"
                onClick={() => setDrawerOpen(true)}
                className="w-full justify-center"
              >
                Inspect in Drawer
              </LedgerButton>
            </>
          )}
        </aside>
      </div>

      <LedgerDrawer
        open={drawerOpen}
        title={active ? `Finding Drawer — ${active.ruleId}` : "Finding Drawer"}
        onClose={() => setDrawerOpen(false)}
      >
        {active && (
          <div className="space-y-4">
            <EvidenceBlock
              pageUrl={active.pageUrl}
              selector={active.selector}
              snippet={active.snippet}
              evidence={active.evidence}
            />
            <MarginNote
              title={active.ruleId}
              whyItMatters={active.whyItMatters}
              howToFix={active.howToFix}
              codePatch={active.codePatch}
              critical={active.severity === "critical"}
            />
          </div>
        )}
      </LedgerDrawer>
    </div>
  );
}
