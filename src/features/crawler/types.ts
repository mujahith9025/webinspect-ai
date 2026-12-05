import type { RenderedPageTelemetry } from "@/analyzers/types";
import type { AuditStatus } from "@/workers/contracts";

export type { AuditStatus };

export const CRAWLER_USER_AGENT =
  "WebInspectAI-Bot/1.0 (+https://webinspect.ai/bot)" as const;

export const DEFAULT_CRAWLER_LIMITS: CrawlerLimits = {
  maxPages: 50,
  maxDepth: 5,
  respectRobots: true,
  perHostDelayMs: 200,
  requestTimeoutMs: 12_000,
  maxResponseBytes: 2 * 1024 * 1024, // 2 MiB HTML/text limit
} as const;

export interface CrawlerLimits {
  maxPages: number;
  maxDepth: number;
  respectRobots: boolean;
  perHostDelayMs: number;
  requestTimeoutMs: number;
  maxResponseBytes: number;
}

// ============================================================================
// URL & SSRF GUARD CONTRACTS
// ============================================================================

export type GuardBlockReason =
  | "URL_REQUIRED"
  | "INVALID_URL_SYNTAX"
  | "UNSUPPORTED_SCHEME"
  | "DISALLOWED_PORT"
  | "CREDENTIALS_NOT_ALLOWED"
  | "DNS_RESOLUTION_FAILED"
  | "TARGET_BLOCKED_SSRF"
  | "TOO_MANY_REDIRECTS";

export interface GuardLookupAddress {
  address: string;
  family: 4 | 6;
}

export type DnsLookupFn = (hostname: string) => Promise<GuardLookupAddress[]>;

export interface GuardOptions {
  /** Custom DNS resolver for deterministic testing and pinning. */
  lookup?: DnsLookupFn;
  /**
   * Explicit opt-in ONLY for automated test harnesses hitting local fixture servers.
   * Guard MUST reject this flag whenever NODE_ENV === "production".
   */
  allowLoopbackForTestOnly?: boolean;
  /**
   * Explicit ephemeral test-server ports ONLY honored when allowLoopbackForTestOnly
   * is true and NODE_ENV !== "production". Default allows only ports 80 and 443.
   */
  allowedTestPorts?: number[];
}

export interface GuardedTarget {
  normalizedUrl: string;
  hostname: string;
  port: number;
  protocol: "http:" | "https:";
  resolvedIp: string;
  family: 4 | 6;
  hostHeader: string;
}

export type GuardCheckResult =
  | {
      ok: true;
      target: GuardedTarget;
    }
  | {
      ok: false;
      code: GuardBlockReason;
      reason: string;
      blockedIp?: string;
      normalizedUrl?: string;
    };

export interface RedirectHop {
  fromUrl: string;
  toUrl: string;
  status: number;
  resolvedIp: string;
}

export interface PinnedFetchOptions {
  url: string;
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  guardOptions?: GuardOptions;
}

export type PinnedFetchResult =
  | {
      ok: true;
      finalUrl: string;
      status: number;
      headers: Record<string, string>;
      body: string;
      byteLength: number;
      redirectChain: RedirectHop[];
      resolvedIp: string;
      truncated: boolean;
    }
  | {
      ok: false;
      code: GuardBlockReason | "TIMEOUT" | "RESPONSE_TOO_LARGE" | "NETWORK_ERROR";
      reason: string;
      status?: number;
      redirectChain: RedirectHop[];
    };

// ============================================================================
// DISCOVERY & POLITENESS CONTRACTS
// ============================================================================

export type DiscoverySource = "seed" | "sitemap" | "link";

export interface FrontierEntry {
  url: string;
  canonicalUrl: string;
  depth: number;
  discoveredFrom: string | null;
  source: DiscoverySource;
}

export interface RobotsEvaluation {
  fetched: boolean;
  statusCode: number | null;
  allowSeed: boolean;
  crawlDelayMs: number | null;
  sitemaps: string[];
  rawText?: string | null;
  isAllowed: (url: string) => boolean;
  blockReason?: string;
}

export type CanonicalRejectionReason =
  | "invalid_url"
  | "cross_origin"
  | "non_http_asset"
  | "loop_calendar"
  | "loop_filter_trap"
  | "depth_exceeded"
  | "robots_disallowed";

export type UrlFilterResult =
  | {
      accepted: true;
      canonicalUrl: string;
      path: string;
      strippedTrackingParams: string[];
    }
  | {
      accepted: false;
      reason: CanonicalRejectionReason;
      detail: string;
    };

export interface FrontierCheckpoint {
  seedUrl: string;
  origin: string;
  queue: FrontierEntry[];
  visited: string[];
  robotsBlocked: string[];
  skippedCounts: Record<CanonicalRejectionReason, number>;
  sitemapsProcessed: string[];
  sitemapUrls?: string[];
  totalDiscovered: number;
}

// ============================================================================
// EXTRACTION & RENDERING CONTRACTS
// ============================================================================

export interface ExtractionHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
}

export interface ExtractionLink {
  sourceUrl: string;
  targetUrl: string;
  anchorText: string;
  isExternal: boolean;
  rel: string[];
  nofollow: boolean;
}

export interface ExtractionImage {
  src: string;
  altText: string | null;
  hasAlt: boolean;
  width: number | null;
  height: number | null;
  loading: string | null;
}

export interface ExtractedPageData {
  url: string;
  finalUrl: string;
  path: string;
  httpStatus: number;
  redirectChain: RedirectHop[];
  headers: Record<string, string>;
  renderMode: "static" | "browser";
  jsFallbackReason: string | null;
  title: string | null;
  metaDescription: string | null;
  metaTags: Record<string, string>;
  canonicalUrl: string | null;
  robotsMeta: string | null;
  xRobotsTag: string | null;
  headings: ExtractionHeading[];
  links: ExtractionLink[];
  images: ExtractionImage[];
  structuredData: unknown[];
  visibleText: string;
  wordCount: number;
  language: string | null;
  viewport: string | null;
  loadMs: number;
  byteSize: number;
}

export interface JsDependencyAssessment {
  needsBrowserRender: boolean;
  reason: string | null;
}

export interface BrowserRenderOptions {
  url: string;
  timeoutMs?: number;
  guardOptions?: GuardOptions;
  /** Prefer @vercel/sandbox execution in production when configured, falling back to local sandboxed Playwright. */
  useVercelSandbox?: boolean;
  /** When true, inject axe-core + collect bounding rects, tap targets, focus checks, rendered image dimensions, and viewport screenshot. */
  collectTelemetry?: boolean;
}

export type BrowserRenderResult =
  | {
      ok: true;
      finalUrl: string;
      status: number;
      headers: Record<string, string>;
      html: string;
      redirectChain: RedirectHop[];
      blockedSubrequests: number;
      renderMode: "browser";
      loadMs: number;
      telemetry?: RenderedPageTelemetry | null;
    }
  | {
      ok: false;
      code: GuardBlockReason | "SANDBOX_UNAVAILABLE" | "TIMEOUT" | "NETWORK_ERROR";
      reason: string;
      blockedSubrequests: number;
    };

// ============================================================================
// JOB PIPELINE & REALTIME LOG CONTRACTS
// ============================================================================

export type AuditLogLevel = "info" | "warn" | "error";

export type AuditLogStage =
  AuditStatus | "guard" | "discovery" | "extraction" | "recovery";

export interface AuditLogRecord {
  id?: string;
  audit_id: string;
  level: AuditLogLevel;
  stage: AuditLogStage;
  message: string;
  url?: string | null;
  metadata?: Record<string, unknown>;
  created_at?: string;
}

export interface AuditJobRow {
  id: string;
  audit_id: string;
  user_id: string | null;
  guest_token_hash: string | null;
  status: AuditStatus;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  lease_owner: string | null;
  lease_until: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  checkpoint: FrontierCheckpoint;
  created_at: string;
  updated_at: string;
}

export interface StepRunResult {
  auditId: string;
  status: AuditStatus;
  pagesProcessedInBatch: number;
  pagesDiscovered: number;
  pagesCrawled: number;
  remainingInQueue: number;
  blockedReason: string | null;
  completed: boolean;
}
