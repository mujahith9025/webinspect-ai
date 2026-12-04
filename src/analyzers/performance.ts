import { getCache, metric } from "@vercel/functions";
import * as cheerio from "cheerio";
import { getRuleMeta } from "@/analyzers/registry";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  PerfResourceInsights,
  PerfStrategy,
  PsiMetricSnapshot,
  RegisteredRule,
  RuleMetadata,
} from "@/analyzers/types";
import { getPageSpeedApiKey } from "@/lib/env";

const PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const DEFAULT_PSI_TIMEOUT_MS = 35_000;
const PSI_CACHE_TTL_SECONDS = 3_600;
const MAX_PSI_KEY_PAGES = 5;

export interface PsiCacheStore {
  get: (cacheKey: string) => Promise<{
    payload: unknown;
    lighthouseVersion: string | null;
    fetchedAt: string;
  } | null>;
  set: (entry: {
    cacheKey: string;
    targetUrl: string;
    strategy: PerfStrategy;
    lighthouseVersion: string | null;
    payload: unknown;
    ttlSeconds: number;
  }) => Promise<void>;
}

export interface FetchPsiOptions {
  url: string;
  pageId?: string | null;
  strategy: PerfStrategy;
  apiKey?: string | null;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  cacheStore?: PsiCacheStore;
  fetchFn?: typeof fetch;
  allowLocalForTest?: boolean;
  bypassCache?: boolean;
}

export interface PerformanceRunOptions {
  apiKey?: string | null;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  cacheStore?: PsiCacheStore;
  fetchFn?: typeof fetch;
  allowLocalForTest?: boolean;
  bypassCache?: boolean;
  strategies?: PerfStrategy[];
  maxKeyPages?: number;
}

export interface PerformanceRunResult {
  metrics: PsiMetricSnapshot[];
  findings: AnalyzerFindingDraft[];
  lighthouseVersion: string | null;
  performanceScore: number | null;
  status: "measured" | "not_measured";
  notMeasuredReason: string | null;
  psiFailureOccurred: boolean;
}

function emptyResourceInsights(): PerfResourceInsights {
  return {
    totalScriptBytes: null,
    heavyScripts: [],
    renderBlockingItems: [],
    unusedJavascriptBytes: null,
    unusedCssBytes: null,
    fontDisplayIssues: [],
    uncompressedResources: [],
    weakCacheResources: [],
  };
}

function requireRuleMeta(ruleId: string): RuleMetadata {
  const meta = getRuleMeta(ruleId);
  if (!meta) {
    throw new Error(`Missing rule metadata in registry for ${ruleId}`);
  }
  return meta;
}

function tryEmitMetric(
  name: string,
  value: number,
  tags?: Record<string, string>
): void {
  try {
    metric(name, value, tags);
  } catch {
    // @vercel/functions metric() only emits inside Vercel Runtime/Daemons; safely ignore locally.
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === "string") {
      out[k.toLowerCase()] = v.trim();
    }
  }
  return out;
}

function normalizeUrlForCache(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function isNonRoutableForPsi(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".test") ||
      host === "::1" ||
      host === "0.0.0.0"
    ) {
      return true;
    }
    if (
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return true;
    }
    const match172 = /^172\.(\d+)\./.exec(host);
    if (match172) {
      const secondOctet = Number(match172[1]);
      if (secondOctet >= 16 && secondOctet <= 31) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Picks homepage ("/") plus up to 4 key internal pages (<= 5 total) sorted by
 * shallow path depth, word richness, and concise path length.
 */
export function selectPsiKeyPages(
  pages: AnalyzedPageInput[],
  maxPages = MAX_PSI_KEY_PAGES
): AnalyzedPageInput[] {
  const eligible = pages.filter((p) => p.httpStatus >= 200 && p.httpStatus < 400);
  if (eligible.length === 0) return [];

  const withScores = eligible.map((page) => {
    const targetUrl = page.finalUrl || page.url;
    let pathname = "/";
    try {
      pathname = new URL(targetUrl).pathname || "/";
    } catch {
      pathname = "/";
    }
    const isHome = pathname === "/" || pathname === "";
    const segments = pathname.split("/").filter(Boolean).length;
    const rankScore =
      (isHome ? 10_000 : 0) -
      segments * 200 +
      Math.min(page.extracted.wordCount, 800) * 0.25 +
      Math.min(page.extracted.links.length, 60) -
      pathname.length * 0.1;
    return { page, isHome, rankScore };
  });

  withScores.sort((a, b) => b.rankScore - a.rankScore);
  const selected: AnalyzedPageInput[] = [];
  const seen = new Set<string>();
  for (const item of withScores) {
    const normalized = normalizeUrlForCache(item.page.finalUrl || item.page.url);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    selected.push(item.page);
    if (selected.length >= maxPages) break;
  }
  return selected;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asAuditItems(
  audit: Record<string, unknown> | null
): Array<Record<string, unknown>> {
  if (!audit) return [];
  const details = asRecord(audit.details);
  if (!details || !Array.isArray(details.items)) return [];
  return details.items.filter(
    (entry): entry is Record<string, unknown> =>
      Boolean(entry) && typeof entry === "object" && !Array.isArray(entry)
  );
}

/**
 * Parses an authentic Google PageSpeed Insights v5 API JSON payload into strict
 * Lab vs CrUX Field telemetry and resource diagnostics.
 */
export function parsePsiPayload(params: {
  payload: unknown;
  targetUrl: string;
  pageId: string | null;
  strategy: PerfStrategy;
  source: "psi_live" | "psi_cache";
  fetchedAt: string;
}): PsiMetricSnapshot {
  const root = asRecord(params.payload);
  const lh = asRecord(root?.lighthouseResult);
  const categories = asRecord(lh?.categories);
  const perfCategory = asRecord(categories?.performance);
  const audits = asRecord(lh?.audits);

  const rawPerfScore = asNumber(perfCategory?.score);
  const performanceScore =
    rawPerfScore !== null ? Math.round(rawPerfScore * 100) : null;
  const lighthouseVersion = asString(lh?.lighthouseVersion);

  const readAuditNumeric = (key: string): number | null => {
    const audit = asRecord(audits?.[key]);
    return asNumber(audit?.numericValue);
  };

  const lcpMs = readAuditNumeric("largest-contentful-paint");
  const clsRaw = readAuditNumeric("cumulative-layout-shift");
  const cls = clsRaw !== null ? Math.round(clsRaw * 1000) / 1000 : null;
  const tbtMs = readAuditNumeric("total-blocking-time");
  const fcpMs = readAuditNumeric("first-contentful-paint");
  const speedIndexMs = readAuditNumeric("speed-index");

  // Extract Chrome UX Report (CrUX) Real-User Field data ONLY if present in loadingExperience.
  const loadingExp = asRecord(root?.loadingExperience);
  const expMetrics = asRecord(loadingExp?.metrics);
  const fieldLcp = asNumber(
    asRecord(expMetrics?.LARGEST_CONTENTFUL_PAINT_MS)?.percentile
  );
  const fieldInp = asNumber(
    asRecord(expMetrics?.INTERACTION_TO_NEXT_PAINT)?.percentile
  );
  const rawFieldCls = asNumber(
    asRecord(expMetrics?.CUMULATIVE_LAYOUT_SHIFT_SCORE)?.percentile
  );
  // CrUX API stores CLS percentile * 100 (e.g. 12 => 0.12). Normalize cleanly.
  const fieldCls =
    rawFieldCls !== null
      ? Math.round((rawFieldCls >= 1 ? rawFieldCls / 100 : rawFieldCls) * 1000) / 1000
      : null;

  const fieldAvailable = fieldLcp !== null || fieldInp !== null || fieldCls !== null;

  // Resource breakdowns from Lighthouse audits
  const resources = emptyResourceInsights();
  const networkRequestsAudit = asRecord(audits?.["network-requests"]);
  const networkItems = asAuditItems(networkRequestsAudit);
  let scriptBytesSum = 0;
  let foundScriptRequests = false;
  for (const item of networkItems) {
    const resourceType = asString(item.resourceType)?.toLowerCase();
    const transferSize =
      asNumber(item.transferSize) ?? asNumber(item.resourceSize) ?? 0;
    const itemUrl = asString(item.url);
    if (resourceType === "script" && itemUrl) {
      foundScriptRequests = true;
      scriptBytesSum += transferSize;
      if (transferSize >= 150_000) {
        resources.heavyScripts.push({
          url: itemUrl,
          totalBytes: Math.round(transferSize),
        });
      }
    }
  }
  const bootupAudit = asRecord(audits?.["bootup-time"]);
  for (const item of asAuditItems(bootupAudit)) {
    const itemUrl = asString(item.url);
    const total = asNumber(item.total);
    if (itemUrl && total !== null && total >= 350) {
      if (!resources.heavyScripts.some((s) => s.url === itemUrl)) {
        resources.heavyScripts.push({
          url: itemUrl,
          totalBytes: Math.round(asNumber(item.scripting) ?? 0),
        });
      }
    }
  }
  resources.totalScriptBytes = foundScriptRequests ? Math.round(scriptBytesSum) : null;

  const renderBlockingAudit = asRecord(audits?.["render-blocking-resources"]);
  for (const item of asAuditItems(renderBlockingAudit)) {
    const url = asString(item.url);
    const wastedMs = asNumber(item.wastedMs) ?? 0;
    if (url) {
      resources.renderBlockingItems.push({ url, wastedMs: Math.round(wastedMs) });
    }
  }

  const unusedJsDetails = asRecord(asRecord(audits?.["unused-javascript"])?.details);
  const unusedJsBytes = asNumber(unusedJsDetails?.overallSavingsBytes);
  resources.unusedJavascriptBytes =
    unusedJsBytes !== null ? Math.round(unusedJsBytes) : null;

  const unusedCssDetails = asRecord(asRecord(audits?.["unused-css-rules"])?.details);
  const unusedCssBytes = asNumber(unusedCssDetails?.overallSavingsBytes);
  resources.unusedCssBytes =
    unusedCssBytes !== null ? Math.round(unusedCssBytes) : null;

  const fontDisplayAudit = asRecord(audits?.["font-display"]);
  for (const item of asAuditItems(fontDisplayAudit)) {
    const url = asString(item.url);
    if (url) resources.fontDisplayIssues.push(url);
  }

  const compressionAudit = asRecord(audits?.["uses-text-compression"]);
  for (const item of asAuditItems(compressionAudit)) {
    const url = asString(item.url);
    if (url) resources.uncompressedResources.push(url);
  }

  const cacheAudit = asRecord(audits?.["uses-long-cache-ttl"]);
  for (const item of asAuditItems(cacheAudit)) {
    const url = asString(item.url);
    if (url) resources.weakCacheResources.push(url);
  }

  return {
    targetUrl: params.targetUrl,
    pageId: params.pageId,
    strategy: params.strategy,
    status: performanceScore !== null ? "measured" : "not_measured",
    notMeasuredReason:
      performanceScore !== null
        ? null
        : "PageSpeed Insights response lacked a numeric performance score.",
    lighthouseVersion,
    performanceScore,
    lab: {
      lcpMs: lcpMs !== null ? Math.round(lcpMs) : null,
      cls,
      tbtMs: tbtMs !== null ? Math.round(tbtMs) : null,
      fcpMs: fcpMs !== null ? Math.round(fcpMs) : null,
      speedIndexMs: speedIndexMs !== null ? Math.round(speedIndexMs) : null,
    },
    field: {
      available: fieldAvailable,
      lcpMs: fieldLcp !== null ? Math.round(fieldLcp) : null,
      inpMs: fieldInp !== null ? Math.round(fieldInp) : null,
      cls: fieldCls,
      overallCategory: asString(loadingExp?.overall_category),
    },
    resources,
    source: params.source,
    fetchedAt: params.fetchedAt,
  };
}

async function readRuntimeCache(cacheKey: string): Promise<{
  payload: unknown;
  fetchedAt: string;
} | null> {
  try {
    const cache = getCache({ namespace: "psi-v5" });
    const hit = await cache.get(cacheKey);
    if (hit && typeof hit === "object") {
      const rec = hit as { payload?: unknown; fetchedAt?: string };
      if (rec.payload) {
        return {
          payload: rec.payload,
          fetchedAt: rec.fetchedAt ?? new Date().toISOString(),
        };
      }
    }
  } catch {
    // Runtime cache unavailable outside Vercel Runtime — continue smoothly to Postgres/live PSI.
  }
  return null;
}

async function writeRuntimeCache(
  cacheKey: string,
  targetUrl: string,
  payload: unknown,
  fetchedAt: string
): Promise<void> {
  try {
    const cache = getCache({ namespace: "psi-v5" });
    await cache.set(
      cacheKey,
      { payload, fetchedAt },
      {
        name: targetUrl,
        tags: ["psi-telemetry"],
        ttl: PSI_CACHE_TTL_SECONDS,
      }
    );
  } catch {
    // Ignore runtime cache errors outside Vercel Runtime.
  }
}

export async function fetchPageSpeedForUrl(
  options: FetchPsiOptions
): Promise<PsiMetricSnapshot> {
  const normalizedUrl = normalizeUrlForCache(options.url);
  const pageId = options.pageId ?? null;
  const cacheKey = `psi:v1:${options.strategy}:${normalizedUrl}`;

  if (
    isNonRoutableForPsi(normalizedUrl) &&
    !options.allowLocalForTest &&
    !options.fetchFn
  ) {
    return {
      targetUrl: normalizedUrl,
      pageId,
      strategy: options.strategy,
      status: "not_measured",
      notMeasuredReason:
        "Loopback/private host is not publicly reachable by Google PageSpeed Insights.",
      lighthouseVersion: null,
      performanceScore: null,
      lab: { lcpMs: null, cls: null, tbtMs: null, fcpMs: null, speedIndexMs: null },
      field: {
        available: false,
        lcpMs: null,
        inpMs: null,
        cls: null,
        overallCategory: null,
      },
      resources: emptyResourceInsights(),
      source: "skipped_local",
      fetchedAt: null,
    };
  }

  // 1. Check Vercel Runtime Cache + Postgres cache store (unless bypassed)
  if (!options.bypassCache) {
    const runtimeHit = await readRuntimeCache(cacheKey);
    if (runtimeHit) {
      tryEmitMetric("psi.cache_hit", 1, {
        layer: "runtime",
        strategy: options.strategy,
      });
      return parsePsiPayload({
        payload: runtimeHit.payload,
        targetUrl: normalizedUrl,
        pageId,
        strategy: options.strategy,
        source: "psi_cache",
        fetchedAt: runtimeHit.fetchedAt,
      });
    }

    if (options.cacheStore) {
      try {
        const dbHit = await options.cacheStore.get(cacheKey);
        if (dbHit) {
          tryEmitMetric("psi.cache_hit", 1, {
            layer: "postgres",
            strategy: options.strategy,
          });
          await writeRuntimeCache(
            cacheKey,
            normalizedUrl,
            dbHit.payload,
            dbHit.fetchedAt
          );
          return parsePsiPayload({
            payload: dbHit.payload,
            targetUrl: normalizedUrl,
            pageId,
            strategy: options.strategy,
            source: "psi_cache",
            fetchedAt: dbHit.fetchedAt,
          });
        }
      } catch {
        // Cache read failure shouldn't block live PSI attempt.
      }
    }
  }

  const fetchImpl = options.fetchFn ?? fetch;
  const apiKey = options.apiKey !== undefined ? options.apiKey : getPageSpeedApiKey();
  const timeoutMs = options.timeoutMs ?? DEFAULT_PSI_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 1_200;

  const requestUrl = new URL(PSI_ENDPOINT);
  requestUrl.searchParams.set("url", normalizedUrl);
  requestUrl.searchParams.set("strategy", options.strategy);
  requestUrl.searchParams.append("category", "performance");
  if (apiKey) {
    requestUrl.searchParams.set("key", apiKey);
  }

  let lastFailureReason = "PageSpeed Insights request failed.";
  const startedAt = Date.now();

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0) {
      await sleep(retryDelayMs * attempt);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchImpl(requestUrl.toString(), {
        method: "GET",
        signal: controller.signal,
        headers: {
          accept: "application/json",
        },
      });
      clearTimeout(timer);

      if (res.ok) {
        const payload = (await res.json()) as unknown;
        const fetchedAt = new Date().toISOString();
        const parsed = parsePsiPayload({
          payload,
          targetUrl: normalizedUrl,
          pageId,
          strategy: options.strategy,
          source: "psi_live",
          fetchedAt,
        });

        tryEmitMetric("psi.request.duration_ms", Date.now() - startedAt, {
          strategy: options.strategy,
          outcome: parsed.status === "measured" ? "ok" : "empty",
        });

        if (parsed.status === "measured") {
          await writeRuntimeCache(cacheKey, normalizedUrl, payload, fetchedAt);
          if (options.cacheStore) {
            try {
              await options.cacheStore.set({
                cacheKey,
                targetUrl: normalizedUrl,
                strategy: options.strategy,
                lighthouseVersion: parsed.lighthouseVersion,
                payload,
                ttlSeconds: PSI_CACHE_TTL_SECONDS,
              });
            } catch {
              // Cache write errors do not invalidate live metrics.
            }
          }
        }
        return parsed;
      }

      const rawErrorText = await res.text().catch(() => "");
      const isQuotaOrRateLimit =
        res.status === 429 ||
        /quota|rateLimitExceeded|dailyLimitExceeded|RESOURCE_EXHAUSTED/i.test(
          rawErrorText
        );

      if (isQuotaOrRateLimit) {
        lastFailureReason = `PageSpeed Insights quota or rate limit exceeded (HTTP ${res.status}).`;
      } else {
        lastFailureReason = `PageSpeed Insights returned HTTP ${res.status}.`;
      }

      const isRetryable = res.status === 429 || res.status >= 500;
      if (!isRetryable || attempt === maxRetries) {
        break;
      }
    } catch (error) {
      clearTimeout(timer);
      const isAbort =
        error instanceof Error &&
        (error.name === "AbortError" || /timeout|aborted/i.test(error.message));
      lastFailureReason = isAbort
        ? `PageSpeed Insights request timed out after ${Math.round(timeoutMs / 1000)}s.`
        : `PageSpeed Insights network error: ${
            error instanceof Error ? error.message : String(error)
          }`;

      if (attempt === maxRetries) {
        break;
      }
    }
  }

  tryEmitMetric("psi.request.duration_ms", Date.now() - startedAt, {
    strategy: options.strategy,
    outcome: "failed",
  });

  return {
    targetUrl: normalizedUrl,
    pageId,
    strategy: options.strategy,
    status: "not_measured",
    notMeasuredReason: lastFailureReason,
    lighthouseVersion: null,
    performanceScore: null,
    lab: { lcpMs: null, cls: null, tbtMs: null, fcpMs: null, speedIndexMs: null },
    field: {
      available: false,
      lcpMs: null,
      inpMs: null,
      cls: null,
      overallCategory: null,
    },
    resources: emptyResourceInsights(),
    source: "psi_failed",
    fetchedAt: null,
  };
}

function buildResourceFindings(
  pages: AnalyzedPageInput[],
  metricsByUrl: Map<string, PsiMetricSnapshot[]>
): AnalyzerFindingDraft[] {
  const drafts: AnalyzerFindingDraft[] = [];

  for (const page of pages) {
    if (page.httpStatus <= 0 || page.httpStatus >= 400) continue;

    const pageUrl = page.finalUrl || page.url;
    const normalized = normalizeUrlForCache(pageUrl);
    const psiRuns = metricsByUrl.get(normalized) ?? [];
    const primaryPsi =
      psiRuns.find((m) => m.strategy === "mobile" && m.status === "measured") ??
      psiRuns.find((m) => m.status === "measured") ??
      null;

    const $ = cheerio.load(page.html);
    const headers = normalizeHeaders(page.headers);

    // 1. PERF-012: Heavy JavaScript payloads or excessive scripts
    const externalScripts = $("script[src]");
    const inlineScriptBytes = $("script:not([src])")
      .toArray()
      .reduce((acc, el) => acc + Buffer.byteLength($(el).text(), "utf8"), 0);
    const psiScriptBytes = primaryPsi?.resources.totalScriptBytes ?? null;
    const psiHeavyScripts = primaryPsi?.resources.heavyScripts ?? [];

    if (
      (psiScriptBytes !== null && psiScriptBytes > 300_000) ||
      psiHeavyScripts.length > 0 ||
      externalScripts.length > 10 ||
      inlineScriptBytes > 120_000
    ) {
      const meta = requireRuleMeta("PERF-012");
      const firstScriptHtml =
        $.html(externalScripts.first()) || '<script src="..."></script>';
      const evidenceParts: string[] = [];
      if (psiScriptBytes !== null) {
        evidenceParts.push(
          `Lighthouse measured ${Math.round(psiScriptBytes / 1024)} KB transferred JavaScript`
        );
      }
      if (psiHeavyScripts.length > 0) {
        evidenceParts.push(
          `heavy script: ${psiHeavyScripts[0].url} (${Math.round(psiHeavyScripts[0].totalBytes / 1024)} KB)`
        );
      }
      if (externalScripts.length > 10) {
        evidenceParts.push(
          `${externalScripts.length} external <script src> tags detected`
        );
      }
      if (inlineScriptBytes > 120_000) {
        evidenceParts.push(
          `${Math.round(inlineScriptBytes / 1024)} KB inline script payload`
        );
      }

      drafts.push({
        ruleId: meta.ruleId,
        category: "performance",
        severity: meta.defaultSeverity,
        confidence: primaryPsi ? "high" : "medium",
        effort: meta.effort,
        isScored: meta.isScored,
        measurementStatus: "measured",
        pageUrl,
        pageId: page.pageId,
        selector: "script",
        snippet: firstScriptHtml.slice(0, 220),
        screenshotPath: page.screenshotPath,
        evidence: `${evidenceParts.join("; ")}.`,
        whyItMatters: meta.whyItMatters,
        howToFix: meta.howToFix,
        codePatch: {
          language: "html",
          before: '<script src="/bundle.js"></script>',
          after: '<script src="/bundle.js" defer></script>',
        },
      });
    }

    // 2. PERF-013: Render-blocking stylesheets or synchronous <head> scripts
    const blockingHeadScripts = $("head script[src]")
      .toArray()
      .filter((el) => {
        const $el = $(el);
        const type = ($el.attr("type") ?? "").toLowerCase();
        return (
          $el.attr("defer") === undefined &&
          $el.attr("async") === undefined &&
          type !== "module"
        );
      });
    const psiBlocking = primaryPsi?.resources.renderBlockingItems ?? [];

    if (blockingHeadScripts.length > 0 || psiBlocking.length > 0) {
      const meta = requireRuleMeta("PERF-013");
      const firstNode = blockingHeadScripts[0];
      const snippet = firstNode
        ? $.html(firstNode).slice(0, 220)
        : `<link rel="stylesheet" href="${psiBlocking[0]?.url ?? ""}" />`;
      const evidence =
        psiBlocking.length > 0
          ? `Lighthouse reported ${psiBlocking.length} render-blocking resource(s), e.g. ${psiBlocking[0].url} (${psiBlocking[0].wastedMs}ms potential delay).`
          : `Found ${blockingHeadScripts.length} synchronous <script src> tag(s) in <head> without defer, async, or type="module".`;

      drafts.push({
        ruleId: meta.ruleId,
        category: "performance",
        severity: meta.defaultSeverity,
        confidence: "high",
        effort: meta.effort,
        isScored: meta.isScored,
        measurementStatus: "measured",
        pageUrl,
        pageId: page.pageId,
        selector:
          blockingHeadScripts.length > 0
            ? "head > script[src]"
            : "head > link[rel='stylesheet']",
        snippet,
        screenshotPath: page.screenshotPath,
        evidence,
        whyItMatters: meta.whyItMatters,
        howToFix: meta.howToFix,
        codePatch: {
          language: "html",
          before: snippet,
          after: '<script src="/app.js" defer></script>',
        },
      });
    }

    // 3. PERF-014: Unused JavaScript or CSS reported by Lighthouse
    const unusedJs = primaryPsi?.resources.unusedJavascriptBytes ?? 0;
    const unusedCss = primaryPsi?.resources.unusedCssBytes ?? 0;
    if (unusedJs > 50_000 || unusedCss > 35_000) {
      const meta = requireRuleMeta("PERF-014");
      drafts.push({
        ruleId: meta.ruleId,
        category: "performance",
        severity: meta.defaultSeverity,
        confidence: "high",
        effort: meta.effort,
        isScored: meta.isScored,
        measurementStatus: "measured",
        pageUrl,
        pageId: page.pageId,
        selector: "head",
        snippet: `unused-js=${Math.round(unusedJs / 1024)}KB; unused-css=${Math.round(unusedCss / 1024)}KB`,
        screenshotPath: page.screenshotPath,
        evidence: `Lighthouse detected ${Math.round(unusedJs / 1024)} KB unused JS and ${Math.round(unusedCss / 1024)} KB unused CSS during initial load.`,
        whyItMatters: meta.whyItMatters,
        howToFix: meta.howToFix,
      });
    }

    // 4. PERF-015: Web fonts missing font-display
    const googleFontMissingDisplay = $(
      'link[rel="stylesheet"][href*="fonts.googleapis.com"]'
    )
      .toArray()
      .filter((el) => {
        const href = $(el).attr("href") ?? "";
        return !/[?&]display=(swap|optional|fallback|block)\b/i.test(href);
      });
    const inlineFontFacesMissingDisplay = $("style")
      .toArray()
      .filter((el) => {
        const css = $(el).text();
        return /@font-face\s*\{/i.test(css) && !/font-display\s*:/i.test(css);
      });
    const psiFonts = primaryPsi?.resources.fontDisplayIssues ?? [];

    if (
      googleFontMissingDisplay.length > 0 ||
      inlineFontFacesMissingDisplay.length > 0 ||
      psiFonts.length > 0
    ) {
      const meta = requireRuleMeta("PERF-015");
      const targetNode =
        googleFontMissingDisplay[0] ?? inlineFontFacesMissingDisplay[0];
      const snippet = targetNode
        ? $.html(targetNode).slice(0, 220)
        : `Font URL: ${psiFonts[0] ?? ""}`;

      drafts.push({
        ruleId: meta.ruleId,
        category: "performance",
        severity: meta.defaultSeverity,
        confidence: "high",
        effort: meta.effort,
        isScored: meta.isScored,
        measurementStatus: "measured",
        pageUrl,
        pageId: page.pageId,
        selector:
          googleFontMissingDisplay.length > 0
            ? 'link[href*="fonts.googleapis.com"]'
            : "@font-face",
        snippet,
        screenshotPath: page.screenshotPath,
        evidence:
          psiFonts.length > 0
            ? `Lighthouse font-display audit flagged ${psiFonts.length} font file(s) missing font-display: swap/optional.`
            : "Web font stylesheet or @font-face block is missing font-display: swap/optional.",
        whyItMatters: meta.whyItMatters,
        howToFix: meta.howToFix,
      });
    }

    // 5. PERF-016: Compression check (PSI + explicit HTTP response check)
    const psiUncompressed = primaryPsi?.resources.uncompressedResources ?? [];
    const contentEncoding = headers["content-encoding"]?.toLowerCase() ?? "";
    const hasCompressedEncoding = /\b(br|gzip|deflate|zstd)\b/.test(contentEncoding);
    const hasHeaders = Object.keys(headers).length > 0;
    const staticUncompressed =
      hasHeaders &&
      (contentEncoding === "identity" ||
        (!hasCompressedEncoding && page.byteSize > 10_240));

    if (psiUncompressed.length > 0 || staticUncompressed) {
      const meta = requireRuleMeta("PERF-016");
      drafts.push({
        ruleId: meta.ruleId,
        category: "performance",
        severity: meta.defaultSeverity,
        confidence: psiUncompressed.length > 0 ? "high" : "medium",
        effort: meta.effort,
        isScored: meta.isScored,
        measurementStatus: "measured",
        pageUrl,
        pageId: page.pageId,
        selector: "http-header:content-encoding",
        snippet: `content-encoding: ${contentEncoding || "(omitted)"} (${Math.round(page.byteSize / 1024)} KB HTML)`,
        screenshotPath: page.screenshotPath,
        evidence:
          psiUncompressed.length > 0
            ? `Lighthouse flagged ${psiUncompressed.length} uncompressed text resource(s) (${psiUncompressed[0]}).`
            : `Document (${Math.round(page.byteSize / 1024)} KB) arrived without gzip or Brotli Content-Encoding.`,
        whyItMatters: meta.whyItMatters,
        howToFix: meta.howToFix,
      });
    }

    // 6. PERF-017: Cache-Control policy check
    const psiWeakCache = primaryPsi?.resources.weakCacheResources ?? [];
    const cacheControl = headers["cache-control"] ?? "";
    const missingCacheControl = hasHeaders && cacheControl.length === 0;

    if (psiWeakCache.length > 0 || missingCacheControl) {
      const meta = requireRuleMeta("PERF-017");
      drafts.push({
        ruleId: meta.ruleId,
        category: "performance",
        severity: meta.defaultSeverity,
        confidence: psiWeakCache.length > 0 ? "high" : "medium",
        effort: meta.effort,
        isScored: meta.isScored,
        measurementStatus: "measured",
        pageUrl,
        pageId: page.pageId,
        selector: "http-header:cache-control",
        snippet: cacheControl
          ? `cache-control: ${cacheControl} (weak asset TTL: ${psiWeakCache[0] ?? "static"})`
          : "cache-control: (omitted)",
        screenshotPath: page.screenshotPath,
        evidence:
          psiWeakCache.length > 0
            ? `Lighthouse identified ${psiWeakCache.length} static resource(s) served without long-lived cache TTL.`
            : "HTTP response omitted Cache-Control policy header.",
        whyItMatters: meta.whyItMatters,
        howToFix: meta.howToFix,
      });
    }
  }

  return drafts;
}

export const PERFORMANCE_RULES: readonly RegisteredRule[] = [
  "PERF-012",
  "PERF-013",
  "PERF-014",
  "PERF-015",
  "PERF-016",
  "PERF-017",
].map((ruleId) => ({
  meta: requireRuleMeta(ruleId),
  evaluate: (context: AnalyzerSiteContext) =>
    buildResourceFindings(context.pages, new Map()).filter((f) => f.ruleId === ruleId),
}));

/**
 * Executes PageSpeed Insights telemetry (mobile & desktop) on homepage + up to 4
 * key crawled pages, captures real Lighthouse version + Lab vs CrUX Field data,
 * and returns deterministic PERF-012..017 resource findings.
 */
export async function runPerformanceAnalyzer(
  context: AnalyzerSiteContext,
  options: PerformanceRunOptions = {}
): Promise<PerformanceRunResult> {
  const strategies = options.strategies ?? ["mobile", "desktop"];
  const keyPages = selectPsiKeyPages(
    context.pages,
    options.maxKeyPages ?? MAX_PSI_KEY_PAGES
  );

  const metrics: PsiMetricSnapshot[] = [];
  const metricsByUrl = new Map<string, PsiMetricSnapshot[]>();

  for (const page of keyPages) {
    const pageUrl = page.finalUrl || page.url;
    const normalized = normalizeUrlForCache(pageUrl);
    for (const strategy of strategies) {
      const snap = await fetchPageSpeedForUrl({
        url: pageUrl,
        pageId: page.pageId,
        strategy,
        apiKey: options.apiKey,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        retryDelayMs: options.retryDelayMs,
        cacheStore: options.cacheStore,
        fetchFn: options.fetchFn,
        allowLocalForTest: options.allowLocalForTest,
        bypassCache: options.bypassCache,
      });
      metrics.push(snap);
      const list = metricsByUrl.get(normalized) ?? [];
      list.push(snap);
      metricsByUrl.set(normalized, list);
    }
  }

  const measuredSnapshots = metrics.filter(
    (m) => m.status === "measured" && m.performanceScore !== null
  );
  const psiFailureOccurred = metrics.some((m) => m.source === "psi_failed");
  const allSkippedLocal =
    metrics.length > 0 && metrics.every((m) => m.source === "skipped_local");

  let performanceScore: number | null = null;
  if (measuredSnapshots.length > 0) {
    // Average across measured PSI runs, giving homepage ("/") slight weight or simple clean mean across measured runs.
    const sum = measuredSnapshots.reduce(
      (acc, m) => acc + (m.performanceScore ?? 0),
      0
    );
    performanceScore = Math.round(sum / measuredSnapshots.length);
  }

  const lighthouseVersion =
    measuredSnapshots.find((m) => m.lighthouseVersion)?.lighthouseVersion ?? null;

  const status: "measured" | "not_measured" =
    performanceScore !== null ? "measured" : "not_measured";

  let notMeasuredReason: string | null = null;
  if (status === "not_measured") {
    if (keyPages.length === 0) {
      notMeasuredReason =
        "No HTTP 2xx/3xx pages available for PageSpeed Insights telemetry.";
    } else if (allSkippedLocal) {
      notMeasuredReason =
        "Local/private fixture URLs are not reachable by external Google PageSpeed Insights.";
    } else {
      notMeasuredReason =
        metrics.find((m) => m.notMeasuredReason)?.notMeasuredReason ??
        "PageSpeed Insights telemetry could not be measured.";
    }
  }

  const findings = buildResourceFindings(context.pages, metricsByUrl);

  return {
    metrics,
    findings,
    lighthouseVersion,
    performanceScore,
    status,
    notMeasuredReason,
    psiFailureOccurred,
  };
}
