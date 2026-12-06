import crypto from "node:crypto";
import { isBlockedIp } from "@/features/crawler/ip-ranges";

const EXCLUDED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".example",
  ".example.com",
  ".example.org",
  ".example.net",
  ".test",
  ".invalid",
] as const;

const EXCLUDED_EXACT_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "example.com",
  "example.org",
  "example.net",
]);

function getAnonymizationSalt(): string {
  const configured =
    process.env.ML_ANONYMIZATION_SALT?.trim() ||
    process.env.GUEST_COOKIE_SECRET?.trim() ||
    process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (configured) return configured;
  return "webinspect-dev-local-ml-salt-v1";
}

/**
 * Returns true when a normalized hostname is localhost, private/reserved IP,
 * or a synthetic test/RFC2606 example domain that would skew real-world ML datasets.
 */
export function isExcludedTrainingHost(
  normalizedHost: string | null | undefined
): boolean {
  const clean = normalizedHost?.trim().toLowerCase().replace(/:\d+$/, "") ?? "";
  if (!clean) return true;
  if (EXCLUDED_EXACT_HOSTS.has(clean)) return true;
  if (EXCLUDED_HOST_SUFFIXES.some((suffix) => clean.endsWith(suffix))) {
    return true;
  }
  const ipClassification = isBlockedIp(clean);
  if (ipClassification.category !== "invalid_ip" && ipClassification.blocked) {
    return true;
  }
  return false;
}

/**
 * Produces a deterministic keyed HMAC-SHA256 token without storing any plaintext URLs or IDs.
 */
export function hmacAnonymize(
  namespace: "host" | "audit" | "page" | "finding",
  rawValue: string,
  salt = getAnonymizationSalt()
): string {
  return crypto
    .createHmac("sha256", `${salt}:${namespace}`)
    .update(rawValue.trim().toLowerCase())
    .digest("hex");
}

const URL_LIKE_PATTERN = /https?:\/\/|mailto:|ftp:\/\//i;
const HTML_TAG_PATTERN = /<\s*(?:html|head|body|script|style|div|meta|title)\b/i;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

/**
 * Hard runtime safeguard ensuring no URLs, raw HTML snippets, or email PII
 * can ever enter `ml_dataset_samples.features_json`.
 */
export function assertNoPiiInFeatures(features: Record<string, unknown>): void {
  const stack: unknown[] = [features];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "string") {
      if (
        URL_LIKE_PATTERN.test(current) ||
        HTML_TAG_PATTERN.test(current) ||
        EMAIL_PATTERN.test(current)
      ) {
        throw new Error(
          "ML_ANONYMIZATION_VIOLATION: Disallowed URL, HTML markup, or email string rejected before dataset write."
        );
      }
    } else if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
    } else if (current && typeof current === "object") {
      for (const value of Object.values(current as Record<string, unknown>)) {
        stack.push(value);
      }
    }
  }
}

export function extractNormalizedHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function extractPathnameOnly(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname || "/";
  } catch {
    return "/";
  }
}

export function buildAnonymizedAuditFeatures(input: {
  overallScore: number | null;
  pagesCrawled: number;
  pagesDiscovered: number;
  pagesBlocked: number;
  maxPages: number;
  maxDepth: number;
  scoringVersion: string;
  lighthouseVersion: string;
  categoryScores: Array<{
    category: string;
    status: string;
    score: number | null;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  }>;
  measuredPerfCount: number;
  avgLcpMs: number | null;
  avgCls: number | null;
}): Record<string, unknown> {
  const categoryMap: Record<string, number | null> = {};
  let criticalTotal = 0;
  let highTotal = 0;
  let mediumTotal = 0;
  let lowTotal = 0;

  for (const cat of input.categoryScores) {
    categoryMap[cat.category] = cat.status === "measured" ? cat.score : null;
    criticalTotal += cat.criticalCount;
    highTotal += cat.highCount;
    mediumTotal += cat.mediumCount;
    lowTotal += cat.lowCount;
  }

  const features = {
    overall_score: input.overallScore,
    pages_crawled: input.pagesCrawled,
    pages_discovered: input.pagesDiscovered,
    pages_blocked: input.pagesBlocked,
    max_pages: input.maxPages,
    max_depth: input.maxDepth,
    scoring_version: input.scoringVersion,
    lighthouse_version: input.lighthouseVersion,
    category_scores: categoryMap,
    severity_totals: {
      critical: criticalTotal,
      high: highTotal,
      medium: mediumTotal,
      low: lowTotal,
    },
    measured_perf_count: input.measuredPerfCount,
    avg_lab_lcp_ms: input.avgLcpMs,
    avg_lab_cls: input.avgCls,
  };

  assertNoPiiInFeatures(features);
  return features;
}

export function buildAnonymizedPageFeatures(input: {
  httpStatus: number | null;
  depth: number;
  wordCount: number;
  staticWordCount: number | null;
  byteSize: number | null;
  loadMs: number | null;
  hasTitle: boolean;
  titleLength: number;
  hasMetaDescription: boolean;
  metaDescriptionLength: number;
  h1Count: number;
  h2Count: number;
  structuredDataCount: number;
  inSitemap: boolean;
  renderMode: string | null;
  language: string | null;
}): Record<string, unknown> {
  const features = {
    http_status_bucket: input.httpStatus ? Math.floor(input.httpStatus / 100) * 100 : 0,
    depth: input.depth,
    word_count: input.wordCount,
    static_word_count: input.staticWordCount ?? 0,
    js_render_ratio:
      input.wordCount > 0 && input.staticWordCount !== null
        ? Math.round((input.staticWordCount / input.wordCount) * 1000) / 1000
        : null,
    byte_size: input.byteSize ?? 0,
    load_ms: input.loadMs ?? 0,
    has_title: input.hasTitle,
    title_length: input.titleLength,
    has_meta_description: input.hasMetaDescription,
    meta_description_length: input.metaDescriptionLength,
    h1_count: input.h1Count,
    h2_count: input.h2Count,
    structured_data_count: input.structuredDataCount,
    in_sitemap: input.inSitemap,
    render_mode: input.renderMode ?? "unknown",
    language: input.language ? input.language.slice(0, 12).toLowerCase() : "unknown",
  };

  assertNoPiiInFeatures(features);
  return features;
}

export function buildAnonymizedFindingFeedbackFeatures(input: {
  ruleId: string;
  category: string;
  severity: string;
  confidence: string;
  effort: string;
  isScored: boolean;
  resolutionStatus: string;
  pagesAffectedCount: number;
}): Record<string, unknown> {
  const features = {
    rule_id: input.ruleId,
    category: input.category,
    severity: input.severity,
    confidence: input.confidence,
    effort: input.effort,
    is_scored: input.isScored,
    resolution_status: input.resolutionStatus,
    pages_affected_count: Math.max(1, input.pagesAffectedCount),
    positive_action_signal:
      input.resolutionStatus === "fixed" ||
      input.resolutionStatus === "awaiting_verification",
    negative_noise_signal: input.resolutionStatus === "ignored",
  };

  assertNoPiiInFeatures(features);
  return features;
}
