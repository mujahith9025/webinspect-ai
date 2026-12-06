import { getRuleMeta } from "@/analyzers/registry";
import { SiteCore3DCover } from "@/components/SiteCore3DCover";
import { NotMeasuredBadge, SeverityMark } from "@/components/ledger/LedgerPrimitives";
import type { GroundedExecutiveSummaryPayload } from "@/features/ai/schemas";
import type {
  AuditRecord,
  PersistedPerformanceMetricRow,
} from "@/features/crawler/jobs";
import type { AgencyBrandProfile } from "@/features/reports/branding-shared";
import type { ReportProgressDeltaSummary } from "@/features/reports/pdf-generator";
import {
  normalizeReportSections,
  normalizeReportTemplate,
  TEMPLATE_METADATA,
  type ReportSectionId,
  type ReportTemplateId,
} from "@/features/reports/templates";
import type { InspectionRunSummary } from "@/types/inspection";

export function BrandedDossierPreview({
  branding,
  template,
  sections,
  audit,
  run,
  performanceMetrics = [],
  executiveSummary = null,
  comparisonSummary = null,
  shareToken = null,
  logoPreviewDataUrl = null,
  isSample = false,
  expiresAtLabel = null,
}: {
  branding: AgencyBrandProfile;
  template: ReportTemplateId;
  sections: ReportSectionId[];
  audit: AuditRecord | null;
  run: InspectionRunSummary;
  performanceMetrics?: PersistedPerformanceMetricRow[];
  executiveSummary?: GroundedExecutiveSummaryPayload | null;
  comparisonSummary?: ReportProgressDeltaSummary | null;
  shareToken?: string | null;
  logoPreviewDataUrl?: string | null;
  isSample?: boolean;
  expiresAtLabel?: string | null;
}) {
  const safeTemplate = normalizeReportTemplate(template);
  const orderedSections = normalizeReportSections(sections, safeTemplate);
  const openFindings = run.findings.filter(
    (f) => f.status !== "fixed" && f.status !== "ignored"
  );
  const criticalAndHigh = openFindings.filter(
    (f) => f.severity === "critical" || f.severity === "high"
  );

  const logoUrl =
    logoPreviewDataUrl ??
    (branding.logoStoragePath && branding.orgId
      ? `/api/orgs/${branding.orgId}/branding/logo${
          shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ""
        }`
      : null);

  return (
    <article
      aria-label="Branded printed inspection dossier"
      className="border-2 border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)]"
    >
      {/* Direction B Agency Header Band + WCAG Contrast Readout */}
      <div
        className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--ink)]"
        style={{ backgroundColor: branding.accentHex, color: "#F4F3EE" }}
      >
        <div className="flex items-center gap-3 min-w-0">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoUrl}
              alt={`${branding.agencyName} logo`}
              className="h-7 w-auto max-w-[120px] object-contain bg-[#F4F3EE] px-1.5 py-0.5 rounded-[2px]"
            />
          )}
          <span className="font-mono-ledger text-xs uppercase tracking-widest font-semibold truncate">
            {branding.agencyName}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono-ledger text-[11px] uppercase">
          <span className="border border-[#F4F3EE]/60 px-2 py-0.5">
            {TEMPLATE_METADATA[safeTemplate].label}
          </span>
          <span className="border border-[#F4F3EE] px-2 py-0.5">
            AA {branding.contrastOnPaper.toFixed(1)}:1
          </span>
          {expiresAtLabel && (
            <span className="border border-[#F4F3EE] px-2 py-0.5">
              NOINDEX · EXPIRES {expiresAtLabel}
            </span>
          )}
        </div>
      </div>

      {/* Archival Margin Corners & Ordered Sections */}
      <div className="p-5 sm:p-8 space-y-8">
        {orderedSections.map((sectionId, idx) => {
          const secNum = String(idx + 1).padStart(2, "0");

          if (sectionId === "cover") {
            return (
              <section
                key="cover"
                aria-label="Report cover and measured Site Core"
                className="border-b pb-8 space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-xs text-[var(--ink-muted)]">
                  <span>
                    DOSSIER //{" "}
                    {isSample ? "SAMPLE FIXTURE" : run.id.slice(0, 8).toUpperCase()}
                  </span>
                  <span>
                    ISSUED{" "}
                    {(audit?.completed_at ?? new Date().toISOString())
                      .slice(0, 16)
                      .replace("T", " ")}
                    Z
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
                  <div className="lg:col-span-7 space-y-3">
                    <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                      {branding.coverHeadline}
                    </h2>
                    <p className="font-mono-ledger text-sm break-all text-[var(--ink-muted)]">
                      {run.targetUrl}
                    </p>
                    <div className="pt-2 flex flex-wrap items-baseline gap-6">
                      <div>
                        <span className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                          Overall Site Core
                        </span>
                        <span className="ledger-numeral text-5xl font-semibold">
                          {run.overallScore ?? "--"}
                        </span>
                        <span className="font-mono-ledger text-sm text-[var(--ink-muted)]">
                          /100
                        </span>
                      </div>
                      <div className="font-mono-ledger text-xs text-[var(--ink-muted)] space-y-1">
                        <p>
                          PAGES CRAWLED: {audit?.pages_crawled ?? run.pages.length} /{" "}
                          {audit?.max_pages ?? run.pages.length}
                        </p>
                        <p>OPEN FINDINGS: {openFindings.length}</p>
                        {branding.customDomain && branding.domainVerifiedAt && (
                          <p>PORTAL HOST: {branding.customDomain}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-5">
                    <SiteCore3DCover
                      categories={run.categories}
                      overallScore={run.overallScore}
                      accentHex={branding.accentHex}
                    />
                  </div>
                </div>
              </section>
            );
          }

          if (sectionId === "executive_summary") {
            return (
              <section
                key="executive_summary"
                aria-label="Executive briefing"
                className="border-b pb-6 space-y-3"
              >
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                  {`${secNum} // EXECUTIVE BRIEFING`}
                </p>
                {executiveSummary ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="border bg-[var(--paper-elevated)] p-4 space-y-2">
                      <p className="font-mono-ledger text-[11px] uppercase font-semibold">
                        Confirmed Strengths
                      </p>
                      <ul className="space-y-1.5 text-xs">
                        {executiveSummary.strengths.map((s, sIdx) => (
                          <li key={sIdx}>
                            • {s.point}{" "}
                            <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                              [{s.evidenceRef}]
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="border bg-[var(--paper-elevated)] p-4 space-y-2">
                      <p className="font-mono-ledger text-[11px] uppercase font-semibold">
                        Priority Risks
                      </p>
                      <ul className="space-y-1.5 text-xs">
                        {executiveSummary.topRisks.map((r, rIdx) => (
                          <li key={rIdx}>
                            • {r.risk}{" "}
                            <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                              [{r.evidenceRef}]
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-[var(--ink-muted)]">
                    Inspected {audit?.pages_crawled ?? run.pages.length} URL(s) on{" "}
                    <code>{run.targetUrl}</code> across deterministic Technical SEO,
                    Performance, Accessibility, Links, Images, Content, and Passive
                    Security Hygiene rules. Recorded {openFindings.length} open issue(s)
                    ({criticalAndHigh.length} critical/high).
                  </p>
                )}
              </section>
            );
          }

          if (sectionId === "scorecard") {
            return (
              <section
                key="scorecard"
                aria-label="Six-layer weighted scorecard grid"
                className="border-b pb-6 space-y-3"
              >
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                  {`${secNum} // WEIGHTED SCORECARD GRID (25·25·20·10·10·10)`}
                </p>
                {/* Industrial-Brutalist 90-deg 1px Ruled Data Grid */}
                <div className="overflow-x-auto border border-[var(--ink)]">
                  <table className="w-full border-collapse text-left font-mono-ledger text-xs">
                    <thead>
                      <tr className="border-b border-[var(--ink)] bg-[var(--paper-elevated)] text-[11px] uppercase">
                        <th className="py-2 px-3 border-r">LAYER</th>
                        <th className="py-2 px-3 border-r text-right">WEIGHT</th>
                        <th className="py-2 px-3 border-r">STATE</th>
                        <th className="py-2 px-3 border-r text-right">SCORE</th>
                        <th className="py-2 px-3 border-r text-right">CRIT</th>
                        <th className="py-2 px-3 text-right">HIGH</th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.categories.map((cat) => (
                        <tr key={cat.category} className="border-b last:border-b-0">
                          <td className="py-2 px-3 border-r font-sans font-medium text-sm">
                            {cat.label}
                          </td>
                          <td className="py-2 px-3 border-r text-right tabular-nums">
                            {cat.weight}%
                          </td>
                          <td className="py-2 px-3 border-r uppercase text-[11px]">
                            {cat.status === "measured" ? "MEASURED" : "NOT MEASURED"}
                          </td>
                          <td className="py-2 px-3 border-r text-right font-semibold tabular-nums">
                            {cat.status === "measured" && cat.score !== null ? (
                              cat.score
                            ) : (
                              <NotMeasuredBadge />
                            )}
                          </td>
                          <td className="py-2 px-3 border-r text-right tabular-nums">
                            {cat.findingCounts.critical}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">
                            {cat.findingCounts.high}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          }

          if (sectionId === "cwv_scales") {
            return (
              <section
                key="cwv_scales"
                aria-label="Core Web Vitals lab telemetry"
                className="border-b pb-6 space-y-3"
              >
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                  {`${secNum} // CORE WEB VITALS TELEMETRY (LAB EMULATION)`}
                </p>
                {performanceMetrics.length === 0 ? (
                  <p className="text-xs font-mono-ledger text-[var(--ink-muted)] border p-3 bg-[var(--paper-elevated)]">
                    NOT MEASURED — Run PageSpeed Insights telemetry on this audit to
                    populate LCP, CLS, TBT, FCP, and TTFB scales.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-[var(--ink)]">
                    <table className="w-full border-collapse text-left font-mono-ledger text-xs">
                      <thead>
                        <tr className="border-b border-[var(--ink)] bg-[var(--paper-elevated)] text-[11px] uppercase">
                          <th className="py-2 px-3 border-r">STRATEGY</th>
                          <th className="py-2 px-3 border-r text-right">LH</th>
                          <th className="py-2 px-3 border-r text-right">LCP</th>
                          <th className="py-2 px-3 border-r text-right">CLS</th>
                          <th className="py-2 px-3 border-r text-right">TBT</th>
                          <th className="py-2 px-3">SOURCE</th>
                        </tr>
                      </thead>
                      <tbody>
                        {performanceMetrics.slice(0, 4).map((pm) => (
                          <tr key={pm.id} className="border-b last:border-b-0">
                            <td className="py-2 px-3 border-r uppercase">
                              {pm.strategy}
                            </td>
                            <td className="py-2 px-3 border-r text-right tabular-nums">
                              {pm.performance_score ?? "--"}
                            </td>
                            <td className="py-2 px-3 border-r text-right tabular-nums">
                              {pm.lab_lcp_ms ? `${Math.round(pm.lab_lcp_ms)}ms` : "--"}
                            </td>
                            <td className="py-2 px-3 border-r text-right tabular-nums">
                              {pm.lab_cls !== null ? pm.lab_cls.toFixed(3) : "--"}
                            </td>
                            <td className="py-2 px-3 border-r text-right tabular-nums">
                              {pm.lab_tbt_ms !== null
                                ? `${Math.round(pm.lab_tbt_ms)}ms`
                                : "--"}
                            </td>
                            <td className="py-2 px-3 text-[11px]">
                              {pm.field_available ? "LAB + CRUX FIELD" : "LAB ONLY"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          }

          if (sectionId === "progress_delta") {
            return (
              <section
                key="progress_delta"
                aria-label="Progress comparison delta"
                className="border-b pb-6 space-y-3"
              >
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                  {`${secNum} // RETAINER PROGRESS VS PRIOR BASELINE`}
                </p>
                {comparisonSummary ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 border border-[var(--ink)] font-mono-ledger">
                    <div className="p-3 border-b sm:border-b-0 sm:border-r">
                      <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                        Baseline Score
                      </span>
                      <span className="text-xl font-semibold tabular-nums">
                        {comparisonSummary.baselineScore ?? "--"}/100
                      </span>
                    </div>
                    <div className="p-3 border-b sm:border-b-0 sm:border-r">
                      <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                        Score Movement
                      </span>
                      <span className="text-xl font-semibold tabular-nums">
                        {comparisonSummary.overallDelta !== null
                          ? `${comparisonSummary.overallDelta > 0 ? "+" : ""}${comparisonSummary.overallDelta}`
                          : "--"}
                      </span>
                    </div>
                    <div className="p-3">
                      <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                        Resolved / New Issues
                      </span>
                      <span className="text-xl font-semibold tabular-nums">
                        -{comparisonSummary.resolvedCount} / +
                        {comparisonSummary.introducedCount}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs font-mono-ledger text-[var(--ink-muted)] border p-3 bg-[var(--paper-elevated)]">
                    No prior completed baseline audit exists for this site yet; this run
                    establishes the baseline checkpoint.
                  </p>
                )}
              </section>
            );
          }

          if (sectionId === "critical_findings" || sectionId === "all_findings") {
            const list =
              sectionId === "critical_findings"
                ? criticalAndHigh.slice(0, 12)
                : openFindings.slice(0, 40);
            const heading =
              sectionId === "critical_findings"
                ? `PRIORITY CRITICAL & HIGH FINDINGS (${criticalAndHigh.length})`
                : `DEVELOPER COORDINATE REGISTER (${openFindings.length})`;
            const showDevDetails =
              safeTemplate === "developer" || sectionId === "all_findings";

            return (
              <section
                key={sectionId}
                aria-label={heading}
                className="border-b pb-6 space-y-3"
              >
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                  {`${secNum} // ${heading}`}
                </p>
                {list.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)] border p-4">
                    No matching open defects recorded in this section.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-[var(--ink)]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--ink)] bg-[var(--paper-elevated)] font-mono-ledger text-[11px] uppercase">
                          <th className="py-2 px-3 border-r">SEVERITY</th>
                          <th className="py-2 px-3 border-r">RULE ID</th>
                          <th className="py-2 px-3 border-r">FINDING &amp; FIX</th>
                          <th className="py-2 px-3">LOCATION</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((f, fIdx) => {
                          const meta = getRuleMeta(f.ruleId);
                          return (
                            <tr
                              key={`${sectionId}-${f.id ?? f.ruleId}-${fIdx}`}
                              className="border-b last:border-b-0 align-top"
                            >
                              <td className="py-2.5 px-3 border-r whitespace-nowrap">
                                <SeverityMark severity={f.severity} />
                              </td>
                              <td className="py-2.5 px-3 border-r font-mono-ledger font-semibold whitespace-nowrap">
                                {f.ruleId}
                              </td>
                              <td className="py-2.5 px-3 border-r space-y-1 min-w-[220px]">
                                <p className="font-medium">{meta?.title ?? f.ruleId}</p>
                                <p className="text-[var(--ink-muted)]">{f.evidence}</p>
                                {showDevDetails && f.selector && (
                                  <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                                    SEL: {f.selector}
                                  </p>
                                )}
                                <p className="text-[11px]">
                                  <strong>Fix:</strong> {f.howToFix}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 font-mono-ledger text-[11px] text-[var(--ink-muted)] break-all max-w-[200px]">
                                {f.pageUrl}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          }

          // Locked section: method_limitations (ALWAYS rendered cleanly)
          return (
            <section
              key="method_limitations"
              aria-label="Method and limitations disclosure"
              className="border-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-5 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <p className="font-mono-ledger text-xs uppercase tracking-widest font-semibold">
                  {`${secNum} // SCOPE, METHOD & MEASUREMENT LIMITATIONS (LOCKED)`}
                </p>
                <span className="font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5 bg-[var(--paper)]">
                  NON-REMOVABLE
                </span>
              </div>
              <ul className="space-y-1.5 text-xs text-[var(--ink-muted)] leading-relaxed">
                <li>
                  <strong>1. Deterministic Weights:</strong> Technical SEO 25% ·
                  Performance 25% · Accessibility 20% · Broken Links 10% · Images 10% ·
                  Content 10%. Unmeasured categories never count as 100%; remaining
                  weights re-normalize proportionally.
                </li>
                <li>
                  <strong>2. Automated Boundary:</strong> Automated WCAG 2.2 AA &amp;
                  DOM checks do not replace manual assistive technology testing,
                  authenticated checkout QA, or real-user CrUX field telemetry unless
                  measured.
                </li>
                <li>
                  <strong>3. Security Hygiene:</strong> Passive HTTP response header
                  inspection is informational only (zero score penalty, zero invasive
                  probing).
                </li>
                {branding.customMethodNote && (
                  <li>
                    <strong>4. Agency Method Note:</strong> {branding.customMethodNote}
                  </li>
                )}
              </ul>
            </section>
          );
        })}

        <footer className="border-t pt-4 flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>{branding.footerText}</span>
          <span>READ-ONLY ARCHIVAL DOSSIER · UNMEASURED RULES NEVER PASS</span>
        </footer>
      </div>
    </article>
  );
}
