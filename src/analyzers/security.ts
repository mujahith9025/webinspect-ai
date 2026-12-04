import { getRuleMeta } from "@/analyzers/registry";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  RegisteredRule,
  RuleMetadata,
} from "@/analyzers/types";

interface PassiveHeaderRuleSpec {
  ruleId: string;
  headerSelector: string;
  recommendedHeader: string;
  check: (params: {
    headers: Record<string, string>;
    protocol: string;
  }) => "pass" | "skip" | { failReason: string };
}

function requireRuleMeta(ruleId: string): RuleMetadata {
  const meta = getRuleMeta(ruleId);
  if (!meta) {
    throw new Error(`Missing rule metadata in registry for ${ruleId}`);
  }
  return meta;
}

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      normalized[key.toLowerCase()] = value.trim();
    }
  }
  return normalized;
}

function parseUrlSafe(rawUrl: string): URL | null {
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

function resolvePageOriginAndProtocol(
  page: AnalyzedPageInput,
  fallbackOrigin: string
): { origin: string; protocol: string; pageUrl: string } {
  const pageUrl = page.finalUrl || page.url;
  const parsed = parseUrlSafe(pageUrl) ?? parseUrlSafe(fallbackOrigin);
  return {
    origin: parsed?.origin ?? fallbackOrigin,
    protocol: parsed?.protocol.toLowerCase() ?? "https:",
    pageUrl,
  };
}

function hasCspFrameAncestors(cspHeader: string | undefined): boolean {
  if (!cspHeader) return false;
  return /(?:^|;)\s*frame-ancestors\b/i.test(cspHeader);
}

function createPassiveHeaderRule(spec: PassiveHeaderRuleSpec): Omit<
  RegisteredRule,
  "evaluate"
> & {
  evaluate: (context: AnalyzerSiteContext) => AnalyzerFindingDraft[];
} {
  const meta = requireRuleMeta(spec.ruleId);

  return {
    meta,
    evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
      const groupedByOrigin = new Map<
        string,
        Array<{
          page: AnalyzedPageInput;
          pageUrl: string;
          protocol: string;
          headers: Record<string, string>;
        }>
      >();

      for (const page of context.pages) {
        if (page.httpStatus <= 0 && Object.keys(page.headers).length === 0) {
          continue;
        }
        const { origin, protocol, pageUrl } = resolvePageOriginAndProtocol(
          page,
          context.origin
        );
        const bucket = groupedByOrigin.get(origin) ?? [];
        bucket.push({
          page,
          pageUrl,
          protocol,
          headers: normalizeHeaders(page.headers),
        });
        groupedByOrigin.set(origin, bucket);
      }

      const findings: AnalyzerFindingDraft[] = [];

      for (const entries of groupedByOrigin.values()) {
        const failures: Array<{
          page: AnalyzedPageInput;
          pageUrl: string;
          reason: string;
        }> = [];

        for (const entry of entries) {
          const outcome = spec.check({
            headers: entry.headers,
            protocol: entry.protocol,
          });
          if (typeof outcome === "object" && "failReason" in outcome) {
            failures.push({
              page: entry.page,
              pageUrl: entry.pageUrl,
              reason: outcome.failReason,
            });
          }
        }

        if (failures.length === 0) continue;

        const primary =
          failures.find((item) => {
            const parsed = parseUrlSafe(item.pageUrl);
            return parsed?.pathname === "/";
          }) ?? failures[0];

        const sourcePages = Array.from(new Set(failures.map((item) => item.pageUrl)));

        findings.push({
          ruleId: meta.ruleId,
          category: "security",
          severity: "info",
          confidence: "high",
          effort: meta.effort,
          isScored: false,
          measurementStatus: "measured",
          pageUrl: primary.pageUrl,
          pageId: primary.page.pageId,
          selector: `http-header:${spec.headerSelector}`,
          snippet: `HTTP ${primary.page.httpStatus} ${primary.pageUrl} (${primary.reason})`,
          sourcePages,
          evidence: `Passive HTTP header check (informational, unscored): ${primary.reason} on ${primary.pageUrl}${sourcePages.length > 1 ? ` (+${sourcePages.length - 1} additional page(s))` : ""}.`,
          whyItMatters: meta.whyItMatters,
          howToFix: meta.howToFix,
          codePatch: {
            language: "http",
            before: `(missing ${spec.headerSelector} response header)`,
            after: spec.recommendedHeader,
          },
        });
      }

      return findings;
    },
  };
}

export const SEC_001_RULE = createPassiveHeaderRule({
  ruleId: "SEC-001",
  headerSelector: "strict-transport-security",
  recommendedHeader: "Strict-Transport-Security: max-age=31536000; includeSubDomains",
  check({ headers, protocol }) {
    // HSTS applies strictly to HTTPS responses; plain HTTP responses skip cleanly.
    if (protocol !== "https:") {
      return "skip";
    }
    if (!headers["strict-transport-security"]) {
      return {
        failReason: "missing Strict-Transport-Security header on HTTPS response",
      };
    }
    return "pass";
  },
});

export const SEC_002_RULE = createPassiveHeaderRule({
  ruleId: "SEC-002",
  headerSelector: "content-security-policy",
  recommendedHeader: "Content-Security-Policy: default-src 'self'",
  check({ headers }) {
    if (!headers["content-security-policy"]) {
      return { failReason: "missing Content-Security-Policy header" };
    }
    return "pass";
  },
});

export const SEC_003_RULE = createPassiveHeaderRule({
  ruleId: "SEC-003",
  headerSelector: "x-frame-options",
  recommendedHeader: "X-Frame-Options: DENY",
  check({ headers }) {
    const hasXfo = Boolean(headers["x-frame-options"]);
    const hasFrameAncestors = hasCspFrameAncestors(headers["content-security-policy"]);
    if (!hasXfo && !hasFrameAncestors) {
      return {
        failReason: "missing X-Frame-Options header and CSP frame-ancestors directive",
      };
    }
    return "pass";
  },
});

export const SEC_004_RULE = createPassiveHeaderRule({
  ruleId: "SEC-004",
  headerSelector: "x-content-type-options",
  recommendedHeader: "X-Content-Type-Options: nosniff",
  check({ headers }) {
    const value = headers["x-content-type-options"]?.toLowerCase() ?? "";
    const tokens = value.split(/[;\s,]+/).filter(Boolean);
    if (!tokens.includes("nosniff")) {
      return {
        failReason: value
          ? `X-Content-Type-Options header ("${value}") does not specify nosniff`
          : "missing X-Content-Type-Options: nosniff header",
      };
    }
    return "pass";
  },
});

export const SEC_005_RULE = createPassiveHeaderRule({
  ruleId: "SEC-005",
  headerSelector: "referrer-policy",
  recommendedHeader: "Referrer-Policy: strict-origin-when-cross-origin",
  check({ headers }) {
    if (!headers["referrer-policy"]) {
      return { failReason: "missing Referrer-Policy header" };
    }
    return "pass";
  },
});

export const SEC_006_RULE = createPassiveHeaderRule({
  ruleId: "SEC-006",
  headerSelector: "permissions-policy",
  recommendedHeader: "Permissions-Policy: camera=(), microphone=(), geolocation=()",
  check({ headers }) {
    if (!headers["permissions-policy"]) {
      return { failReason: "missing Permissions-Policy header" };
    }
    return "pass";
  },
});

export const SECURITY_RULES: readonly RegisteredRule<AnalyzerSiteContext>[] = [
  SEC_001_RULE,
  SEC_002_RULE,
  SEC_003_RULE,
  SEC_004_RULE,
  SEC_005_RULE,
  SEC_006_RULE,
] as const;

/**
 * Evaluates passive, informational, unscored HTTP response header hygiene rules
 * (SEC-001 .. SEC-006) strictly from already-recorded crawl response headers.
 */
export function analyzeSecurity(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const results: AnalyzerFindingDraft[] = [];
  for (const rule of SECURITY_RULES) {
    const ruleFindings = rule.evaluate(context);
    if (Array.isArray(ruleFindings)) {
      results.push(...ruleFindings);
    }
  }
  return results;
}
