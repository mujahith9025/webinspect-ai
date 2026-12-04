import type { InspectionCategory } from "@/types/inspection";

export const SCORING_VERSION = "ledger-v1.0.0" as const;
export const LIGHTHOUSE_ENGINE_VERSION = "psi-v5-pending" as const;

export interface AnalyzerDefinition {
  id: string;
  category: InspectionCategory;
  deterministic: true;
  description: string;
}

export const REGISTERED_ANALYZERS: readonly AnalyzerDefinition[] = [
  {
    id: "seo-meta-canonical",
    category: "seo",
    deterministic: true,
    description: "Title, meta description, canonical origin, robots directives.",
  },
  {
    id: "perf-psi-vitals",
    category: "performance",
    deterministic: true,
    description: "PageSpeed Insights CWV & payload budgets.",
  },
  {
    id: "a11y-axe-wcag22aa",
    category: "accessibility",
    deterministic: true,
    description: "WCAG 2.2 AA ruleset via axe-core and DOM landmarks.",
  },
  {
    id: "links-http-integrity",
    category: "links",
    deterministic: true,
    description: "Internal and outbound HTTP link verification.",
  },
  {
    id: "images-alt-intrinsic",
    category: "images",
    deterministic: true,
    description: "Alt text coverage, explicit dimensions, broken media.",
  },
  {
    id: "content-structure-hierarchy",
    category: "content",
    deterministic: true,
    description: "Heading sequence, language tag, semantic density.",
  },
] as const;
