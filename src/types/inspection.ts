export type InspectionCategory =
  "seo" | "performance" | "accessibility" | "links" | "images" | "content";

export type FindingCategory = InspectionCategory | "security";

export type FindingSeverity = "critical" | "high" | "medium" | "low";

export type ExtendedFindingSeverity = FindingSeverity | "info";

export interface HighlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

export type FindingConfidence = "high" | "medium" | "low";

export type FindingEffort = "quick" | "moderate" | "substantial";

export type CheckMeasurementStatus = "measured" | "not_measured";

export type PageCrawlStatus =
  "queued" | "crawling" | "passed" | "warnings" | "critical" | "not_measured" | "error";

export type InspectionRunStatus =
  "idle" | "validating" | "crawling" | "analyzing" | "completed" | "failed";

export interface CategoryWeightSpec {
  category: InspectionCategory;
  code: string;
  label: string;
  shortLabel: string;
  weight: number;
  description: string;
}

export const SITE_CORE_LAYERS: readonly CategoryWeightSpec[] = [
  {
    category: "seo",
    code: "01",
    label: "SEO & Indexability",
    shortLabel: "SEO",
    weight: 25,
    description:
      "Titles, meta descriptions, canonicals, headings, structured markup, robots.",
  },
  {
    category: "performance",
    code: "02",
    label: "Performance & Vitals",
    shortLabel: "PERF",
    weight: 25,
    description:
      "PageSpeed Insights telemetry, asset payload, blocking scripts, caching.",
  },
  {
    category: "accessibility",
    code: "03",
    label: "Accessibility (WCAG 2.2 AA)",
    shortLabel: "A11Y",
    weight: 20,
    description:
      "axe-core violations, landmarks, labels, contrast, keyboard focus order.",
  },
  {
    category: "links",
    code: "04",
    label: "Link Integrity",
    shortLabel: "LINKS",
    weight: 10,
    description: "Internal and outbound HTTP status, redirect chains, anchor clarity.",
  },
  {
    category: "images",
    code: "05",
    label: "Media & Alt Coverage",
    shortLabel: "IMG",
    weight: 10,
    description:
      "Alt attributes, intrinsic dimensions, broken assets, format efficiency.",
  },
  {
    category: "content",
    code: "06",
    label: "Content & Structure",
    shortLabel: "CONT",
    weight: 10,
    description: "Heading hierarchy, semantic density, duplicate copy, language tags.",
  },
] as const;

export type FindingResolutionStatus =
  "open" | "fixed" | "ignored" | "awaiting_verification";

export type FindingVerifyOutcome =
  "passed" | "still_failing" | "not_measured" | "error";

export interface FindingCommentRecord {
  id: string;
  findingId: string;
  auditId: string;
  authorLabel: string;
  body: string;
  createdAt: string;
}

export interface Finding {
  id?: string;
  ruleId: string;
  category: FindingCategory;
  severity: ExtendedFindingSeverity;
  confidence: FindingConfidence;
  effort: FindingEffort;
  status?: FindingResolutionStatus;
  statusReason?: string | null;
  statusUpdatedAt?: string | null;
  verifiedAt?: string | null;
  verifyOutcome?: FindingVerifyOutcome | null;
  verifyDetail?: string | null;
  commentCount?: number;
  githubIssueNumber?: number | null;
  githubIssueUrl?: string | null;
  githubSyncStatus?: string | null;
  isScored?: boolean;
  pageUrl: string;
  selector: string;
  snippet: string;
  highlightToken?: string | null;
  screenshotPath?: string | null;
  screenshotUrl?: string | null;
  highlightRect?: HighlightRect | null;
  sourcePages?: string[];
  automatedCheck?: boolean;
  manualReviewRequired?: string[];
  evidence: string;
  whyItMatters: string;
  howToFix: string;
  codePatch?: {
    language: "html" | "tsx" | "css" | "http" | "json";
    before: string;
    after: string;
  };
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
  isSample?: boolean;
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
  version?: string;
  phase: "phase-0-foundation" | "phase-1-design-system" | "phase-2-foundation-data";
  runtime: "nodejs";
  checkedAt: string;
  readiness: ServiceReadinessItem[];
}
