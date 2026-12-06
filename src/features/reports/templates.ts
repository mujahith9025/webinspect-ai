export const REPORT_TEMPLATES = ["executive", "developer", "progress"] as const;

export type ReportTemplateId = (typeof REPORT_TEMPLATES)[number];

export const REPORT_SECTIONS = [
  "cover",
  "executive_summary",
  "scorecard",
  "cwv_scales",
  "critical_findings",
  "all_findings",
  "progress_delta",
  "method_limitations",
] as const;

export type ReportSectionId = (typeof REPORT_SECTIONS)[number];

/** Method and limitations remain permanently visible in every template (Phase 17 Feature #8). */
export const LOCKED_REPORT_SECTION: ReportSectionId = "method_limitations";

export const DEFAULT_TEMPLATE_SECTIONS: Record<ReportTemplateId, ReportSectionId[]> = {
  executive: [
    "cover",
    "executive_summary",
    "scorecard",
    "critical_findings",
    "method_limitations",
  ],
  developer: [
    "cover",
    "scorecard",
    "cwv_scales",
    "critical_findings",
    "all_findings",
    "method_limitations",
  ],
  progress: [
    "cover",
    "progress_delta",
    "scorecard",
    "critical_findings",
    "method_limitations",
  ],
};

export interface ReportSectionDefinition {
  id: ReportSectionId;
  label: string;
  description: string;
  locked: boolean;
}

export const REPORT_SECTION_DEFINITIONS: Record<
  ReportSectionId,
  ReportSectionDefinition
> = {
  cover: {
    id: "cover",
    label: "Branded Cover & Site Core",
    description:
      "Agency mark, client domain dossier plate, headline, composite score, and optional quiet 3D Site Core specimen.",
    locked: false,
  },
  executive_summary: {
    id: "executive_summary",
    label: "Executive Briefing",
    description:
      "Grounded summary of top priorities, release risk posture, and evidence-cited impact notes.",
    locked: false,
  },
  scorecard: {
    id: "scorecard",
    label: "6-Layer Scorecard Grid",
    description:
      "Monospace weighted matrix across SEO (25%), Performance (25%), Accessibility (20%), Links (10%), Images (10%), and Content (10%).",
    locked: false,
  },
  cwv_scales: {
    id: "cwv_scales",
    label: "Core Web Vitals Telemetry",
    description:
      "LCP, INP/TBT, CLS, TTFB, and FCP ruled telemetry readouts with unmeasured honesty labels.",
    locked: false,
  },
  critical_findings: {
    id: "critical_findings",
    label: "Priority & Critical Findings",
    description:
      "Critical and high severity blockers ordered by weighted remediation impact and affected page reach.",
    locked: false,
  },
  all_findings: {
    id: "all_findings",
    label: "Developer Coordinate Register",
    description:
      "Complete findings table with DOM CSS selectors, rule IDs, verification status, and escaped evidence snippets.",
    locked: false,
  },
  progress_delta: {
    id: "progress_delta",
    label: "Baseline vs Current Progress",
    description:
      "Score movement, resolved issues, and newly detected regressions relative to the prior completed audit.",
    locked: false,
  },
  method_limitations: {
    id: "method_limitations",
    label: "Method & Limitations",
    description:
      "Mandatory inspection scope, deterministic scoring weights, synthetic vs field caveats, and unmeasured transparency.",
    locked: true,
  },
};

export const TEMPLATE_METADATA: Record<
  ReportTemplateId,
  { label: string; audience: string; summary: string }
> = {
  executive: {
    label: "Executive Dossier",
    audience: "Leadership & Client Stakeholders",
    summary:
      "Concise scorecard, grounded briefing, top critical risks, and mandatory method & limitations disclosure.",
  },
  developer: {
    label: "Developer Specification",
    audience: "Engineering & QA Teams",
    summary:
      "Full DOM selectors, Core Web Vitals telemetry, coordinate matrix, verification statuses, and remediation evidence.",
  },
  progress: {
    label: "Progress Comparison",
    audience: "Retainer Reviews & Sprint Sign-off",
    summary:
      "Score deltas, newly fixed rules, remaining critical work, and transparent baseline comparison scope.",
  },
};

export function normalizeReportTemplate(raw: unknown): ReportTemplateId {
  return REPORT_TEMPLATES.includes(raw as ReportTemplateId)
    ? (raw as ReportTemplateId)
    : "executive";
}

/**
 * Validates and deduplicates custom section order while guaranteeing that
 * `method_limitations` stays present and visible in every report template.
 */
export function normalizeReportSections(
  sections: unknown,
  template: ReportTemplateId = "executive"
): ReportSectionId[] {
  const validSet = new Set<string>(REPORT_SECTIONS);
  const incoming = Array.isArray(sections)
    ? sections.filter(
        (item): item is ReportSectionId =>
          typeof item === "string" && validSet.has(item)
      )
    : [];

  const source = incoming.length > 0 ? incoming : DEFAULT_TEMPLATE_SECTIONS[template];
  const deduped = Array.from(new Set<ReportSectionId>(source));

  if (!deduped.includes(LOCKED_REPORT_SECTION)) {
    deduped.push(LOCKED_REPORT_SECTION);
  }

  return deduped;
}
