import * as cheerio from "cheerio";
import { getRuleMeta } from "@/analyzers/registry";
import type {
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  RegisteredRule,
} from "@/analyzers/types";

type PageInput = AnalyzerSiteContext["pages"][number];
type RuleMeta = RegisteredRule<AnalyzerSiteContext>["meta"];

const THIN_PAGE_WORD_THRESHOLD = 150;
const DUPLICATE_MIN_WORD_COUNT = 30;
const NEAR_DUPLICATE_THRESHOLD = 0.8;
const HEADING_OUTLINE_MIN_WORDS = 300;
const LONG_PARAGRAPH_WORD_THRESHOLD = 150;
const READABILITY_MIN_WORDS = 60;
const FLESCH_COMPLEX_THRESHOLD = 45;

const ENGLISH_STOPWORDS = new Set([
  "the",
  "and",
  "is",
  "are",
  "to",
  "of",
  "in",
  "for",
  "that",
  "with",
  "this",
  "on",
  "it",
  "as",
  "be",
  "by",
  "from",
  "or",
  "an",
  "you",
  "your",
  "we",
  "can",
  "will",
  "have",
  "not",
]);

const NON_ENGLISH_ASCII_STOPWORDS = new Set([
  // Spanish / Portuguese
  "que",
  "los",
  "las",
  "para",
  "con",
  "una",
  "por",
  "como",
  "pero",
  "mas",
  "sobre",
  "entre",
  "desde",
  "esta",
  "este",
  // French
  "les",
  "des",
  "une",
  "pour",
  "dans",
  "avec",
  "sur",
  "pas",
  "plus",
  "nous",
  "vous",
  // German
  "der",
  "die",
  "das",
  "und",
  "ist",
  "nicht",
  "ein",
  "eine",
  "mit",
  "auf",
  "von",
  "zu",
]);

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /\blorem ipsum\b/i,
  /\bcoming soon\b/i,
  /\bunder construction\b/i,
  /\btbd\b/i,
  /\binsert text\b/i,
  /\[placeholder\]/i,
];

function requireRuleMeta(ruleId: string): RuleMeta {
  const meta = getRuleMeta(ruleId);
  if (!meta) {
    throw new Error(`Missing rule metadata in RULE_REGISTRY for ${ruleId}`);
  }
  return meta;
}

function getPageUrl(page: PageInput): string {
  return page.finalUrl || page.url;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeComparableText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildWord3Grams(normalizedText: string): Set<string> {
  const words = normalizedText ? normalizedText.split(" ").filter(Boolean) : [];
  const grams = new Set<string>();
  for (let i = 0; i <= words.length - 3; i += 1) {
    grams.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return grams;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  let intersection = 0;
  for (const item of smaller) {
    if (larger.has(item)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function buildDraft(
  meta: RuleMeta,
  page: PageInput,
  overrides: {
    severity?: AnalyzerFindingDraft["severity"];
    confidence?: AnalyzerFindingDraft["confidence"];
    selector: string;
    snippet: string;
    highlightToken?: string | null;
    sourcePages?: string[];
    evidence: string;
  }
): AnalyzerFindingDraft {
  const draft: AnalyzerFindingDraft = {
    ruleId: meta.ruleId,
    category: meta.category,
    severity: overrides.severity ?? meta.defaultSeverity,
    confidence: overrides.confidence ?? "high",
    effort: meta.effort,
    isScored: meta.isScored,
    measurementStatus: "measured",
    pageUrl: getPageUrl(page),
    pageId: page.pageId ?? null,
    selector: overrides.selector,
    snippet: overrides.snippet,
    highlightToken: overrides.highlightToken ?? null,
    screenshotPath: page.screenshotPath ?? null,
    automatedCheck: meta.automated,
    evidence: overrides.evidence,
    whyItMatters: meta.whyItMatters,
    howToFix: meta.howToFix,
  };

  if (overrides.sourcePages && overrides.sourcePages.length > 0) {
    draft.sourcePages = overrides.sourcePages;
  }
  if (meta.manualReviewNotes.length > 0) {
    draft.manualReviewRequired = [...meta.manualReviewNotes];
  }

  return draft;
}

function buildElementSelector(
  $: cheerio.CheerioAPI,
  idAttr: string | undefined,
  tagName: string,
  indexInTag: number
): string {
  const trimmedId = idAttr?.trim();
  if (trimmedId && /^[A-Za-z_][\w-]*$/.test(trimmedId)) {
    return `#${trimmedId}`;
  }
  const totalOfTag = $(tagName).length;
  if (totalOfTag <= 1) {
    return tagName;
  }
  return `${tagName}:nth-of-type(${indexInTag + 1})`;
}

function extractExcerptAroundMatch(
  text: string,
  matchIndex: number,
  matchLength: number,
  maxLength = 200
): string {
  if (text.length <= maxLength) {
    return text;
  }
  const halfWindow = Math.max(0, Math.floor((maxLength - matchLength) / 2));
  const start = Math.max(0, matchIndex - halfWindow);
  const end = Math.min(text.length, start + maxLength);
  const adjustedStart = Math.max(0, end - maxLength);
  const prefix = adjustedStart > 0 ? "..." : "";
  const suffix = end < text.length ? "..." : "";
  return `${prefix}${text.slice(adjustedStart, end)}${suffix}`;
}

function isLikelyAsciiEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const asciiLetters = text.match(/[A-Za-z]/g) ?? [];
  if (asciiLetters.length / letters.length < 0.95) {
    return false;
  }

  const tokens = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (tokens.length === 0) return false;

  let englishHits = 0;
  let nonEnglishHits = 0;
  for (const token of tokens) {
    if (ENGLISH_STOPWORDS.has(token)) englishHits += 1;
    if (NON_ENGLISH_ASCII_STOPWORDS.has(token)) nonEnglishHits += 1;
  }

  if (englishHits === 0 && nonEnglishHits >= 3) {
    return false;
  }
  if (nonEnglishHits > englishHits * 2 && nonEnglishHits >= 4) {
    return false;
  }

  return true;
}

function isEnglishPage(
  language: string | null | undefined,
  visibleText: string
): boolean {
  const trimmedLang = language?.trim() ?? "";
  if (trimmedLang.length > 0) {
    return /^en(?:-|$)/i.test(trimmedLang);
  }
  return isLikelyAsciiEnglish(visibleText);
}

/**
 * Counts approximate English syllables in a single word using vowel-group and
 * silent-suffix heuristics. Returns 0 for tokens without alphabetic letters.
 */
export function countEnglishSyllables(word: string): number {
  const cleaned = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!cleaned) return 0;
  if (cleaned.length <= 3) return 1;

  let normalized = cleaned;
  if (/(?:[^dt]ed)$/.test(normalized)) {
    normalized = normalized.slice(0, -2);
  } else if (/(?:[^sxz]es)$/.test(normalized) && !/(?:ch|sh|g)es$/.test(normalized)) {
    normalized = normalized.slice(0, -2);
  } else if (
    /(?:[^aeiouy]e)$/.test(normalized) &&
    !/(?:[^aeiouy]le)$/.test(normalized)
  ) {
    normalized = normalized.slice(0, -1);
  }

  normalized = normalized.replace(/^y/, "");
  const vowelGroups = normalized.match(/[aeiouy]+/g);
  return Math.max(1, vowelGroups ? vowelGroups.length : 1);
}

/**
 * Computes the English-only Flesch Reading Ease score:
 * `206.835 - 1.015 * (words / sentences) - 84.6 * (syllables / words)`,
 * clamped to `[0, 100]`.
 */
export function computeFleschReadingEaseEnglish(text: string): number {
  const words = text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? [];
  if (words.length === 0) return 0;

  const sentenceChunks = text
    .split(/[.!?]+(?:\s+|$)/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => /[A-Za-z0-9]/.test(chunk));
  const sentenceCount = Math.max(1, sentenceChunks.length);

  let syllableCount = 0;
  for (const word of words) {
    syllableCount += /[A-Za-z]/.test(word) ? countEnglishSyllables(word) : 1;
  }

  const rawScore =
    206.835 -
    1.015 * (words.length / sentenceCount) -
    84.6 * (syllableCount / words.length);
  const clamped = Math.max(0, Math.min(100, rawScore));
  return Math.round(clamped * 10) / 10;
}

/**
 * Computes word 3-gram Jaccard similarity (`0..1`) between two text strings after
 * case-folding and collapsing punctuation and whitespace.
 */
export function computeTextSimilarity3Gram(textA: string, textB: string): number {
  const normA = normalizeComparableText(textA);
  const normB = normalizeComparableText(textB);
  if (!normA || !normB) return 0;

  const wordsA = normA.split(" ").filter(Boolean);
  const wordsB = normB.split(" ").filter(Boolean);
  if (wordsA.length < 3 || wordsB.length < 3) {
    return normA === normB ? 1 : 0;
  }

  return jaccardSimilarity(buildWord3Grams(normA), buildWord3Grams(normB));
}

function evaluateCnt001(
  ctx: AnalyzerSiteContext,
  meta: RuleMeta
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const wordCount = page.extracted.wordCount;
    if (wordCount < THIN_PAGE_WORD_THRESHOLD) {
      const visible = normalizeWhitespace(page.extracted.visibleText);
      const snippet = visible ? visible.slice(0, 180) : "(no visible text)";

      findings.push(
        buildDraft(meta, page, {
          confidence: wordCount < 50 ? "high" : "medium",
          selector: "body",
          snippet,
          evidence: `Visible page word count is ${wordCount} words (below the ${THIN_PAGE_WORD_THRESHOLD}-word minimum threshold).`,
        })
      );
    }
  }

  return findings;
}

function evaluateCnt002(
  ctx: AnalyzerSiteContext,
  meta: RuleMeta
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  const prepared = ctx.pages.map((page) => {
    const normalizedText = normalizeComparableText(page.extracted.visibleText);
    const words = normalizedText ? normalizedText.split(" ").filter(Boolean) : [];
    const eligible =
      page.extracted.wordCount >= DUPLICATE_MIN_WORD_COUNT &&
      words.length >= DUPLICATE_MIN_WORD_COUNT;

    return {
      page,
      url: getPageUrl(page),
      normalizedText,
      grams: eligible ? buildWord3Grams(normalizedText) : new Set<string>(),
      eligible,
    };
  });

  for (let i = 0; i < prepared.length; i += 1) {
    const current = prepared[i];
    if (!current.eligible) continue;

    const matches: Array<{ url: string; similarity: number; exact: boolean }> = [];
    const seenUrls = new Set<string>();

    for (let j = 0; j < prepared.length; j += 1) {
      if (i === j) continue;
      const candidate = prepared[j];
      if (!candidate.eligible) continue;
      if (candidate.url === current.url || seenUrls.has(candidate.url)) continue;

      if (current.normalizedText === candidate.normalizedText) {
        seenUrls.add(candidate.url);
        matches.push({ url: candidate.url, similarity: 1, exact: true });
        continue;
      }

      const similarity = jaccardSimilarity(current.grams, candidate.grams);
      if (similarity >= NEAR_DUPLICATE_THRESHOLD) {
        seenUrls.add(candidate.url);
        matches.push({ url: candidate.url, similarity, exact: false });
      }
    }

    if (matches.length === 0) continue;

    matches.sort((a, b) => b.similarity - a.similarity);
    const sourcePages = matches.map((m) => m.url);
    const evidenceDetails = matches
      .map((m) => {
        const pct = Math.round(m.similarity * 100);
        return m.exact
          ? `Exact duplicate (${pct}% similarity) with ${m.url}`
          : `Near-duplicate (${pct}% 3-gram similarity) with ${m.url}`;
      })
      .join("; ");

    findings.push(
      buildDraft(meta, current.page, {
        confidence: matches.some((m) => m.exact) ? "high" : "medium",
        selector: "main, body",
        snippet: normalizeWhitespace(current.page.extracted.visibleText).slice(0, 180),
        sourcePages,
        evidence: `${evidenceDetails}.`,
      })
    );
  }

  return findings;
}

function evaluateCnt003(
  ctx: AnalyzerSiteContext,
  meta: RuleMeta
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const { wordCount, headings, visibleText } = page.extracted;
    if (wordCount < HEADING_OUTLINE_MIN_WORDS) continue;

    const hasH1 = headings.some((h) => h.level === 1);
    const hasSubheadings = headings.some((h) => h.level === 2 || h.level === 3);

    let skippedJumps = 0;
    let maxJump = 0;
    for (let i = 1; i < headings.length; i += 1) {
      const diff = headings[i].level - headings[i - 1].level;
      if (diff > 1) {
        skippedJumps += 1;
        if (diff > maxJump) {
          maxJump = diff;
        }
      }
    }

    const hasBrokenHierarchy = !hasH1 || skippedJumps > 2 || maxJump > 2;
    if (hasSubheadings && !hasBrokenHierarchy) continue;

    const reasons: string[] = [];
    if (!hasSubheadings) {
      reasons.push("missing <h2>/<h3> section subheadings");
    }
    if (!hasH1) {
      reasons.push("missing <h1> primary heading");
    }
    if (skippedJumps > 2 || maxJump > 2) {
      reasons.push(
        `broken heading hierarchy (${skippedJumps} skipped jump(s), max level jump +${maxJump})`
      );
    }

    const snippet =
      headings.length > 0
        ? headings
            .slice(0, 6)
            .map((h) => `<h${h.level}>${h.text}</h${h.level}>`)
            .join(" ")
        : normalizeWhitespace(visibleText).slice(0, 160) || "(no headings found)";

    findings.push(
      buildDraft(meta, page, {
        selector: headings.length > 0 ? "h1, h2, h3" : "body",
        snippet,
        evidence: `Page has ${wordCount} words with ${reasons.join("; ")}.`,
      })
    );
  }

  return findings;
}

function evaluateCnt004(
  ctx: AnalyzerSiteContext,
  meta: RuleMeta
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    if (!page.html) continue;
    const $ = cheerio.load(page.html);
    let pIndex = 0;

    $("p").each((_, el) => {
      const currentIndex = pIndex;
      pIndex += 1;

      if ($(el).closest("noscript, template, svg").length > 0) return;

      const text = normalizeWhitespace($(el).text());
      if (!text) return;

      const words = text.split(/\s+/).filter(Boolean);
      if (words.length <= LONG_PARAGRAPH_WORD_THRESHOLD) return;

      const snippet = text.length > 220 ? `${text.slice(0, 217)}...` : text;
      const highlightToken = words.slice(0, 12).join(" ").slice(0, 100).trim();
      const selector = buildElementSelector($, $(el).attr("id"), "p", currentIndex);

      findings.push(
        buildDraft(meta, page, {
          selector,
          snippet,
          highlightToken,
          evidence: `Paragraph contains ${words.length} words (> ${LONG_PARAGRAPH_WORD_THRESHOLD}-word threshold).`,
        })
      );
    });
  }

  return findings;
}

function evaluateCnt005(
  ctx: AnalyzerSiteContext,
  meta: RuleMeta
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const visibleText = normalizeWhitespace(page.extracted.visibleText);
    if (!isEnglishPage(page.extracted.language, visibleText)) {
      continue;
    }

    const proseWords = visibleText.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? [];
    if (
      page.extracted.wordCount < READABILITY_MIN_WORDS ||
      proseWords.length < READABILITY_MIN_WORDS
    ) {
      continue;
    }

    const score = computeFleschReadingEaseEnglish(visibleText);
    if (score >= FLESCH_COMPLEX_THRESHOLD) {
      continue;
    }

    const displayNum = Math.min(44.9, Math.round(score * 10) / 10);
    const formattedScore = Number.isInteger(displayNum)
      ? String(displayNum)
      : displayNum.toFixed(1);

    findings.push(
      buildDraft(meta, page, {
        severity: "info",
        confidence: "medium",
        selector: "main, body",
        snippet: visibleText.slice(0, 200),
        evidence: `English-only Flesch Reading Ease score: ${formattedScore}/100 (< 45 suggests dense prose)`,
      })
    );
  }

  return findings;
}

function evaluateCnt006(
  ctx: AnalyzerSiteContext,
  meta: RuleMeta
): AnalyzerFindingDraft[] {
  const findings: AnalyzerFindingDraft[] = [];

  for (const page of ctx.pages) {
    const $ = cheerio.load(page.html ?? "");
    $("script, style, noscript, template").remove();

    const mainEl = $("main");
    const hasMain = mainEl.length > 0;
    const mainClone = mainEl.first().clone();
    mainClone.find("svg").remove();
    const mainWordCount = normalizeWhitespace(mainClone.text())
      .split(/\s+/)
      .filter(Boolean).length;

    if (page.extracted.wordCount === 0 || (hasMain && mainWordCount === 0)) {
      findings.push(
        buildDraft(meta, page, {
          selector: hasMain ? "main" : "body",
          snippet: "(empty primary body/main)",
          highlightToken: null,
          evidence:
            page.extracted.wordCount === 0
              ? "Primary page body contains 0 visible words."
              : "Primary <main> landmark contains 0 visible words.",
        })
      );
    }

    let foundInHtml = false;
    const tagCounters = new Map<string, number>();

    $("p, h1, h2, h3, h4, h5, h6").each((_, el) => {
      const tagName =
        "tagName" in el && typeof el.tagName === "string"
          ? el.tagName.toLowerCase()
          : "p";
      const idx = tagCounters.get(tagName) ?? 0;
      tagCounters.set(tagName, idx + 1);

      const text = normalizeWhitespace($(el).text());
      if (!text) return;

      for (const pattern of PLACEHOLDER_PATTERNS) {
        const match = text.match(pattern);
        if (!match || match.index === undefined) continue;

        foundInHtml = true;
        const selector = buildElementSelector($, $(el).attr("id"), tagName, idx);
        findings.push(
          buildDraft(meta, page, {
            selector,
            snippet: extractExcerptAroundMatch(text, match.index, match[0].length),
            highlightToken: match[0],
            evidence: `Detected placeholder text "${match[0]}" inside <${tagName}>.`,
          })
        );
      }
    });

    // Check remaining text inside <main> or <body> outside <p> and <h*> elements
    const containerSelector = hasMain ? "main" : "body";
    const containerClone = (hasMain ? mainEl.first() : $("body").first()).clone();
    containerClone.find("p, h1, h2, h3, h4, h5, h6, svg").remove();
    const residualText = normalizeWhitespace(containerClone.text());

    if (residualText) {
      for (const pattern of PLACEHOLDER_PATTERNS) {
        const match = residualText.match(pattern);
        if (!match || match.index === undefined) continue;

        foundInHtml = true;
        findings.push(
          buildDraft(meta, page, {
            selector: containerSelector,
            snippet: extractExcerptAroundMatch(
              residualText,
              match.index,
              match[0].length
            ),
            highlightToken: match[0],
            evidence: `Detected placeholder text "${match[0]}" inside <${containerSelector}>.`,
          })
        );
      }
    }

    if (!foundInHtml && page.extracted.visibleText) {
      const fallbackText = normalizeWhitespace(page.extracted.visibleText);
      for (const pattern of PLACEHOLDER_PATTERNS) {
        const match = fallbackText.match(pattern);
        if (!match || match.index === undefined) continue;

        findings.push(
          buildDraft(meta, page, {
            selector: "body",
            snippet: extractExcerptAroundMatch(
              fallbackText,
              match.index,
              match[0].length
            ),
            highlightToken: match[0],
            evidence: `Detected placeholder text "${match[0]}" in visible page copy.`,
          })
        );
        break;
      }
    }
  }

  return findings;
}

export const CONTENT_RULES: RegisteredRule<AnalyzerSiteContext>[] = [
  {
    meta: requireRuleMeta("CNT-001"),
    evaluate: (ctx) => evaluateCnt001(ctx, requireRuleMeta("CNT-001")),
  },
  {
    meta: requireRuleMeta("CNT-002"),
    evaluate: (ctx) => evaluateCnt002(ctx, requireRuleMeta("CNT-002")),
  },
  {
    meta: requireRuleMeta("CNT-003"),
    evaluate: (ctx) => evaluateCnt003(ctx, requireRuleMeta("CNT-003")),
  },
  {
    meta: requireRuleMeta("CNT-004"),
    evaluate: (ctx) => evaluateCnt004(ctx, requireRuleMeta("CNT-004")),
  },
  {
    meta: requireRuleMeta("CNT-005"),
    evaluate: (ctx) => evaluateCnt005(ctx, requireRuleMeta("CNT-005")),
  },
  {
    meta: requireRuleMeta("CNT-006"),
    evaluate: (ctx) => evaluateCnt006(ctx, requireRuleMeta("CNT-006")),
  },
];

/**
 * Runs all registered deterministic content analyzer rules (CNT-001 .. CNT-006)
 * across the audited pages in `ctx`.
 */
export async function runContentAnalyzer(
  ctx: AnalyzerSiteContext
): Promise<AnalyzerFindingDraft[]> {
  const results: AnalyzerFindingDraft[] = [];
  for (const rule of CONTENT_RULES) {
    const ruleFindings = await rule.evaluate(ctx);
    results.push(...ruleFindings);
  }
  return results;
}
