"use client";

import { useState } from "react";
import { PageField } from "@/components/PageField";
import { SiteCore } from "@/components/SiteCore";
import { UrlIntakeForm } from "@/components/UrlIntakeForm";
import { WireframeSitemap } from "@/components/WireframeSitemap";
import {
  EvidenceBlock,
  FilterBar,
  FindingRow,
  LedgerTable,
  MarginNote,
  type LedgerColumn,
} from "@/components/ledger/LedgerDataDisplay";
import {
  LedgerDrawer,
  LedgerTabs,
  LedgerToast,
} from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  ErrorState,
  LedgerButton,
  LedgerWordmark,
  LoadingState,
  NotMeasuredBadge,
  PartialState,
  SampleBanner,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { LEDGER_ERRORS, LEDGER_STATE_COPY } from "@/lib/microcopy";
import {
  SAMPLE_FINDINGS,
  SAMPLE_INSPECTION_RUN,
  buildSamplePageField,
} from "@/lib/sample-report";
import {
  LEDGER_COLOR_TOKENS,
  LEDGER_MOTION_TOKENS,
  LEDGER_SPACING_TOKENS,
  LEDGER_TYPE_TOKENS,
} from "@/lib/tokens";
import type { FindingSeverity, InspectionCategory } from "@/types/inspection";

export function DesignShowcaseClient() {
  const [activeTab, setActiveTab] = useState("tokens");
  const [pageCount, setPageCount] = useState<24 | 100 | 500>(24);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<InspectionCategory | "all">("all");
  const [severity, setSeverity] = useState<FindingSeverity | "all">("all");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toastOpen, setToastOpen] = useState(false);

  const matrixPages = buildSamplePageField(pageCount);
  const sampleFinding = SAMPLE_FINDINGS[0];

  const colorColumns: LedgerColumn<(typeof LEDGER_COLOR_TOKENS)[number]>[] = [
    {
      key: "token",
      header: "Token",
      render: (r) => (
        <span className="font-mono-ledger text-xs font-medium">{r.name}</span>
      ),
    },
    {
      key: "light",
      header: "Paper (Light)",
      render: (r) => (
        <span className="inline-flex items-center gap-2 font-mono-ledger text-xs">
          <span
            aria-hidden="true"
            className="inline-block h-4 w-4 border border-[var(--ink)] rounded-[1px]"
            style={{ backgroundColor: r.light }}
          />
          {r.light}
        </span>
      ),
    },
    {
      key: "dark",
      header: "Carbon (Dark)",
      render: (r) => (
        <span className="inline-flex items-center gap-2 font-mono-ledger text-xs">
          <span
            aria-hidden="true"
            className="inline-block h-4 w-4 border border-[var(--ink)] rounded-[1px]"
            style={{ backgroundColor: r.dark }}
          />
          {r.dark}
        </span>
      ),
    },
    {
      key: "role",
      header: "Contract Role",
      render: (r) => <span className="text-xs text-[var(--ink-muted)]">{r.role}</span>,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="border-b pb-6 space-y-3">
        <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
          PHASE 1 // DESIGN SYSTEM GALLERY (/design)
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          The Inspection Ledger — Tokens, Components &amp; States
        </h1>
        <p className="text-sm text-[var(--ink-muted)] max-w-[65ch]">
          Living component and accessibility verification route. Toggle Paper / Carbon
          in the header to audit light and dark parity across every state.
        </p>
      </div>

      <SampleBanner
        stamp={LEDGER_STATE_COPY.samplePreviewBanner}
        meta="Direction A — Archival Inspection Sheet"
      />

      <LedgerTabs
        activeId={activeTab}
        onChange={setActiveTab}
        ariaLabel="Design system categories"
        tabs={[
          {
            id: "tokens",
            label: "01 Tokens & Brandkit",
            content: (
              <div className="space-y-8">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="border rounded-[2px] p-5 bg-[var(--paper-elevated)] space-y-3">
                    <div className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                      BRANDKIT // WORDMARK &amp; CORE MARK
                    </div>
                    <LedgerWordmark />
                  </div>
                  <WireframeSitemap />
                </div>

                <div className="space-y-3">
                  <h2 className="text-lg font-semibold">Colour Tokens</h2>
                  <LedgerTable
                    caption="Inspection Ledger light and dark colour tokens"
                    columns={colorColumns}
                    rows={[...LEDGER_COLOR_TOKENS]}
                    rowKey={(r) => r.name}
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <h2 className="text-lg font-semibold">4px Spacing Scale</h2>
                    <div className="border-t border-b divide-y">
                      {LEDGER_SPACING_TOKENS.map((s) => (
                        <div
                          key={s.token}
                          className="py-2 flex items-center justify-between gap-3 text-xs"
                        >
                          <span className="font-mono-ledger">{s.token}</span>
                          <span className="font-mono-ledger font-semibold">
                            {s.value}
                          </span>
                          <span className="text-[var(--ink-muted)] text-right">
                            {s.use}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <h2 className="text-lg font-semibold">Type &amp; Motion Tokens</h2>
                    <div className="border-t border-b divide-y">
                      {LEDGER_TYPE_TOKENS.map((t) => (
                        <div
                          key={t.token}
                          className="py-2 flex items-baseline justify-between gap-3 text-xs"
                        >
                          <span className="font-mono-ledger">{t.token}</span>
                          <span className="font-mono-ledger text-[var(--ink-muted)]">
                            {t.font}
                          </span>
                          <span className="text-right">{t.size}</span>
                        </div>
                      ))}
                      {LEDGER_MOTION_TOKENS.map((m) => (
                        <div
                          key={m.token}
                          className="py-2 flex items-baseline justify-between gap-3 text-xs"
                        >
                          <span className="font-mono-ledger">{m.token}</span>
                          <span className="font-mono-ledger font-semibold">
                            {m.value}
                          </span>
                          <span className="text-[var(--ink-muted)] text-right">
                            {m.use}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ),
          },
          {
            id: "components",
            label: "02 Core Components",
            content: (
              <div className="space-y-8">
                <section className="space-y-3">
                  <h2 className="text-lg font-semibold">
                    Buttons &amp; Severity Marks
                  </h2>
                  <div className="flex flex-wrap items-center gap-3">
                    <LedgerButton variant="primary" onClick={() => setToastOpen(true)}>
                      Primary Signal CTA
                    </LedgerButton>
                    <LedgerButton
                      variant="secondary"
                      onClick={() => setDrawerOpen(true)}
                    >
                      Open Detail Drawer
                    </LedgerButton>
                    <LedgerButton variant="ghost">Quiet Rule Action</LedgerButton>
                    <LedgerButton variant="secondary" disabled>
                      Disabled State
                    </LedgerButton>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <SeverityMark severity="critical" />
                    <SeverityMark severity="high" />
                    <SeverityMark severity="medium" />
                    <SeverityMark severity="low" />
                    <NotMeasuredBadge />
                  </div>
                </section>

                <LedgerToast
                  open={toastOpen}
                  message="Sample toast notification: finding saved to ledger."
                  onDismiss={() => setToastOpen(false)}
                />

                <section className="space-y-3">
                  <h2 className="text-lg font-semibold">URL Intake Input</h2>
                  <UrlIntakeForm />
                </section>

                <section className="space-y-3">
                  <h2 className="text-lg font-semibold">
                    Filter Bar &amp; Finding Row
                  </h2>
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
                  <div className="border-t">
                    <FindingRow
                      finding={sampleFinding}
                      selected
                      onSelect={() => setDrawerOpen(true)}
                    />
                  </div>
                </section>

                <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <div className="lg:col-span-7">
                    <EvidenceBlock
                      pageUrl={sampleFinding.pageUrl}
                      selector={sampleFinding.selector}
                      snippet={sampleFinding.snippet}
                      evidence={sampleFinding.evidence}
                    />
                  </div>
                  <div className="lg:col-span-5 lg:border-l lg:pl-6">
                    <MarginNote
                      label="MARGIN NOTE SPECIMEN"
                      title={sampleFinding.ruleId}
                      critical
                      whyItMatters={sampleFinding.whyItMatters}
                      howToFix={sampleFinding.howToFix}
                      codePatch={sampleFinding.codePatch}
                    />
                  </div>
                </section>
              </div>
            ),
          },
          {
            id: "signature",
            label: "03 Site Core & Page Field",
            content: (
              <div className="space-y-8">
                <SiteCore
                  overallScore={SAMPLE_INSPECTION_RUN.overallScore}
                  overallStatus={SAMPLE_INSPECTION_RUN.overallStatus}
                  categories={SAMPLE_INSPECTION_RUN.categories}
                />

                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)] mr-2">
                      Square Stress Count:
                    </span>
                    {([24, 100, 500] as const).map((count) => (
                      <LedgerButton
                        key={count}
                        variant={pageCount === count ? "primary" : "secondary"}
                        onClick={() => {
                          setPageCount(count);
                          setSelectedPath(null);
                        }}
                      >
                        {count} pages
                      </LedgerButton>
                    ))}
                  </div>
                  <PageField
                    pages={matrixPages}
                    selectedPath={selectedPath}
                    onSelectPath={setSelectedPath}
                  />
                </div>
              </div>
            ),
          },
          {
            id: "states",
            label: "04 States & Error Microcopy",
            content: (
              <div className="space-y-6">
                <EmptyState
                  title="EMPTY STATE"
                  description={LEDGER_STATE_COPY.emptyIdle}
                  action={
                    <LedgerButton variant="primary">Run First Audit</LedgerButton>
                  }
                />
                <LoadingState label={LEDGER_STATE_COPY.loadingLedger} rows={3} />
                <PartialState
                  measuredCount={5}
                  totalCount={6}
                  detail={LEDGER_STATE_COPY.partialRun}
                />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <ErrorState notice={LEDGER_ERRORS.TARGET_BLOCKED_SSRF} />
                  <ErrorState notice={LEDGER_ERRORS.PSI_NOT_MEASURED} />
                  <ErrorState notice={LEDGER_ERRORS.AI_SYNTHESIS_NOT_MEASURED} />
                  <ErrorState notice={LEDGER_ERRORS.RATE_LIMIT_REACHED} />
                </div>
              </div>
            ),
          },
        ]}
      />

      <LedgerDrawer
        open={drawerOpen}
        title={`${sampleFinding.ruleId} — Drawer Specimen`}
        onClose={() => setDrawerOpen(false)}
      >
        <EvidenceBlock
          pageUrl={sampleFinding.pageUrl}
          selector={sampleFinding.selector}
          snippet={sampleFinding.snippet}
          evidence={sampleFinding.evidence}
        />
        <MarginNote
          pointLeft={false}
          label="REMEDIATION"
          title={sampleFinding.severity.toUpperCase()}
          critical
          whyItMatters={sampleFinding.whyItMatters}
          howToFix={sampleFinding.howToFix}
          codePatch={sampleFinding.codePatch}
        />
      </LedgerDrawer>
    </div>
  );
}
