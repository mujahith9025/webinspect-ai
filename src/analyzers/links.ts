import * as cheerio from "cheerio";
import { getRuleMeta } from "@/analyzers/registry";
import type {
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  LinkProbeResult,
  RegisteredRule,
} from "@/analyzers/types";
import { pinnedFetch } from "@/features/crawler/guard";

type PinnedFetchResult = Awaited<ReturnType<typeof pinnedFetch>>;
type RedirectHop = LinkProbeResult["redirectChain"][number];

const DEFAULT_PROBE_TIMEOUT_MS = 8_000;
const DEFAULT_PROBE_MAX_BYTES = 256 * 1024;
const DEFAULT_PROBE_CONCURRENCY = 6;

const HEAD_FALLBACK_STATUSES = new Set([400, 403, 405, 406, 501]);
const BOT_BLOCK_STATUSES = new Set([403, 429]);
const BOT_BLOCK_BODY_PATTERNS: readonly RegExp[] = [
  /access denied/i,
  /attention required/i,
  /verify you are human/i,
  /bot protection/i,
];

interface CollectedLinkTarget {
  baseUrl: string;
  sourcePages: string[];
  fragments: string[];
}

interface SamePageMissingAnchor {
  pageUrl: string;
  pageId: string | null;
  fragment: string;
  snippet: string;
}

function getRequiredRuleMeta(ruleId: string) {
  const meta = getRuleMeta(ruleId);
  if (!meta) {
    throw new Error(`Rule metadata not found in registry for ${ruleId}`);
  }
  return meta;
}

function splitTargetUrl(
  rawUrl: string,
  baseSourceUrl?: string
): { baseUrl: string; fragment: string | null } {
  const trimmed = rawUrl.trim();
  const hashIndex = trimmed.indexOf("#");
  const rawBase = hashIndex === -1 ? trimmed : trimmed.slice(0, hashIndex);
  const rawFragment = hashIndex === -1 ? "" : trimmed.slice(hashIndex + 1);
  const fragment = rawFragment.length > 0 ? rawFragment : null;

  if (/^https?:\/\//i.test(rawBase)) {
    return { baseUrl: rawBase, fragment };
  }

  if (baseSourceUrl && trimmed.length > 0) {
    try {
      const resolved = new URL(trimmed, baseSourceUrl);
      resolved.hash = "";
      return { baseUrl: resolved.toString(), fragment };
    } catch {
      // Fall back to raw base when URL parsing fails so guard/fetcher can report it.
    }
  }

  return { baseUrl: rawBase, fragment };
}

function stripHash(rawUrl: string): string {
  const idx = rawUrl.indexOf("#");
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

function normalizeHeaders(
  headers: Record<string, string> | undefined
): Record<string, string> {
  const normalized: Record<string, string> = {};
  if (!headers) return normalized;
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      normalized[key.toLowerCase()] = value;
    }
  }
  return normalized;
}

function isBotBlockedResponse(params: {
  status: number;
  headers: Record<string, string>;
  body: string;
}): boolean {
  if (BOT_BLOCK_STATUSES.has(params.status)) {
    return true;
  }

  const headers = normalizeHeaders(params.headers);
  if (headers["cf-mitigated"]) {
    return true;
  }
  if (headers["x-datadome"] || headers["x-datadome-cid"]) {
    return true;
  }
  if (headers["server"] && /\bwaf\b/i.test(headers["server"])) {
    return true;
  }

  if (params.body) {
    for (const pattern of BOT_BLOCK_BODY_PATTERNS) {
      if (pattern.test(params.body)) {
        return true;
      }
    }
  }

  return false;
}

function detectRedirectLoop(chain: RedirectHop[]): boolean {
  const seen = new Set<string>();
  for (const hop of chain) {
    seen.add(hop.fromUrl);
    if (seen.has(hop.toUrl)) {
      return true;
    }
  }
  return false;
}

function collectHtmlAnchors(html: string): Set<string> {
  const anchors = new Set<string>();
  if (!html) return anchors;
  const $ = cheerio.load(html);
  $("[id]").each((_, el) => {
    const id = $(el).attr("id");
    if (id) anchors.add(id);
  });
  $("a[name]").each((_, el) => {
    const name = $(el).attr("name");
    if (name) anchors.add(name);
  });
  return anchors;
}

function hasMatchingAnchor(anchors: Set<string>, rawFragment: string): boolean {
  if (rawFragment.toLowerCase() === "top") {
    return true;
  }
  if (anchors.has(rawFragment)) {
    return true;
  }
  try {
    const decoded = decodeURIComponent(rawFragment);
    if (anchors.has(decoded)) {
      return true;
    }
  } catch {
    // Malformed percent-encoding; exact match already checked.
  }
  return false;
}

function isLikelyHtmlResponse(headers: Record<string, string>): boolean {
  const normalized = normalizeHeaders(headers);
  const contentType = normalized["content-type"];
  if (!contentType) return true;
  return (
    contentType.toLowerCase().includes("text/html") ||
    contentType.toLowerCase().includes("application/xhtml+xml")
  );
}

function addUnique(list: string[], value: string): void {
  if (value && !list.includes(value)) {
    list.push(value);
  }
}

function collectTargetsFromPages(
  pages: AnalyzerSiteContext["pages"]
): CollectedLinkTarget[] {
  const targetMap = new Map<string, CollectedLinkTarget>();

  for (const page of pages) {
    const pageSourceUrl = page.finalUrl || page.url;
    const links = page.extracted?.links ?? [];

    for (const link of links) {
      const sourcePage = link.sourceUrl || pageSourceUrl;
      const { baseUrl, fragment } = splitTargetUrl(link.targetUrl, pageSourceUrl);
      if (!baseUrl) continue;

      let entry = targetMap.get(baseUrl);
      if (!entry) {
        entry = { baseUrl, sourcePages: [], fragments: [] };
        targetMap.set(baseUrl, entry);
      }

      addUnique(entry.sourcePages, sourcePage);
      if (fragment) {
        addUnique(entry.fragments, fragment);
      }
    }
  }

  return Array.from(targetMap.values());
}

function buildCrawledHtmlIndex(
  pages: AnalyzerSiteContext["pages"]
): Map<string, string> {
  const htmlByUrl = new Map<string, string>();
  for (const page of pages) {
    if (!page.html) continue;
    if (page.url) {
      htmlByUrl.set(stripHash(page.url), page.html);
    }
    if (page.finalUrl) {
      htmlByUrl.set(stripHash(page.finalUrl), page.html);
    }
  }
  return htmlByUrl;
}

function formatErrorReason(result: Extract<PinnedFetchResult, { ok: false }>): string {
  const reason = result.reason?.trim();
  if (!reason) return result.code;
  return reason.includes(result.code) ? reason : `${result.code}: ${reason}`;
}

async function probeSingleTarget(params: {
  target: CollectedLinkTarget;
  fetcher: typeof pinnedFetch;
  guardOptions?: AnalyzerSiteContext["guardOptions"];
  crawledHtmlByUrl: Map<string, string>;
}): Promise<LinkProbeResult> {
  const { target, fetcher, guardOptions, crawledHtmlByUrl } = params;

  const headResult = await fetcher({
    url: target.baseUrl,
    method: "HEAD",
    timeoutMs: DEFAULT_PROBE_TIMEOUT_MS,
    maxBytes: DEFAULT_PROBE_MAX_BYTES,
    guardOptions,
  });

  let finalResult: PinnedFetchResult = headResult;
  let methodUsed: LinkProbeResult["methodUsed"] = "HEAD";

  const knownCrawledHtml =
    crawledHtmlByUrl.get(target.baseUrl) ??
    (headResult.ok ? crawledHtmlByUrl.get(stripHash(headResult.finalUrl)) : undefined);

  const headRejectedStatus =
    headResult.ok && HEAD_FALLBACK_STATUSES.has(headResult.status);
  const needsFragmentHtmlFetch =
    headResult.ok &&
    headResult.status < 400 &&
    target.fragments.length > 0 &&
    !knownCrawledHtml &&
    !isBotBlockedResponse({
      status: headResult.status,
      headers: headResult.headers,
      body: headResult.body,
    });

  if (headRejectedStatus || needsFragmentHtmlFetch) {
    const getResult = await fetcher({
      url: target.baseUrl,
      method: "GET",
      timeoutMs: DEFAULT_PROBE_TIMEOUT_MS,
      maxBytes: DEFAULT_PROBE_MAX_BYTES,
      guardOptions,
    });

    if (getResult) {
      if (!getResult.ok && getResult.code === "RESPONSE_TOO_LARGE" && headResult.ok) {
        // Target responded with a large payload (e.g., media/PDF); preserve HEAD result.
        finalResult = headResult;
      } else {
        finalResult = getResult;
        methodUsed = "GET";
      }
    }
  }

  if (!finalResult.ok) {
    if (finalResult.code === "TOO_MANY_REDIRECTS") {
      return {
        targetUrl: target.baseUrl,
        methodUsed,
        outcome: "redirect",
        statusCode: finalResult.status ?? null,
        redirectChain: finalResult.redirectChain,
        hasRedirectLoop: true,
        errorReason: formatErrorReason(finalResult),
        sourcePages: target.sourcePages,
      };
    }

    if (finalResult.code === "RESPONSE_TOO_LARGE") {
      const status = finalResult.status ?? null;
      if (status !== null && status >= 400) {
        const botBlocked = BOT_BLOCK_STATUSES.has(status);
        return {
          targetUrl: target.baseUrl,
          methodUsed,
          outcome: botBlocked ? "unverified" : "broken",
          statusCode: status,
          redirectChain: finalResult.redirectChain,
          ...(botBlocked ? { botBlocked: true } : {}),
          sourcePages: target.sourcePages,
        };
      }
      return {
        targetUrl: target.baseUrl,
        methodUsed,
        outcome: finalResult.redirectChain.length >= 2 ? "redirect" : "ok",
        statusCode: status ?? 200,
        redirectChain: finalResult.redirectChain,
        sourcePages: target.sourcePages,
      };
    }

    return {
      targetUrl: target.baseUrl,
      methodUsed,
      outcome: "broken",
      statusCode: finalResult.status ?? null,
      redirectChain: finalResult.redirectChain,
      errorReason: formatErrorReason(finalResult),
      sourcePages: target.sourcePages,
    };
  }

  const botBlocked = isBotBlockedResponse({
    status: finalResult.status,
    headers: finalResult.headers,
    body: finalResult.body,
  });

  if (botBlocked) {
    return {
      targetUrl: target.baseUrl,
      methodUsed,
      outcome: "unverified",
      statusCode: finalResult.status,
      redirectChain: finalResult.redirectChain,
      botBlocked: true,
      sourcePages: target.sourcePages,
    };
  }

  if (finalResult.status >= 400) {
    return {
      targetUrl: target.baseUrl,
      methodUsed,
      outcome: "broken",
      statusCode: finalResult.status,
      redirectChain: finalResult.redirectChain,
      botBlocked: false,
      sourcePages: target.sourcePages,
    };
  }

  const hasRedirectLoop = detectRedirectLoop(finalResult.redirectChain);

  let missingAnchor: string | null = null;
  if (target.fragments.length > 0) {
    const targetHtml =
      (methodUsed === "GET" &&
      finalResult.body &&
      isLikelyHtmlResponse(finalResult.headers)
        ? finalResult.body
        : undefined) ??
      crawledHtmlByUrl.get(stripHash(finalResult.finalUrl)) ??
      knownCrawledHtml;

    if (targetHtml !== undefined) {
      const anchors = collectHtmlAnchors(targetHtml);
      const missing = target.fragments.filter(
        (fragment) => !hasMatchingAnchor(anchors, fragment)
      );
      if (missing.length > 0) {
        missingAnchor = missing.join(", ");
      }
    }
  }

  const isRedirect = hasRedirectLoop || finalResult.redirectChain.length >= 2;

  return {
    targetUrl: target.baseUrl,
    methodUsed,
    outcome: isRedirect ? "redirect" : "ok",
    statusCode: finalResult.status,
    redirectChain: finalResult.redirectChain,
    ...(hasRedirectLoop ? { hasRedirectLoop: true } : {}),
    ...(missingAnchor ? { missingAnchor } : {}),
    sourcePages: target.sourcePages,
  };
}

/**
 * Probes every unique base target URL discovered across crawled pages using
 * HEAD first with automatic GET fallback, bot-block classification, redirect
 * chain/loop tracking, and `#fragment` anchor verification.
 */
export async function probeLinksForSite(
  ctx: Pick<AnalyzerSiteContext, "pages" | "guardOptions">,
  options?: { fetcher?: typeof pinnedFetch; concurrency?: number }
): Promise<Map<string, LinkProbeResult>> {
  const fetcher = options?.fetcher ?? pinnedFetch;
  const requestedConcurrency = options?.concurrency ?? DEFAULT_PROBE_CONCURRENCY;
  const concurrency = Math.max(1, Math.floor(requestedConcurrency));

  const targets = collectTargetsFromPages(ctx.pages);
  const results = new Map<string, LinkProbeResult>();
  if (targets.length === 0) {
    return results;
  }

  const crawledHtmlByUrl = buildCrawledHtmlIndex(ctx.pages);
  const probeOutputs = new Array<LinkProbeResult>(targets.length);
  let nextIndex = 0;

  const workerCount = Math.min(concurrency, targets.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        if (currentIndex >= targets.length) {
          return;
        }
        probeOutputs[currentIndex] = await probeSingleTarget({
          target: targets[currentIndex],
          fetcher,
          guardOptions: ctx.guardOptions,
          crawledHtmlByUrl,
        });
      }
    })
  );

  for (const output of probeOutputs) {
    results.set(output.targetUrl, output);
  }

  return results;
}

function escapeAttributeValue(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatSourcePageCount(count: number): string {
  return `${count} source page${count === 1 ? "" : "s"}`;
}

function resolvePrimaryPageContext(
  ctx: AnalyzerSiteContext,
  probe: LinkProbeResult,
  preferFragment?: string | null
): {
  sourcePages: string[];
  pageUrl: string;
  pageId: string | null;
  selector: string;
  snippet: string;
} {
  const sourcePages = Array.from(new Set(probe.sourcePages.filter(Boolean)));
  const fallbackPageUrl =
    ctx.pages[0]?.finalUrl || ctx.pages[0]?.url || ctx.origin || probe.targetUrl;
  const pageUrl = sourcePages[0] ?? fallbackPageUrl;

  const matchedPage =
    ctx.pages.find(
      (page) =>
        page.finalUrl === pageUrl ||
        page.url === pageUrl ||
        stripHash(page.finalUrl || page.url) === stripHash(pageUrl)
    ) ?? null;

  let matchedHref = preferFragment
    ? `${probe.targetUrl}#${preferFragment.replace(/^#/, "")}`
    : probe.targetUrl;
  let matchedAnchorText = matchedHref;

  for (const page of ctx.pages) {
    const pageSourceUrl = page.finalUrl || page.url;
    for (const link of page.extracted?.links ?? []) {
      const { baseUrl, fragment } = splitTargetUrl(link.targetUrl, pageSourceUrl);
      if (baseUrl !== probe.targetUrl) continue;
      if (preferFragment && fragment !== preferFragment.replace(/^#/, "")) {
        continue;
      }
      matchedHref = link.targetUrl;
      matchedAnchorText = link.anchorText || link.targetUrl;
      break;
    }
    if (matchedHref !== probe.targetUrl || !preferFragment) {
      if (matchedAnchorText !== matchedHref) break;
    }
  }

  return {
    sourcePages: sourcePages.length > 0 ? sourcePages : [pageUrl],
    pageUrl,
    pageId: matchedPage?.pageId ?? null,
    selector: `a[href="${escapeAttributeValue(matchedHref)}"]`,
    snippet: `<a href="${escapeAttributeValue(matchedHref)}">${escapeHtmlText(matchedAnchorText)}</a>`,
  };
}

function formatRedirectChainSummary(probe: LinkProbeResult): string {
  if (probe.redirectChain.length === 0) {
    return probe.targetUrl;
  }
  const parts = [probe.redirectChain[0].fromUrl];
  for (const hop of probe.redirectChain) {
    parts.push(`(${hop.status}) -> ${hop.toUrl}`);
  }
  return parts.join(" ");
}

function collectSamePageMissingAnchors(
  ctx: AnalyzerSiteContext,
  existingProbes: Map<string, LinkProbeResult>
): SamePageMissingAnchor[] {
  const missing: SamePageMissingAnchor[] = [];

  for (const page of ctx.pages) {
    if (!page.html) continue;
    const pageUrl = page.finalUrl || page.url;
    const basePageUrl = stripHash(pageUrl);
    const existingProbe = existingProbes.get(basePageUrl);
    const alreadyReported = new Set(
      (existingProbe?.missingAnchor ?? "")
        .split(",")
        .map((item) => item.trim().replace(/^#/, ""))
        .filter(Boolean)
    );

    const anchors = collectHtmlAnchors(page.html);
    const $ = cheerio.load(page.html);
    const seenFragments = new Set<string>();

    $('a[href^="#"]').each((_, el) => {
      const href = $(el).attr("href")?.trim() ?? "";
      if (href.length <= 1) return;
      const fragment = href.slice(1);
      if (seenFragments.has(fragment) || alreadyReported.has(fragment)) {
        return;
      }
      seenFragments.add(fragment);

      if (!hasMatchingAnchor(anchors, fragment)) {
        const text = $(el).text().replace(/\s+/g, " ").trim() || href;
        missing.push({
          pageUrl,
          pageId: page.pageId,
          fragment,
          snippet: `<a href="${escapeAttributeValue(href)}">${escapeHtmlText(text)}</a>`,
        });
      }
    });
  }

  return missing;
}

async function ensureLinkProbes(
  ctx: AnalyzerSiteContext
): Promise<Map<string, LinkProbeResult>> {
  if (ctx.linkProbes) {
    return ctx.linkProbes;
  }
  return probeLinksForSite(ctx);
}

function buildFindingFromMeta(
  ruleId: string,
  fields: Omit<
    AnalyzerFindingDraft,
    | "ruleId"
    | "category"
    | "effort"
    | "isScored"
    | "measurementStatus"
    | "automatedCheck"
    | "whyItMatters"
    | "howToFix"
    | "severity"
  > & {
    severity?: AnalyzerFindingDraft["severity"];
  }
): AnalyzerFindingDraft {
  const meta = getRequiredRuleMeta(ruleId);
  return {
    ruleId,
    category: "links",
    severity: fields.severity ?? meta.defaultSeverity,
    confidence: fields.confidence,
    effort: meta.effort,
    isScored: meta.isScored,
    measurementStatus: "measured",
    automatedCheck: meta.automated,
    pageUrl: fields.pageUrl,
    pageId: fields.pageId,
    selector: fields.selector,
    snippet: fields.snippet,
    highlightToken: fields.highlightToken ?? null,
    sourcePages: fields.sourcePages,
    ...(fields.manualReviewRequired && fields.manualReviewRequired.length > 0
      ? { manualReviewRequired: fields.manualReviewRequired }
      : {}),
    evidence: fields.evidence,
    whyItMatters: meta.whyItMatters,
    howToFix: meta.howToFix,
  };
}

/**
 * Deterministic Broken Links rules (`LNK-007` .. `LNK-011`).
 */
export const LINKS_RULES: RegisteredRule<AnalyzerSiteContext>[] = [
  {
    meta: getRequiredRuleMeta("LNK-007"),
    async evaluate(ctx) {
      const probes = await ensureLinkProbes(ctx);
      const findings: AnalyzerFindingDraft[] = [];

      for (const probe of probes.values()) {
        if (
          probe.outcome !== "broken" ||
          probe.botBlocked ||
          probe.statusCode === null ||
          probe.statusCode < 400
        ) {
          continue;
        }

        const primary = resolvePrimaryPageContext(ctx, probe);
        findings.push(
          buildFindingFromMeta("LNK-007", {
            confidence: "high",
            pageUrl: primary.pageUrl,
            pageId: primary.pageId,
            selector: primary.selector,
            snippet: primary.snippet,
            highlightToken: probe.targetUrl,
            sourcePages: primary.sourcePages,
            evidence: `Target ${probe.targetUrl} returned HTTP ${probe.statusCode} (${probe.methodUsed}) across ${formatSourcePageCount(primary.sourcePages.length)}.`,
          })
        );
      }

      return findings;
    },
  },
  {
    meta: getRequiredRuleMeta("LNK-008"),
    async evaluate(ctx) {
      const probes = await ensureLinkProbes(ctx);
      const findings: AnalyzerFindingDraft[] = [];

      for (const probe of probes.values()) {
        if (
          probe.outcome !== "broken" ||
          probe.botBlocked ||
          (probe.statusCode !== null && probe.statusCode >= 400)
        ) {
          continue;
        }

        const primary = resolvePrimaryPageContext(ctx, probe);
        const detail = probe.errorReason || "Unreachable link target";
        findings.push(
          buildFindingFromMeta("LNK-008", {
            confidence: "high",
            pageUrl: primary.pageUrl,
            pageId: primary.pageId,
            selector: primary.selector,
            snippet: primary.snippet,
            highlightToken: probe.targetUrl,
            sourcePages: primary.sourcePages,
            evidence: `Target ${probe.targetUrl} failed verification (${detail}) across ${formatSourcePageCount(primary.sourcePages.length)}.`,
          })
        );
      }

      return findings;
    },
  },
  {
    meta: getRequiredRuleMeta("LNK-009"),
    async evaluate(ctx) {
      const probes = await ensureLinkProbes(ctx);
      const findings: AnalyzerFindingDraft[] = [];

      for (const probe of probes.values()) {
        const hasChainOrLoop =
          probe.outcome === "redirect" ||
          Boolean(probe.hasRedirectLoop) ||
          probe.redirectChain.length >= 2;
        if (!hasChainOrLoop) {
          continue;
        }

        const primary = resolvePrimaryPageContext(ctx, probe);
        const hopSummary = formatRedirectChainSummary(probe);
        const reasonLabel = probe.hasRedirectLoop
          ? "Redirect loop detected"
          : `Redirect chain (${probe.redirectChain.length} hops)`;

        findings.push(
          buildFindingFromMeta("LNK-009", {
            confidence: "high",
            pageUrl: primary.pageUrl,
            pageId: primary.pageId,
            selector: primary.selector,
            snippet: primary.snippet,
            highlightToken: probe.targetUrl,
            sourcePages: primary.sourcePages,
            evidence: `${reasonLabel} for ${probe.targetUrl}: ${hopSummary} across ${formatSourcePageCount(primary.sourcePages.length)}.`,
          })
        );
      }

      return findings;
    },
  },
  {
    meta: getRequiredRuleMeta("LNK-010"),
    async evaluate(ctx) {
      const probes = await ensureLinkProbes(ctx);
      const findings: AnalyzerFindingDraft[] = [];

      for (const probe of probes.values()) {
        if (!probe.missingAnchor) {
          continue;
        }

        const formattedFragments = probe.missingAnchor
          .split(",")
          .map((item) => item.trim().replace(/^#/, ""))
          .filter(Boolean)
          .map((item) => `#${item}`);
        const firstFragment = formattedFragments[0]?.slice(1) ?? probe.missingAnchor;
        const primary = resolvePrimaryPageContext(ctx, probe, firstFragment);
        const fragmentDisplay =
          formattedFragments.length > 0
            ? formattedFragments.join(", ")
            : `#${probe.missingAnchor.replace(/^#/, "")}`;

        findings.push(
          buildFindingFromMeta("LNK-010", {
            confidence: "high",
            pageUrl: primary.pageUrl,
            pageId: primary.pageId,
            selector: primary.selector,
            snippet: primary.snippet,
            highlightToken: `${probe.targetUrl}${formattedFragments[0] ?? ""}`,
            sourcePages: primary.sourcePages,
            evidence: `Missing fragment target ${fragmentDisplay} on ${probe.targetUrl} across ${formatSourcePageCount(primary.sourcePages.length)}.`,
          })
        );
      }

      for (const item of collectSamePageMissingAnchors(ctx, probes)) {
        const hashHref = `#${item.fragment}`;
        findings.push(
          buildFindingFromMeta("LNK-010", {
            confidence: "high",
            pageUrl: item.pageUrl,
            pageId: item.pageId,
            selector: `a[href="${escapeAttributeValue(hashHref)}"]`,
            snippet: item.snippet,
            highlightToken: hashHref,
            sourcePages: [item.pageUrl],
            evidence: `Missing same-page fragment target ${hashHref} on ${item.pageUrl} (1 source page).`,
          })
        );
      }

      return findings;
    },
  },
  {
    meta: getRequiredRuleMeta("LNK-011"),
    async evaluate(ctx) {
      const meta = getRequiredRuleMeta("LNK-011");
      const probes = await ensureLinkProbes(ctx);
      const findings: AnalyzerFindingDraft[] = [];

      for (const probe of probes.values()) {
        if (probe.outcome !== "unverified" && !probe.botBlocked) {
          continue;
        }

        const primary = resolvePrimaryPageContext(ctx, probe);
        const statusLabel =
          probe.statusCode !== null ? `HTTP ${probe.statusCode}` : "challenge response";

        findings.push(
          buildFindingFromMeta("LNK-011", {
            severity: "low",
            confidence: "medium",
            pageUrl: primary.pageUrl,
            pageId: primary.pageId,
            selector: primary.selector,
            snippet: primary.snippet,
            highlightToken: probe.targetUrl,
            sourcePages: primary.sourcePages,
            manualReviewRequired: [...meta.manualReviewNotes],
            evidence: `Target ${probe.targetUrl} returned ${statusLabel} (bot-protected) across ${formatSourcePageCount(primary.sourcePages.length)}; marked unverified (not broken).`,
          })
        );
      }

      return findings;
    },
  },
];

/**
 * Evaluates all Broken Links rules (`LNK-007` .. `LNK-011`) for an audited site,
 * probing discovered links if `ctx.linkProbes` has not already been populated.
 */
export async function runLinksAnalyzer(
  ctx: AnalyzerSiteContext
): Promise<AnalyzerFindingDraft[]> {
  const linkProbes = await ensureLinkProbes(ctx);
  const enrichedCtx: AnalyzerSiteContext =
    ctx.linkProbes === linkProbes ? ctx : { ...ctx, linkProbes };

  const findings: AnalyzerFindingDraft[] = [];
  for (const rule of LINKS_RULES) {
    const ruleFindings = await rule.evaluate(enrichedCtx);
    findings.push(...ruleFindings);
  }
  return findings;
}
