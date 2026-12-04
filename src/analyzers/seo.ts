import * as cheerio from "cheerio";
import { RULE_BY_ID } from "@/analyzers/registry";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  LinkProbeResult,
  RegisteredRule,
  RuleMetadata,
  RuleSeverity,
} from "@/analyzers/types";
import { pinnedFetch } from "@/features/crawler/guard";

export interface SeoAnalyzerOptions {
  /**
   * When true, optionally verifies canonical URLs that are missing from
   * `ctx.linkProbes` and `ctx.pages` using the SSRF-guarded `pinnedFetch`.
   */
  verifyCanonicals?: boolean;
  /** Optional override for `pinnedFetch` in tests or custom callers. */
  fetchFn?: typeof pinnedFetch;
}

const BCP47_LANG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/;
const REQUIRED_SOCIAL_TAGS = [
  "og:title",
  "og:description",
  "og:image",
  "twitter:card",
] as const;

function getSeoRuleMeta(ruleId: string): RuleMetadata {
  const meta = RULE_BY_ID.get(ruleId);
  if (!meta) {
    throw new Error(`Missing rule metadata in registry for ${ruleId}`);
  }
  return meta;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncateSnippet(raw: string, maxLength = 360): string {
  const trimmed = raw.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLength - 3)}...`;
}

function findHighlightTokenInSnippet(
  snippet: string,
  candidates: Array<string | null | undefined>
): string | null {
  for (const candidate of candidates) {
    if (candidate && candidate.length > 0 && snippet.includes(candidate)) {
      return candidate;
    }
  }
  return null;
}

function getPageUrl(page: AnalyzedPageInput): string {
  return page.finalUrl || page.url;
}

function parseUrlSafe(raw: string, base?: string): URL | null {
  try {
    return base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
}

function normalizeHostname(hostname: string): string {
  const lower = hostname.toLowerCase();
  const unwrapped =
    lower.startsWith("[") && lower.endsWith("]") ? lower.slice(1, -1) : lower;
  return unwrapped.replace(/\.+$/, "");
}

function isLoopbackHost(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1" ||
    host === "0.0.0.0" ||
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

function normalizeComparableUrl(rawUrl: string): string | null {
  const parsed = parseUrlSafe(rawUrl);
  if (!parsed) return null;
  parsed.hash = "";
  return parsed.toString();
}

function isPermittedLoopbackTestOrigin(
  ctx: AnalyzerSiteContext,
  pageOrigin: string,
  targetUrl: URL
): boolean {
  if (ctx.guardOptions?.allowLoopbackForTestOnly === false) {
    return false;
  }
  const host = normalizeHostname(targetUrl.hostname);
  if (host !== "127.0.0.1" && host !== "::1") {
    return false;
  }
  const siteOrigin = parseUrlSafe(ctx.origin)?.origin ?? ctx.origin;
  return targetUrl.origin === pageOrigin && targetUrl.origin === siteOrigin;
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  headerName: string
): string | null {
  if (!headers) return null;
  const target = headerName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === "string") {
      return value;
    }
  }
  return null;
}

function buildFinding(
  ruleId: string,
  params: {
    severity?: RuleSeverity;
    pageUrl: string;
    pageId: string | null;
    selector: string;
    snippet: string;
    highlightToken?: string | null;
    screenshotPath?: string | null;
    sourcePages?: string[];
    evidence: string;
    codePatch?: AnalyzerFindingDraft["codePatch"];
  }
): AnalyzerFindingDraft {
  const meta = getSeoRuleMeta(ruleId);
  const resolvedHighlight =
    params.highlightToken && params.snippet.includes(params.highlightToken)
      ? params.highlightToken
      : null;

  return {
    ruleId,
    category: "seo",
    severity: params.severity ?? meta.defaultSeverity,
    confidence: "high",
    effort: meta.effort,
    isScored: true,
    measurementStatus: "measured",
    pageUrl: params.pageUrl,
    pageId: params.pageId,
    selector: params.selector,
    snippet: params.snippet,
    highlightToken: resolvedHighlight,
    screenshotPath: params.screenshotPath ?? null,
    ...(params.sourcePages ? { sourcePages: params.sourcePages } : {}),
    automatedCheck: true,
    ...(meta.manualReviewNotes.length > 0
      ? { manualReviewRequired: [...meta.manualReviewNotes] }
      : {}),
    evidence: params.evidence,
    whyItMatters: meta.whyItMatters,
    howToFix: meta.howToFix,
    ...(params.codePatch ? { codePatch: params.codePatch } : {}),
  };
}

function getTitleElement($: cheerio.CheerioAPI) {
  const headTitle = $("head title").first();
  if (headTitle.length > 0) return headTitle;
  return $("title")
    .filter((_, el) => $(el).closest("svg").length === 0)
    .first();
}

function getHeadSnippet(
  $: cheerio.CheerioAPI,
  fallbackHtml: string
): {
  snippet: string;
  highlightToken: string | null;
} {
  const headEl = $("head").first();
  const rawHead = headEl.length > 0 ? $.html(headEl) : fallbackHtml;
  const snippet = truncateSnippet(rawHead || "<head></head>", 360);
  const headTagMatch = snippet.match(/<head\b[^>]*>/i);
  return {
    snippet,
    highlightToken: headTagMatch ? headTagMatch[0] : null,
  };
}

function findMatchingLinkProbe(
  linkProbes: Map<string, LinkProbeResult> | undefined,
  normalizedUrl: string,
  rawHref: string
): LinkProbeResult | undefined {
  if (!linkProbes) return undefined;
  const direct = linkProbes.get(normalizedUrl) ?? linkProbes.get(rawHref);
  if (direct) return direct;

  for (const probe of linkProbes.values()) {
    if (normalizeComparableUrl(probe.targetUrl) === normalizedUrl) {
      return probe;
    }
  }
  return undefined;
}

function parseCanonicalHref(
  rawHref: string,
  pageUrl: string
): { ok: true; url: URL; normalizedUrl: string } | { ok: false; reason: string } {
  if (!rawHref) {
    return { ok: false, reason: "empty href attribute" };
  }
  if (/[\u0000-\u001f\u007f\s]/.test(rawHref)) {
    return { ok: false, reason: "contains whitespace or control characters" };
  }
  if (/^https?:/i.test(rawHref) && !/^https?:\/\//i.test(rawHref)) {
    return { ok: false, reason: "missing '://' after HTTP/HTTPS scheme" };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawHref) && !/^https?:\/\//i.test(rawHref)) {
    return { ok: false, reason: "unsupported URL scheme (must be http or https)" };
  }

  const parsed = parseUrlSafe(rawHref, pageUrl);
  if (
    !parsed ||
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !parsed.hostname
  ) {
    return { ok: false, reason: "unparseable URL syntax" };
  }

  parsed.hash = "";
  return {
    ok: true,
    url: parsed,
    normalizedUrl: parsed.toString(),
  };
}

/**
 * SEO-001: Canonical link missing, duplicate, invalid, localhost/loopback,
 * cross-origin mismatch, or returning HTTP >= 400.
 */
export async function evaluateSeo001Canonical(
  ctx: AnalyzerSiteContext,
  options?: SeoAnalyzerOptions
): Promise<AnalyzerFindingDraft[]> {
  const findings: AnalyzerFindingDraft[] = [];
  const siteOrigin = parseUrlSafe(ctx.origin)?.origin ?? ctx.origin;

  const pageStatusByUrl = new Map<string, number>();
  for (const page of ctx.pages) {
    const normFinal = normalizeComparableUrl(page.finalUrl || page.url);
    const normInitial = normalizeComparableUrl(page.url);
    if (normFinal) pageStatusByUrl.set(normFinal, page.httpStatus);
    if (normInitial) pageStatusByUrl.set(normInitial, page.httpStatus);
  }

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const parsedPage = parseUrlSafe(pageUrl);
    const pageOrigin = parsedPage?.origin ?? siteOrigin;
    const $ = cheerio.load(page.html ?? "");

    const canonicalEls = $("link[rel]").filter((_, el) => {
      const rel = $(el).attr("rel") ?? "";
      return rel.toLowerCase().split(/\s+/).filter(Boolean).includes("canonical");
    });

    if (canonicalEls.length === 0) {
      const { snippet, highlightToken } = getHeadSnippet($, page.html ?? "");
      findings.push(
        buildFinding("SEO-001", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: "head",
          snippet,
          highlightToken,
          screenshotPath: page.screenshotPath,
          evidence: 'Missing <link rel="canonical"> tag in document <head>.',
          codePatch: {
            language: "html",
            before: highlightToken ?? "<head>",
            after: `${highlightToken ?? "<head>"}\n  <link rel="canonical" href="${pageUrl}" />`,
          },
        })
      );
      continue;
    }

    if (canonicalEls.length > 1) {
      const firstTag = $.html(canonicalEls.eq(0));
      const secondTag = $.html(canonicalEls.eq(1));
      const combined = canonicalEls
        .map((_, el) => $.html(el))
        .get()
        .join("\n");
      const snippet = combined.includes(secondTag)
        ? combined.slice(0, 600)
        : truncateSnippet(combined, 360);
      findings.push(
        buildFinding("SEO-001", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: 'link[rel="canonical"]',
          snippet,
          highlightToken: findHighlightTokenInSnippet(snippet, [
            secondTag,
            'rel="canonical"',
            "canonical",
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Found ${canonicalEls.length} canonical <link> tags; each page must declare at most one canonical URL.`,
          codePatch: {
            language: "html",
            before: snippet,
            after: firstTag,
          },
        })
      );
      continue;
    }

    const canonicalEl = canonicalEls.first();
    const elHtml = truncateSnippet($.html(canonicalEl), 360);
    const rawHref = (canonicalEl.attr("href") ?? "").trim();
    const parsedCanonical = parseCanonicalHref(rawHref, pageUrl);

    if (!parsedCanonical.ok) {
      findings.push(
        buildFinding("SEO-001", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: 'link[rel="canonical"]',
          snippet: elHtml,
          highlightToken: findHighlightTokenInSnippet(elHtml, [rawHref, elHtml]),
          screenshotPath: page.screenshotPath,
          evidence: `Invalid canonical URL (${parsedCanonical.reason}): "${rawHref}".`,
          codePatch: {
            language: "html",
            before: elHtml,
            after: `<link rel="canonical" href="${pageUrl}" />`,
          },
        })
      );
      continue;
    }

    const canonicalUrlObj = parsedCanonical.url;
    const canonicalNormalized = parsedCanonical.normalizedUrl;

    if (
      isLoopbackHost(canonicalUrlObj.hostname) &&
      !isPermittedLoopbackTestOrigin(ctx, pageOrigin, canonicalUrlObj)
    ) {
      findings.push(
        buildFinding("SEO-001", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: 'link[rel="canonical"]',
          snippet: elHtml,
          highlightToken: findHighlightTokenInSnippet(elHtml, [
            rawHref,
            canonicalUrlObj.hostname,
            elHtml,
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Canonical URL points to a localhost/loopback host (${canonicalUrlObj.hostname}): ${rawHref}.`,
          codePatch: {
            language: "html",
            before: elHtml,
            after: `<link rel="canonical" href="${pageUrl}" />`,
          },
        })
      );
      continue;
    }

    if (canonicalUrlObj.origin !== pageOrigin) {
      findings.push(
        buildFinding("SEO-001", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: 'link[rel="canonical"]',
          snippet: elHtml,
          highlightToken: findHighlightTokenInSnippet(elHtml, [
            rawHref,
            canonicalUrlObj.origin,
            elHtml,
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Canonical URL origin (${canonicalUrlObj.origin}) does not match page origin (${pageOrigin}).`,
          codePatch: {
            language: "html",
            before: elHtml,
            after: `<link rel="canonical" href="${pageUrl}" />`,
          },
        })
      );
      continue;
    }

    const probe = findMatchingLinkProbe(ctx.linkProbes, canonicalNormalized, rawHref);
    const knownPageStatus = pageStatusByUrl.get(canonicalNormalized);
    let targetStatus: number | null = probe?.statusCode ?? knownPageStatus ?? null;

    if (targetStatus === null && options?.verifyCanonicals === true && !probe) {
      const fetchImpl = options.fetchFn ?? pinnedFetch;
      let res = await fetchImpl({
        url: canonicalNormalized,
        method: "HEAD",
        timeoutMs: 5_000,
        guardOptions: ctx.guardOptions,
      });
      if (res.ok && res.status === 405) {
        res = await fetchImpl({
          url: canonicalNormalized,
          method: "GET",
          timeoutMs: 5_000,
          guardOptions: ctx.guardOptions,
        });
      }
      if (res.ok) {
        targetStatus = res.status;
      } else if (typeof res.status === "number") {
        targetStatus = res.status;
      }
    }

    if (targetStatus !== null && targetStatus >= 400) {
      findings.push(
        buildFinding("SEO-001", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: 'link[rel="canonical"]',
          snippet: elHtml,
          highlightToken: findHighlightTokenInSnippet(elHtml, [
            rawHref,
            canonicalNormalized,
            elHtml,
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Canonical target ${canonicalNormalized} returned HTTP ${targetStatus}.`,
        })
      );
    }
  }

  return findings;
}

/**
 * SEO-002: Missing/empty <title> (critical) and exact duplicate <title> across pages (high).
 */
export function evaluateSeo002Title(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  const pagesByTitle = new Map<
    string,
    Array<{
      page: AnalyzedPageInput;
      pageUrl: string;
      snippet: string;
      rawText: string;
    }>
  >();

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const $ = cheerio.load(page.html ?? "");
    const titleEl = getTitleElement($);

    if (titleEl.length === 0) {
      const { snippet, highlightToken } = getHeadSnippet($, page.html ?? "");
      findings.push(
        buildFinding("SEO-002", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: "head > title",
          snippet,
          highlightToken,
          screenshotPath: page.screenshotPath,
          evidence: "Document is missing a <title> tag in <head>.",
          codePatch: {
            language: "html",
            before: highlightToken ?? "<head>",
            after: `${highlightToken ?? "<head>"}\n  <title>Descriptive Page Title — Brand</title>`,
          },
        })
      );
      continue;
    }

    const rawText = titleEl.text().trim();
    const normalized = normalizeWhitespace(rawText);
    const snippet = truncateSnippet($.html(titleEl), 360);

    if (!normalized) {
      findings.push(
        buildFinding("SEO-002", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: "head > title",
          snippet,
          highlightToken: snippet,
          screenshotPath: page.screenshotPath,
          evidence: "Document <title> tag is present but empty.",
          codePatch: {
            language: "html",
            before: snippet,
            after: "<title>Descriptive Page Title — Brand</title>",
          },
        })
      );
      continue;
    }

    const group = pagesByTitle.get(normalized) ?? [];
    group.push({ page, pageUrl, snippet, rawText });
    pagesByTitle.set(normalized, group);
  }

  for (const [titleValue, group] of pagesByTitle.entries()) {
    if (group.length <= 1) continue;
    const sourcePages = group.map((item) => item.pageUrl);
    for (const item of group) {
      findings.push(
        buildFinding("SEO-002", {
          severity: "high",
          pageUrl: item.pageUrl,
          pageId: item.page.pageId,
          selector: "head > title",
          snippet: item.snippet,
          highlightToken: findHighlightTokenInSnippet(item.snippet, [
            item.rawText,
            titleValue,
            item.snippet,
          ]),
          screenshotPath: item.page.screenshotPath,
          sourcePages,
          evidence: `Duplicate exact <title> ("${titleValue}") shared across ${group.length} pages: ${sourcePages.join(", ")}.`,
        })
      );
    }
  }

  return findings;
}

/**
 * SEO-003: Advisory <title> length check (< 20 or > 60 characters). Always severity "info".
 */
export function evaluateSeo003TitleLength(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const $ = cheerio.load(page.html ?? "");
    const titleEl = getTitleElement($);
    if (titleEl.length === 0) continue;

    const rawText = titleEl.text().trim();
    const normalized = normalizeWhitespace(rawText);
    if (!normalized) continue;

    if (normalized.length < 20 || normalized.length > 60) {
      const snippet = truncateSnippet($.html(titleEl), 360);
      findings.push(
        buildFinding("SEO-003", {
          severity: "info",
          pageUrl,
          pageId: page.pageId,
          selector: "head > title",
          snippet,
          highlightToken: findHighlightTokenInSnippet(snippet, [
            rawText,
            normalized,
            snippet,
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Length advice (not a failure): <title> is ${normalized.length} characters (recommended 20–60 characters).`,
        })
      );
    }
  }

  return findings;
}

/**
 * SEO-004: Missing/empty <meta name="description"> or duplicate exact description across pages.
 */
export function evaluateSeo004MetaDescription(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  const pagesByDesc = new Map<
    string,
    Array<{
      page: AnalyzedPageInput;
      pageUrl: string;
      snippet: string;
      rawContent: string;
    }>
  >();

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const $ = cheerio.load(page.html ?? "");
    const descEls = $("meta[name]").filter(
      (_, el) => ($(el).attr("name") ?? "").trim().toLowerCase() === "description"
    );

    if (descEls.length === 0) {
      const { snippet, highlightToken } = getHeadSnippet($, page.html ?? "");
      findings.push(
        buildFinding("SEO-004", {
          severity: "high",
          pageUrl,
          pageId: page.pageId,
          selector: 'meta[name="description"]',
          snippet,
          highlightToken,
          screenshotPath: page.screenshotPath,
          evidence: 'Missing <meta name="description"> tag in document <head>.',
          codePatch: {
            language: "html",
            before: highlightToken ?? "<head>",
            after: `${highlightToken ?? "<head>"}\n  <meta name="description" content="Concise 70-160 character summary of this page." />`,
          },
        })
      );
      continue;
    }

    const firstEl = descEls.first();
    const rawContent = (firstEl.attr("content") ?? "").trim();
    const normalized = normalizeWhitespace(rawContent);
    const snippet = truncateSnippet($.html(firstEl), 360);

    if (!normalized) {
      findings.push(
        buildFinding("SEO-004", {
          severity: "high",
          pageUrl,
          pageId: page.pageId,
          selector: 'meta[name="description"]',
          snippet,
          highlightToken: snippet,
          screenshotPath: page.screenshotPath,
          evidence:
            '<meta name="description"> is present with an empty content attribute.',
          codePatch: {
            language: "html",
            before: snippet,
            after:
              '<meta name="description" content="Concise 70-160 character summary of this page." />',
          },
        })
      );
      continue;
    }

    const group = pagesByDesc.get(normalized) ?? [];
    group.push({ page, pageUrl, snippet, rawContent });
    pagesByDesc.set(normalized, group);
  }

  for (const [descValue, group] of pagesByDesc.entries()) {
    if (group.length <= 1) continue;
    const sourcePages = group.map((item) => item.pageUrl);
    for (const item of group) {
      findings.push(
        buildFinding("SEO-004", {
          severity: "high",
          pageUrl: item.pageUrl,
          pageId: item.page.pageId,
          selector: 'meta[name="description"]',
          snippet: item.snippet,
          highlightToken: findHighlightTokenInSnippet(item.snippet, [
            item.rawContent,
            descValue,
            item.snippet,
          ]),
          screenshotPath: item.page.screenshotPath,
          sourcePages,
          evidence: `Duplicate exact meta description shared across ${group.length} pages: ${sourcePages.join(", ")}.`,
        })
      );
    }
  }

  return findings;
}

/**
 * SEO-005: Advisory meta description length check (< 70 or > 160 characters). Always severity "info".
 */
export function evaluateSeo005MetaDescriptionLength(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const $ = cheerio.load(page.html ?? "");
    const descEl = $("meta[name]")
      .filter(
        (_, el) => ($(el).attr("name") ?? "").trim().toLowerCase() === "description"
      )
      .first();
    if (descEl.length === 0) continue;

    const rawContent = (descEl.attr("content") ?? "").trim();
    const normalized = normalizeWhitespace(rawContent);
    if (!normalized) continue;

    if (normalized.length < 70 || normalized.length > 160) {
      const snippet = truncateSnippet($.html(descEl), 360);
      findings.push(
        buildFinding("SEO-005", {
          severity: "info",
          pageUrl,
          pageId: page.pageId,
          selector: 'meta[name="description"]',
          snippet,
          highlightToken: findHighlightTokenInSnippet(snippet, [
            rawContent,
            normalized,
            snippet,
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Length advice (not a failure): meta description is ${normalized.length} characters (recommended 70–160 characters).`,
        })
      );
    }
  }

  return findings;
}

/**
 * SEO-006: Missing <h1>, multiple <h1> (>1), or skipped heading levels (level - prevLevel > 1).
 */
export function evaluateSeo006Headings(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const $ = cheerio.load(page.html ?? "");
    const h1Els = $("h1");

    if (h1Els.length === 0) {
      const container =
        $("main").first().length > 0
          ? $.html($("main").first())
          : $("body").first().length > 0
            ? $.html($("body").first())
            : (page.html ?? "<body></body>");
      const snippet = truncateSnippet(container || "<body></body>", 360);
      const containerTagMatch = snippet.match(/<(?:main|body|html)\b[^>]*>/i);
      findings.push(
        buildFinding("SEO-006", {
          severity: "medium",
          pageUrl,
          pageId: page.pageId,
          selector: "h1",
          snippet,
          highlightToken: containerTagMatch ? containerTagMatch[0] : null,
          screenshotPath: page.screenshotPath,
          evidence: "Missing primary <h1> heading on page.",
          codePatch: {
            language: "html",
            before: containerTagMatch?.[0] ?? "<body>",
            after: `${containerTagMatch?.[0] ?? "<body>"}\n  <h1>Primary Page Heading</h1>`,
          },
        })
      );
    } else if (h1Els.length > 1) {
      const secondH1 = $.html(h1Els.eq(1));
      const joined = h1Els
        .map((_, el) => $.html(el))
        .get()
        .join("\n");
      const snippet = joined.includes(secondH1)
        ? joined.slice(0, 600)
        : truncateSnippet(joined, 360);
      findings.push(
        buildFinding("SEO-006", {
          severity: "medium",
          pageUrl,
          pageId: page.pageId,
          selector: "h1",
          snippet,
          highlightToken: findHighlightTokenInSnippet(snippet, [secondH1, "<h1"]),
          screenshotPath: page.screenshotPath,
          evidence: `Multiple <h1> headings found (${h1Els.length}); each page should have exactly one primary <h1>.`,
          codePatch: {
            language: "html",
            before: secondH1,
            after: secondH1.replace(/^<h1\b/i, "<h2").replace(/<\/h1>$/i, "</h2>"),
          },
        })
      );
    }

    const allHeadings = $("h1, h2, h3, h4, h5, h6").toArray();
    let prevLevel: number | null = null;
    let prevHtml = "";

    for (const headingNode of allHeadings) {
      const tagName = headingNode.tagName.toLowerCase();
      const level = Number.parseInt(tagName.slice(1), 10);
      const currHtml = $.html(headingNode);

      if (prevLevel !== null && level - prevLevel > 1) {
        const rawCombined = `${prevHtml}\n${currHtml}`;
        const snippet = rawCombined.includes(currHtml)
          ? rawCombined.slice(0, 600)
          : truncateSnippet(currHtml, 360);
        findings.push(
          buildFinding("SEO-006", {
            severity: "medium",
            pageUrl,
            pageId: page.pageId,
            selector: tagName,
            snippet,
            highlightToken: findHighlightTokenInSnippet(snippet, [
              currHtml,
              `<${tagName}`,
            ]),
            screenshotPath: page.screenshotPath,
            evidence: `Skipped heading level from <h${prevLevel}> to <h${level}>.`,
            codePatch: {
              language: "html",
              before: currHtml,
              after: currHtml
                .replace(new RegExp(`^<${tagName}\\b`, "i"), `<h${prevLevel + 1}`)
                .replace(new RegExp(`</${tagName}>$`, "i"), `</h${prevLevel + 1}>`),
            },
          })
        );
      }

      prevLevel = level;
      prevHtml = currHtml;
    }
  }

  return findings;
}

/**
 * SEO-007: Accidental noindex in meta[name="robots"], meta[name="googlebot"], or X-Robots-Tag.
 */
export function evaluateSeo007Noindex(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const $ = cheerio.load(page.html ?? "");

    $("meta[name]").each((_, el) => {
      const nameAttr = ($(el).attr("name") ?? "").trim().toLowerCase();
      if (nameAttr !== "robots" && nameAttr !== "googlebot") return;
      const content = $(el).attr("content") ?? "";
      const match = content.match(/\bnoindex\b/i);
      if (!match) return;

      const snippet = truncateSnippet($.html(el), 360);
      findings.push(
        buildFinding("SEO-007", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: `meta[name="${nameAttr}"]`,
          snippet,
          highlightToken: findHighlightTokenInSnippet(snippet, [
            match[0],
            "noindex",
            snippet,
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Accidental "noindex" directive in <meta name="${nameAttr}" content="${content}">.`,
          codePatch: {
            language: "html",
            before: snippet,
            after: snippet.replace(/\bnoindex\b/gi, "index"),
          },
        })
      );
    });

    const xRobots = getHeaderCaseInsensitive(page.headers, "x-robots-tag");
    if (xRobots) {
      const match = xRobots.match(/\bnoindex\b/i);
      if (match) {
        const snippet = `x-robots-tag: ${xRobots}`;
        findings.push(
          buildFinding("SEO-007", {
            severity: "critical",
            pageUrl,
            pageId: page.pageId,
            selector: "http-header:x-robots-tag",
            snippet,
            highlightToken: match[0],
            screenshotPath: page.screenshotPath,
            evidence: `Accidental "noindex" directive in HTTP X-Robots-Tag header (${xRobots}).`,
            codePatch: {
              language: "http",
              before: snippet,
              after: snippet.replace(/\bnoindex\b/gi, "index"),
            },
          })
        );
      }
    }
  }

  return findings;
}

function hasRootDisallowRule(body: string | undefined): boolean {
  if (!body) return false;
  return /^\s*disallow\s*:\s*\/\s*(?:#.*)?$/im.test(body);
}

/**
 * SEO-008: robots.txt missing (medium), 5xx server error (high), or blocking crawl root (critical).
 */
export function evaluateSeo008RobotsTxt(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const robots = ctx.robotsTxt;
  if (!robots) return [];

  const robotsUrl = `${ctx.origin.replace(/\/+$/, "")}/robots.txt`;
  const status = robots.statusCode;

  if (status !== null && status >= 500) {
    const snippet = truncateSnippet(
      robots.body?.trim() || `GET ${robotsUrl} -> HTTP ${status}`,
      360
    );
    const statusStr = String(status);
    return [
      buildFinding("SEO-008", {
        severity: "high",
        pageUrl: robotsUrl,
        pageId: null,
        selector: "/robots.txt",
        snippet,
        highlightToken: findHighlightTokenInSnippet(snippet, [statusStr, robotsUrl]),
        evidence: `/robots.txt returned server error HTTP ${status}.`,
        codePatch: {
          language: "http",
          before: `HTTP ${status} /robots.txt`,
          after: "HTTP 200 /robots.txt\nUser-agent: *\nAllow: /",
        },
      }),
    ];
  }

  if (
    status === 404 ||
    (!robots.fetched && status !== 401 && status !== 403 && !robots.body)
  ) {
    const snippet = truncateSnippet(
      robots.body?.trim() ||
        (status !== null
          ? `GET ${robotsUrl} -> HTTP ${status}`
          : `GET ${robotsUrl} -> missing (not fetched)`),
      360
    );
    return [
      buildFinding("SEO-008", {
        severity: "medium",
        pageUrl: robotsUrl,
        pageId: null,
        selector: "/robots.txt",
        snippet,
        highlightToken: findHighlightTokenInSnippet(snippet, [
          status !== null ? String(status) : "missing",
          robotsUrl,
          "robots.txt",
        ]),
        evidence:
          status === 404
            ? `/robots.txt is missing (HTTP 404).`
            : `/robots.txt could not be fetched (${robots.blockReason ?? "missing"}).`,
        codePatch: {
          language: "http",
          before: "(missing /robots.txt)",
          after: `User-agent: *\nAllow: /\nSitemap: ${ctx.origin.replace(/\/+$/, "")}/sitemap.xml`,
        },
      }),
    ];
  }

  if (!robots.allowSeed || hasRootDisallowRule(robots.body)) {
    const bodyText = robots.body?.trim();
    const snippet = truncateSnippet(
      bodyText || robots.blockReason || "User-agent: *\nDisallow: /",
      360
    );
    const disallowMatch = snippet.match(/Disallow\s*:\s*\/[^\r\n]*/i);
    return [
      buildFinding("SEO-008", {
        severity: "critical",
        pageUrl: robotsUrl,
        pageId: null,
        selector: "/robots.txt",
        snippet,
        highlightToken: findHighlightTokenInSnippet(snippet, [
          disallowMatch?.[0],
          robots.blockReason,
          snippet,
        ]),
        evidence:
          robots.blockReason ??
          "robots.txt blocks crawling of the site root (Disallow: /).",
        codePatch: {
          language: "http",
          before: snippet,
          after: `User-agent: *\nAllow: /\nSitemap: ${ctx.origin.replace(/\/+$/, "")}/sitemap.xml`,
        },
      }),
    ];
  }

  return [];
}

/**
 * SEO-009: sitemap.xml missing, parse errors, or entries with redirects / >=400 / errors.
 */
export function evaluateSeo009Sitemap(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const sitemap = ctx.sitemapStatus;
  if (!sitemap) return [];

  const findings: AnalyzerFindingDraft[] = [];
  const sitemapUrl = `${ctx.origin.replace(/\/+$/, "")}/sitemap.xml`;

  if (!sitemap.present) {
    const snippet = `GET ${sitemapUrl} -> sitemap.xml not present`;
    findings.push(
      buildFinding("SEO-009", {
        severity: "medium",
        pageUrl: sitemapUrl,
        pageId: null,
        selector: "sitemap.xml",
        snippet,
        highlightToken: "sitemap.xml",
        evidence: "sitemap.xml is missing or not reachable at the site origin.",
        codePatch: {
          language: "html",
          before: "(missing sitemap.xml)",
          after: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${ctx.origin}/</loc></url>\n</urlset>`,
        },
      })
    );
  }

  if (sitemap.parseError) {
    const snippet = truncateSnippet(
      `sitemap.xml parseError: ${sitemap.parseError}`,
      360
    );
    findings.push(
      buildFinding("SEO-009", {
        severity: "high",
        pageUrl: sitemapUrl,
        pageId: null,
        selector: "sitemap.xml",
        snippet,
        highlightToken: findHighlightTokenInSnippet(snippet, [
          sitemap.parseError,
          "sitemap.xml",
        ]),
        evidence: `Malformed sitemap.xml (${sitemap.parseError}).`,
      })
    );
  }

  for (const entry of sitemap.entries) {
    const isErrorStatus = entry.status !== null && entry.status >= 400;
    const hasError = Boolean(entry.error);
    if (!entry.redirected && !isErrorStatus && !hasError) {
      continue;
    }

    const snippet = `<url><loc>${entry.url}</loc></url>`;
    let reason: string;
    if (hasError) {
      reason = `error: ${entry.error}`;
    } else if (isErrorStatus) {
      reason = `HTTP ${entry.status}`;
    } else {
      reason = `redirected${entry.finalUrl ? ` to ${entry.finalUrl}` : ""} (HTTP ${entry.status ?? 301})`;
    }

    findings.push(
      buildFinding("SEO-009", {
        severity: "high",
        pageUrl: entry.url,
        pageId: null,
        selector: "urlset > url > loc",
        snippet,
        highlightToken: entry.url,
        evidence: `Sitemap entry ${entry.url} failed audit (${reason}).`,
      })
    );
  }

  return findings;
}

function validateJsonLdPayload(parsed: unknown): string | null {
  if (parsed === null || typeof parsed !== "object") {
    return "JSON-LD root must be a JSON object or array of objects.";
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return "JSON-LD array is empty.";
    }
    for (let i = 0; i < parsed.length; i += 1) {
      const err = validateJsonLdPayload(parsed[i]);
      if (err) return `Item [${i}]: ${err}`;
    }
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const hasContext =
    typeof record["@context"] === "string"
      ? record["@context"].trim().length > 0
      : record["@context"] !== undefined && record["@context"] !== null;

  if (!hasContext) {
    return "JSON-LD object is missing required @context property.";
  }

  if (Array.isArray(record["@graph"])) {
    if (record["@graph"].length === 0) {
      return "JSON-LD @graph array is empty.";
    }
    for (let i = 0; i < record["@graph"].length; i += 1) {
      const node = record["@graph"][i];
      if (!node || typeof node !== "object" || Array.isArray(node)) {
        return `JSON-LD @graph[${i}] must be an object with @type.`;
      }
      const nodeType = (node as Record<string, unknown>)["@type"];
      if (!hasNonEmptyType(nodeType)) {
        return `JSON-LD @graph[${i}] is missing required @type property.`;
      }
    }
    return null;
  }

  if (!hasNonEmptyType(record["@type"])) {
    return "JSON-LD object is missing required @type property.";
  }

  return null;
}

function hasNonEmptyType(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some((item) => typeof item === "string" && item.trim().length > 0);
  }
  return false;
}

/**
 * SEO-010: Invalid JSON-LD syntax or missing @context / @type.
 */
export function evaluateSeo010JsonLd(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const $ = cheerio.load(page.html ?? "");
    const ldScripts = $("script[type]").filter((_, el) => {
      const typeVal = ($(el).attr("type") ?? "").trim().toLowerCase();
      return typeVal.split(";")[0].trim() === "application/ld+json";
    });

    ldScripts.each((index, el) => {
      const rawBody = $(el).html() ?? $(el).text() ?? "";
      const trimmed = rawBody.trim();
      const rawHtml = $.html(el);
      const snippet = truncateSnippet(rawHtml, 360);
      const selector =
        ldScripts.length > 1
          ? `script[type="application/ld+json"]:nth-of-type(${index + 1})`
          : 'script[type="application/ld+json"]';

      if (!trimmed) {
        findings.push(
          buildFinding("SEO-010", {
            severity: "high",
            pageUrl,
            pageId: page.pageId,
            selector,
            snippet,
            highlightToken: snippet,
            screenshotPath: page.screenshotPath,
            evidence: 'Empty <script type="application/ld+json"> block.',
          })
        );
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        findings.push(
          buildFinding("SEO-010", {
            severity: "high",
            pageUrl,
            pageId: page.pageId,
            selector,
            snippet,
            highlightToken: findHighlightTokenInSnippet(snippet, [
              trimmed,
              trimmed.slice(0, 80),
              "application/ld+json",
            ]),
            screenshotPath: page.screenshotPath,
            evidence: `Invalid JSON syntax in JSON-LD script: ${message}`,
            codePatch: {
              language: "json",
              before: truncateSnippet(trimmed, 240),
              after:
                '{"@context":"https://schema.org","@type":"WebPage","name":"Page Title"}',
            },
          })
        );
        return;
      }

      const schemaError = validateJsonLdPayload(parsed);
      if (schemaError) {
        findings.push(
          buildFinding("SEO-010", {
            severity: "high",
            pageUrl,
            pageId: page.pageId,
            selector,
            snippet,
            highlightToken: findHighlightTokenInSnippet(snippet, [
              trimmed,
              trimmed.slice(0, 80),
              "application/ld+json",
            ]),
            screenshotPath: page.screenshotPath,
            evidence: schemaError,
            codePatch: {
              language: "json",
              before: truncateSnippet(trimmed, 240),
              after:
                '{"@context":"https://schema.org","@type":"WebPage","name":"Page Title"}',
            },
          })
        );
      }
    });
  }

  return findings;
}

/**
 * SEO-011: Non-HTTPS page origin (excluding loopback test hosts) or mixed-content
 * http:// subresources embedded in an https:// page.
 */
export function evaluateSeo011HttpsAndMixedContent(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const parsedPage = parseUrlSafe(pageUrl);
    if (!parsedPage) continue;

    if (parsedPage.protocol === "http:" && !isLoopbackHost(parsedPage.hostname)) {
      findings.push(
        buildFinding("SEO-011", {
          severity: "critical",
          pageUrl,
          pageId: page.pageId,
          selector: "document.location",
          snippet: pageUrl,
          highlightToken: "http://",
          screenshotPath: page.screenshotPath,
          evidence: `Non-HTTPS page origin (${pageUrl}); serve public routes over HTTPS.`,
          codePatch: {
            language: "http",
            before: pageUrl,
            after: pageUrl.replace(/^http:\/\//i, "https://"),
          },
        })
      );
      continue;
    }

    if (parsedPage.protocol === "https:") {
      const $ = cheerio.load(page.html ?? "");
      const subresourceChecks: Array<{
        tag: "script" | "link" | "img";
        attr: "src" | "href";
      }> = [
        { tag: "script", attr: "src" },
        { tag: "link", attr: "href" },
        { tag: "img", attr: "src" },
      ];

      for (const { tag, attr } of subresourceChecks) {
        $(`${tag}[${attr}]`).each((_, el) => {
          if (tag === "link") {
            const rel = ($(el).attr("rel") ?? "").toLowerCase();
            if (rel.split(/\s+/).includes("canonical")) {
              return;
            }
          }
          const rawVal = ($(el).attr(attr) ?? "").trim();
          if (!/^http:\/\//i.test(rawVal)) return;

          const rawHtml = $.html(el);
          const snippet = truncateSnippet(rawHtml, 360);
          findings.push(
            buildFinding("SEO-011", {
              severity: "critical",
              pageUrl,
              pageId: page.pageId,
              selector: `${tag}[${attr}^="http://"]`,
              snippet,
              highlightToken: findHighlightTokenInSnippet(snippet, [rawVal, "http://"]),
              screenshotPath: page.screenshotPath,
              evidence: `Mixed-content <${tag}> asset loaded over insecure http:// on HTTPS page: ${rawVal}.`,
              codePatch: {
                language: "html",
                before: snippet,
                after: snippet.replace(/http:\/\//i, "https://"),
              },
            })
          );
        });
      }
    }
  }

  return findings;
}

/**
 * SEO-012: Missing/invalid <html lang="..."> or missing OpenGraph/Twitter preview tags.
 */
export function evaluateSeo012LangAndSocialMeta(
  ctx: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const pageUrl = getPageUrl(page);
    const htmlSource = page.html ?? "";
    const $ = cheerio.load(htmlSource);

    // 1. Check <html lang="...">
    const htmlEl = $("html").first();
    const rawLang = (htmlEl.attr("lang") ?? "").trim();
    const openHtmlMatch = htmlSource.match(/<html\b[^>]*>/i);
    const htmlSnippet = openHtmlMatch
      ? truncateSnippet(openHtmlMatch[0], 360)
      : rawLang
        ? `<html lang="${rawLang}">`
        : "<html>";

    if (!rawLang) {
      findings.push(
        buildFinding("SEO-012", {
          severity: "medium",
          pageUrl,
          pageId: page.pageId,
          selector: "html",
          snippet: htmlSnippet,
          highlightToken: findHighlightTokenInSnippet(htmlSnippet, [
            htmlSnippet,
            "<html",
          ]),
          screenshotPath: page.screenshotPath,
          evidence: "Missing lang attribute on <html> element.",
          codePatch: {
            language: "html",
            before: htmlSnippet,
            after: '<html lang="en">',
          },
        })
      );
    } else if (!BCP47_LANG_RE.test(rawLang)) {
      findings.push(
        buildFinding("SEO-012", {
          severity: "medium",
          pageUrl,
          pageId: page.pageId,
          selector: "html",
          snippet: htmlSnippet,
          highlightToken: findHighlightTokenInSnippet(htmlSnippet, [
            `lang="${rawLang}"`,
            rawLang,
            htmlSnippet,
          ]),
          screenshotPath: page.screenshotPath,
          evidence: `Invalid <html lang="${rawLang}"> attribute; expected a valid BCP 47 language code (e.g. "en" or "en-US").`,
          codePatch: {
            language: "html",
            before: htmlSnippet,
            after: '<html lang="en">',
          },
        })
      );
    }

    // 2. Check OpenGraph & Twitter preview tags
    const presentTags = new Set<string>();
    $("meta").each((_, el) => {
      const key = ($(el).attr("property") ?? $(el).attr("name") ?? "")
        .trim()
        .toLowerCase();
      const content = ($(el).attr("content") ?? "").trim();
      if (key && content) {
        presentTags.add(key);
      }
    });

    const missingTags = REQUIRED_SOCIAL_TAGS.filter((tag) => !presentTags.has(tag));

    if (missingTags.length > 0) {
      const { snippet, highlightToken } = getHeadSnippet($, htmlSource);
      findings.push(
        buildFinding("SEO-012", {
          severity: "medium",
          pageUrl,
          pageId: page.pageId,
          selector: "head",
          snippet,
          highlightToken,
          screenshotPath: page.screenshotPath,
          evidence: `Missing social preview metadata tag(s): ${missingTags.join(", ")}.`,
          codePatch: {
            language: "html",
            before: highlightToken ?? "<head>",
            after: `${highlightToken ?? "<head>"}\n${missingTags
              .map((tag) =>
                tag.startsWith("og:")
                  ? `  <meta property="${tag}" content="..." />`
                  : `  <meta name="${tag}" content="summary_large_image" />`
              )
              .join("\n")}`,
          },
        })
      );
    }
  }

  return findings;
}

export const SEO_RULES: RegisteredRule<AnalyzerSiteContext>[] = [
  {
    meta: getSeoRuleMeta("SEO-001"),
    evaluate: (ctx) => evaluateSeo001Canonical(ctx),
  },
  {
    meta: getSeoRuleMeta("SEO-002"),
    evaluate: evaluateSeo002Title,
  },
  {
    meta: getSeoRuleMeta("SEO-003"),
    evaluate: evaluateSeo003TitleLength,
  },
  {
    meta: getSeoRuleMeta("SEO-004"),
    evaluate: evaluateSeo004MetaDescription,
  },
  {
    meta: getSeoRuleMeta("SEO-005"),
    evaluate: evaluateSeo005MetaDescriptionLength,
  },
  {
    meta: getSeoRuleMeta("SEO-006"),
    evaluate: evaluateSeo006Headings,
  },
  {
    meta: getSeoRuleMeta("SEO-007"),
    evaluate: evaluateSeo007Noindex,
  },
  {
    meta: getSeoRuleMeta("SEO-008"),
    evaluate: evaluateSeo008RobotsTxt,
  },
  {
    meta: getSeoRuleMeta("SEO-009"),
    evaluate: evaluateSeo009Sitemap,
  },
  {
    meta: getSeoRuleMeta("SEO-010"),
    evaluate: evaluateSeo010JsonLd,
  },
  {
    meta: getSeoRuleMeta("SEO-011"),
    evaluate: evaluateSeo011HttpsAndMixedContent,
  },
  {
    meta: getSeoRuleMeta("SEO-012"),
    evaluate: evaluateSeo012LangAndSocialMeta,
  },
];

/**
 * Executes all 12 Technical SEO rules (SEO-001 .. SEO-012) against the audited site context.
 */
export async function runSeoAnalyzer(
  ctx: AnalyzerSiteContext,
  options?: SeoAnalyzerOptions
): Promise<AnalyzerFindingDraft[]> {
  const allFindings: AnalyzerFindingDraft[] = [];

  for (const rule of SEO_RULES) {
    const ruleFindings =
      rule.meta.ruleId === "SEO-001"
        ? await evaluateSeo001Canonical(ctx, options)
        : await rule.evaluate(ctx);
    allFindings.push(...ruleFindings);
  }

  return allFindings;
}
