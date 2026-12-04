import type {
  ExtractedPageData,
  GuardOptions,
  RedirectHop,
} from "@/features/crawler/types";
import type {
  ExtendedFindingSeverity,
  FindingCategory,
  FindingConfidence,
  FindingEffort,
  HighlightRect,
} from "@/types/inspection";

export type RuleCategory =
  "seo" | "links" | "images" | "content" | "accessibility" | "security";

export type RuleSeverity = ExtendedFindingSeverity;

export interface RuleFixtureSpec {
  passingHtmlOrHeader: string;
  failingHtmlOrHeader: string;
  targetNote: string;
}

export interface RuleMetadata {
  ruleId: string;
  version: string;
  category: RuleCategory;
  defaultSeverity: RuleSeverity;
  effort: FindingEffort;
  isScored: boolean;
  automated: boolean;
  title: string;
  description: string;
  whyItMatters: string;
  howToFix: string;
  manualReviewNotes: string[];
  fixtures: RuleFixtureSpec;
}

export interface TelemetryRectIssue {
  selector: string;
  html: string;
  rect: HighlightRect | null;
}

export interface AxeNodeViolation {
  target: string[];
  html: string;
  failureSummary?: string;
  rect: HighlightRect | null;
}

export interface AxeViolationRecord {
  id: string;
  impact: string | null;
  description: string;
  help: string;
  helpUrl: string;
  nodes: AxeNodeViolation[];
}

export interface ContrastIssueRecord extends TelemetryRectIssue {
  ratio: number;
  required: number;
  foreground: string;
  background: string;
}

export interface DuplicateIdRecord {
  idValue: string;
  count: number;
  firstSelector: string;
  html: string;
  rect: HighlightRect | null;
}

export interface FocusIssueRecord extends TelemetryRectIssue {
  reason: string;
}

export interface TapTargetIssueRecord extends TelemetryRectIssue {
  width: number;
  height: number;
}

export interface RenderedImageMetric {
  src: string;
  selector: string;
  naturalWidth: number;
  naturalHeight: number;
  displayWidth: number;
  displayHeight: number;
  aboveFold: boolean;
  rect: HighlightRect | null;
}

export interface RenderedPageTelemetry {
  viewportWidth: number;
  viewportHeight: number;
  axeViolations: AxeViolationRecord[];
  contrastIssues: ContrastIssueRecord[];
  orphanedLabels: TelemetryRectIssue[];
  unnamedControls: TelemetryRectIssue[];
  duplicateIds: DuplicateIdRecord[];
  focusIssues: FocusIssueRecord[];
  tapTargets: TapTargetIssueRecord[];
  renderedImages: RenderedImageMetric[];
  landmarks: {
    hasMain: boolean;
    mainCount: number;
    hasNav: boolean;
    unlabeledNavCount: number;
  };
  screenshotPngBase64?: string;
}

export interface AnalyzedPageInput {
  auditId: string;
  pageId: string;
  url: string;
  finalUrl: string;
  httpStatus: number;
  headers: Record<string, string>;
  redirectChain: RedirectHop[];
  html: string;
  byteSize: number;
  renderMode: "static" | "browser";
  screenshotPath: string | null;
  renderedMetrics?: RenderedPageTelemetry | null;
  extracted: ExtractedPageData;
}

export type LinkProbeOutcome =
  "ok" | "broken" | "redirect" | "unverified" | "not_measured";

export interface LinkProbeResult {
  targetUrl: string;
  methodUsed: "HEAD" | "GET" | "STATIC";
  outcome: LinkProbeOutcome;
  statusCode: number | null;
  redirectChain: RedirectHop[];
  hasRedirectLoop?: boolean;
  missingAnchor?: string | null;
  botBlocked?: boolean;
  errorReason?: string | null;
  sourcePages: string[];
}

export interface ImageProbeResult {
  src: string;
  statusCode: number | null;
  contentType: string | null;
  byteSize: number | null;
  broken: boolean;
  errorReason?: string | null;
}

export interface SitemapAuditEntry {
  url: string;
  status: number | null;
  redirected: boolean;
  finalUrl?: string;
  error?: string | null;
}

export interface RobotsSiteStatus {
  fetched: boolean;
  statusCode: number | null;
  allowSeed: boolean;
  sitemaps: string[];
  body?: string;
  blockReason?: string | null;
}

export interface AnalyzerSiteContext {
  auditId: string;
  origin: string;
  pages: AnalyzedPageInput[];
  robotsTxt?: RobotsSiteStatus;
  sitemapStatus?: {
    present: boolean;
    parseError?: string | null;
    entries: SitemapAuditEntry[];
  };
  linkProbes?: Map<string, LinkProbeResult>;
  imageProbes?: Map<string, ImageProbeResult>;
  guardOptions?: GuardOptions;
}

export interface AnalyzerFindingDraft {
  ruleId: string;
  category: FindingCategory;
  severity: RuleSeverity;
  confidence: FindingConfidence;
  effort: FindingEffort;
  isScored: boolean;
  measurementStatus: "measured" | "not_measured";
  pageUrl: string;
  pageId: string | null;
  selector: string;
  snippet: string;
  highlightToken?: string | null;
  screenshotPath?: string | null;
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

export interface RegisteredRule<TInput = AnalyzerSiteContext> {
  meta: RuleMetadata;
  evaluate: (input: TInput) => AnalyzerFindingDraft[] | Promise<AnalyzerFindingDraft[]>;
}
