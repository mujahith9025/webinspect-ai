import { describe, expect, it } from "vitest";
import { SCORING_VERSION } from "@/analyzers/contracts";
import {
  CATEGORY_WEIGHTS,
  computeDeterministicScores,
  groupAndRankFindings,
  SEVERITY_PENALTY,
} from "@/analyzers/scoring";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  PsiMetricSnapshot,
} from "@/analyzers/types";
import type { ExtractedPageData } from "@/features/crawler/types";

function makePage(idx: number, urlOverride?: string): AnalyzedPageInput {
  const url =
    urlOverride ??
    (idx === 0 ? "https://example.com/" : `https://example.com/p-${idx}`);
  const extracted: ExtractedPageData = {
    url,
    finalUrl: url,
    path: new URL(url).pathname,
    httpStatus: 200,
    redirectChain: [],
    headers: {},
    renderMode: "static",
    jsFallbackReason: null,
    title: `Page ${idx}`,
    metaDescription: `Description ${idx}`,
    metaTags: {},
    canonicalUrl: url,
    robotsMeta: null,
    xRobotsTag: null,
    headings: [{ level: 1, text: `Heading ${idx}` }],
    links: [],
    images: [],
    structuredData: [],
    visibleText: "Sample text",
    wordCount: 300,
    language: "en",
    viewport: "width=device-width, initial-scale=1",
    loadMs: 100,
    byteSize: 2048,
  };
  return {
    auditId: "audit-score-test",
    pageId: `page-${idx}`,
    url,
    finalUrl: url,
    httpStatus: 200,
    headers: {},
    redirectChain: [],
    html: "<html><body><h1>Hi</h1></body></html>",
    byteSize: 2048,
    renderMode: "static",
    screenshotPath: null,
    extracted,
  };
}

function makePsi(score: number): PsiMetricSnapshot {
  return {
    targetUrl: "https://example.com/",
    pageId: "page-0",
    strategy: "mobile",
    status: "measured",
    notMeasuredReason: null,
    lighthouseVersion: "12.4.0",
    performanceScore: score,
    lab: { lcpMs: 2100, cls: 0.04, tbtMs: 100, fcpMs: 1000, speedIndexMs: 2200 },
    field: {
      available: false,
      lcpMs: null,
      inpMs: null,
      cls: null,
      overallCategory: null,
    },
    resources: {
      totalScriptBytes: null,
      heavyScripts: [],
      renderBlockingItems: [],
      unusedJavascriptBytes: null,
      unusedCssBytes: null,
      fontDisplayIssues: [],
      uncompressedResources: [],
      weakCacheResources: [],
    },
    source: "psi_live",
    fetchedAt: "2026-12-04T10:00:00.000Z",
  };
}

function makeFinding(
  overrides: Partial<AnalyzerFindingDraft> & { ruleId: string; pageUrl: string }
): AnalyzerFindingDraft {
  return {
    category: "seo",
    severity: "high",
    confidence: "high",
    effort: "quick",
    isScored: true,
    measurementStatus: "measured",
    pageId: "page-0",
    selector: "head",
    snippet: "<head>...</head>",
    evidence: "Test evidence",
    whyItMatters: "Test reason",
    howToFix: "Fix it",
    ...overrides,
  };
}

describe("Deterministic Phase 5 scoring engine", () => {
  it("matches hand-calculated category deductions and weighted health score", () => {
    /**
     * Hand calculation across 4 pages:
     * - SEO:
     *    1 critical rule (SEO-001) on 2 of 4 pages => 40 * (2/4) = 20 deduction
     *    1 medium rule (SEO-008) on 2 of 4 pages => 10 * (2/4) = 5 deduction
     *    SEO score = 100 - 25 = 75
     * - Performance (Lighthouse lab): 80
     * - Accessibility: clean => 100
     * - Links: 1 high rule (LNK-001) on 1 of 4 pages => 20 * (1/4) = 5 deduction => 95
     * - Images: 1 low rule (IMG-004) on 4 of 4 pages => 4 * (4/4) = 4 deduction => 96
     * - Content: clean => 100
     *
     * Overall Health Score:
     * (75*25 + 80*25 + 100*20 + 95*10 + 96*10 + 100*10) / 100
     * = (1875 + 2000 + 2000 + 950 + 960 + 1000) / 100
     * = 8785 / 100 = 87.85 => rounded 88
     */
    const pages = [makePage(0), makePage(1), makePage(2), makePage(3)];
    const findings: AnalyzerFindingDraft[] = [
      makeFinding({
        ruleId: "SEO-001",
        category: "seo",
        severity: "critical",
        pageUrl: pages[0].url,
      }),
      makeFinding({
        ruleId: "SEO-001",
        category: "seo",
        severity: "critical",
        pageUrl: pages[1].url,
      }),
      makeFinding({
        ruleId: "SEO-008",
        category: "seo",
        severity: "medium",
        pageUrl: pages[2].url,
      }),
      makeFinding({
        ruleId: "SEO-008",
        category: "seo",
        severity: "medium",
        pageUrl: pages[3].url,
      }),
      makeFinding({
        ruleId: "LNK-001",
        category: "links",
        severity: "high",
        pageUrl: pages[1].url,
      }),
      makeFinding({
        ruleId: "IMG-004",
        category: "images",
        severity: "low",
        pageUrl: pages[0].url,
      }),
      makeFinding({
        ruleId: "IMG-004",
        category: "images",
        severity: "low",
        pageUrl: pages[1].url,
      }),
      makeFinding({
        ruleId: "IMG-004",
        category: "images",
        severity: "low",
        pageUrl: pages[2].url,
      }),
      makeFinding({
        ruleId: "IMG-004",
        category: "images",
        severity: "low",
        pageUrl: pages[3].url,
      }),
      // Informational security findings MUST NEVER affect scored categories or health score
      makeFinding({
        ruleId: "SEC-001",
        category: "security",
        severity: "info",
        isScored: false,
        pageUrl: pages[0].url,
      }),
    ];

    const ledger = computeDeterministicScores({
      origin: "https://example.com",
      pages,
      findings,
      psiMetrics: [makePsi(80)],
    });

    expect(ledger.scoringVersion).toBe(SCORING_VERSION);
    expect(ledger.reweighted).toBe(false);
    expect(ledger.siteBlockerTriggered).toBe(false);
    expect(ledger.rawWeightedScore).toBe(87.85);
    expect(ledger.overallScore).toBe(88);

    const byCat = Object.fromEntries(ledger.categories.map((c) => [c.category, c]));
    expect(byCat.seo.score).toBe(75);
    expect(byCat.performance.score).toBe(80);
    expect(byCat.accessibility.score).toBe(100);
    expect(byCat.links.score).toBe(95);
    expect(byCat.images.score).toBe(96);
    expect(byCat.content.score).toBe(100);
  });

  it("reweights remaining categories proportionally when performance is not_measured", () => {
    /**
     * Hand calculation with Performance not_measured (base weights sum = 75):
     * - SEO (25): 60
     * - A11Y (20): 100
     * - Links (10): 100
     * - Images (10): 100
     * - Content (10): 100
     * Weighted sum = (60*25 + 100*20 + 100*10 + 100*10 + 100*10) / 75
     * = (1500 + 5000) / 75 = 6500 / 75 = 86.67 => rounded 87
     */
    const pages = [makePage(0)];
    const findings = [
      makeFinding({
        ruleId: "SEO-002",
        category: "seo",
        severity: "critical",
        pageUrl: pages[0].url,
      }),
    ];

    const ledger = computeDeterministicScores({
      origin: "https://example.com",
      pages,
      findings,
      psiMetrics: [],
      performanceStatus: "not_measured",
      performanceNotMeasuredReason: "PSI API timed out",
    });

    expect(ledger.reweighted).toBe(true);
    expect(ledger.measuredBaseWeightSum).toBe(75);
    expect(ledger.rawWeightedScore).toBe(86.67);
    expect(ledger.overallScore).toBe(87);

    const perfCat = ledger.categories.find((c) => c.category === "performance");
    expect(perfCat?.status).toBe("not_measured");
    expect(perfCat?.effectiveWeight).toBe(0);
    const seoCat = ledger.categories.find((c) => c.category === "seo");
    expect(seoCat?.effectiveWeight).toBe(33.33);
  });

  it("caps overall health score at 50 when a site-wide blocker exists", () => {
    const pages = [makePage(0), makePage(1)];
    const findings = [
      makeFinding({
        ruleId: "SEO-007",
        category: "seo",
        severity: "critical",
        pageUrl: pages[0].url,
      }),
    ];

    const ledger = computeDeterministicScores({
      origin: "https://example.com",
      pages,
      findings,
      psiMetrics: [makePsi(98)],
    });

    expect(ledger.rawWeightedScore).toBeGreaterThan(50);
    expect(ledger.siteBlockerTriggered).toBe(true);
    expect(ledger.siteBlockerReason).toMatch(/SEO-007|noindex/i);
    expect(ledger.overallScore).toBe(50);
  });

  it("groups 40 identical occurrences into 1 task with exact Priority formula", () => {
    /**
     * Hand calculation for Priority = (penalty * reach * confidence) / effort:
     * - Rule IMG-001 across 40 out of 40 pages:
     *   severity=high (20), reach=40/40=1.0, confidence=high (1.0), effort=quick (1)
     *   Priority = (20 * 1.0 * 1.0) / 1 = 20
     * - Rule SEO-001 across 10 out of 40 pages:
     *   severity=critical (40), reach=10/40=0.25, confidence=medium (0.7), effort=moderate (2)
     *   Priority = (40 * 0.25 * 0.7) / 2 = 3.5
     */
    const pages = Array.from({ length: 40 }, (_, i) => makePage(i));
    const findings: AnalyzerFindingDraft[] = [
      ...pages.map((p) =>
        makeFinding({
          ruleId: "IMG-001",
          category: "images",
          severity: "high",
          confidence: "high",
          effort: "quick",
          pageUrl: p.url,
        })
      ),
      ...pages.slice(0, 10).map((p) =>
        makeFinding({
          ruleId: "SEO-001",
          category: "seo",
          severity: "critical",
          confidence: "medium",
          effort: "moderate",
          pageUrl: p.url,
        })
      ),
    ];

    const grouped = groupAndRankFindings(findings, 40);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].ruleId).toBe("IMG-001");
    expect(grouped[0].affectedCount).toBe(40);
    expect(grouped[0].locations).toHaveLength(40);
    expect(grouped[0].reach).toBe(1);
    expect(grouped[0].priorityScore).toBe(20);
    expect(grouped[0].rank).toBe(1);

    expect(grouped[1].ruleId).toBe("SEO-001");
    expect(grouped[1].affectedCount).toBe(10);
    expect(grouped[1].priorityScore).toBe(3.5);
    expect(grouped[1].rank).toBe(2);
  });

  it("produces bit-identical output on repeated runs of identical input", () => {
    const pages = [makePage(0), makePage(1)];
    const findings = [
      makeFinding({
        ruleId: "SEO-002",
        category: "seo",
        severity: "critical",
        pageUrl: pages[0].url,
      }),
      makeFinding({
        ruleId: "A11Y-001",
        category: "accessibility",
        severity: "high",
        pageUrl: pages[1].url,
      }),
    ];

    const first = computeDeterministicScores({
      origin: "https://example.com",
      pages,
      findings,
      psiMetrics: [makePsi(77)],
    });
    const second = computeDeterministicScores({
      origin: "https://example.com",
      pages,
      findings,
      psiMetrics: [makePsi(77)],
    });

    expect(first).toEqual(second);
    expect(SEVERITY_PENALTY).toEqual({
      critical: 40,
      high: 20,
      medium: 10,
      low: 4,
      info: 0,
    });
    expect(CATEGORY_WEIGHTS).toEqual({
      seo: 25,
      performance: 25,
      accessibility: 20,
      links: 10,
      images: 10,
      content: 10,
    });
  });
});
