export type InspectionCategory =
  | "seo"
  | "performance"
  | "accessibility"
  | "links"
  | "images"
  | "content";

export type FindingSeverity = "critical" | "high" | "medium" | "low";

export type FindingConfidence = "high" | "medium" | "low";

export type FindingEffort = "quick" | "moderate" | "substantial";

export type CheckMeasurementStatus = "measured" | "not_measured";

export type PageCrawlStatus =
  | "queued"
  | "crawling"
  | "passed"
  | "warnings"
  | "critical"
  | "not_measured"
  | "error";

export type InspectionRunStatus =
  | "idle"
  | "validating"
  | "crawling"
  | "analyzing"
  | "completed"
  | "failed";

export interface CategoryWeightSpec {
  category: InspectionCategory;
  code: string;
  label: string;
  weight: number;
  description: string;
}

export const SITE_CORE_LAYERS: readonly CategoryWeightSpec[] = [
  {
    category: "seo",
    code: "01",
    label: "SEO & Indexability",
    weight: 20,
    description: "Titles, meta descriptions, canonicals, headings, structured markup, robots.",
  },
  {
    category: "performance",
    code: "02",
    label: "Performance & Vitals",
    weight: 20,
    description: "PageSpeed Insights telemetry, asset payload, blocking scripts, caching.",
  },
  {
    category: "accessibility",
    code: "03",
    label: "Accessibility (WCAG 2.2 AA)",
    weight: 20,
    description: "axe-core violations, landmarks, labels, contrast, keyboard focus order.",
  },
  {
    category: "links",
    code: "04",
    label: "Link Integrity",
    weight: 15,
    description: "Internal and outbound HTTP status, redirect chains, anchor clarity.",
  },
  {
    category: "images",
    code: "05",
    label: "Media & Alt Coverage",
    weight: 10,
    description: "Alt attributes, intrinsic dimensions, broken assets, format efficiency.",
  },
  {
    category: "content",
    code: "06",
    label: "Content & Structure",
    weight: 15,
    description: "Heading hierarchy, semantic density, duplicate copy, language tags.",
  },
] as const;

export interface Finding {
  ruleId: string;
  category: InspectionCategory;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  effort: FindingEffort;
  pageUrl: string;
  selector: string;
  snippet: string;
  evidence: string;
  whyItMatters: string;
  howToFix: string;
}

export interface CategoryScore {
  category: InspectionCategory;
  label: string;
  weight: number;
  status: CheckMeasurementStatus;
  score: number | null;
  notMeasuredReason?: string;
  findingCounts: Record<FindingSeverity, number>;
}

export interface CrawledPageSummary {
  url: string;
  path: string;
  httpStatus: number | null;
  status: PageCrawlStatus;
  findingCount: number;
  criticalCount: number;
  measuredAt: string | null;
}

export interface InspectionRunSummary {
  id: string;
  targetUrl: string;
  status: InspectionRunStatus;
  overallStatus: CheckMeasurementStatus;
  overallScore: number | null;
  categories: CategoryScore[];
  pages: CrawledPageSummary[];
  findings: Finding[];
  startedAt: string | null;
  completedAt: string | null;
}

export type ServiceReadinessState = "configured" | "not_measured";

export interface ServiceReadinessItem {
  id: string;
  label: string;
  state: ServiceReadinessState;
  detail: string;
}

export interface SystemHealthSnapshot {
  service: "webinspect-ai";
  phase: "phase-0-foundation";
  runtime: "nodejs";
  checkedAt: string;
  readiness: ServiceReadinessItem[];
}
