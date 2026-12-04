import { describe, expect, it, vi } from "vitest";
import {
  SEO_RULES,
  evaluateSeo001Canonical,
  evaluateSeo002Title,
  evaluateSeo003TitleLength,
  evaluateSeo004MetaDescription,
  evaluateSeo005MetaDescriptionLength,
  evaluateSeo006Headings,
  evaluateSeo007Noindex,
  evaluateSeo008RobotsTxt,
  evaluateSeo009Sitemap,
  evaluateSeo010JsonLd,
  evaluateSeo011HttpsAndMixedContent,
  evaluateSeo012LangAndSocialMeta,
  runSeoAnalyzer,
} from "@/analyzers/seo";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  LinkProbeResult,
} from "@/analyzers/types";
import { extractPageData } from "@/features/crawler/extract";

const VALID_TITLE = "Technical SEO Audit Guide — WebInspect AI"; // 41 chars (20..60)
const VALID_DESCRIPTION =
  "Inspect every crawled route with deterministic technical SEO, canonical, robots, sitemap, and structured data rules."; // 115 chars (70..160)

function buildCleanHtml(overrides?: {
  langAttr?: string;
  canonicalHref?: string;
  titleHtml?: string;
  descriptionHtml?: string;
  robotsMetaHtml?: string;
  socialMetaHtml?: string;
  jsonLdHtml?: string;
  bodyHtml?: string;
  headExtraHtml?: string;
}): string {
  const langAttr = overrides?.langAttr ?? 'lang="en"';
  const canonicalHref = overrides?.canonicalHref ?? "https://example.com/guide";
  const canonicalHtml =
    canonicalHref === "" ? "" : `<link rel="canonical" href="${canonicalHref}" />`;
  const titleHtml = overrides?.titleHtml ?? `<title>${VALID_TITLE}</title>`;
  const descriptionHtml =
    overrides?.descriptionHtml ??
    `<meta name="description" content="${VALID_DESCRIPTION}" />`;
  const robotsMetaHtml =
    overrides?.robotsMetaHtml ?? '<meta name="robots" content="index, follow" />';
  const socialMetaHtml =
    overrides?.socialMetaHtml ??
    [
      '<meta property="og:title" content="Technical SEO Audit Guide" />',
      '<meta property="og:description" content="Complete technical SEO inspection guide." />',
      '<meta property="og:image" content="https://example.com/og-cover.png" />',
      '<meta name="twitter:card" content="summary_large_image" />',
    ].join("\n    ");
  const jsonLdHtml =
    overrides?.jsonLdHtml ??
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Technical SEO Audit Guide"}</script>';
  const bodyHtml =
    overrides?.bodyHtml ??
    `<h1>Technical SEO Audit Guide</h1>
    <h2>Canonicalization</h2>
    <p>Always emit a single canonical link per indexable page.</p>
    <h3>Subresource Security</h3>
    <img src="https://cdn.example.com/diagram.webp" alt="SEO diagram" width="800" height="450" />`;
  const headExtraHtml = overrides?.headExtraHtml ?? "";

  return `<!doctype html>
<html${langAttr ? ` ${langAttr}` : ""}>
  <head>
    <meta charset="utf-8" />
    ${titleHtml}
    ${descriptionHtml}
    ${canonicalHtml}
    ${robotsMetaHtml}
    ${socialMetaHtml}
    ${jsonLdHtml}
    ${headExtraHtml}
  </head>
  <body>
    <main>
      ${bodyHtml}
    </main>
  </body>
</html>`;
}

function makePage(
  overrides: Partial<AnalyzedPageInput> & { html?: string } = {}
): AnalyzedPageInput {
  const url = overrides.url ?? "https://example.com/guide";
  const finalUrl = overrides.finalUrl ?? url;
  const httpStatus = overrides.httpStatus ?? 200;
  const headers = overrides.headers ?? { "content-type": "text/html" };
  const html = overrides.html ?? buildCleanHtml({ canonicalHref: finalUrl });

  return {
    auditId: overrides.auditId ?? "audit-1",
    pageId: overrides.pageId ?? "page-1",
    url,
    finalUrl,
    httpStatus,
    headers,
    redirectChain: overrides.redirectChain ?? [],
    html,
    byteSize: overrides.byteSize ?? Buffer.byteLength(html, "utf8"),
    renderMode: overrides.renderMode ?? "static",
    screenshotPath:
      overrides.screenshotPath !== undefined
        ? overrides.screenshotPath
        : "/artifacts/page-1.png",
    renderedMetrics: overrides.renderedMetrics ?? null,
    extracted:
      overrides.extracted ??
      extractPageData({
        url,
        finalUrl,
        httpStatus,
        headers,
        html,
        renderMode: overrides.renderMode ?? "static",
        loadMs: 25,
      }),
  };
}

function makeSiteContext(
  overrides: Partial<AnalyzerSiteContext> = {}
): AnalyzerSiteContext {
  const pages = overrides.pages ?? [makePage()];
  return {
    auditId: overrides.auditId ?? "audit-1",
    origin: overrides.origin ?? "https://example.com",
    pages,
    robotsTxt: overrides.robotsTxt,
    sitemapStatus: overrides.sitemapStatus,
    linkProbes: overrides.linkProbes,
    imageProbes: overrides.imageProbes,
    guardOptions: overrides.guardOptions,
  };
}

function assertValidFindingShape(
  finding: AnalyzerFindingDraft,
  expectedRuleId: string
): void {
  expect(finding.ruleId).toBe(expectedRuleId);
  expect(finding.category).toBe("seo");
  expect(finding.isScored).toBe(true);
  expect(finding.measurementStatus).toBe("measured");
  expect(finding.selector.length).toBeGreaterThan(0);
  expect(finding.snippet.length).toBeGreaterThan(0);
  expect(finding.evidence.length).toBeGreaterThan(0);
  expect(finding.highlightToken).toBeTruthy();
  if (finding.highlightToken) {
    expect(finding.snippet).toContain(finding.highlightToken);
  }
}

describe("Technical SEO Analyzer (SEO-001 .. SEO-012)", () => {
  it("exports all 12 rules in SEO_RULES and returns 0 findings for a completely clean multi-page site", async () => {
    expect(SEO_RULES.map((r) => r.meta.ruleId)).toEqual([
      "SEO-001",
      "SEO-002",
      "SEO-003",
      "SEO-004",
      "SEO-005",
      "SEO-006",
      "SEO-007",
      "SEO-008",
      "SEO-009",
      "SEO-010",
      "SEO-011",
      "SEO-012",
    ]);

    const page1 = makePage({
      pageId: "p1",
      url: "https://example.com/",
      finalUrl: "https://example.com/",
      html: buildCleanHtml({
        canonicalHref: "https://example.com/",
        titleHtml: "<title>Home — WebInspect Technical Site Auditor</title>",
        descriptionHtml:
          '<meta name="description" content="Audit your entire public website for broken links, SEO gaps, image issues, and accessibility defects automatically." />',
      }),
    });
    const page2 = makePage({
      pageId: "p2",
      url: "https://example.com/pricing",
      finalUrl: "https://example.com/pricing",
      html: buildCleanHtml({
        canonicalHref: "https://example.com/pricing",
        titleHtml: "<title>Pricing Plans — WebInspect AI Platform</title>",
        descriptionHtml:
          '<meta name="description" content="Compare team inspection quotas, browser verification limits, and scheduled monitoring options for WebInspect AI." />',
      }),
    });

    const ctx = makeSiteContext({
      pages: [page1, page2],
      robotsTxt: {
        fetched: true,
        statusCode: 200,
        allowSeed: true,
        sitemaps: ["https://example.com/sitemap.xml"],
        body: "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
      },
      sitemapStatus: {
        present: true,
        parseError: null,
        entries: [
          { url: "https://example.com/", status: 200, redirected: false },
          { url: "https://example.com/pricing", status: 200, redirected: false },
        ],
      },
    });

    const findings = await runSeoAnalyzer(ctx);
    expect(findings).toEqual([]);
  });

  describe("SEO-001: Canonical link validation", () => {
    it("passes for valid same-origin canonical and authorized local 127.0.0.1 test harness", async () => {
      const publicCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              canonicalHref: "https://example.com/guide",
            }),
          }),
        ],
      });
      expect(await evaluateSeo001Canonical(publicCtx)).toEqual([]);

      const loopbackHarnessCtx = makeSiteContext({
        origin: "http://127.0.0.1:41234",
        guardOptions: {
          allowLoopbackForTestOnly: true,
          allowedTestPorts: [41234],
        },
        pages: [
          makePage({
            url: "http://127.0.0.1:41234/guide",
            finalUrl: "http://127.0.0.1:41234/guide",
            html: buildCleanHtml({
              canonicalHref: "http://127.0.0.1:41234/guide",
            }),
          }),
        ],
      });
      expect(await evaluateSeo001Canonical(loopbackHarnessCtx)).toEqual([]);
    });

    it("flags missing, duplicate, invalid, localhost, cross-origin, and >= 400 canonicals", async () => {
      const missingCtx = makeSiteContext({
        pages: [makePage({ html: buildCleanHtml({ canonicalHref: "" }) })],
      });
      const missing = await evaluateSeo001Canonical(missingCtx);
      expect(missing).toHaveLength(1);
      expect(missing[0].severity).toBe("critical");
      expect(missing[0].screenshotPath).toBe("/artifacts/page-1.png");
      assertValidFindingShape(missing[0], "SEO-001");

      const duplicateCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              canonicalHref: "https://example.com/guide",
              headExtraHtml:
                '<link rel="canonical" href="https://example.com/other" />',
            }),
          }),
        ],
      });
      const dup = await evaluateSeo001Canonical(duplicateCtx);
      expect(dup).toHaveLength(1);
      expect(dup[0].severity).toBe("critical");
      expect(dup[0].evidence).toContain("2 canonical");
      assertValidFindingShape(dup[0], "SEO-001");

      const invalidCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({ canonicalHref: "http://invalid host/path" }),
          }),
        ],
      });
      const invalid = await evaluateSeo001Canonical(invalidCtx);
      expect(invalid).toHaveLength(1);
      expect(invalid[0].severity).toBe("critical");
      assertValidFindingShape(invalid[0], "SEO-001");

      const localhostCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              canonicalHref: "http://localhost:3000/guide",
            }),
          }),
        ],
      });
      const localhostRes = await evaluateSeo001Canonical(localhostCtx);
      expect(localhostRes).toHaveLength(1);
      expect(localhostRes[0].severity).toBe("critical");
      expect(localhostRes[0].highlightToken).toContain("localhost:3000");
      assertValidFindingShape(localhostRes[0], "SEO-001");

      const crossOriginCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              canonicalHref: "https://other-domain.example/guide",
            }),
          }),
        ],
      });
      const crossOrigin = await evaluateSeo001Canonical(crossOriginCtx);
      expect(crossOrigin).toHaveLength(1);
      expect(crossOrigin[0].severity).toBe("critical");
      expect(crossOrigin[0].evidence).toContain("does not match page origin");
      assertValidFindingShape(crossOrigin[0], "SEO-001");

      const probeBrokenMap = new Map<string, LinkProbeResult>([
        [
          "https://example.com/broken-canonical",
          {
            targetUrl: "https://example.com/broken-canonical",
            methodUsed: "HEAD",
            outcome: "broken",
            statusCode: 404,
            redirectChain: [],
            sourcePages: ["https://example.com/guide"],
          },
        ],
      ]);
      const probeBrokenCtx = makeSiteContext({
        linkProbes: probeBrokenMap,
        pages: [
          makePage({
            html: buildCleanHtml({
              canonicalHref: "https://example.com/broken-canonical",
            }),
          }),
        ],
      });
      const probeBroken = await evaluateSeo001Canonical(probeBrokenCtx);
      expect(probeBroken).toHaveLength(1);
      expect(probeBroken[0].severity).toBe("critical");
      expect(probeBroken[0].evidence).toContain("HTTP 404");
      assertValidFindingShape(probeBroken[0], "SEO-001");

      const pageBrokenCtx = makeSiteContext({
        pages: [
          makePage({
            pageId: "p1",
            url: "https://example.com/guide",
            html: buildCleanHtml({
              canonicalHref: "https://example.com/target-500",
            }),
          }),
          makePage({
            pageId: "p2",
            url: "https://example.com/target-500",
            httpStatus: 500,
            html: buildCleanHtml({
              canonicalHref: "https://example.com/target-500",
            }),
          }),
        ],
      });
      const pageBroken = await evaluateSeo001Canonical(pageBrokenCtx);
      expect(pageBroken).toHaveLength(2);
      expect(pageBroken[0].evidence).toContain("HTTP 500");

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        finalUrl: "https://example.com/gone",
        status: 410,
        headers: {},
        body: "",
        byteLength: 0,
        redirectChain: [],
        resolvedIp: "93.184.216.34",
        truncated: false,
      });
      const fetchVerified = await evaluateSeo001Canonical(
        makeSiteContext({
          pages: [
            makePage({
              html: buildCleanHtml({
                canonicalHref: "https://example.com/gone",
              }),
            }),
          ],
        }),
        { verifyCanonicals: true, fetchFn: mockFetch }
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(fetchVerified).toHaveLength(1);
      expect(fetchVerified[0].evidence).toContain("HTTP 410");
    });
  });

  describe("SEO-002: Missing or duplicate <title>", () => {
    it("passes when every page has a unique non-empty <title>", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            pageId: "p1",
            url: "https://example.com/a",
            html: buildCleanHtml({
              titleHtml: "<title>Page Alpha — WebInspect AI</title>",
            }),
          }),
          makePage({
            pageId: "p2",
            url: "https://example.com/b",
            html: buildCleanHtml({
              titleHtml: "<title>Page Beta — WebInspect AI</title>",
            }),
          }),
        ],
      });
      expect(evaluateSeo002Title(ctx)).toEqual([]);
    });

    it("flags missing/empty <title> as critical and duplicate <title> across pages as high", () => {
      const missingCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              titleHtml: "",
              bodyHtml: "<svg><title>Icon Title</title></svg><h1>Heading</h1>",
            }),
          }),
        ],
      });
      const missing = evaluateSeo002Title(missingCtx);
      expect(missing).toHaveLength(1);
      expect(missing[0].severity).toBe("critical");
      assertValidFindingShape(missing[0], "SEO-002");

      const emptyCtx = makeSiteContext({
        pages: [
          makePage({ html: buildCleanHtml({ titleHtml: "<title>   </title>" }) }),
        ],
      });
      const empty = evaluateSeo002Title(emptyCtx);
      expect(empty).toHaveLength(1);
      expect(empty[0].severity).toBe("critical");
      assertValidFindingShape(empty[0], "SEO-002");

      const dupCtx = makeSiteContext({
        pages: [
          makePage({
            pageId: "p1",
            url: "https://example.com/one",
            html: buildCleanHtml({
              titleHtml: "<title>Shared Product Overview Title</title>",
            }),
          }),
          makePage({
            pageId: "p2",
            url: "https://example.com/two",
            html: buildCleanHtml({
              titleHtml: "<title>Shared Product Overview Title</title>",
            }),
          }),
        ],
      });
      const dups = evaluateSeo002Title(dupCtx);
      expect(dups).toHaveLength(2);
      for (const finding of dups) {
        expect(finding.severity).toBe("high");
        expect(finding.sourcePages).toEqual([
          "https://example.com/one",
          "https://example.com/two",
        ]);
        assertValidFindingShape(finding, "SEO-002");
      }
    });
  });

  describe("SEO-003: Title length advisory", () => {
    it("passes for titles between 20 and 60 characters", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              titleHtml: "<title>Technical Audit Overview — Docs</title>",
            }),
          }),
        ],
      });
      expect(evaluateSeo003TitleLength(ctx)).toEqual([]);
    });

    it("always emits severity 'info' with 'Length advice (not a failure)' when < 20 or > 60 chars", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            pageId: "short",
            url: "https://example.com/short",
            html: buildCleanHtml({ titleHtml: "<title>Home</title>" }),
          }),
          makePage({
            pageId: "long",
            url: "https://example.com/long",
            html: buildCleanHtml({
              titleHtml:
                "<title>This Title Exceeds Sixty Characters By Quite A Large Margin In Search Snippets</title>",
            }),
          }),
        ],
      });
      const findings = evaluateSeo003TitleLength(ctx);
      expect(findings).toHaveLength(2);
      for (const finding of findings) {
        expect(finding.severity).toBe("info");
        expect(finding.evidence).toContain("Length advice (not a failure)");
        assertValidFindingShape(finding, "SEO-003");
      }
    });
  });

  describe("SEO-004: Missing or duplicate meta description", () => {
    it("passes when every page has a unique non-empty meta description", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            pageId: "p1",
            url: "https://example.com/a",
            html: buildCleanHtml({
              descriptionHtml:
                '<meta name="description" content="Unique technical description for page alpha exceeding seventy characters easily." />',
            }),
          }),
          makePage({
            pageId: "p2",
            url: "https://example.com/b",
            html: buildCleanHtml({
              descriptionHtml:
                '<meta name="description" content="Unique technical description for page beta exceeding seventy characters easily." />',
            }),
          }),
        ],
      });
      expect(evaluateSeo004MetaDescription(ctx)).toEqual([]);
    });

    it("flags missing, empty, and duplicate descriptions with severity 'high'", () => {
      const missing = evaluateSeo004MetaDescription(
        makeSiteContext({
          pages: [makePage({ html: buildCleanHtml({ descriptionHtml: "" }) })],
        })
      );
      expect(missing).toHaveLength(1);
      expect(missing[0].severity).toBe("high");
      assertValidFindingShape(missing[0], "SEO-004");

      const empty = evaluateSeo004MetaDescription(
        makeSiteContext({
          pages: [
            makePage({
              html: buildCleanHtml({
                descriptionHtml: '<meta name="description" content="  " />',
              }),
            }),
          ],
        })
      );
      expect(empty).toHaveLength(1);
      expect(empty[0].severity).toBe("high");
      assertValidFindingShape(empty[0], "SEO-004");

      const dups = evaluateSeo004MetaDescription(
        makeSiteContext({
          pages: [
            makePage({
              pageId: "p1",
              url: "https://example.com/a",
              html: buildCleanHtml({
                descriptionHtml: `<meta name="description" content="${VALID_DESCRIPTION}" />`,
              }),
            }),
            makePage({
              pageId: "p2",
              url: "https://example.com/b",
              html: buildCleanHtml({
                descriptionHtml: `<meta name="description" content="${VALID_DESCRIPTION}" />`,
              }),
            }),
          ],
        })
      );
      expect(dups).toHaveLength(2);
      for (const finding of dups) {
        expect(finding.severity).toBe("high");
        expect(finding.sourcePages).toEqual([
          "https://example.com/a",
          "https://example.com/b",
        ]);
        assertValidFindingShape(finding, "SEO-004");
      }
    });
  });

  describe("SEO-005: Meta description length advisory", () => {
    it("passes for meta descriptions between 70 and 160 characters", () => {
      const ctx = makeSiteContext({
        pages: [makePage()],
      });
      expect(evaluateSeo005MetaDescriptionLength(ctx)).toEqual([]);
    });

    it("always emits severity 'info' advisory when description is < 70 or > 160 chars", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            pageId: "short",
            url: "https://example.com/short",
            html: buildCleanHtml({
              descriptionHtml: '<meta name="description" content="Too short." />',
            }),
          }),
          makePage({
            pageId: "long",
            url: "https://example.com/long",
            html: buildCleanHtml({
              descriptionHtml:
                '<meta name="description" content="This meta description is deliberately written to be way longer than one hundred and sixty characters so that search engines will truncate it in organic snippet previews across desktop and mobile." />',
            }),
          }),
        ],
      });
      const findings = evaluateSeo005MetaDescriptionLength(ctx);
      expect(findings).toHaveLength(2);
      for (const finding of findings) {
        expect(finding.severity).toBe("info");
        expect(finding.evidence).toContain("Length advice (not a failure)");
        assertValidFindingShape(finding, "SEO-005");
      }
    });
  });

  describe("SEO-006: Heading structure & hierarchy", () => {
    it("passes for single h1 and non-skipping heading outline", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              bodyHtml:
                "<h1>Primary Title</h1><h2>Section</h2><h3>Subsection</h3><h2>Another Section</h2>",
            }),
          }),
        ],
      });
      expect(evaluateSeo006Headings(ctx)).toEqual([]);
    });

    it("flags missing h1, multiple h1s, and skipped heading levels (h1 -> h3)", () => {
      const missingH1 = evaluateSeo006Headings(
        makeSiteContext({
          pages: [
            makePage({
              html: buildCleanHtml({ bodyHtml: "<h2>Only Subheading</h2>" }),
            }),
          ],
        })
      );
      expect(missingH1).toHaveLength(1);
      expect(missingH1[0].evidence).toContain("Missing primary <h1>");
      assertValidFindingShape(missingH1[0], "SEO-006");

      const multiH1 = evaluateSeo006Headings(
        makeSiteContext({
          pages: [
            makePage({
              html: buildCleanHtml({
                bodyHtml: "<h1>First Heading</h1><h1>Second Heading</h1>",
              }),
            }),
          ],
        })
      );
      expect(multiH1).toHaveLength(1);
      expect(multiH1[0].evidence).toContain("Multiple <h1>");
      assertValidFindingShape(multiH1[0], "SEO-006");

      const skipped = evaluateSeo006Headings(
        makeSiteContext({
          pages: [
            makePage({
              html: buildCleanHtml({
                bodyHtml: "<h1>Primary Heading</h1><h3>Skipped H2</h3>",
              }),
            }),
          ],
        })
      );
      expect(skipped).toHaveLength(1);
      expect(skipped[0].selector).toBe("h3");
      expect(skipped[0].evidence).toContain("<h1> to <h3>");
      assertValidFindingShape(skipped[0], "SEO-006");
    });
  });

  describe("SEO-007: Accidental noindex detection", () => {
    it("passes when robots/googlebot/X-Robots-Tag do not contain noindex", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            headers: { "x-robots-tag": "all" },
            html: buildCleanHtml({
              robotsMetaHtml: '<meta name="robots" content="index, follow" />',
            }),
          }),
        ],
      });
      expect(evaluateSeo007Noindex(ctx)).toEqual([]);
    });

    it("flags noindex in meta[name='robots'], meta[name='googlebot'], and X-Robots-Tag header", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            headers: { "X-Robots-Tag": "noindex, noarchive" },
            html: buildCleanHtml({
              robotsMetaHtml:
                '<meta name="robots" content="noindex, nofollow" /><meta name="googlebot" content="noindex" />',
            }),
          }),
        ],
      });
      const findings = evaluateSeo007Noindex(ctx);
      expect(findings).toHaveLength(3);
      expect(findings.map((f) => f.selector)).toEqual([
        'meta[name="robots"]',
        'meta[name="googlebot"]',
        "http-header:x-robots-tag",
      ]);
      for (const finding of findings) {
        expect(finding.severity).toBe("critical");
        expect(finding.highlightToken?.toLowerCase()).toBe("noindex");
        assertValidFindingShape(finding, "SEO-007");
      }
    });
  });

  describe("SEO-008: robots.txt checks", () => {
    it("passes when robots.txt is fetched 200 and allows seed", () => {
      const ctx = makeSiteContext({
        robotsTxt: {
          fetched: true,
          statusCode: 200,
          allowSeed: true,
          sitemaps: ["https://example.com/sitemap.xml"],
          body: "User-agent: *\nAllow: /",
        },
      });
      expect(evaluateSeo008RobotsTxt(ctx)).toEqual([]);
    });

    it("flags 404/unfetched as medium, 5xx as high, and Disallow: / or !allowSeed as critical", () => {
      const missing404 = evaluateSeo008RobotsTxt(
        makeSiteContext({
          robotsTxt: {
            fetched: false,
            statusCode: 404,
            allowSeed: false,
            sitemaps: [],
          },
        })
      );
      expect(missing404).toHaveLength(1);
      expect(missing404[0].severity).toBe("medium");
      assertValidFindingShape(missing404[0], "SEO-008");

      const server503 = evaluateSeo008RobotsTxt(
        makeSiteContext({
          robotsTxt: {
            fetched: true,
            statusCode: 503,
            allowSeed: false,
            sitemaps: [],
          },
        })
      );
      expect(server503).toHaveLength(1);
      expect(server503[0].severity).toBe("high");
      assertValidFindingShape(server503[0], "SEO-008");

      const blocked = evaluateSeo008RobotsTxt(
        makeSiteContext({
          robotsTxt: {
            fetched: true,
            statusCode: 200,
            allowSeed: false,
            sitemaps: [],
            body: "User-agent: *\nDisallow: /",
          },
        })
      );
      expect(blocked).toHaveLength(1);
      expect(blocked[0].severity).toBe("critical");
      expect(blocked[0].highlightToken).toContain("Disallow: /");
      assertValidFindingShape(blocked[0], "SEO-008");
    });
  });

  describe("SEO-009: sitemap.xml checks", () => {
    it("passes when sitemap is present without parseError and all entries are 200 non-redirected", () => {
      const ctx = makeSiteContext({
        sitemapStatus: {
          present: true,
          parseError: null,
          entries: [{ url: "https://example.com/", status: 200, redirected: false }],
        },
      });
      expect(evaluateSeo009Sitemap(ctx)).toEqual([]);
    });

    it("flags missing sitemap (medium), parseError (high), and redirected/4xx/errored entries (high) with failing URL highlightToken", () => {
      const missing = evaluateSeo009Sitemap(
        makeSiteContext({
          sitemapStatus: {
            present: false,
            entries: [],
          },
        })
      );
      expect(missing).toHaveLength(1);
      expect(missing[0].severity).toBe("medium");
      assertValidFindingShape(missing[0], "SEO-009");

      const broken = evaluateSeo009Sitemap(
        makeSiteContext({
          sitemapStatus: {
            present: true,
            parseError: "Unclosed <urlset> element",
            entries: [
              {
                url: "https://example.com/old-path",
                status: 301,
                redirected: true,
                finalUrl: "https://example.com/new-path",
              },
              {
                url: "https://example.com/dead-page",
                status: 404,
                redirected: false,
              },
              {
                url: "https://example.com/timeout-page",
                status: null,
                redirected: false,
                error: "Request timed out",
              },
            ],
          },
        })
      );
      expect(broken).toHaveLength(4);
      expect(broken[0].severity).toBe("high");
      assertValidFindingShape(broken[0], "SEO-009");

      const failingUrls = [
        "https://example.com/old-path",
        "https://example.com/dead-page",
        "https://example.com/timeout-page",
      ];
      for (let i = 0; i < failingUrls.length; i += 1) {
        const entryFinding = broken[i + 1];
        expect(entryFinding.severity).toBe("high");
        expect(entryFinding.highlightToken).toBe(failingUrls[i]);
        expect(entryFinding.evidence).toContain(failingUrls[i]);
        assertValidFindingShape(entryFinding, "SEO-009");
      }
    });
  });

  describe("SEO-010: JSON-LD structured data validation", () => {
    it("passes for valid single JSON-LD object and valid @graph schema", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              jsonLdHtml:
                '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"WebInspect AI"}]}</script>',
            }),
          }),
        ],
      });
      expect(evaluateSeo010JsonLd(ctx)).toEqual([]);
    });

    it("flags JSON syntax errors and objects missing @context or @type as high", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            pageId: "bad-syntax",
            url: "https://example.com/bad-json",
            html: buildCleanHtml({
              canonicalHref: "https://example.com/bad-json",
              jsonLdHtml:
                '<script type="application/ld+json">{ bad json: true </script>',
            }),
          }),
          makePage({
            pageId: "missing-keys",
            url: "https://example.com/missing-keys",
            html: buildCleanHtml({
              canonicalHref: "https://example.com/missing-keys",
              jsonLdHtml:
                '<script type="application/ld+json">{"@context":"https://schema.org","name":"No Type"}</script>',
            }),
          }),
        ],
      });
      const findings = evaluateSeo010JsonLd(ctx);
      expect(findings).toHaveLength(2);
      expect(findings[0].severity).toBe("high");
      expect(findings[0].evidence).toContain("Invalid JSON syntax");
      assertValidFindingShape(findings[0], "SEO-010");

      expect(findings[1].severity).toBe("high");
      expect(findings[1].evidence).toContain("@type");
      assertValidFindingShape(findings[1], "SEO-010");
    });
  });

  describe("SEO-011: Non-HTTPS origin and mixed-content subresources", () => {
    it("passes for HTTPS pages with HTTPS assets and skips origin warning for local 127.0.0.1 test harness", () => {
      const httpsCtx = makeSiteContext({
        pages: [makePage()],
      });
      expect(evaluateSeo011HttpsAndMixedContent(httpsCtx)).toEqual([]);

      const localHarnessCtx = makeSiteContext({
        origin: "http://127.0.0.1:41234",
        pages: [
          makePage({
            url: "http://127.0.0.1:41234/guide",
            finalUrl: "http://127.0.0.1:41234/guide",
            html: buildCleanHtml({
              canonicalHref: "http://127.0.0.1:41234/guide",
            }),
          }),
        ],
      });
      expect(evaluateSeo011HttpsAndMixedContent(localHarnessCtx)).toEqual([]);
    });

    it("flags non-loopback http://example.com origin and mixed-content http:// subresources on https:// pages", () => {
      const httpOriginCtx = makeSiteContext({
        origin: "http://example.com",
        pages: [
          makePage({
            url: "http://example.com/guide",
            finalUrl: "http://example.com/guide",
            html: buildCleanHtml({
              canonicalHref: "http://example.com/guide",
            }),
          }),
        ],
      });
      const originFindings = evaluateSeo011HttpsAndMixedContent(httpOriginCtx);
      expect(originFindings).toHaveLength(1);
      expect(originFindings[0].severity).toBe("critical");
      expect(originFindings[0].evidence).toContain("Non-HTTPS page origin");
      assertValidFindingShape(originFindings[0], "SEO-011");

      const mixedCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              headExtraHtml:
                '<script src="http://cdn.example.com/app.js"></script><link rel="stylesheet" href="http://cdn.example.com/app.css" />',
              bodyHtml:
                '<h1>Guide</h1><img src="http://cdn.example.com/photo.jpg" alt="Photo" />',
            }),
          }),
        ],
      });
      const mixedFindings = evaluateSeo011HttpsAndMixedContent(mixedCtx);
      expect(mixedFindings).toHaveLength(3);
      for (const finding of mixedFindings) {
        expect(finding.severity).toBe("critical");
        expect(finding.evidence).toContain("Mixed-content");
        assertValidFindingShape(finding, "SEO-011");
      }
    });
  });

  describe("SEO-012: HTML lang attribute & OpenGraph/Twitter tags", () => {
    it("passes when valid BCP 47 lang and all social preview tags are present", () => {
      const ctx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({ langAttr: 'lang="en-US"' }),
          }),
        ],
      });
      expect(evaluateSeo012LangAndSocialMeta(ctx)).toEqual([]);
    });

    it("flags missing/invalid lang attribute and missing OpenGraph/Twitter tags", () => {
      const missingCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({
              langAttr: "",
              socialMetaHtml: "",
            }),
          }),
        ],
      });
      const missingFindings = evaluateSeo012LangAndSocialMeta(missingCtx);
      expect(missingFindings).toHaveLength(2);
      expect(missingFindings[0].selector).toBe("html");
      expect(missingFindings[0].severity).toBe("medium");
      assertValidFindingShape(missingFindings[0], "SEO-012");

      expect(missingFindings[1].selector).toBe("head");
      expect(missingFindings[1].severity).toBe("medium");
      expect(missingFindings[1].evidence).toContain("og:title");
      expect(missingFindings[1].evidence).toContain("og:description");
      expect(missingFindings[1].evidence).toContain("og:image");
      expect(missingFindings[1].evidence).toContain("twitter:card");
      assertValidFindingShape(missingFindings[1], "SEO-012");

      const invalidLangCtx = makeSiteContext({
        pages: [
          makePage({
            html: buildCleanHtml({ langAttr: 'lang="123_invalid"' }),
          }),
        ],
      });
      const invalidLang = evaluateSeo012LangAndSocialMeta(invalidLangCtx);
      expect(invalidLang).toHaveLength(1);
      expect(invalidLang[0].selector).toBe("html");
      expect(invalidLang[0].evidence).toContain("123_invalid");
      assertValidFindingShape(invalidLang[0], "SEO-012");
    });
  });
});
