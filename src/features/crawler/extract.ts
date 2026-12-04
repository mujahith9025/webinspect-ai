import * as cheerio from "cheerio";
import type {
  ExtractedPageData,
  ExtractionHeading,
  ExtractionImage,
  ExtractionLink,
  JsDependencyAssessment,
  RedirectHop,
} from "@/features/crawler/types";

const MAX_META_TAGS = 100;
const MAX_META_KEY_LENGTH = 128;
const MAX_META_VALUE_LENGTH = 1024;
const MAX_VISIBLE_TEXT_CHARS = 50_000;
const MAX_HEADINGS = 500;
const MAX_LINKS = 2_000;
const MAX_IMAGES = 1_000;
const MAX_STRUCTURED_DATA = 100;

const SKIPPED_LINK_SCHEME_RE = /^(?:javascript|mailto|tel|data|blob|sms|about):/i;
const SKIPPED_IMAGE_SCHEME_RE = /^(?:javascript|about):/i;
const JS_REQUIRED_NOSCRIPT_RE =
  /\b(?:enable|activate|turn\s+on|requires?|need(?:s)?)\b[\s\S]{0,24}\bjavascript\b|\bjavascript\s+(?:is\s+)?(?:required|disabled|needed|must\s+be\s+enabled)\b|\bwithout\s+javascript\b/i;

const BLOCK_SPACING_SELECTOR =
  "br, p, div, li, h1, h2, h3, h4, h5, h6, section, article, header, footer, main, aside, nav, blockquote, pre, tr, td, th, figcaption, dt, dd";

export interface ExtractPageInput {
  url: string;
  finalUrl?: string;
  httpStatus?: number;
  redirectChain?: RedirectHop[];
  headers?: Record<string, string>;
  html: string;
  renderMode?: "static" | "browser";
  jsFallbackReason?: string | null;
  loadMs?: number;
  byteSize?: number;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeHeaders(
  headers: Record<string, string> | undefined
): Record<string, string> {
  if (!headers) return {};
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      normalized[key.toLowerCase()] = value;
    }
  }
  return normalized;
}

function parseUrlSafe(rawUrl: string, baseUrl?: string): URL | null {
  try {
    return baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
  } catch {
    return null;
  }
}

function parsePixelDimension(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = raw.match(/^\s*(\d+)(?:px)?\s*$/i);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function extractVisibleTextFromDom($: cheerio.CheerioAPI): {
  visibleText: string;
  wordCount: number;
} {
  const htmlSlice = $("body").length > 0 ? ($("body").html() ?? "") : $.html();
  const $text = cheerio.load(htmlSlice);
  $text("script, style, noscript, template, svg").remove();
  $text(BLOCK_SPACING_SELECTOR).before(" ").after(" ");

  const normalized = normalizeWhitespace($text.root().text());
  const visibleText = normalized.slice(0, MAX_VISIBLE_TEXT_CHARS);
  const wordCount =
    visibleText.length === 0 ? 0 : visibleText.split(/\s+/).filter(Boolean).length;

  return { visibleText, wordCount };
}

/**
 * Extracts structured SEO, link, media, and content signals from HTML using Cheerio.
 */
export function extractPageData(input: ExtractPageInput): ExtractedPageData {
  const finalUrl = input.finalUrl ?? input.url;
  const parsedBase = parseUrlSafe(finalUrl) ?? parseUrlSafe(input.url);
  const baseOrigin = parsedBase?.origin ?? null;
  const path = parsedBase ? `${parsedBase.pathname || "/"}${parsedBase.search}` : "/";

  const headers = normalizeHeaders(input.headers);
  const html = input.html ?? "";
  const $ = cheerio.load(html);

  // Title (avoid SVG <title> elements hijacking the document title)
  const rawTitle =
    $("head title").first().text() ||
    $("title")
      .filter((_, el) => $(el).closest("svg").length === 0)
      .first()
      .text();
  const title = normalizeWhitespace(rawTitle) || null;

  // Meta tags, description, robotsMeta, viewport
  const metaTags: Record<string, string> = {};
  const robotsDirectives: string[] = [];
  let metaDescription: string | null = null;

  $("meta").each((_, el) => {
    const rawKey = $(el).attr("name") ?? $(el).attr("property");
    const rawContent = $(el).attr("content");
    if (!rawKey || rawContent === undefined) return;

    const key = rawKey.trim().toLowerCase().slice(0, MAX_META_KEY_LENGTH);
    const content = normalizeWhitespace(rawContent).slice(0, MAX_META_VALUE_LENGTH);
    if (!key) return;

    if (!(key in metaTags) && Object.keys(metaTags).length < MAX_META_TAGS) {
      metaTags[key] = content;
    }

    if (key === "description" && metaDescription === null && content) {
      metaDescription = content;
    }

    if (
      (key === "robots" || key === "googlebot") &&
      content &&
      !robotsDirectives.includes(content)
    ) {
      robotsDirectives.push(content);
    }
  });

  const robotsMeta = robotsDirectives.length > 0 ? robotsDirectives.join(", ") : null;
  const xRobotsRaw = headers["x-robots-tag"];
  const xRobotsTag = xRobotsRaw ? normalizeWhitespace(xRobotsRaw) || null : null;
  const viewport = metaTags["viewport"] || null;

  // Canonical URL
  let canonicalUrl: string | null = null;
  $("link[rel]").each((_, el) => {
    if (canonicalUrl !== null) return;
    const relTokens = ($(el).attr("rel") ?? "")
      .split(/\s+/)
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (!relTokens.includes("canonical")) return;

    const href = $(el).attr("href")?.trim();
    if (!href) return;

    const resolved = parseUrlSafe(href, parsedBase?.toString() ?? finalUrl);
    if (resolved && (resolved.protocol === "http:" || resolved.protocol === "https:")) {
      canonicalUrl = resolved.toString();
    }
  });

  // Headings in document order
  const headings: ExtractionHeading[] = [];
  $("h1, h2, h3, h4, h5, h6").each((_, el) => {
    if (headings.length >= MAX_HEADINGS) return;
    const tagName =
      "tagName" in el && typeof el.tagName === "string" ? el.tagName.toLowerCase() : "";
    const levelNum = Number.parseInt(tagName.slice(1), 10);
    if (levelNum < 1 || levelNum > 6) return;

    const text = normalizeWhitespace($(el).text());
    if (!text) return;

    headings.push({
      level: levelNum as ExtractionHeading["level"],
      text,
    });
  });

  // Links
  const links: ExtractionLink[] = [];
  $("a[href]").each((_, el) => {
    if (links.length >= MAX_LINKS) return;
    const rawHref = $(el).attr("href")?.trim() ?? "";
    if (!rawHref || rawHref.startsWith("#")) return;
    if (SKIPPED_LINK_SCHEME_RE.test(rawHref)) return;

    const resolved = parseUrlSafe(rawHref, parsedBase?.toString() ?? finalUrl);
    if (
      !resolved ||
      (resolved.protocol !== "http:" && resolved.protocol !== "https:")
    ) {
      return;
    }

    const relAttr = $(el).attr("rel") ?? "";
    const rel = Array.from(
      new Set(
        relAttr
          .split(/\s+/)
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean)
      )
    );

    links.push({
      sourceUrl: finalUrl,
      targetUrl: resolved.toString(),
      anchorText: normalizeWhitespace($(el).text()),
      isExternal: baseOrigin !== null ? resolved.origin !== baseOrigin : false,
      rel,
      nofollow: rel.includes("nofollow"),
    });
  });

  // Images
  const images: ExtractionImage[] = [];
  $("img[src]").each((_, el) => {
    if (images.length >= MAX_IMAGES) return;
    const rawSrc = $(el).attr("src")?.trim() ?? "";
    if (!rawSrc || SKIPPED_IMAGE_SCHEME_RE.test(rawSrc)) return;

    const resolved = parseUrlSafe(rawSrc, parsedBase?.toString() ?? finalUrl);
    if (
      !resolved ||
      (resolved.protocol !== "http:" &&
        resolved.protocol !== "https:" &&
        resolved.protocol !== "data:" &&
        resolved.protocol !== "blob:")
    ) {
      return;
    }

    const altAttr = $(el).attr("alt");
    const hasAlt = altAttr !== undefined;
    const altText = hasAlt ? normalizeWhitespace(altAttr) : null;
    const loadingRaw = $(el).attr("loading")?.trim().toLowerCase() ?? "";

    images.push({
      src: resolved.toString(),
      altText,
      hasAlt,
      width: parsePixelDimension($(el).attr("width")),
      height: parsePixelDimension($(el).attr("height")),
      loading: loadingRaw || null,
    });
  });

  // Structured data (JSON-LD)
  const structuredData: unknown[] = [];
  $("script").each((_, el) => {
    if (structuredData.length >= MAX_STRUCTURED_DATA) return;
    const scriptType = $(el).attr("type")?.trim().toLowerCase();
    if (scriptType !== "application/ld+json") return;

    const rawJson = ($(el).html() ?? $(el).text()).trim();
    if (!rawJson) return;

    try {
      const parsed: unknown = JSON.parse(rawJson);
      structuredData.push(parsed);
    } catch {
      // Malformed JSON-LD blocks are safely ignored without aborting extraction.
    }
  });

  // Language
  const langRaw = $("html").attr("lang")?.trim() ?? "";
  const language = langRaw || null;

  // Visible text & word count
  const { visibleText, wordCount } = extractVisibleTextFromDom($);

  return {
    url: input.url,
    finalUrl,
    path,
    httpStatus: input.httpStatus ?? 200,
    redirectChain: input.redirectChain ?? [],
    headers,
    renderMode: input.renderMode ?? "static",
    jsFallbackReason: input.jsFallbackReason ?? null,
    title,
    metaDescription,
    metaTags,
    canonicalUrl,
    robotsMeta,
    xRobotsTag,
    headings,
    links,
    images,
    structuredData,
    visibleText,
    wordCount,
    language,
    viewport,
    loadMs: input.loadMs ?? 0,
    byteSize: input.byteSize ?? Buffer.byteLength(html, "utf8"),
  };
}

/**
 * Static-first heuristic determining whether static HTML clearly requires
 * client-side JavaScript execution to render meaningful page content.
 */
export function assessJsDependency(html: string): JsDependencyAssessment {
  const $ = cheerio.load(html ?? "");
  const { wordCount } = extractVisibleTextFromDom($);

  // 1. Explicit JS-required <noscript> notice paired with minimal static text
  let noscriptNoticeMatched = false;
  $("noscript").each((_, el) => {
    if (noscriptNoticeMatched) return;
    const text = normalizeWhitespace($(el).text());
    if (JS_REQUIRED_NOSCRIPT_RE.test(text)) {
      noscriptNoticeMatched = true;
    }
  });

  if (noscriptNoticeMatched && wordCount < 50) {
    return {
      needsBrowserRender: true,
      reason:
        "Static HTML contains a JavaScript-required <noscript> notice with minimal rendered text.",
    };
  }

  // 2. Empty/placeholder SPA root with low visible word count and client script(s)
  let jsScriptCount = 0;
  $("script").each((_, el) => {
    const type = $(el).attr("type")?.trim().toLowerCase() ?? "";
    if (type === "application/ld+json" || type === "importmap") {
      return;
    }
    const src = $(el).attr("src")?.trim();
    const id = $(el).attr("id")?.trim();
    const content = ($(el).html() ?? $(el).text()).trim();
    if (src || type === "module" || id === "__NEXT_DATA__" || content.length > 0) {
      jsScriptCount += 1;
    }
  });

  if (wordCount < 25 && jsScriptCount >= 1) {
    const spaRoots = $("#root, #app, #__next, main");
    let hasEmptyOrStubRoot = false;
    spaRoots.each((_, el) => {
      if (hasEmptyOrStubRoot) return;
      const rootClone = $(el).clone();
      rootClone.find("script, style, noscript, template").remove();
      const rootWords = normalizeWhitespace(rootClone.text())
        .split(/\s+/)
        .filter(Boolean);
      if (rootWords.length < 5) {
        hasEmptyOrStubRoot = true;
      }
    });

    if (hasEmptyOrStubRoot) {
      return {
        needsBrowserRender: true,
        reason:
          "Detected empty SPA root container with low static word count and client script bundles.",
      };
    }
  }

  return {
    needsBrowserRender: false,
    reason: null,
  };
}
