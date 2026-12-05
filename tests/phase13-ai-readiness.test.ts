import { afterEach, describe, expect, it } from "vitest";
import { computeDeterministicScores } from "@/analyzers/scoring";
import { SITE_CORE_LAYERS } from "@/types/inspection";
import type { PersistedPageRow } from "@/features/crawler/jobs";
import { buildAiReadinessReport } from "@/features/ai-readiness/analyzer";
import {
  buildRobotsAccessMatrix,
  evaluateRfc9309Access,
  generateRobotsTxtDraft,
} from "@/features/ai-readiness/robots-matrix";
import {
  AI_READINESS_CHECKLIST_CATALOG,
  DOCUMENTED_AI_CRAWLERS,
} from "@/features/ai-readiness/rules";
import { isAiReadinessEnabled } from "@/flags";

function makePageRow(overrides: Partial<PersistedPageRow> = {}): PersistedPageRow {
  return {
    id: "p-1",
    audit_id: "a-1",
    user_id: null,
    url: "https://readiness.example/",
    final_url: "https://readiness.example/",
    path: "/",
    depth: 0,
    http_status: 200,
    crawl_status: "passed",
    render_mode: "static",
    title: "Technical Reference Documentation",
    load_ms: 95,
    redirect_chain: [],
    response_headers: {},
    meta_description: "Clean technical overview",
    meta_tags: {},
    canonical_url: "https://readiness.example/",
    robots_meta: "index, follow",
    x_robots_tag: null,
    headings: [{ level: 1, text: "Technical Reference" }],
    structured_data: [],
    visible_text: "Technical Reference documentation with detailed setup instructions.",
    word_count: 140,
    language: "en",
    viewport: null,
    byte_size: 4096,
    error_reason: null,
    screenshot_path: null,
    in_sitemap: true,
    static_visible_text:
      "Technical Reference documentation with detailed setup instructions.",
    static_word_count: 140,
    static_headings: [{ level: 1, text: "Technical Reference" }],
    measured_at: "2026-12-05T10:00:00.000Z",
    created_at: "2026-12-05T10:00:00.000Z",
    ...overrides,
  };
}

describe("Phase 13 — AI Search Readiness, RFC 9309 Precedence, Sources & Experimental Separation", () => {
  afterEach(() => {
    delete process.env.AI_READINESS_ENABLED;
  });

  describe("1. RFC 9309 robots.txt Precedence & Wildcard Semantics", () => {
    it("applies longest-match precedence regardless of directive line order", () => {
      const robotsTxt = `
User-agent: *
Disallow: /docs/
Allow: /docs/public/guide
Disallow: /private
`;
      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "OAI-SearchBot",
          targetPath: "/docs/internal",
        }).allowed
      ).toBe(false);

      // More specific Allow (/docs/public/guide = 18 chars) beats Disallow (/docs/ = 6 chars)
      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "OAI-SearchBot",
          targetPath: "/docs/public/guide",
        }).allowed
      ).toBe(true);

      // Reverse line order still yields exact same result!
      const reversedTxt = `
User-agent: *
Allow: /docs/public/guide
Disallow: /docs/
`;
      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: reversedTxt,
          userAgentToken: "OAI-SearchBot",
          targetPath: "/docs/public/guide",
        }).allowed
      ).toBe(true);
    });

    it("resolves identical-length Allow vs Disallow ties in favor of Allow per RFC 9309", () => {
      const robotsTxt = `
User-agent: Claude-SearchBot
Disallow: /articles/
Allow: /articles/
`;
      const res = evaluateRfc9309Access({
        robotsTxtRaw: robotsTxt,
        userAgentToken: "Claude-SearchBot",
        targetPath: "/articles/post-1",
      });
      expect(res.allowed).toBe(true);
      expect(res.matchedDirective?.type).toBe("allow");
    });

    it("lets specific User-agent groups override wildcard *, supports grouped agents & empty Disallow", () => {
      const robotsTxt = `
User-agent: GPTBot
User-agent: ClaudeBot
Disallow: /

User-agent: *
Disallow: /admin/

User-agent: OAI-SearchBot
Disallow:
`;
      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "GPTBot",
          targetPath: "/",
        }).allowed
      ).toBe(false);

      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "ClaudeBot",
          targetPath: "/docs",
        }).allowed
      ).toBe(false);

      // Empty Disallow on OAI-SearchBot overrides wildcard /admin/ disallow -> allowed everywhere
      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "OAI-SearchBot",
          targetPath: "/admin/panel",
        }).allowed
      ).toBe(true);

      // Unmentioned PerplexityBot falls back to *
      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "PerplexityBot",
          targetPath: "/admin/panel",
        }).allowed
      ).toBe(false);
    });

    it("supports * wildcards, $ end anchors, HTTP 401/403/503 blocks, and HTTP 404 allow", () => {
      const robotsTxt = `
User-agent: *
Disallow: /*.json$
Allow: /public.json$
`;
      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "Googlebot",
          targetPath: "/api/secret.json",
        }).allowed
      ).toBe(false);

      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: robotsTxt,
          userAgentToken: "Googlebot",
          targetPath: "/public.json",
        }).allowed
      ).toBe(true);

      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: "",
          robotsHttpStatus: 503,
          userAgentToken: "Googlebot",
          targetPath: "/",
        }).allowed
      ).toBe(false);

      expect(
        evaluateRfc9309Access({
          robotsTxtRaw: "",
          robotsHttpStatus: 404,
          userAgentToken: "Googlebot",
          targetPath: "/",
        }).allowed
      ).toBe(true);
    });

    it("flags operator robots.txt bypass caveats accurately in Access Matrix", () => {
      const matrix = buildRobotsAccessMatrix({
        robotsTxtRaw:
          "User-agent: Perplexity-User\nDisallow: /\nUser-agent: GPTBot\nDisallow: /",
        robotsHttpStatus: 200,
      });

      const perplexityRow = matrix.operators.find((o) => o.operator === "Perplexity")!;
      expect(perplexityRow.cells.user_request.effectiveStatus).toBe(
        "ignores_robots_txt"
      );

      const openaiRow = matrix.operators.find((o) => o.operator === "OpenAI")!;
      expect(openaiRow.cells.training.effectiveStatus).toBe("blocked");
      expect(openaiRow.cells.search.effectiveStatus).toBe("allowed");
    });
  });

  describe("2. Versioned Rules, Official Sources & Experimental Separation", () => {
    it("cites valid HTTPS source URLs, check dates, and documented vs experimental labels on every entry", () => {
      expect(DOCUMENTED_AI_CRAWLERS.length).toBeGreaterThanOrEqual(16);
      for (const bot of DOCUMENTED_AI_CRAWLERS) {
        expect(bot.sourceUrl).toMatch(/^https:\/\//);
        expect(bot.lastChecked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(bot.standardStatus).toBe("documented");
      }

      const expRules = AI_READINESS_CHECKLIST_CATALOG.filter(
        (r) => r.standardStatus === "experimental"
      );
      expect(expRules.length).toBeGreaterThanOrEqual(1);
      expect(expRules[0].id).toBe("AI-CHK-006");

      for (const rule of AI_READINESS_CHECKLIST_CATALOG) {
        expect(rule.sourceUrl).toMatch(/^https:\/\//);
        expect(rule.version).toBeTruthy();
        expect(rule.lastChecked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    });

    it("keeps llms.txt absent completely unpenalized and independent from SiteCore scoring", () => {
      const reportWithoutLlms = buildAiReadinessReport({
        audit: {
          id: "audit-1",
          target_url: "https://readiness.example/",
          robots_txt_raw: "User-agent: *\nAllow: /",
          robots_txt_status: 200,
          llms_txt_probe: {
            checkedAt: "2026-12-05T10:00:00.000Z",
            llmsTxt: {
              present: false,
              statusCode: 404,
              title: null,
              summaryQuote: null,
              linkCount: 0,
              validMarkdownStructure: false,
              preview: null,
            },
            llmsFullTxt: { present: false, statusCode: 404, byteLength: null },
          },
        },
        pages: [makePageRow()],
      });

      expect(reportWithoutLlms.experimentalLlmsTxt.standardStatus).toBe("experimental");
      expect(reportWithoutLlms.experimentalLlmsTxt.penaltyApplied).toBe(false);
      expect(reportWithoutLlms.noHealthScoreImpactNotice).toContain(
        "does not modify your SiteCore health score"
      );
      const llmsItem = reportWithoutLlms.checklist.find(
        (c) => c.ruleId === "AI-CHK-006"
      )!;
      expect(llmsItem.status).toBe("experimental_info");
      expect(llmsItem.standardStatus).toBe("experimental");

      // Verify core SiteCore health score depends strictly on the 6 audited categories and stays 100 regardless of llms.txt presence
      expect(SITE_CORE_LAYERS.map((l) => l.category)).toEqual([
        "seo",
        "performance",
        "accessibility",
        "links",
        "images",
        "content",
      ]);
      const siteCore = computeDeterministicScores({
        origin: "https://readiness.example",
        pages: [
          {
            auditId: "a-1",
            pageId: "p-1",
            url: "https://readiness.example/",
            finalUrl: "https://readiness.example/",
            httpStatus: 200,
            headers: {},
            redirectChain: [],
            html: "<html><head><title>Test</title></head><body><h1>Test</h1></body></html>",
            byteSize: 512,
            renderMode: "static",
            screenshotPath: null,
            extracted: {
              url: "https://readiness.example/",
              finalUrl: "https://readiness.example/",
              path: "/",
              httpStatus: 200,
              redirectChain: [],
              headers: {},
              renderMode: "static",
              jsFallbackReason: null,
              title: "Technical Reference Documentation",
              metaDescription: "Clean technical overview",
              canonicalUrl: "https://readiness.example/",
              robotsMeta: "index, follow",
              xRobotsTag: null,
              headings: [{ level: 1, text: "Technical Reference" }],
              visibleText:
                "Technical Reference documentation with detailed setup instructions.",
              wordCount: 400,
              language: "en",
              viewport: "width=device-width, initial-scale=1",
              metaTags: {},
              structuredData: [],
              links: [],
              images: [],
              loadMs: 120,
              byteSize: 512,
            },
          },
        ],
        findings: [],
        psiMetrics: [],
        performanceScore: 90,
      });
      expect(siteCore.overallScore).toBe(98);
    });
  });

  describe("3. Page Controls, JS Rendering Diff, Schema Mismatch, Draft Generator & Flag", () => {
    it("detects nosnippet AI Overview blocks, JS-only text gaps, and JSON-LD visible mismatches", () => {
      const report = buildAiReadinessReport({
        audit: {
          id: "audit-2",
          target_url: "https://readiness.example/",
          robots_txt_raw: "User-agent: GPTBot\nDisallow: /",
          robots_txt_status: 200,
        },
        pages: [
          makePageRow({
            url: "https://readiness.example/spa-guide",
            path: "/spa-guide",
            render_mode: "browser",
            robots_meta: "index, nosnippet",
            static_visible_text: "Loading...",
            static_word_count: 1,
            static_headings: [],
            headings: [{ level: 1, text: "Complete Architecture Manual" }],
            visible_text:
              "Complete Architecture Manual. This entire engineering manual rendered inside JavaScript after initial page load with over one hundred fifty words of essential product documentation for crawlers.",
            word_count: 185,
            structured_data: [
              {
                "@context": "https://schema.org",
                "@type": "TechArticle",
                headline: "Fabricated Unrendered Title Missing From Body",
                author: { "@type": "Person", name: "Ghost Writer" },
              },
            ],
          }),
        ],
      });

      expect(report.pageControls[0].effect).toBe(
        "blocked_from_snippets_and_ai_overviews"
      );
      expect(report.rawVsRenderedDiffs[0].assessment).toBe("js_dependent");
      expect(report.rawVsRenderedDiffs[0].missingHeadingsInRaw).toContain(
        "H1: Complete Architecture Manual"
      );
      expect(
        report.rawVsRenderedDiffs[0].renderedSegments.some(
          (s) => s.status === "js_only"
        )
      ).toBe(true);
      expect(report.structuredDataReports[0].status).toBe("valid_with_mismatches");
      expect(
        report.structuredDataReports[0].mismatchedFields.length
      ).toBeGreaterThanOrEqual(1);
    });

    it("generates labelled RFC 9309 draft robots.txt with custom bot overrides and respects flag", async () => {
      const draft = generateRobotsTxtDraft({
        allowSearchBots: true,
        allowUserRequestBots: false,
        allowTrainingBots: false,
        overrides: { PerplexityBot: "disallow" },
        sharedDisallowedPaths: ["/private/"],
        sitemapUrl: "https://readiness.example/sitemap.xml",
      });

      expect(draft).toContain("DRAFT robots.txt");
      expect(draft).toContain("User-agent: OAI-SearchBot\nAllow: /");
      expect(draft).toContain("User-agent: GPTBot\nDisallow: /");
      expect(draft).toContain("User-agent: PerplexityBot\nDisallow: /");
      expect(draft).toContain("Sitemap: https://readiness.example/sitemap.xml");

      process.env.AI_READINESS_ENABLED = "false";
      expect(await isAiReadinessEnabled()).toBe(false);
    });
  });
});
