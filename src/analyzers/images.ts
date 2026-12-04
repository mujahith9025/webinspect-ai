import * as cheerio from "cheerio";
import { getRuleMeta } from "@/analyzers/registry";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  ImageProbeResult,
  RegisteredRule,
  RenderedImageMetric,
} from "@/analyzers/types";
import { pinnedFetch } from "@/features/crawler/guard";

const IMAGE_PROBE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_PROBE_TIMEOUT_MS = 8_000;
const OVERSIZED_IMAGE_BYTES = 200 * 1024;
const LEGACY_FORMAT_MIN_BYTES = 40 * 1024;
const PROBE_CONCURRENCY = 6;
const MAX_SNIPPET_LENGTH = 480;

const SKIPPED_IMAGE_SCHEME_RE = /^(?:javascript|about):/i;
const PIXEL_DIMENSION_RE = /^\s*(\d+)(?:px)?\s*$/i;
const VALID_LOADING_VALUES = new Set(["lazy", "eager", "auto"]);

const FILENAME_EXT_ALT_RE = /\.(?:jpe?g|png|webp|gif|svg|avif|bmp|tiff?|ico|heic)$/i;
const CAMERA_OR_GENERATED_ALT_RE = /^(?:img|dscn?|pxl|mvi|mov|vid)[_-][a-z0-9_-]+$/i;
const NUMBERED_MEDIA_ALT_RE =
  /^(?:img|dscn?|pxl|screenshot|screen[\s_-]?shot|image|photo|picture|pic|untitled|figure|fig|graphic|asset|media|upload|file|attachment|banner|hero|thumb|thumbnail)[\s_-]*\d+(?:[\s_.-]*\d+)*$/i;
const SCREENSHOT_DATE_ALT_RE =
  /^(?:screenshot|screen[\s_-]?shot)[\s_-]*(?:\d{4}|\d{1,2}[-_./]\d{1,2}|at\s+\d)/i;
const BOILERPLATE_ALT_RE =
  /^(?:image|img|photo|photograph|picture|pic|untitled|placeholder|thumbnail|thumb|graphic|spacer|divider|no[\s_-]?image|alt[\s_-]?text|insert[\s_-]?alt|description|img[\s_-]?placeholder|(?:image|photo|picture)\s+of)$/i;
const URL_LIKE_ALT_RE = /^(?:https?:\/\/|\/(?:uploads|images|assets)\/|[a-z]:\\)/i;

const MODERN_MIME_TYPES = new Set(["image/webp", "image/avif", "image/svg+xml"]);
const MODERN_EXTENSIONS = new Set(["webp", "avif", "svg"]);

type LegacyFormatKind = "bmp" | "gif" | "jpg" | "jpeg" | "png";

interface CandidateImage {
  pageUrl: string;
  pageId: string | null;
  screenshotPath: string | null;
  rawSrc: string;
  resolvedSrc: string;
  selector: string;
  snippet: string;
  highlightToken: string;
  altAttr: string | undefined;
  hasAlt: boolean;
  isDecorative: boolean;
  width: number | null;
  height: number | null;
  rawLoading: string | undefined;
  isInHeaderOrHero: boolean;
  isFirstContentImage: boolean;
  renderedImg: RenderedImageMetric | null;
  probe: ImageProbeResult | null;
}

function getRequiredRuleMeta(ruleId: string) {
  const meta = getRuleMeta(ruleId);
  if (!meta) {
    throw new Error(`Missing rule metadata in RULE_REGISTRY for ${ruleId}`);
  }
  return meta;
}

function truncateSnippet(raw: string): string {
  const compact = raw.trim();
  if (compact.length <= MAX_SNIPPET_LENGTH) return compact;
  return `${compact.slice(0, MAX_SNIPPET_LENGTH - 3)}...`;
}

function parsePixelDimension(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = raw.match(PIXEL_DIMENSION_RE);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function resolveImageSrc(rawSrc: string, baseUrl: string): string {
  const trimmed = rawSrc.trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase().startsWith("data:")) {
    return trimmed;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

function parseContentType(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const normalized = headerValue.split(";")[0]?.trim().toLowerCase();
  return normalized || null;
}

function parseContentLength(headerValue: string | undefined): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseDeclaredBytesFromReason(reason: string): number | null {
  const match = reason.match(/\((\d+)\s+bytes\)/i);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function decodeDataUri(src: string): ImageProbeResult {
  const commaIdx = src.indexOf(",");
  if (commaIdx === -1) {
    return {
      src,
      statusCode: null,
      contentType: null,
      byteSize: null,
      broken: true,
      errorReason: "Malformed data URI: missing comma separator.",
    };
  }

  const headerPart = src.slice(5, commaIdx);
  const rawPayload = src.slice(commaIdx + 1);
  const metaTokens = headerPart
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);

  const isBase64 = metaTokens.some((part) => part.toLowerCase() === "base64");
  const mimeToken = metaTokens.find((part) => part.includes("/"));
  const contentType = mimeToken ? mimeToken.toLowerCase() : null;

  let byteSize: number;
  if (isBase64) {
    let cleaned = rawPayload.replace(/\s+/g, "");
    if (cleaned.includes("%")) {
      try {
        cleaned = decodeURIComponent(cleaned).replace(/\s+/g, "");
      } catch {
        // Keep raw base64 payload when percent-decoding fails.
      }
    }
    byteSize = cleaned.length === 0 ? 0 : Buffer.from(cleaned, "base64").byteLength;
  } else {
    let decoded = rawPayload;
    try {
      decoded = decodeURIComponent(rawPayload);
    } catch {
      // Keep raw payload when percent-decoding fails.
    }
    byteSize = Buffer.byteLength(decoded, "utf8");
  }

  const isEmpty = rawPayload.trim().length === 0;
  return {
    src,
    statusCode: isEmpty ? 400 : 200,
    contentType,
    byteSize,
    broken: isEmpty,
    ...(isEmpty ? { errorReason: "Empty data URI payload." } : {}),
  };
}

function isAnimatedGifDataUri(src: string): boolean {
  const commaIdx = src.indexOf(",");
  if (commaIdx === -1) return false;
  const headerPart = src.slice(5, commaIdx).toLowerCase();
  if (!headerPart.includes("image/gif")) return false;
  const rawPayload = src.slice(commaIdx + 1);
  const buf = headerPart.includes("base64")
    ? Buffer.from(rawPayload.replace(/\s+/g, ""), "base64")
    : Buffer.from(rawPayload, "utf8");

  if (buf.includes("NETSCAPE2.0")) return true;

  let gceCount = 0;
  for (let i = 0; i < buf.length - 1; i += 1) {
    if (buf[i] === 0x21 && buf[i + 1] === 0xf9) {
      gceCount += 1;
      if (gceCount >= 2) return true;
    }
  }
  return false;
}

async function probeSingleImage(
  src: string,
  fetcher: typeof pinnedFetch,
  guardOptions: AnalyzerSiteContext["guardOptions"]
): Promise<ImageProbeResult> {
  const lower = src.toLowerCase();
  if (lower.startsWith("data:")) {
    return decodeDataUri(src);
  }

  if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
    return {
      src,
      statusCode: null,
      contentType: null,
      byteSize: null,
      broken: false,
      errorReason: "Non-HTTP image URI cannot be probed over network.",
    };
  }

  const headRes = await fetcher({
    url: src,
    method: "HEAD",
    maxBytes: IMAGE_PROBE_MAX_BYTES,
    timeoutMs: IMAGE_PROBE_TIMEOUT_MS,
    guardOptions,
  });

  let headContentType: string | null = null;
  let shouldFallbackToGet = false;

  if (headRes.ok) {
    headContentType = parseContentType(headRes.headers["content-type"]);
    const headContentLength = parseContentLength(headRes.headers["content-length"]);

    if (headRes.status === 405 || headRes.status === 501) {
      shouldFallbackToGet = true;
    } else if (headRes.status >= 400 || headRes.status === 0) {
      return {
        src,
        statusCode: headRes.status,
        contentType: headContentType,
        byteSize: headContentLength,
        broken: true,
        errorReason: `HTTP ${headRes.status} on HEAD request.`,
      };
    } else if (headContentLength !== null) {
      return {
        src,
        statusCode: headRes.status,
        contentType: headContentType,
        byteSize: headContentLength,
        broken: false,
      };
    } else {
      shouldFallbackToGet = true;
    }
  } else {
    if (headRes.status === 405 || headRes.status === 501) {
      shouldFallbackToGet = true;
    } else {
      return {
        src,
        statusCode: headRes.status ?? null,
        contentType: null,
        byteSize: null,
        broken: true,
        errorReason: headRes.reason,
      };
    }
  }

  if (!shouldFallbackToGet) {
    return {
      src,
      statusCode: null,
      contentType: headContentType,
      byteSize: null,
      broken: false,
    };
  }

  const getRes = await fetcher({
    url: src,
    method: "GET",
    maxBytes: IMAGE_PROBE_MAX_BYTES,
    timeoutMs: IMAGE_PROBE_TIMEOUT_MS,
    guardOptions,
  });

  if (getRes.ok) {
    const contentType =
      parseContentType(getRes.headers["content-type"]) ?? headContentType;
    const headerLength = parseContentLength(getRes.headers["content-length"]);
    const byteSize =
      getRes.byteLength > 0 ? getRes.byteLength : (headerLength ?? getRes.byteLength);
    const broken = getRes.status >= 400 || getRes.status === 0;
    return {
      src,
      statusCode: getRes.status,
      contentType,
      byteSize,
      broken,
      ...(broken ? { errorReason: `HTTP ${getRes.status} on GET request.` } : {}),
    };
  }

  if (
    getRes.code === "RESPONSE_TOO_LARGE" &&
    (getRes.status === undefined || getRes.status < 400)
  ) {
    const declaredBytes = parseDeclaredBytesFromReason(getRes.reason);
    return {
      src,
      statusCode: getRes.status ?? 200,
      contentType: headContentType,
      byteSize: declaredBytes ?? IMAGE_PROBE_MAX_BYTES + 1,
      broken: false,
    };
  }

  return {
    src,
    statusCode: getRes.status ?? null,
    contentType: headContentType,
    byteSize: null,
    broken: true,
    errorReason: getRes.reason,
  };
}

/**
 * Probes unique image `src` URLs across all pages using HEAD (with GET byte-count
 * fallback when Content-Length is omitted) via the SSRF-pinned fetcher.
 * `data:` URIs are decoded locally without network I/O.
 */
export async function probeImagesForSite(
  ctx: Pick<AnalyzerSiteContext, "pages" | "guardOptions">,
  options?: { fetcher?: typeof pinnedFetch }
): Promise<Map<string, ImageProbeResult>> {
  const fetcher = options?.fetcher ?? pinnedFetch;
  const uniqueSrcs = new Set<string>();

  for (const page of ctx.pages) {
    const baseUrl = page.finalUrl || page.url;

    for (const img of page.extracted?.images ?? []) {
      const raw = img.src?.trim();
      if (!raw || SKIPPED_IMAGE_SCHEME_RE.test(raw)) continue;
      const resolved = resolveImageSrc(raw, baseUrl);
      if (resolved) uniqueSrcs.add(resolved);
    }

    if (page.html) {
      const $ = cheerio.load(page.html);
      $("img[src]").each((_, el) => {
        const raw = $(el).attr("src")?.trim() ?? "";
        if (!raw || SKIPPED_IMAGE_SCHEME_RE.test(raw)) return;
        const resolved = resolveImageSrc(raw, baseUrl);
        if (resolved) uniqueSrcs.add(resolved);
      });
    }

    for (const rendered of page.renderedMetrics?.renderedImages ?? []) {
      const raw = rendered.src?.trim() ?? "";
      if (!raw || SKIPPED_IMAGE_SCHEME_RE.test(raw)) continue;
      const resolved = resolveImageSrc(raw, baseUrl);
      if (resolved) uniqueSrcs.add(resolved);
    }
  }

  const results = new Map<string, ImageProbeResult>();
  const queue = Array.from(uniqueSrcs);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < queue.length) {
      const idx = cursor;
      cursor += 1;
      const src = queue[idx];
      const probe = await probeSingleImage(src, fetcher, ctx.guardOptions);
      results.set(src, probe);
    }
  }

  const workerCount = Math.min(PROBE_CONCURRENCY, queue.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return results;
}

function escapeCssIdent(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

function buildCheerioSelector(
  $: cheerio.CheerioAPI,
  el: Parameters<cheerio.CheerioAPI>[0]
): string {
  const $el = $(el);
  const id = $el.attr("id")?.trim();
  if (id) {
    return `#${escapeCssIdent(id)}`;
  }

  const segments: string[] = [];
  let current = $el;

  while (current.length > 0 && segments.length < 4) {
    const node = current.get(0);
    if (!node || !("tagName" in node) || typeof node.tagName !== "string") {
      break;
    }
    const tag = node.tagName.toLowerCase();
    if (tag === "html" || tag === "body") {
      segments.unshift(tag);
      break;
    }

    const curId = current.attr("id")?.trim();
    if (curId && segments.length > 0) {
      segments.unshift(`#${escapeCssIdent(curId)}`);
      break;
    }

    const parent = current.parent();
    const sameTagSiblings = parent.children(tag);
    if (sameTagSiblings.length > 1) {
      const idx = sameTagSiblings.index(current) + 1;
      segments.unshift(`${tag}:nth-of-type(${idx})`);
    } else {
      segments.unshift(tag);
    }
    current = parent;
  }

  return segments.join(" > ") || "img";
}

function hasHeroMarker(
  $: cheerio.CheerioAPI,
  el: Parameters<cheerio.CheerioAPI>[0]
): boolean {
  const $el = $(el);
  if ($el.closest("header, .hero, #hero").length > 0 || $el.is(".hero, #hero")) {
    return true;
  }

  let found = false;
  $el.add($el.parents()).each((_, ancestor) => {
    if (found) return;
    const cls = $(ancestor).attr("class") ?? "";
    const id = $(ancestor).attr("id") ?? "";
    const tokens = `${cls} ${id}`.trim().split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (
        lower === "hero" ||
        lower.startsWith("hero-") ||
        lower.endsWith("-hero") ||
        lower.startsWith("hero_") ||
        lower.endsWith("_hero")
      ) {
        found = true;
        return;
      }
    }
  });

  return found;
}

function lookupProbe(
  ctx: AnalyzerSiteContext,
  resolvedSrc: string,
  rawSrc: string
): ImageProbeResult | null {
  if (ctx.imageProbes) {
    const direct =
      ctx.imageProbes.get(resolvedSrc) ??
      (rawSrc ? ctx.imageProbes.get(rawSrc) : undefined);
    if (direct) return direct;
  }
  if (resolvedSrc.toLowerCase().startsWith("data:")) {
    return decodeDataUri(resolvedSrc);
  }
  return null;
}

function buildHighlightToken(rawSrc: string, preferredAttr?: string): string {
  if (preferredAttr) return preferredAttr;
  if (rawSrc) {
    const bounded = rawSrc.length > 120 ? rawSrc.slice(0, 120) : rawSrc;
    return `src="${bounded}"`;
  }
  return "<img";
}

function collectPageCandidates(
  page: AnalyzedPageInput,
  ctx: AnalyzerSiteContext
): CandidateImage[] {
  const pageUrl = page.finalUrl || page.url;
  const pageId = page.pageId ?? null;
  const screenshotPath = page.screenshotPath ?? null;
  const renderedImages = page.renderedMetrics?.renderedImages ?? [];
  const matchedRenderedIndices = new Set<number>();

  const candidates: CandidateImage[] = [];

  if (page.html) {
    const $ = cheerio.load(page.html);
    const firstContentImgNode = $("img")
      .filter((_, node) => $(node).closest("footer, nav").length === 0)
      .first()
      .get(0);

    $("img").each((_, el) => {
      const $el = $(el);
      const rawSrc = $el.attr("src")?.trim() ?? "";
      if (rawSrc && SKIPPED_IMAGE_SCHEME_RE.test(rawSrc)) return;

      const resolvedSrc = rawSrc ? resolveImageSrc(rawSrc, pageUrl) : "";
      const selector = buildCheerioSelector($, el);
      const snippet = truncateSnippet($.html(el) || "<img />");

      const altAttr = $el.attr("alt");
      const hasAlt = altAttr !== undefined;
      const roleTokens = ($el.attr("role") ?? "")
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      const ariaHidden =
        ($el.attr("aria-hidden") ?? "").trim().toLowerCase() === "true";
      const isDecorative =
        (hasAlt && altAttr === "") ||
        roleTokens.includes("presentation") ||
        roleTokens.includes("none") ||
        ariaHidden;

      const width = parsePixelDimension($el.attr("width"));
      const height = parsePixelDimension($el.attr("height"));
      const rawLoading = $el.attr("loading");

      // Match rendered metric: exact selector first, then first unmatched by resolved src
      let matchedIdx = renderedImages.findIndex(
        (r, idx) => !matchedRenderedIndices.has(idx) && r.selector === selector
      );
      if (matchedIdx === -1 && resolvedSrc) {
        matchedIdx = renderedImages.findIndex((r, idx) => {
          if (matchedRenderedIndices.has(idx)) return false;
          const rResolved = r.src ? resolveImageSrc(r.src, pageUrl) : "";
          return rResolved === resolvedSrc || r.src === rawSrc;
        });
      }
      if (matchedIdx !== -1) {
        matchedRenderedIndices.add(matchedIdx);
      }
      const renderedImg = matchedIdx !== -1 ? renderedImages[matchedIdx] : null;

      const probe = resolvedSrc ? lookupProbe(ctx, resolvedSrc, rawSrc) : null;

      candidates.push({
        pageUrl,
        pageId,
        screenshotPath,
        rawSrc,
        resolvedSrc,
        selector,
        snippet,
        highlightToken: buildHighlightToken(rawSrc),
        altAttr,
        hasAlt,
        isDecorative,
        width,
        height,
        rawLoading,
        isInHeaderOrHero: hasHeroMarker($, el),
        isFirstContentImage: el === firstContentImgNode,
        renderedImg,
        probe,
      });
    });
  } else if ((page.extracted?.images?.length ?? 0) > 0) {
    page.extracted.images.forEach((img, index) => {
      const rawSrc = img.src?.trim() ?? "";
      if (!rawSrc || SKIPPED_IMAGE_SCHEME_RE.test(rawSrc)) return;
      const resolvedSrc = resolveImageSrc(rawSrc, pageUrl);

      const matchedIdx = renderedImages.findIndex((r, idx) => {
        if (matchedRenderedIndices.has(idx)) return false;
        const rResolved = r.src ? resolveImageSrc(r.src, pageUrl) : "";
        return rResolved === resolvedSrc || r.src === rawSrc;
      });
      if (matchedIdx !== -1) {
        matchedRenderedIndices.add(matchedIdx);
      }
      const renderedImg = matchedIdx !== -1 ? renderedImages[matchedIdx] : null;

      const altAttr = img.hasAlt ? (img.altText ?? "") : undefined;
      const snippetParts = [`<img src="${rawSrc}"`];
      if (img.hasAlt) snippetParts.push(`alt="${img.altText ?? ""}"`);
      if (img.width !== null) snippetParts.push(`width="${img.width}"`);
      if (img.height !== null) snippetParts.push(`height="${img.height}"`);
      if (img.loading !== null) snippetParts.push(`loading="${img.loading}"`);
      snippetParts.push("/>");

      candidates.push({
        pageUrl,
        pageId,
        screenshotPath,
        rawSrc,
        resolvedSrc,
        selector: renderedImg?.selector || `img:nth-of-type(${index + 1})`,
        snippet: truncateSnippet(snippetParts.join(" ")),
        highlightToken: buildHighlightToken(rawSrc),
        altAttr,
        hasAlt: img.hasAlt,
        isDecorative: img.hasAlt && altAttr === "",
        width: img.width,
        height: img.height,
        rawLoading: img.loading ?? undefined,
        isInHeaderOrHero: false,
        isFirstContentImage: index === 0,
        renderedImg,
        probe: lookupProbe(ctx, resolvedSrc, rawSrc),
      });
    });
  }

  // Include any unmatched renderedImages (e.g., dynamically injected or telemetry-only fixtures)
  renderedImages.forEach((renderedImg, idx) => {
    if (matchedRenderedIndices.has(idx)) return;
    const rawSrc = renderedImg.src?.trim() ?? "";
    const resolvedSrc = rawSrc ? resolveImageSrc(rawSrc, pageUrl) : "";
    candidates.push({
      pageUrl,
      pageId,
      screenshotPath,
      rawSrc,
      resolvedSrc,
      selector: renderedImg.selector || `img:nth-of-type(${idx + 1})`,
      snippet: rawSrc ? `<img src="${rawSrc}" />` : "<img />",
      highlightToken: buildHighlightToken(rawSrc),
      altAttr: "",
      hasAlt: true,
      isDecorative: true,
      width: renderedImg.displayWidth > 0 ? renderedImg.displayWidth : 1,
      height: renderedImg.displayHeight > 0 ? renderedImg.displayHeight : 1,
      rawLoading: undefined,
      isInHeaderOrHero: false,
      isFirstContentImage: false,
      renderedImg,
      probe: resolvedSrc ? lookupProbe(ctx, resolvedSrc, rawSrc) : null,
    });
  });

  return candidates;
}

function createDraft(
  ruleId: string,
  candidate: CandidateImage,
  params: {
    evidence: string;
    highlightToken?: string;
    confidence?: "high" | "medium" | "low";
    codePatch?: AnalyzerFindingDraft["codePatch"];
  }
): AnalyzerFindingDraft {
  const meta = getRequiredRuleMeta(ruleId);
  return {
    ruleId: meta.ruleId,
    category: meta.category,
    severity: meta.defaultSeverity,
    confidence: params.confidence ?? "high",
    effort: meta.effort,
    isScored: meta.isScored,
    measurementStatus: "measured",
    pageUrl: candidate.pageUrl,
    pageId: candidate.pageId,
    selector: candidate.selector,
    snippet: candidate.snippet,
    highlightToken: params.highlightToken ?? candidate.highlightToken,
    screenshotPath: candidate.screenshotPath,
    highlightRect: candidate.renderedImg?.rect ?? null,
    sourcePages: [candidate.pageUrl],
    automatedCheck: meta.automated,
    ...(meta.manualReviewNotes.length > 0
      ? { manualReviewRequired: [...meta.manualReviewNotes] }
      : {}),
    evidence: params.evidence,
    whyItMatters: meta.whyItMatters,
    howToFix: meta.howToFix,
    ...(params.codePatch ? { codePatch: params.codePatch } : {}),
  };
}

function isFilenameOrBoilerplateAlt(altText: string): boolean {
  const trimmed = altText.trim();
  if (!trimmed) return false;
  if (FILENAME_EXT_ALT_RE.test(trimmed)) return true;
  if (CAMERA_OR_GENERATED_ALT_RE.test(trimmed)) return true;
  if (NUMBERED_MEDIA_ALT_RE.test(trimmed)) return true;
  if (SCREENSHOT_DATE_ALT_RE.test(trimmed)) return true;
  if (BOILERPLATE_ALT_RE.test(trimmed)) return true;
  if (URL_LIKE_ALT_RE.test(trimmed)) return true;
  return false;
}

function extractExtension(src: string): string | null {
  if (!src || src.toLowerCase().startsWith("data:")) return null;
  try {
    const parsed = new URL(src, "https://example.com");
    const match = parsed.pathname.toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1] : null;
  } catch {
    const clean = src.split(/[?#]/)[0] ?? "";
    const match = clean.toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1] : null;
  }
}

function detectLegacyFormat(
  candidate: CandidateImage
): { format: LegacyFormatKind; reason: string } | null {
  const contentType = candidate.probe?.contentType?.toLowerCase() ?? null;
  const ext = extractExtension(candidate.resolvedSrc || candidate.rawSrc);

  // Skip modern / vector formats cleanly.
  if (contentType && MODERN_MIME_TYPES.has(contentType)) {
    return null;
  }
  if (!contentType && ext && MODERN_EXTENSIONS.has(ext)) {
    return null;
  }
  if (
    ext &&
    MODERN_EXTENSIONS.has(ext) &&
    contentType &&
    !contentType.startsWith("image/")
  ) {
    return null;
  }

  let format: LegacyFormatKind | null = null;
  if (contentType === "image/bmp" || contentType === "image/x-ms-bmp") {
    format = "bmp";
  } else if (contentType === "image/gif") {
    format = "gif";
  } else if (contentType === "image/jpeg" || contentType === "image/jpg") {
    format = "jpg";
  } else if (contentType === "image/png") {
    format = "png";
  } else if (
    ext === "bmp" ||
    ext === "gif" ||
    ext === "jpg" ||
    ext === "jpeg" ||
    ext === "png"
  ) {
    format = ext;
  }

  if (!format) return null;

  const byteSize = candidate.probe?.byteSize ?? null;

  if (format === "bmp") {
    return {
      format,
      reason: `Uncompressed legacy .bmp asset${byteSize !== null ? ` (${Math.round(byteSize / 1024)} KB)` : ""}; convert to WebP or AVIF.`,
    };
  }

  if (format === "gif") {
    if (byteSize !== null && byteSize > LEGACY_FORMAT_MIN_BYTES) {
      return {
        format,
        reason: `Legacy GIF asset weighs ${(byteSize / 1024).toFixed(1)} KB (> 40 KB); convert to WebP or AVIF.`,
      };
    }
    if (
      candidate.resolvedSrc.toLowerCase().startsWith("data:") &&
      isAnimatedGifDataUri(candidate.resolvedSrc)
    ) {
      return {
        format,
        reason: "Non-vector animated GIF asset; convert to animated WebP or AVIF.",
      };
    }
    return null;
  }

  if (byteSize !== null && byteSize > LEGACY_FORMAT_MIN_BYTES) {
    return {
      format,
      reason: `Legacy ${format.toUpperCase()} raster asset weighs ${(byteSize / 1024).toFixed(1)} KB (> 40 KB); serve WebP or AVIF.`,
    };
  }

  return null;
}

function evaluateImg003(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      if (candidate.hasAlt || candidate.isDecorative) continue;
      findings.push(
        createDraft("IMG-003", candidate, {
          evidence: `Image (${candidate.rawSrc || "no src"}) is missing an alt attribute and is not marked decorative (alt="", role="presentation"|"none", or aria-hidden="true").`,
          codePatch: {
            language: "html",
            before: candidate.snippet,
            after: candidate.snippet.replace(
              /<img\b/i,
              '<img alt="Describe the image content"'
            ),
          },
        })
      );
    }
  }
  return findings;
}

function evaluateImg004(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      if (!candidate.hasAlt || candidate.isDecorative) continue;
      const alt = candidate.altAttr?.trim() ?? "";
      if (!alt || !isFilenameOrBoilerplateAlt(alt)) continue;
      findings.push(
        createDraft("IMG-004", candidate, {
          highlightToken: `alt="${candidate.altAttr ?? alt}"`,
          evidence: `Image alt="${alt}" matches a camera filename or generic placeholder rather than meaningful descriptive text.`,
          codePatch: {
            language: "html",
            before: candidate.snippet,
            after: candidate.snippet.replace(
              /\balt\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
              'alt="Concise description of the visual"'
            ),
          },
        })
      );
    }
  }
  return findings;
}

function evaluateImg005(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      const probe = candidate.probe;
      if (!probe || probe.broken) continue;
      if (probe.byteSize !== null && probe.byteSize > OVERSIZED_IMAGE_BYTES) {
        const kb = (probe.byteSize / 1024).toFixed(1);
        findings.push(
          createDraft("IMG-005", candidate, {
            evidence: `Image payload is ${kb} KB (${probe.byteSize} bytes), exceeding the 200 KB budget (${candidate.resolvedSrc.slice(0, 120)}).`,
          })
        );
      }
    }
  }
  return findings;
}

function evaluateImg006(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      const r = candidate.renderedImg;
      if (!r) continue;
      if (
        r.naturalWidth > 0 &&
        r.naturalHeight > 0 &&
        r.displayWidth > 0 &&
        r.displayHeight > 0 &&
        r.naturalWidth / r.displayWidth > 2 &&
        r.naturalHeight / r.displayHeight > 2 &&
        r.naturalWidth - r.displayWidth > 200
      ) {
        findings.push(
          createDraft("IMG-006", candidate, {
            evidence: `Image intrinsic dimensions (${r.naturalWidth}x${r.naturalHeight}) are >2x larger on both axes than rendered box (${r.displayWidth}x${r.displayHeight}).`,
          })
        );
      }
    }
  }
  return findings;
}

function evaluateImg007(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      if (candidate.width !== null && candidate.height !== null) continue;
      const missing: string[] = [];
      if (candidate.width === null) missing.push("width");
      if (candidate.height === null) missing.push("height");

      findings.push(
        createDraft("IMG-007", candidate, {
          evidence: `Image element is missing explicit intrinsic ${missing.join(" and ")} attribute(s).`,
          codePatch: {
            language: "html",
            before: candidate.snippet,
            after: candidate.snippet.replace(
              /<img\b/i,
              `<img${candidate.width === null ? ' width="800"' : ""}${candidate.height === null ? ' height="600"' : ""}`
            ),
          },
        })
      );
    }
  }
  return findings;
}

function evaluateImg008(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      if (candidate.probe?.broken) continue;
      const legacy = detectLegacyFormat(candidate);
      if (!legacy) continue;

      findings.push(
        createDraft("IMG-008", candidate, {
          evidence: legacy.reason,
          codePatch: {
            language: "html",
            before: candidate.snippet,
            after: candidate.snippet.replace(
              /\.(?:bmp|gif|jpe?g|png)(?=["'?\s#])/i,
              ".webp"
            ),
          },
        })
      );
    }
  }
  return findings;
}

function evaluateImg009(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      if (candidate.rawLoading === undefined) continue;
      const normalized = candidate.rawLoading.trim().toLowerCase();

      if (!VALID_LOADING_VALUES.has(normalized)) {
        findings.push(
          createDraft("IMG-009", candidate, {
            highlightToken: `loading="${candidate.rawLoading}"`,
            evidence: `Invalid loading attribute value "${candidate.rawLoading}"; expected "lazy", "eager", or "auto".`,
            codePatch: {
              language: "html",
              before: candidate.snippet,
              after: candidate.snippet.replace(
                /\bloading\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
                'loading="lazy"'
              ),
            },
          })
        );
        continue;
      }

      if (normalized === "lazy") {
        const isAboveFoldByTelemetry = candidate.renderedImg?.aboveFold === true;
        const isStaticFirstFallback =
          candidate.renderedImg == null && candidate.isFirstContentImage;
        if (
          isAboveFoldByTelemetry ||
          candidate.isInHeaderOrHero ||
          isStaticFirstFallback
        ) {
          const reason = isAboveFoldByTelemetry
            ? "rendered above the fold"
            : candidate.isInHeaderOrHero
              ? "placed inside <header> or .hero container"
              : "first primary content image on the page";
          findings.push(
            createDraft("IMG-009", candidate, {
              highlightToken: `loading="${candidate.rawLoading}"`,
              evidence: `Hero/above-the-fold image (${reason}) uses loading="lazy", delaying initial paint.`,
              codePatch: {
                language: "html",
                before: candidate.snippet,
                after: candidate.snippet.replace(
                  /\bloading\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
                  'loading="eager"'
                ),
              },
            })
          );
        }
      }
    }
  }
  return findings;
}

function evaluateImg010(ctx: AnalyzerSiteContext): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];
  for (const page of ctx.pages) {
    for (const candidate of collectPageCandidates(page, ctx)) {
      const probeBroken =
        candidate.probe?.broken === true ||
        (candidate.probe?.statusCode !== null &&
          candidate.probe?.statusCode !== undefined &&
          candidate.probe.statusCode >= 400);
      const renderedBroken = candidate.renderedImg?.naturalWidth === 0;

      if (!probeBroken && !renderedBroken) continue;

      const reasons: string[] = [];
      if (probeBroken) {
        const statusDesc =
          candidate.probe?.statusCode !== null &&
          candidate.probe?.statusCode !== undefined
            ? `HTTP ${candidate.probe.statusCode}`
            : (candidate.probe?.errorReason ?? "network/probe failure");
        reasons.push(`probe failed (${statusDesc})`);
      }
      if (renderedBroken) {
        reasons.push("rendered naturalWidth === 0");
      }

      findings.push(
        createDraft("IMG-010", candidate, {
          evidence: `Image asset failed to load (${reasons.join("; ")}): ${candidate.resolvedSrc || candidate.rawSrc}.`,
        })
      );
    }
  }
  return findings;
}

export const IMAGES_RULES: RegisteredRule<AnalyzerSiteContext>[] = [
  { meta: getRequiredRuleMeta("IMG-003"), evaluate: evaluateImg003 },
  { meta: getRequiredRuleMeta("IMG-004"), evaluate: evaluateImg004 },
  { meta: getRequiredRuleMeta("IMG-005"), evaluate: evaluateImg005 },
  { meta: getRequiredRuleMeta("IMG-006"), evaluate: evaluateImg006 },
  { meta: getRequiredRuleMeta("IMG-007"), evaluate: evaluateImg007 },
  { meta: getRequiredRuleMeta("IMG-008"), evaluate: evaluateImg008 },
  { meta: getRequiredRuleMeta("IMG-009"), evaluate: evaluateImg009 },
  { meta: getRequiredRuleMeta("IMG-010"), evaluate: evaluateImg010 },
];

export async function runImagesAnalyzer(
  ctx: AnalyzerSiteContext
): Promise<AnalyzerFindingDraft[]> {
  const allFindings: AnalyzerFindingDraft[] = [];
  for (const rule of IMAGES_RULES) {
    const findings = await rule.evaluate(ctx);
    allFindings.push(...findings);
  }
  return allFindings;
}
