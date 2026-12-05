import * as cheerio from "cheerio";
import type { LlmsTxtProbeResult } from "@/features/ai-readiness/probes";
import {
  buildRobotsAccessMatrix,
  type RobotsAccessMatrixReport,
} from "@/features/ai-readiness/robots-matrix";
import {
  AI_READINESS_CHECKLIST_CATALOG,
  AI_READINESS_LAST_CHECKED,
  AI_READINESS_RULES_VERSION,
  type StandardStatus,
} from "@/features/ai-readiness/rules";
import type { AuditRecord, PersistedPageRow } from "@/features/crawler/jobs";

export interface PageRobotsControlsReport {
  pageUrl: string;
  path: string;
  metaRobots: string | null;
  xRobotsTag: string | null;
  directives: string[];
  noindex: boolean;
  nofollow: boolean;
  nosnippet: boolean;
  maxSnippet: number | null;
  dataNosnippetCount: number;
  effect:
    | "indexable_and_snippable"
    | "snippet_limited"
    | "blocked_from_snippets_and_ai_overviews"
    | "noindex";
  effectSummary: string;
}

export interface DiffSegment {
  text: string;
  status: "matched" | "only_raw" | "js_only";
}

export interface RawVsRenderedPageDiff {
  pageUrl: string;
  path: string;
  renderMode: "static" | "browser";
  rawWordCount: number;
  renderedWordCount: number;
  wordCountDelta: number;
  rawCoveragePercent: number;
  rawHeadingCount: number;
  renderedHeadingCount: number;
  missingHeadingsInRaw: string[];
  rawSegments: DiffSegment[];
  renderedSegments: DiffSegment[];
  assessment: "equivalent" | "partial_js_enhancement" | "js_dependent";
  detail: string;
}

export interface StructuredDataConsistencyReport {
  pageUrl: string;
  path: string;
  jsonLdBlockCount: number;
  syntaxErrors: string[];
  typesDetected: string[];
  matchedFields: Array<{ field: string; valuePreview: string }>;
  mismatchedFields: Array<{
    field: string;
    declaredPreview: string;
    reason: string;
  }>;
  status:
    "valid_and_consistent" | "valid_with_mismatches" | "syntax_error" | "none_present";
}

export interface PageClaritySignalsReport {
  pageUrl: string;
  path: string;
  titleText: string | null;
  titleDescriptive: boolean;
  h1Count: number;
  headingOrderClean: boolean;
  authorDetected: string | null;
  dateDetected: string | null;
  editorialContextExpected: boolean;
  clarityStatus: "strong" | "partial" | "needs_clarity";
  notes: string[];
}

export interface ChecklistEvaluationItem {
  ruleId: string;
  version: string;
  title: string;
  standardStatus: StandardStatus;
  sourceLabel: string;
  sourceUrl: string;
  lastChecked: string;
  status: "pass" | "attention" | "experimental_info";
  findingSummary: string;
  noRankingGuaranteeNote: string;
}

export interface AiReadinessReport {
  auditId: string;
  origin: string;
  rulesVersion: string;
  lastChecked: string;
  noHealthScoreImpactNotice: string;
  robotsMatrix: RobotsAccessMatrixReport;
  robotsTxtRaw: string;
  robotsTxtStatus: number | null;
  pageControls: PageRobotsControlsReport[];
  rawVsRenderedDiffs: RawVsRenderedPageDiff[];
  structuredDataReports: StructuredDataConsistencyReport[];
  claritySignals: PageClaritySignalsReport[];
  experimentalLlmsTxt: {
    standardStatus: "experimental";
    penaltyApplied: false;
    checkedAt: string | null;
    probe: LlmsTxtProbeResult | null;
    summary: string;
  };
  checklist: ChecklistEvaluationItem[];
}

function normalizeTextTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function parseDirectives(rawValues: Array<string | null | undefined>): string[] {
  const directives: string[] = [];
  for (const val of rawValues) {
    if (!val) continue;
    for (const part of val.split(",")) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned) directives.push(cleaned);
    }
  }
  return Array.from(new Set(directives));
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+|\s*\|\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12)
    .slice(0, 28);
}

function extractRawTextAndHeadingsFromHtml(html: string): {
  visibleText: string;
  wordCount: number;
  headings: Array<{ level: number; text: string }>;
} {
  const $ = cheerio.load(html);
  const headings: Array<{ level: number; text: string }> = [];
  $("h1, h2, h3, h4, h5, h6").each((_, el) => {
    const tag = el.tagName?.toLowerCase() ?? "h2";
    const level = Number.parseInt(tag.slice(1), 10) || 2;
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (text) headings.push({ level, text });
  });

  const $clone = cheerio.load(
    $("body").length > 0 ? ($("body").html() ?? "") : $.html()
  );
  $clone("script, style, noscript, template, svg").remove();
  $clone(
    "p, div, li, h1, h2, h3, h4, h5, h6, section, article, main, br, td, th"
  ).before(" ");
  const visibleText = $clone.root().text().replace(/\s+/g, " ").trim().slice(0, 50_000);
  const wordCount = visibleText ? visibleText.split(/\s+/).filter(Boolean).length : 0;

  return { visibleText, wordCount, headings };
}

function normalizeHeadingList(
  rawHeadings: unknown[]
): Array<{ level: number; text: string }> {
  if (!Array.isArray(rawHeadings)) return [];
  const out: Array<{ level: number; text: string }> = [];
  for (const item of rawHeadings) {
    if (
      item &&
      typeof item === "object" &&
      "text" in item &&
      typeof (item as { text?: unknown }).text === "string"
    ) {
      const levelRaw = (item as { level?: unknown }).level;
      out.push({
        level: typeof levelRaw === "number" ? levelRaw : 2,
        text: (item as { text: string }).text.trim(),
      });
    }
  }
  return out;
}

function evaluatePageControls(page: PersistedPageRow): PageRobotsControlsReport {
  const directives = parseDirectives([page.robots_meta, page.x_robots_tag]);
  const noindex = directives.some((d) => d === "noindex" || d === "none");
  const nofollow = directives.some((d) => d === "nofollow" || d === "none");
  const nosnippet = directives.some((d) => d === "nosnippet");

  let maxSnippet: number | null = null;
  for (const d of directives) {
    const match = /^max-snippet\s*:\s*(-?\d+)$/.exec(d);
    if (match) {
      maxSnippet = Number.parseInt(match[1], 10);
    }
  }

  let dataNosnippetCount = 0;
  if (page.raw_html) {
    const matches = page.raw_html.match(/\bdata-nosnippet\b/gi);
    dataNosnippetCount = matches ? matches.length : 0;
  }

  let effect: PageRobotsControlsReport["effect"] = "indexable_and_snippable";
  let effectSummary = "Indexable and eligible for full text previews and AI snippets.";

  if (noindex) {
    effect = "noindex";
    effectSummary =
      "Blocked from search indexing (`noindex`/`none`), disqualifying search & AI Overviews citations.";
  } else if (nosnippet || maxSnippet === 0) {
    effect = "blocked_from_snippets_and_ai_overviews";
    effectSummary =
      "Page prevents text snippets (`nosnippet` or `max-snippet:0`), which disqualifies it from Google AI Overviews and preview-based retrieval.";
  } else if (maxSnippet !== null && maxSnippet > 0) {
    effect = "snippet_limited";
    effectSummary = `Snippet output capped at ${maxSnippet} character(s) via max-snippet:${maxSnippet}.`;
  } else if (dataNosnippetCount > 0) {
    effect = "snippet_limited";
    effectSummary = `${dataNosnippetCount} inline block(s) marked data-nosnippet will be excluded from preview snippets.`;
  }

  return {
    pageUrl: page.url,
    path: page.path || "/",
    metaRobots: page.robots_meta,
    xRobotsTag: page.x_robots_tag,
    directives,
    noindex,
    nofollow,
    nosnippet,
    maxSnippet,
    dataNosnippetCount,
    effect,
    effectSummary,
  };
}

export function compareRawVsRenderedPage(
  page: PersistedPageRow
): RawVsRenderedPageDiff {
  const renderedText = (page.visible_text ?? "").trim();
  const renderedWordCount =
    page.word_count > 0
      ? page.word_count
      : renderedText
        ? renderedText.split(/\s+/).filter(Boolean).length
        : 0;
  const renderedHeadings = normalizeHeadingList(page.headings);

  let rawText = "";
  let rawWordCount = 0;
  let rawHeadings: Array<{ level: number; text: string }> = [];

  if (typeof page.static_visible_text === "string") {
    rawText = page.static_visible_text.trim();
    rawWordCount =
      typeof page.static_word_count === "number"
        ? page.static_word_count
        : rawText
          ? rawText.split(/\s+/).filter(Boolean).length
          : 0;
    rawHeadings = normalizeHeadingList(page.static_headings ?? []);
  } else if (page.raw_html && page.render_mode !== "browser") {
    const parsed = extractRawTextAndHeadingsFromHtml(page.raw_html);
    rawText = parsed.visibleText;
    rawWordCount = parsed.wordCount;
    rawHeadings = parsed.headings;
  } else {
    rawText = renderedText;
    rawWordCount = renderedWordCount;
    rawHeadings = renderedHeadings;
  }

  const wordCountDelta = Math.max(0, renderedWordCount - rawWordCount);
  const rawCoveragePercent =
    renderedWordCount === 0
      ? 100
      : Math.min(100, Math.round((rawWordCount / renderedWordCount) * 100));

  const rawHeadingTexts = new Set(rawHeadings.map((h) => h.text.toLowerCase()));
  const missingHeadingsInRaw = renderedHeadings
    .filter((h) => !rawHeadingTexts.has(h.text.toLowerCase()))
    .map((h) => `H${h.level}: ${h.text}`);

  const rawSentences = splitSentences(rawText);
  const renderedSentences = splitSentences(renderedText);

  const rawLowerSet = new Set(rawSentences.map((s) => s.toLowerCase()));
  const renderedLowerSet = new Set(renderedSentences.map((s) => s.toLowerCase()));

  const rawSegments: DiffSegment[] = rawSentences.map((text) => ({
    text,
    status: renderedLowerSet.has(text.toLowerCase()) ? "matched" : "only_raw",
  }));
  const renderedSegments: DiffSegment[] = renderedSentences.map((text) => ({
    text,
    status: rawLowerSet.has(text.toLowerCase()) ? "matched" : "js_only",
  }));

  let assessment: RawVsRenderedPageDiff["assessment"] = "equivalent";
  let detail = "Primary text and headings are already present in raw server HTML.";

  if (
    renderedWordCount > 0 &&
    (rawCoveragePercent < 35 || (wordCountDelta >= 120 && rawCoveragePercent < 70))
  ) {
    assessment = "js_dependent";
    detail = `Only ${rawCoveragePercent}% of rendered words (${rawWordCount} vs ${renderedWordCount}) exist without JavaScript execution; non-JS crawlers miss ${wordCountDelta} words.`;
  } else if (wordCountDelta > 20 || missingHeadingsInRaw.length > 0) {
    assessment = "partial_js_enhancement";
    detail = `${wordCountDelta} extra word(s) and ${missingHeadingsInRaw.length} heading(s) appear after client-side JavaScript rendering.`;
  }

  return {
    pageUrl: page.url,
    path: page.path || "/",
    renderMode: page.render_mode,
    rawWordCount,
    renderedWordCount,
    wordCountDelta,
    rawCoveragePercent,
    rawHeadingCount: rawHeadings.length,
    renderedHeadingCount: renderedHeadings.length,
    missingHeadingsInRaw,
    rawSegments,
    renderedSegments,
    assessment,
    detail,
  };
}

function collectJsonLdEntities(node: unknown, out: Record<string, unknown>[]): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdEntities(item, out);
    return;
  }
  if (typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj["@graph"])) {
      collectJsonLdEntities(obj["@graph"], out);
    } else {
      out.push(obj);
    }
  }
}

function extractStringValues(val: unknown): string[] {
  if (typeof val === "string") return [val.trim()].filter(Boolean);
  if (Array.isArray(val)) return val.flatMap(extractStringValues);
  if (val && typeof val === "object" && "name" in val) {
    return extractStringValues((val as { name?: unknown }).name);
  }
  return [];
}

function evaluateStructuredData(
  page: PersistedPageRow
): StructuredDataConsistencyReport {
  const syntaxErrors: string[] = [];
  const rawBlocks: unknown[] = Array.isArray(page.structured_data)
    ? [...page.structured_data]
    : [];

  if (page.raw_html) {
    const $ = cheerio.load(page.raw_html);
    $("script[type='application/ld+json']").each((idx, el) => {
      const text = ($(el).html() ?? $(el).text()).trim();
      if (!text) return;
      try {
        JSON.parse(text);
      } catch (err) {
        syntaxErrors.push(
          `Block #${idx + 1} invalid JSON-LD: ${err instanceof Error ? err.message : "parse failed"}`
        );
      }
    });
  }

  const entities: Record<string, unknown>[] = [];
  collectJsonLdEntities(rawBlocks, entities);

  const typesSet = new Set<string>();
  const matchedFields: Array<{ field: string; valuePreview: string }> = [];
  const mismatchedFields: Array<{
    field: string;
    declaredPreview: string;
    reason: string;
  }> = [];

  const visibleHaystack =
    `${page.title ?? ""} ${page.meta_description ?? ""} ${page.visible_text ?? ""}`.toLowerCase();
  const visibleWordSet = new Set(normalizeTextTokens(visibleHaystack));

  for (const entity of entities) {
    const typeVal = entity["@type"];
    if (typeof typeVal === "string") typesSet.add(typeVal);
    else if (Array.isArray(typeVal)) {
      for (const t of typeVal) if (typeof t === "string") typesSet.add(t);
    }

    for (const fieldName of ["headline", "name", "author"] as const) {
      const vals = extractStringValues(entity[fieldName]);
      for (const val of vals.slice(0, 2)) {
        const tokens = normalizeTextTokens(val);
        if (tokens.length === 0) continue;
        const hits = tokens.filter((t) => visibleWordSet.has(t)).length;
        const ratio = hits / tokens.length;
        const preview = val.slice(0, 100);
        if (ratio >= 0.5 || visibleHaystack.includes(val.toLowerCase())) {
          matchedFields.push({ field: fieldName, valuePreview: preview });
        } else {
          mismatchedFields.push({
            field: fieldName,
            declaredPreview: preview,
            reason: `Declared JSON-LD '${fieldName}' ("${preview}") is absent from visible HTML copy.`,
          });
        }
      }
    }
  }

  let status: StructuredDataConsistencyReport["status"] = "none_present";
  if (syntaxErrors.length > 0) status = "syntax_error";
  else if (entities.length === 0) status = "none_present";
  else if (mismatchedFields.length > 0) status = "valid_with_mismatches";
  else status = "valid_and_consistent";

  return {
    pageUrl: page.url,
    path: page.path || "/",
    jsonLdBlockCount: entities.length + syntaxErrors.length,
    syntaxErrors,
    typesDetected: Array.from(typesSet),
    matchedFields,
    mismatchedFields,
    status,
  };
}

function evaluateClaritySignals(page: PersistedPageRow): PageClaritySignalsReport {
  const titleText = page.title?.trim() || null;
  const titleDescriptive = Boolean(
    titleText &&
    titleText.length >= 12 &&
    !/^(home|untitled|index|welcome)$/i.test(titleText)
  );

  const headings = normalizeHeadingList(page.headings);
  const h1Count = headings.filter((h) => h.level === 1).length;
  let headingOrderClean = h1Count === 1;
  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i].level - headings[i - 1].level > 1) {
      headingOrderClean = false;
      break;
    }
  }

  const metaTags = page.meta_tags ?? {};
  let authorDetected: string | null =
    metaTags["author"] || metaTags["article:author"] || null;
  let dateDetected: string | null =
    metaTags["article:published_time"] ||
    metaTags["article:modified_time"] ||
    metaTags["date"] ||
    null;

  // Check JSON-LD author/date
  const entities: Record<string, unknown>[] = [];
  collectJsonLdEntities(page.structured_data, entities);
  for (const e of entities) {
    if (!authorDetected) {
      const a = extractStringValues(e["author"])[0];
      if (a) authorDetected = a;
    }
    if (!dateDetected && typeof e["datePublished"] === "string") {
      dateDetected = e["datePublished"];
    } else if (!dateDetected && typeof e["dateModified"] === "string") {
      dateDetected = e["dateModified"];
    }
  }

  if (page.raw_html && (!authorDetected || !dateDetected)) {
    const $ = cheerio.load(page.raw_html);
    if (!authorDetected) {
      const relAuthor = $("[rel='author']").first().text().trim();
      if (relAuthor) authorDetected = relAuthor.slice(0, 80);
    }
    if (!dateDetected) {
      const timeAttr =
        $("time[datetime]").first().attr("datetime")?.trim() ||
        $("time").first().text().trim();
      if (timeAttr) dateDetected = timeAttr.slice(0, 60);
    }
  }

  const pathLower = (page.path || "/").toLowerCase();
  const editorialContextExpected =
    /\/(?:blog|news|article|guide|docs|changelog|press|research)\//.test(pathLower) ||
    entities.some((e) =>
      ["Article", "BlogPosting", "NewsArticle", "TechArticle"].includes(
        String(e["@type"] ?? "")
      )
    );

  const notes: string[] = [];
  if (!titleDescriptive) notes.push("Missing or generic <title> (< 12 chars).");
  if (h1Count !== 1)
    notes.push(`Found ${h1Count} <h1> tag(s); prefer one primary <h1>.`);
  if (!headingOrderClean && h1Count === 1) {
    notes.push("Heading hierarchy skips levels (e.g. H1 -> H3).");
  }
  if (editorialContextExpected && !authorDetected) {
    notes.push("Editorial/article route lacks clear author attribution.");
  }
  if (editorialContextExpected && !dateDetected) {
    notes.push("Editorial/article route lacks publication/update date.");
  }

  const clarityStatus: PageClaritySignalsReport["clarityStatus"] =
    notes.length === 0
      ? "strong"
      : titleDescriptive && h1Count === 1
        ? "partial"
        : "needs_clarity";

  return {
    pageUrl: page.url,
    path: page.path || "/",
    titleText,
    titleDescriptive,
    h1Count,
    headingOrderClean,
    authorDetected,
    dateDetected,
    editorialContextExpected,
    clarityStatus,
    notes,
  };
}

/**
 * Computes the complete Phase 13 AI Search Readiness analysis strictly separate from
 * WebInspect AI's SiteCore numeric score (no ranking promises, experimental items unpenalized).
 */
export function buildAiReadinessReport(params: {
  audit: Pick<AuditRecord, "id" | "target_url"> & {
    robots_txt_raw?: string | null;
    robots_txt_status?: number | null;
    llms_txt_probe?: unknown | null;
  };
  pages: PersistedPageRow[];
  targetPath?: string;
}): AiReadinessReport {
  const origin = (() => {
    try {
      return new URL(params.audit.target_url).origin;
    } catch {
      return "https://example.com";
    }
  })();

  const robotsTxtRaw = params.audit.robots_txt_raw ?? "";
  const robotsTxtStatus = params.audit.robots_txt_status ?? null;
  const robotsMatrix = buildRobotsAccessMatrix({
    robotsTxtRaw,
    robotsHttpStatus: robotsTxtStatus,
    targetPath: params.targetPath ?? "/",
  });

  const analyzablePages = params.pages.slice(0, 200);
  const pageControls = analyzablePages.map(evaluatePageControls);
  const rawVsRenderedDiffs = analyzablePages.map(compareRawVsRenderedPage);
  const structuredDataReports = analyzablePages.map(evaluateStructuredData);
  const claritySignals = analyzablePages.map(evaluateClaritySignals);

  const probe =
    params.audit.llms_txt_probe &&
    typeof params.audit.llms_txt_probe === "object" &&
    "llmsTxt" in (params.audit.llms_txt_probe as Record<string, unknown>)
      ? (params.audit.llms_txt_probe as LlmsTxtProbeResult)
      : null;

  const experimentalSummary = !probe
    ? "Not yet probed on this crawl (experimental optional file — zero penalty)."
    : probe.llmsTxt.present
      ? `Found /llms.txt (${probe.llmsTxt.linkCount} link(s), ${
          probe.llmsTxt.validMarkdownStructure
            ? "matches H1 + summary/links layout"
            : "non-standard Markdown layout"
        })${probe.llmsFullTxt.present ? " and /llms-full.txt" : ""}. Experimental convention only.`
      : "No /llms.txt file found at domain root. Experimental optional convention only — zero score penalty.";

  const jsDependentCount = rawVsRenderedDiffs.filter(
    (d) => d.assessment === "js_dependent"
  ).length;
  const blockedSnippetsCount = pageControls.filter(
    (c) =>
      c.effect === "blocked_from_snippets_and_ai_overviews" || c.effect === "noindex"
  ).length;
  const schemaErrorsCount = structuredDataReports.filter(
    (s) => s.status === "syntax_error" || s.status === "valid_with_mismatches"
  ).length;
  const weakClarityCount = claritySignals.filter(
    (c) => c.clarityStatus === "needs_clarity"
  ).length;

  const checklist: ChecklistEvaluationItem[] = AI_READINESS_CHECKLIST_CATALOG.map(
    (rule) => {
      let status: ChecklistEvaluationItem["status"] = "pass";
      let findingSummary = "";

      switch (rule.id) {
        case "AI-CHK-001":
          status = robotsMatrix.summary.searchAllowedCount > 0 ? "pass" : "attention";
          findingSummary = `Search bots allowed: ${robotsMatrix.summary.searchAllowedCount}/${robotsMatrix.summary.searchTotalCount}; User-request: ${robotsMatrix.summary.userRequestAllowedCount}/${robotsMatrix.summary.userRequestTotalCount}; Training: ${robotsMatrix.summary.trainingAllowedCount}/${robotsMatrix.summary.trainingTotalCount}.`;
          break;
        case "AI-CHK-002":
          status = blockedSnippetsCount === 0 ? "pass" : "attention";
          findingSummary =
            blockedSnippetsCount === 0
              ? `All ${pageControls.length} inspected page(s) allow search indexing and full snippets.`
              : `${blockedSnippetsCount} page(s) apply noindex, nosnippet, or max-snippet:0 restrictions.`;
          break;
        case "AI-CHK-003":
          status = jsDependentCount === 0 ? "pass" : "attention";
          findingSummary =
            jsDependentCount === 0
              ? `Raw HTML preserves primary copy cleanly across ${rawVsRenderedDiffs.length} inspected page(s).`
              : `${jsDependentCount} page(s) omit > 65% of rendered text in initial pre-JS HTML.`;
          break;
        case "AI-CHK-004":
          status = schemaErrorsCount === 0 ? "pass" : "attention";
          findingSummary =
            schemaErrorsCount === 0
              ? `Structured data blocks validated cleanly against visible copy across ${structuredDataReports.length} page(s).`
              : `${schemaErrorsCount} page(s) contain JSON-LD syntax errors or claims absent from visible text.`;
          break;
        case "AI-CHK-005":
          status = weakClarityCount === 0 ? "pass" : "attention";
          findingSummary =
            weakClarityCount === 0
              ? `Descriptive titles, H1-H3 hierarchy, and metadata checked cleanly on ${claritySignals.length} page(s).`
              : `${weakClarityCount} page(s) have weak title, missing H1, or missing editorial author/date signals.`;
          break;
        case "AI-CHK-006":
          status = "experimental_info";
          findingSummary = experimentalSummary;
          break;
      }

      return {
        ruleId: rule.id,
        version: rule.version,
        title: rule.title,
        standardStatus: rule.standardStatus,
        sourceLabel: rule.sourceLabel,
        sourceUrl: rule.sourceUrl,
        lastChecked: rule.lastChecked,
        status,
        findingSummary,
        noRankingGuaranteeNote: rule.noRankingGuaranteeNote,
      };
    }
  );

  return {
    auditId: params.audit.id,
    origin,
    rulesVersion: AI_READINESS_RULES_VERSION,
    lastChecked: AI_READINESS_LAST_CHECKED,
    noHealthScoreImpactNotice:
      "Separate AI Search Readiness checklist — does not modify your SiteCore health score and makes no guarantees about search rankings or AI citations.",
    robotsMatrix,
    robotsTxtRaw,
    robotsTxtStatus,
    pageControls,
    rawVsRenderedDiffs,
    structuredDataReports,
    claritySignals,
    experimentalLlmsTxt: {
      standardStatus: "experimental",
      penaltyApplied: false,
      checkedAt: probe?.checkedAt ?? null,
      probe,
      summary: experimentalSummary,
    },
    checklist,
  };
}
