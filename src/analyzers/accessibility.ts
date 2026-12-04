import * as cheerio from "cheerio";
import {
  AUTOMATED_A11Y_MANUAL_CHECKLIST,
  createFindingFingerprint,
  getRuleMeta,
} from "@/analyzers/registry";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  AxeViolationRecord,
  RegisteredRule,
  RuleMetadata,
  RuleSeverity,
} from "@/analyzers/types";

type DomElement = NonNullable<ReturnType<cheerio.CheerioAPI>[number]>;
type TagElement = DomElement & {
  tagName: string;
  type: string;
  parent?: { children?: unknown[] } | null;
};

function isTagElement(node: unknown): node is TagElement {
  return (
    typeof node === "object" &&
    node !== null &&
    "tagName" in node &&
    typeof (node as { tagName?: unknown }).tagName === "string"
  );
}

type SyncRegisteredRule = Omit<RegisteredRule, "evaluate"> & {
  evaluate: (context: AnalyzerSiteContext) => AnalyzerFindingDraft[];
};

const MAX_SNIPPET_LENGTH = 480;
const MIN_TAP_TARGET_PX = 48;
const ESCALATED_TAP_TARGET_PX = 24;
const MIN_ZOOM_MAXIMUM_SCALE = 2;

const MANUAL_REVIEW_NOTE_PREFIX = "Automated check — supplement with manual review";

const AXE_DEDUP_BUTTON_LINK = new Set(["button-name", "link-name"]);
const AXE_DEDUP_CONTRAST = new Set(["color-contrast", "color-contrast-enhanced"]);
const AXE_DEDUP_LABELS = new Set(["label", "select-name"]);
const AXE_DEDUP_LANDMARKS = new Set([
  "region",
  "landmark-one-main",
  "landmark-no-duplicate-main",
  "landmark-unique",
  "landmark-main-is-top-level",
  "landmark-banner-is-top-level",
  "landmark-contentinfo-is-top-level",
  "landmark-complementary-is-top-level",
  "landmark-no-duplicate-banner",
  "landmark-no-duplicate-contentinfo",
]);
const AXE_DEDUP_DUPLICATE_IDS = new Set([
  "duplicate-id",
  "duplicate-id-active",
  "duplicate-id-aria",
]);
const AXE_DEDUP_VIEWPORT = new Set(["meta-viewport", "meta-viewport-large"]);
const AXE_DEDUP_TAP_TARGET = new Set(["target-size"]);

const ALL_HANDLED_AXE_RULE_IDS = new Set([
  ...AXE_DEDUP_BUTTON_LINK,
  ...AXE_DEDUP_CONTRAST,
  ...AXE_DEDUP_LABELS,
  ...AXE_DEDUP_LANDMARKS,
  ...AXE_DEDUP_DUPLICATE_IDS,
  ...AXE_DEDUP_VIEWPORT,
  ...AXE_DEDUP_TAP_TARGET,
]);

function requireRuleMeta(ruleId: string): RuleMetadata {
  const meta = getRuleMeta(ruleId);
  if (!meta) {
    throw new Error(`Missing rule metadata in registry for ${ruleId}`);
  }
  return meta;
}

function isHtmlAuditablePage(page: AnalyzedPageInput): boolean {
  const contentType = Object.entries(page.headers).find(
    ([key]) => key.toLowerCase() === "content-type"
  )?.[1];
  if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    return false;
  }
  return Boolean(page.html.trim() || page.renderedMetrics);
}

function resolvePageUrl(page: AnalyzedPageInput): string {
  return page.finalUrl || page.url;
}

function truncateSnippet(raw: string, maxLength = MAX_SNIPPET_LENGTH): string {
  const compact = raw.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 3)}...`;
}

function normalizeDedupKey(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function buildStaticSelector($: cheerio.CheerioAPI, el: TagElement): string {
  const $el = $(el);
  const id = $el.attr("id")?.trim();
  if (id) {
    return `#${id}`;
  }

  const tag = el.tagName.toLowerCase();
  const classNames = ($el.attr("class") || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((cls) => `.${cls}`)
    .join("");

  const parent = el.parent;
  if (parent && Array.isArray(parent.children)) {
    const sameTagSiblings = parent.children.filter(
      (child): child is TagElement =>
        isTagElement(child) && child.type === "tag" && child.tagName === el.tagName
    );
    if (sameTagSiblings.length > 1) {
      const idx = sameTagSiblings.indexOf(el) + 1;
      return `${tag}${classNames}:nth-of-type(${idx})`;
    }
  }

  return `${tag}${classNames}`;
}

function buildA11yFinding(params: {
  meta: RuleMetadata;
  page: AnalyzedPageInput;
  selector: string;
  snippet: string;
  evidenceDetail: string;
  severity?: RuleSeverity;
  confidence?: AnalyzerFindingDraft["confidence"];
  howToFix?: string;
  highlightRect?: AnalyzerFindingDraft["highlightRect"];
  codePatch?: AnalyzerFindingDraft["codePatch"];
}): AnalyzerFindingDraft {
  const pageUrl = resolvePageUrl(params.page);
  const snippet = truncateSnippet(params.snippet || params.selector);
  const highlightRect = params.highlightRect ?? null;
  const screenshotPath = params.page.screenshotPath ?? null;
  const highlightToken = createFindingFingerprint({
    ruleId: params.meta.ruleId,
    pageUrl,
    selector: params.selector,
    snippet,
  });

  const evidence = params.evidenceDetail.includes(MANUAL_REVIEW_NOTE_PREFIX)
    ? params.evidenceDetail
    : `${MANUAL_REVIEW_NOTE_PREFIX}. ${params.evidenceDetail}`;

  return {
    ruleId: params.meta.ruleId,
    category: "accessibility",
    severity: params.severity ?? params.meta.defaultSeverity,
    confidence: params.confidence ?? "high",
    effort: params.meta.effort,
    isScored: true,
    measurementStatus: "measured",
    pageUrl,
    pageId: params.page.pageId,
    selector: params.selector,
    snippet,
    highlightToken,
    screenshotPath,
    highlightRect,
    automatedCheck: true,
    manualReviewRequired: [...AUTOMATED_A11Y_MANUAL_CHECKLIST],
    evidence,
    whyItMatters: params.meta.whyItMatters,
    howToFix: params.howToFix ?? params.meta.howToFix,
    ...(params.codePatch ? { codePatch: params.codePatch } : {}),
  };
}

function findMatchingAxeViolations(
  page: AnalyzedPageInput,
  predicate: (id: string) => boolean
): AxeViolationRecord[] {
  const violations = page.renderedMetrics?.axeViolations ?? [];
  return violations.filter((v) => predicate(v.id));
}

function mapAxeImpactToSeverity(
  impact: string | null | undefined,
  fallback: RuleSeverity
): RuleSeverity {
  switch (impact) {
    case "critical":
      return "critical";
    case "serious":
      return "high";
    case "moderate":
      return "medium";
    case "minor":
      return "low";
    default:
      return fallback;
  }
}

function hasStaticAccessibleName($: cheerio.CheerioAPI, el: TagElement): boolean {
  const $el = $(el);
  if ($el.text().trim().length > 0) return true;
  if ($el.attr("aria-label")?.trim()) return true;
  if ($el.attr("aria-labelledby")?.trim()) return true;
  if ($el.attr("title")?.trim()) return true;

  const hasNamedImg = $el
    .find("img[alt]")
    .toArray()
    .some((img) => Boolean($(img).attr("alt")?.trim()));
  if (hasNamedImg) return true;

  const hasAccessibleSvg = $el
    .find("svg")
    .toArray()
    .some((svg) => {
      const $svg = $(svg);
      if ($svg.attr("aria-hidden") === "true") return false;
      if ($svg.attr("aria-label")?.trim()) return true;
      return Boolean($svg.children("title").first().text().trim());
    });

  return hasAccessibleSvg;
}

function hasStaticFormControlLabel($: cheerio.CheerioAPI, el: TagElement): boolean {
  const $el = $(el);
  if ($el.attr("aria-label")?.trim()) return true;
  if ($el.attr("aria-labelledby")?.trim()) return true;
  if ($el.attr("title")?.trim()) return true;
  if ($el.closest("label").length > 0) return true;

  const id = $el.attr("id")?.trim();
  if (!id) return false;

  return $("label[for]")
    .toArray()
    .some((labelEl) => $(labelEl).attr("for")?.trim() === id);
}

/**
 * Splits a stylesheet string into `{ selector, body }` blocks, ignoring `@media`/`@keyframes`
 * wrappers at outer level by inspecting inner declaration blocks.
 */
function extractCssRuleBlocks(
  cssText: string
): Array<{ selector: string; body: string }> {
  const cleaned = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks: Array<{ selector: string; body: string }> = [];
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null = blockRe.exec(cleaned);
  while (match) {
    const selector = match[1].trim();
    const body = match[2].trim();
    if (selector && body && !selector.startsWith("@")) {
      blocks.push({ selector, body });
    }
    match = blockRe.exec(cleaned);
  }
  return blocks;
}

function parseViewportContent(content: string): {
  userScalableDisabled: boolean;
  maximumScale: number | null;
} {
  let userScalableDisabled = false;
  let maximumScale: number | null = null;

  const parts = content.split(/[,;]+/);
  for (const part of parts) {
    const [rawKey, rawVal] = part.split("=").map((s) => s.trim().toLowerCase());
    if (!rawKey || rawVal === undefined) continue;
    if (rawKey === "user-scalable") {
      if (rawVal === "no" || rawVal === "0" || rawVal === "false") {
        userScalableDisabled = true;
      }
    } else if (rawKey === "maximum-scale") {
      const parsed = Number.parseFloat(rawVal);
      if (Number.isFinite(parsed)) {
        maximumScale = parsed;
      }
    }
  }

  return { userScalableDisabled, maximumScale };
}

// =============================================================================
// A11Y-004: Button or link has no accessible name
// =============================================================================
export const A11Y_004_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-004"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page)) continue;

      const seen = new Set<string>();
      const markSeen = (selector: string, html: string): boolean => {
        const sKey = `sel:${normalizeDedupKey(selector)}`;
        const hKey = `html:${normalizeDedupKey(html)}`;
        if (seen.has(sKey) || (html.trim() && seen.has(hKey))) {
          return false;
        }
        seen.add(sKey);
        if (html.trim()) seen.add(hKey);
        return true;
      };

      // 1. Live Chromium renderedMetrics.unnamedControls
      for (const item of page.renderedMetrics?.unnamedControls ?? []) {
        if (!markSeen(item.selector, item.html)) continue;
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: item.selector,
            snippet: item.html,
            highlightRect: item.rect,
            evidenceDetail: `Interactive control (${item.selector}) has an empty accessible name in rendered DOM.`,
          })
        );
      }

      // 2. axe-core button-name / link-name violations
      for (const violation of findMatchingAxeViolations(page, (id) =>
        AXE_DEDUP_BUTTON_LINK.has(id)
      )) {
        for (const node of violation.nodes) {
          const selector = node.target.join(" ") || "button, a";
          if (!markSeen(selector, node.html)) continue;
          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet: node.html,
              highlightRect: node.rect,
              evidenceDetail: `axe-core "${violation.id}": ${node.failureSummary || violation.help}`,
            })
          );
        }
      }

      // 3. Static cheerio fallback (<button>, <a href>, [role="button"], [role="link"])
      if (page.html.trim()) {
        const $ = cheerio.load(page.html);
        $('button, a[href], [role="button"], [role="link"]').each((_, rawEl) => {
          if (!isTagElement(rawEl)) return;
          const el = rawEl;
          const $el = $(el);
          if ($el.attr("aria-hidden") === "true") return;
          if (hasStaticAccessibleName($, el)) return;

          const selector = buildStaticSelector($, el);
          const snippet = $.html(el) || `<${el.tagName}>`;
          if (!markSeen(selector, snippet)) return;

          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet,
              highlightRect: null,
              evidenceDetail: `Interactive <${el.tagName.toLowerCase()}> (${selector}) has no visible text, aria-label, aria-labelledby, or title.`,
            })
          );
        });
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-005: Insufficient foreground/background color contrast
// =============================================================================
export const A11Y_005_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-005"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page) || !page.renderedMetrics) continue;

      const seen = new Set<string>();

      for (const issue of page.renderedMetrics.contrastIssues ?? []) {
        const key = `${normalizeDedupKey(issue.selector)}::${normalizeDedupKey(issue.html)}`;
        if (seen.has(key)) continue;
        seen.add(key);

        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: issue.selector,
            snippet: issue.html,
            highlightRect: issue.rect,
            evidenceDetail: `Measured contrast ratio ${issue.ratio.toFixed(2)}:1 is below required ${issue.required}:1 (${issue.foreground} on ${issue.background}).`,
          })
        );
      }

      for (const violation of findMatchingAxeViolations(page, (id) =>
        AXE_DEDUP_CONTRAST.has(id)
      )) {
        for (const node of violation.nodes) {
          const selector = node.target.join(" ") || "body";
          const key = `${normalizeDedupKey(selector)}::${normalizeDedupKey(node.html)}`;
          if (seen.has(key)) continue;
          seen.add(key);

          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet: node.html,
              highlightRect: node.rect,
              evidenceDetail: `axe-core "${violation.id}": ${node.failureSummary || violation.help}`,
            })
          );
        }
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-006: Orphaned form control missing programmatic label
// =============================================================================
export const A11Y_006_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-006"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page)) continue;

      const seen = new Set<string>();
      const markSeen = (selector: string, html: string): boolean => {
        const sKey = `sel:${normalizeDedupKey(selector)}`;
        const hKey = `html:${normalizeDedupKey(html)}`;
        if (seen.has(sKey) || (html.trim() && seen.has(hKey))) {
          return false;
        }
        seen.add(sKey);
        if (html.trim()) seen.add(hKey);
        return true;
      };

      // 1. Live Chromium orphanedLabels
      for (const issue of page.renderedMetrics?.orphanedLabels ?? []) {
        if (!markSeen(issue.selector, issue.html)) continue;
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: issue.selector,
            snippet: issue.html,
            highlightRect: issue.rect,
            evidenceDetail: `Form control (${issue.selector}) has no associated <label>, aria-label, or aria-labelledby.`,
          })
        );
      }

      // 2. axe-core label / select-name violations
      for (const violation of findMatchingAxeViolations(page, (id) =>
        AXE_DEDUP_LABELS.has(id)
      )) {
        for (const node of violation.nodes) {
          const selector = node.target.join(" ") || "input, select, textarea";
          if (!markSeen(selector, node.html)) continue;
          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet: node.html,
              highlightRect: node.rect,
              evidenceDetail: `axe-core "${violation.id}": ${node.failureSummary || violation.help}`,
            })
          );
        }
      }

      // 3. Static cheerio fallback
      if (page.html.trim()) {
        const $ = cheerio.load(page.html);
        $("input, select, textarea").each((_, rawEl) => {
          if (!isTagElement(rawEl)) return;
          const el = rawEl;
          const $el = $(el);
          if ($el.attr("aria-hidden") === "true") return;

          if (el.tagName.toLowerCase() === "input") {
            const type = ($el.attr("type") || "text").trim().toLowerCase();
            if (
              type === "hidden" ||
              type === "submit" ||
              type === "button" ||
              type === "reset" ||
              type === "image"
            ) {
              return;
            }
          }

          if (hasStaticFormControlLabel($, el)) return;

          const selector = buildStaticSelector($, el);
          const snippet = $.html(el) || `<${el.tagName}>`;
          if (!markSeen(selector, snippet)) return;

          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet,
              highlightRect: null,
              evidenceDetail: `Form control <${el.tagName.toLowerCase()}> (${selector}) is missing a <label for>, wrapping <label>, aria-label, or aria-labelledby.`,
            })
          );
        });
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-007: Missing or ambiguous landmark regions (<main>, <nav>)
// =============================================================================
export const A11Y_007_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-007"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page)) continue;

      let mainCount = 0;
      let unlabeledNavCount = 0;
      let navCount = 0;
      let fallbackSnippet = "<body>...</body>";
      let secondMainSnippet = "<main>...</main>";
      let unlabeledNavSnippet = "<nav>...</nav>";
      let unlabeledNavSelector = "nav";

      const $ = page.html.trim() ? cheerio.load(page.html) : null;
      if ($) {
        const bodyHtml = $("body").html() ?? $.html();
        fallbackSnippet = truncateSnippet(bodyHtml || "<body></body>", 240);
      }

      if (page.renderedMetrics?.landmarks) {
        mainCount = page.renderedMetrics.landmarks.mainCount;
        unlabeledNavCount = page.renderedMetrics.landmarks.unlabeledNavCount;
        navCount = page.renderedMetrics.landmarks.hasNav
          ? Math.max(unlabeledNavCount, 1)
          : 0;
      } else if ($) {
        const mainEls = $('main, [role="main"]').toArray();
        mainCount = mainEls.length;
        if (mainEls.length > 1) {
          secondMainSnippet = $.html(mainEls[1]) || "<main>...</main>";
        }

        const navEls = $('nav, [role="navigation"]').toArray();
        navCount = navEls.length;
        if (navEls.length > 1) {
          const unlabeled = navEls.filter((navEl) => {
            const $nav = $(navEl);
            return (
              !$nav.attr("aria-label")?.trim() && !$nav.attr("aria-labelledby")?.trim()
            );
          });
          unlabeledNavCount = unlabeled.length;
          if (unlabeled[0] && isTagElement(unlabeled[0])) {
            unlabeledNavSnippet = $.html(unlabeled[0]) || "<nav>...</nav>";
            unlabeledNavSelector = buildStaticSelector($, unlabeled[0]);
          }
        }
      }

      let reportedMissingMain = false;
      let reportedMultipleMain = false;
      let reportedUnlabeledNav = false;

      if (mainCount === 0) {
        reportedMissingMain = true;
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: "body",
            snippet: fallbackSnippet,
            evidenceDetail:
              'Page is missing a <main> (or role="main") landmark region.',
          })
        );
      } else if (mainCount > 1) {
        reportedMultipleMain = true;
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: 'main, [role="main"]',
            snippet: secondMainSnippet,
            evidenceDetail: `Found ${mainCount} <main> landmarks; documents should expose exactly one primary <main> landmark.`,
          })
        );
      }

      if (unlabeledNavCount > 0) {
        reportedUnlabeledNav = true;
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: unlabeledNavSelector,
            snippet: unlabeledNavSnippet,
            evidenceDetail: `Found ${unlabeledNavCount} unlabeled <nav> landmark(s) out of ${Math.max(navCount, unlabeledNavCount)} navigation regions; add distinct aria-label attributes.`,
          })
        );
      }

      for (const violation of findMatchingAxeViolations(page, (id) =>
        AXE_DEDUP_LANDMARKS.has(id)
      )) {
        if (violation.id === "landmark-one-main" && reportedMissingMain) {
          continue;
        }
        if (violation.id === "landmark-no-duplicate-main" && reportedMultipleMain) {
          continue;
        }
        if (violation.id === "landmark-unique" && reportedUnlabeledNav) {
          continue;
        }

        const firstNode = violation.nodes[0];
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: firstNode?.target.join(" ") || "body",
            snippet: firstNode?.html || fallbackSnippet,
            highlightRect: firstNode?.rect ?? null,
            evidenceDetail: `axe-core "${violation.id}": ${firstNode?.failureSummary || violation.help}`,
          })
        );
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-008: Duplicate DOM id values
// =============================================================================
export const A11Y_008_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-008"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page)) continue;

      const seenIds = new Set<string>();
      const seenSelectors = new Set<string>();

      for (const dup of page.renderedMetrics?.duplicateIds ?? []) {
        seenIds.add(dup.idValue);
        seenSelectors.add(normalizeDedupKey(dup.firstSelector));
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: dup.firstSelector || `#${dup.idValue}`,
            snippet: dup.html,
            highlightRect: dup.rect,
            evidenceDetail: `DOM id "${dup.idValue}" appears ${dup.count} times on the same page.`,
          })
        );
      }

      for (const violation of findMatchingAxeViolations(page, (id) =>
        AXE_DEDUP_DUPLICATE_IDS.has(id)
      )) {
        for (const node of violation.nodes) {
          const selector = node.target.join(" ") || "[id]";
          const normalizedSel = normalizeDedupKey(selector);
          const idMatch = node.html.match(/\bid\s*=\s*["']([^"']+)["']/i);
          const idVal = idMatch?.[1]?.trim();

          if ((idVal && seenIds.has(idVal)) || seenSelectors.has(normalizedSel)) {
            continue;
          }
          if (idVal) seenIds.add(idVal);
          seenSelectors.add(normalizedSel);

          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet: node.html,
              highlightRect: node.rect,
              evidenceDetail: `axe-core "${violation.id}": ${node.failureSummary || violation.help}`,
            })
          );
        }
      }

      if (page.html.trim()) {
        const $ = cheerio.load(page.html);
        const groups = new Map<string, TagElement[]>();

        $("[id]").each((_, rawEl) => {
          if (!isTagElement(rawEl)) return;
          const el = rawEl;
          const idValue = $(el).attr("id")?.trim();
          if (!idValue) return;
          const bucket = groups.get(idValue) ?? [];
          bucket.push(el);
          groups.set(idValue, bucket);
        });

        for (const [idValue, els] of groups.entries()) {
          if (els.length <= 1 || seenIds.has(idValue)) continue;
          seenIds.add(idValue);

          const selector = `#${idValue}`;
          const snippet = $.html(els[1]) || $.html(els[0]) || selector;
          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet,
              evidenceDetail: `DOM id "${idValue}" appears ${els.length} times in the document.`,
            })
          );
        }
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-009: Suppressed keyboard focus indicator
// =============================================================================
export const A11Y_009_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-009"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page)) continue;

      const seen = new Set<string>();
      const markSeen = (selector: string, html: string): boolean => {
        const sKey = `sel:${normalizeDedupKey(selector)}`;
        const hKey = `html:${normalizeDedupKey(html)}`;
        if (seen.has(sKey) || (html.trim() && seen.has(hKey))) {
          return false;
        }
        seen.add(sKey);
        if (html.trim()) seen.add(hKey);
        return true;
      };

      for (const issue of page.renderedMetrics?.focusIssues ?? []) {
        if (!markSeen(issue.selector, issue.html)) continue;
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: issue.selector,
            snippet: issue.html,
            highlightRect: issue.rect,
            evidenceDetail: issue.reason,
          })
        );
      }

      if (page.html.trim()) {
        const $ = cheerio.load(page.html);

        // Check inline style="...outline: none / 0..." on interactive controls
        $(
          'button, a[href], input:not([type="hidden"]), select, textarea, [tabindex], [role="button"], [role="link"]'
        ).each((_, rawEl) => {
          if (!isTagElement(rawEl)) return;
          const el = rawEl;
          const styleAttr = ($(el).attr("style") || "").toLowerCase();
          if (!/outline\s*:\s*(none|0(?:px)?)\b/i.test(styleAttr)) return;

          const selector = buildStaticSelector($, el);
          const snippet = $.html(el) || selector;
          if (!markSeen(selector, snippet)) return;

          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet,
              evidenceDetail: `Inline style on ${selector} suppresses focus outline (outline: none / 0) without a visible focus-ring fallback.`,
            })
          );
        });

        // Check <style> blocks for outline: none / 0 without :focus-visible fallback
        const allStyleText = $("style")
          .toArray()
          .map((styleEl) => $(styleEl).html() || "")
          .join("\n");

        if (allStyleText.trim()) {
          const blocks = extractCssRuleBlocks(allStyleText);
          const hasFocusVisibleRing = blocks.some(
            (b) =>
              /:focus-visible\b/i.test(b.selector) &&
              ((/outline\s*:/i.test(b.body) &&
                !/outline\s*:\s*(none|0(?:px)?)\b/i.test(b.body)) ||
                (/box-shadow\s*:/i.test(b.body) &&
                  !/box-shadow\s*:\s*none\b/i.test(b.body)))
          );

          for (const block of blocks) {
            if (!/outline\s*:\s*(none|0(?:px)?)\b/i.test(block.body)) continue;

            const hasBoxShadowFallback =
              /box-shadow\s*:/i.test(block.body) &&
              !/box-shadow\s*:\s*none\b/i.test(block.body);
            if (hasBoxShadowFallback) continue;

            const targetsFocusOrInteractive =
              /:focus\b/i.test(block.selector) ||
              /(?:^|[\s,>~+])(?:\*|button|a|input|select|textarea)\b/i.test(
                block.selector
              );
            if (!targetsFocusOrInteractive) continue;

            // :focus:not(:focus-visible) { outline: none } is valid when :focus-visible restores a ring
            if (
              /:focus\s*:not\(\s*:focus-visible\s*\)/i.test(block.selector) &&
              hasFocusVisibleRing
            ) {
              continue;
            }

            // General rule on button/a/* is only excused if :focus-visible explicitly restores a ring
            if (!/:focus\b/i.test(block.selector) && hasFocusVisibleRing) {
              continue;
            }

            const ruleSelector = `style (${block.selector})`;
            const snippet = `${block.selector} { ${block.body} }`;
            if (!markSeen(ruleSelector, snippet)) continue;

            findings.push(
              buildA11yFinding({
                meta,
                page,
                selector: block.selector,
                snippet,
                evidenceDetail: `Stylesheet rule "${block.selector}" suppresses outline (outline: none / 0) without a :focus-visible focus indicator.`,
              })
            );
          }
        }
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-010: Mobile viewport missing or zoom-blocking enabled
// =============================================================================
export const A11Y_010_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-010"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page)) continue;

      let emittedForPage = false;

      // Prefer axe-core meta-viewport result if present (carries exact node snippet)
      for (const violation of findMatchingAxeViolations(page, (id) =>
        AXE_DEDUP_VIEWPORT.has(id)
      )) {
        const node = violation.nodes[0];
        emittedForPage = true;
        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: node?.target.join(" ") || 'meta[name="viewport"]',
            snippet: node?.html || '<meta name="viewport">',
            highlightRect: node?.rect ?? null,
            evidenceDetail: `axe-core "${violation.id}": ${node?.failureSummary || violation.help}`,
          })
        );
        break;
      }

      if (emittedForPage || !page.html.trim()) continue;

      const $ = cheerio.load(page.html);
      const viewportMeta = $("meta[name]")
        .toArray()
        .find((el) => $(el).attr("name")?.trim().toLowerCase() === "viewport");

      if (!viewportMeta) {
        const extractedViewport = page.extracted?.viewport;
        if (!extractedViewport) {
          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector: "head",
              snippet: truncateSnippet($("head").html() || "<head></head>", 240),
              evidenceDetail: 'Missing <meta name="viewport"> tag in document head.',
            })
          );
          continue;
        }

        const parsed = parseViewportContent(extractedViewport);
        if (
          parsed.userScalableDisabled ||
          (parsed.maximumScale !== null && parsed.maximumScale < MIN_ZOOM_MAXIMUM_SCALE)
        ) {
          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector: 'meta[name="viewport"]',
              snippet: `<meta name="viewport" content="${extractedViewport}" />`,
              evidenceDetail: `Viewport meta blocks pinch zoom (${extractedViewport}).`,
            })
          );
        }
        continue;
      }

      const content = $(viewportMeta).attr("content") || "";
      const parsed = parseViewportContent(content);
      if (
        parsed.userScalableDisabled ||
        (parsed.maximumScale !== null && parsed.maximumScale < MIN_ZOOM_MAXIMUM_SCALE)
      ) {
        const reasons: string[] = [];
        if (parsed.userScalableDisabled) reasons.push("user-scalable disabled");
        if (
          parsed.maximumScale !== null &&
          parsed.maximumScale < MIN_ZOOM_MAXIMUM_SCALE
        ) {
          reasons.push(`maximum-scale=${parsed.maximumScale} (< 2)`);
        }

        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: 'meta[name="viewport"]',
            snippet:
              $.html(viewportMeta) || `<meta name="viewport" content="${content}">`,
            evidenceDetail: `Viewport meta blocks pinch zoom (${reasons.join(", ")}).`,
          })
        );
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-011: Undersized interactive tap target (< 48x48px)
// =============================================================================
export const A11Y_011_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-011"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page) || !page.renderedMetrics) continue;

      const seen = new Set<string>();

      for (const target of page.renderedMetrics.tapTargets ?? []) {
        if (target.width >= MIN_TAP_TARGET_PX && target.height >= MIN_TAP_TARGET_PX) {
          continue;
        }

        const key = `${normalizeDedupKey(target.selector)}::${normalizeDedupKey(target.html)}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const isBelowWcagMin =
          target.width < ESCALATED_TAP_TARGET_PX ||
          target.height < ESCALATED_TAP_TARGET_PX;

        findings.push(
          buildA11yFinding({
            meta,
            page,
            selector: target.selector,
            snippet: target.html,
            severity: isBelowWcagMin ? "high" : meta.defaultSeverity,
            highlightRect: target.rect,
            evidenceDetail: `Rendered interactive target (${target.selector}) measures ${target.width}×${target.height}px, below the 48×48px touch target guideline${isBelowWcagMin ? " and below 24×24px WCAG 2.2 AA minimum" : ""}.`,
          })
        );
      }

      for (const violation of findMatchingAxeViolations(page, (id) =>
        AXE_DEDUP_TAP_TARGET.has(id)
      )) {
        for (const node of violation.nodes) {
          const selector = node.target.join(" ") || "button, a";
          const key = `${normalizeDedupKey(selector)}::${normalizeDedupKey(node.html)}`;
          if (seen.has(key)) continue;
          seen.add(key);

          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet: node.html,
              highlightRect: node.rect,
              evidenceDetail: `axe-core "${violation.id}": ${node.failureSummary || violation.help}`,
            })
          );
        }
      }
    }

    return findings;
  },
};

// =============================================================================
// A11Y-012: Additional axe-core WCAG 2.2 AA rendered violations
// =============================================================================
export const A11Y_012_RULE: SyncRegisteredRule = {
  meta: requireRuleMeta("A11Y-012"),
  evaluate(context: AnalyzerSiteContext): AnalyzerFindingDraft[] {
    const meta = this.meta;
    const findings: AnalyzerFindingDraft[] = [];

    for (const page of context.pages) {
      if (!isHtmlAuditablePage(page) || !page.renderedMetrics) continue;

      for (const violation of page.renderedMetrics.axeViolations ?? []) {
        if (ALL_HANDLED_AXE_RULE_IDS.has(violation.id)) {
          continue;
        }

        const severity = mapAxeImpactToSeverity(violation.impact, meta.defaultSeverity);

        const nodes =
          violation.nodes.length > 0
            ? violation.nodes
            : [
                {
                  target: ["html"],
                  html: violation.help,
                  failureSummary: violation.description,
                  rect: null,
                },
              ];

        for (const node of nodes) {
          const selector = node.target.join(" ") || "html";
          const summarySuffix = node.failureSummary ? ` — ${node.failureSummary}` : "";

          findings.push(
            buildA11yFinding({
              meta,
              page,
              selector,
              snippet: node.html || violation.help,
              severity,
              highlightRect: node.rect,
              evidenceDetail: `axe-core "${violation.id}" (${violation.impact ?? "moderate"}): ${violation.help}${summarySuffix}`,
              howToFix: `${violation.help}. Reference: ${violation.helpUrl}`,
            })
          );
        }
      }
    }

    return findings;
  },
};

export const ACCESSIBILITY_RULES: readonly RegisteredRule<AnalyzerSiteContext>[] = [
  A11Y_004_RULE,
  A11Y_005_RULE,
  A11Y_006_RULE,
  A11Y_007_RULE,
  A11Y_008_RULE,
  A11Y_009_RULE,
  A11Y_010_RULE,
  A11Y_011_RULE,
  A11Y_012_RULE,
] as const;

/**
 * Evaluates all accessibility rules (A11Y-004 .. A11Y-012) across crawled pages
 * using live Chromium/axe-core telemetry and static Cheerio DOM fallbacks.
 */
export function analyzeAccessibility(
  context: AnalyzerSiteContext
): AnalyzerFindingDraft[] {
  const results: AnalyzerFindingDraft[] = [];
  for (const rule of ACCESSIBILITY_RULES) {
    const ruleFindings = rule.evaluate(context);
    if (Array.isArray(ruleFindings)) {
      results.push(...ruleFindings);
    }
  }
  return results;
}
