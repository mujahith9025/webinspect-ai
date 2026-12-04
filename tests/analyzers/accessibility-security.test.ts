import { describe, expect, it } from "vitest";
import {
  A11Y_004_RULE,
  A11Y_005_RULE,
  A11Y_006_RULE,
  A11Y_007_RULE,
  A11Y_008_RULE,
  A11Y_009_RULE,
  A11Y_010_RULE,
  A11Y_011_RULE,
  A11Y_012_RULE,
  ACCESSIBILITY_RULES,
  analyzeAccessibility,
} from "@/analyzers/accessibility";
import { AUTOMATED_A11Y_MANUAL_CHECKLIST } from "@/analyzers/registry";
import {
  analyzeSecurity,
  SEC_001_RULE,
  SEC_002_RULE,
  SEC_003_RULE,
  SEC_004_RULE,
  SEC_005_RULE,
  SEC_006_RULE,
  SECURITY_RULES,
} from "@/analyzers/security";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  RenderedPageTelemetry,
} from "@/analyzers/types";

function makeTelemetry(
  overrides: Partial<RenderedPageTelemetry> = {}
): RenderedPageTelemetry {
  return {
    viewportWidth: 1280,
    viewportHeight: 720,
    axeViolations: [],
    contrastIssues: [],
    orphanedLabels: [],
    unnamedControls: [],
    duplicateIds: [],
    focusIssues: [],
    tapTargets: [],
    renderedImages: [],
    landmarks: {
      hasMain: true,
      mainCount: 1,
      hasNav: true,
      unlabeledNavCount: 0,
    },
    ...overrides,
  };
}

function makePage(overrides: Partial<AnalyzedPageInput> = {}): AnalyzedPageInput {
  const url = overrides.url ?? "https://example.com/";
  const finalUrl = overrides.finalUrl ?? url;
  const html =
    overrides.html ??
    '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Clean Page</title></head><body><nav aria-label="Primary"><a href="/docs">Docs</a></nav><main><h1>Clean</h1></main></body></html>';

  return {
    auditId: "audit-1",
    pageId: "page-1",
    url,
    finalUrl,
    httpStatus: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    redirectChain: [],
    html,
    byteSize: Buffer.byteLength(html),
    renderMode: overrides.renderedMetrics ? "browser" : "static",
    screenshotPath: null,
    renderedMetrics: null,
    extracted: {
      url,
      finalUrl,
      path: "/",
      httpStatus: 200,
      redirectChain: [],
      headers: {},
      renderMode: "static",
      jsFallbackReason: null,
      title: "Clean Page",
      metaDescription: "Summary",
      metaTags: {},
      canonicalUrl: finalUrl,
      robotsMeta: null,
      xRobotsTag: null,
      headings: [{ level: 1, text: "Clean" }],
      links: [],
      images: [],
      structuredData: [],
      visibleText: "Clean",
      wordCount: 1,
      language: "en",
      viewport: "width=device-width, initial-scale=1",
      loadMs: 25,
      byteSize: Buffer.byteLength(html),
    },
    ...overrides,
  };
}

function makeContext(
  pages: AnalyzedPageInput[],
  origin = "https://example.com"
): AnalyzerSiteContext {
  return {
    auditId: "audit-1",
    origin,
    pages,
  };
}

function assertAutomatedA11yMetadata(finding: AnalyzerFindingDraft) {
  expect(finding.category).toBe("accessibility");
  expect(finding.isScored).toBe(true);
  expect(finding.automatedCheck).toBe(true);
  expect(finding.manualReviewRequired).toBeDefined();
  expect(finding.manualReviewRequired?.length).toBeGreaterThan(0);
  expect(finding.manualReviewRequired).toEqual([...AUTOMATED_A11Y_MANUAL_CHECKLIST]);
  expect(finding.evidence).toContain("Automated check — supplement with manual review");
}

function assertPassiveSecurityMetadata(finding: AnalyzerFindingDraft) {
  expect(finding.category).toBe("security");
  expect(finding.isScored).toBe(false);
  expect(finding.severity).toBe("info");
  expect(finding.measurementStatus).toBe("measured");
}

describe("Accessibility Analyzer (A11Y-004 .. A11Y-012)", () => {
  it("exports all 9 accessibility rules and returns 0 findings for a clean page", () => {
    expect(ACCESSIBILITY_RULES).toHaveLength(9);

    const cleanPage = makePage({
      screenshotPath: "audits/audit-1/home.png",
      renderedMetrics: makeTelemetry(),
    });
    const findings = analyzeAccessibility(makeContext([cleanPage]));
    expect(findings).toEqual([]);
  });

  it("A11Y-004: catches unnamed buttons/links in static HTML & renderedMetrics with rect/screenshot/token", () => {
    const passingPage = makePage({
      html: `
        <html lang="en">
          <head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
          <body>
            <main>
              <button type="button" aria-label="Close drawer"><svg aria-hidden="true"/></button>
              <a href="/guide">Read guide</a>
              <button type="button"><svg><title>Help</title></svg></button>
            </main>
          </body>
        </html>`,
    });
    expect(A11Y_004_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const staticFailing = makePage({
      html: `
        <html lang="en">
          <body>
            <main>
              <button class="icon-submit" type="submit"><svg width="16" height="16"/></button>
              <a href="/next"><svg width="16" height="16"/></a>
            </main>
          </body>
        </html>`,
    });
    const staticFindings = A11Y_004_RULE.evaluate(makeContext([staticFailing]));
    expect(staticFindings).toHaveLength(2);
    for (const f of staticFindings) {
      expect(f.ruleId).toBe("A11Y-004");
      expect(f.highlightToken).toBeTruthy();
      assertAutomatedA11yMetadata(f);
    }

    const rect = {
      x: 24,
      y: 80,
      width: 36,
      height: 36,
      viewportWidth: 1280,
      viewportHeight: 720,
    };
    const renderedFailing = makePage({
      screenshotPath: "audits/audit-1/checkout.png",
      html: '<button id="pay-btn" type="submit"><svg/></button>',
      renderedMetrics: makeTelemetry({
        unnamedControls: [
          {
            selector: "#pay-btn",
            html: '<button id="pay-btn" type="submit"><svg/></button>',
            rect,
          },
        ],
        axeViolations: [
          {
            id: "button-name",
            impact: "critical",
            description: "Buttons must have discernible text",
            help: "Buttons must have discernible text",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/button-name",
            nodes: [
              {
                target: ["#pay-btn"],
                html: '<button id="pay-btn" type="submit"><svg/></button>',
                failureSummary:
                  "Fix any of the following: Element does not have inner text",
                rect,
              },
            ],
          },
        ],
      }),
    });

    const renderedFindings = A11Y_004_RULE.evaluate(makeContext([renderedFailing]));
    expect(renderedFindings).toHaveLength(1);
    expect(renderedFindings[0]?.highlightRect).toEqual(rect);
    expect(renderedFindings[0]?.screenshotPath).toBe("audits/audit-1/checkout.png");
    expect(renderedFindings[0]?.highlightToken).toBeTruthy();
    assertAutomatedA11yMetadata(renderedFindings[0]!);
  });

  it("A11Y-005: reports color contrast issues from contrastIssues & axe color-contrast without duplication", () => {
    const passingPage = makePage({ renderedMetrics: makeTelemetry() });
    expect(A11Y_005_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const rect = {
      x: 10,
      y: 20,
      width: 120,
      height: 24,
      viewportWidth: 1280,
      viewportHeight: 720,
    };
    const failingPage = makePage({
      screenshotPath: "audits/audit-1/contrast.png",
      renderedMetrics: makeTelemetry({
        contrastIssues: [
          {
            selector: "p.muted",
            html: '<p class="muted">Low contrast copy</p>',
            rect,
            ratio: 1.6,
            required: 4.5,
            foreground: "#C5C2BA",
            background: "#FAF9F6",
          },
        ],
        axeViolations: [
          {
            id: "color-contrast",
            impact: "serious",
            description: "Contrast check",
            help: "Elements must meet minimum color contrast ratio thresholds",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
            nodes: [
              {
                target: ["p.muted"],
                html: '<p class="muted">Low contrast copy</p>',
                rect,
              },
              {
                target: ["span.badge"],
                html: '<span class="badge">Beta</span>',
                failureSummary: "Element has insufficient color contrast of 2.1",
                rect: null,
              },
            ],
          },
        ],
      }),
    });

    const findings = A11Y_005_RULE.evaluate(makeContext([failingPage]));
    expect(findings).toHaveLength(2);
    expect(findings[0]?.ruleId).toBe("A11Y-005");
    expect(findings[0]?.evidence).toContain("1.60:1");
    expect(findings[0]?.highlightRect).toEqual(rect);
    assertAutomatedA11yMetadata(findings[0]!);
    assertAutomatedA11yMetadata(findings[1]!);
  });

  it("A11Y-006: catches orphaned form controls in static DOM and renderedMetrics", () => {
    const passingPage = makePage({
      html: `
        <form>
          <label for="email-in">Email</label>
          <input id="email-in" type="email" />
          <label>Name <input type="text" /></label>
          <textarea aria-label="Notes"></textarea>
          <input type="hidden" name="token" value="abc" />
          <input type="submit" value="Send" />
        </form>`,
    });
    expect(A11Y_006_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const failingStatic = makePage({
      html: `
        <form>
          <input type="email" placeholder="Enter email" />
          <select><option>One</option></select>
        </form>`,
    });
    const staticFindings = A11Y_006_RULE.evaluate(makeContext([failingStatic]));
    expect(staticFindings).toHaveLength(2);
    for (const f of staticFindings) {
      expect(f.ruleId).toBe("A11Y-006");
      assertAutomatedA11yMetadata(f);
    }

    const failingRendered = makePage({
      html: '<input id="q" type="search" />',
      renderedMetrics: makeTelemetry({
        orphanedLabels: [
          {
            selector: "#q",
            html: '<input id="q" type="search" />',
            rect: {
              x: 40,
              y: 12,
              width: 220,
              height: 40,
              viewportWidth: 1280,
              viewportHeight: 720,
            },
          },
        ],
      }),
    });
    const renderedFindings = A11Y_006_RULE.evaluate(makeContext([failingRendered]));
    expect(renderedFindings).toHaveLength(1);
    expect(renderedFindings[0]?.highlightRect?.width).toBe(220);
    assertAutomatedA11yMetadata(renderedFindings[0]!);
  });

  it("A11Y-007: validates missing/multiple <main> and unlabeled multiple <nav> landmarks", () => {
    const passingPage = makePage({
      html: '<nav aria-label="Primary">A</nav><nav aria-label="Footer">B</nav><main><h1>Page</h1></main>',
    });
    expect(A11Y_007_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const missingMain = makePage({
      html: '<div class="content"><h1>No Main Landmark</h1></div>',
    });
    const missingMainFindings = A11Y_007_RULE.evaluate(makeContext([missingMain]));
    expect(missingMainFindings).toHaveLength(1);
    expect(missingMainFindings[0]?.ruleId).toBe("A11Y-007");
    assertAutomatedA11yMetadata(missingMainFindings[0]!);

    const multiMainAndUnlabeledNav = makePage({
      html: "<nav>One</nav><nav>Two</nav><main>A</main><main>B</main>",
    });
    const multiFindings = A11Y_007_RULE.evaluate(
      makeContext([multiMainAndUnlabeledNav])
    );
    expect(multiFindings).toHaveLength(2);
    for (const f of multiFindings) {
      expect(f.ruleId).toBe("A11Y-007");
      assertAutomatedA11yMetadata(f);
    }

    const axeLandmarkOnly = makePage({
      renderedMetrics: makeTelemetry({
        landmarks: {
          hasMain: true,
          mainCount: 1,
          hasNav: false,
          unlabeledNavCount: 0,
        },
        axeViolations: [
          {
            id: "region",
            impact: "moderate",
            description: "All page content should be contained by landmarks",
            help: "All page content should be contained by landmarks",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/region",
            nodes: [
              {
                target: ["div.orphan-banner"],
                html: '<div class="orphan-banner">Notice</div>',
                rect: null,
              },
            ],
          },
        ],
      }),
    });
    const axeLandmarkFindings = A11Y_007_RULE.evaluate(makeContext([axeLandmarkOnly]));
    expect(axeLandmarkFindings).toHaveLength(1);
    assertAutomatedA11yMetadata(axeLandmarkFindings[0]!);
  });

  it("A11Y-008: detects duplicate DOM id attributes via static scan and renderedMetrics", () => {
    const passingPage = makePage({
      html: '<section id="section-a"></section><section id="section-b"></section>',
    });
    expect(A11Y_008_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const failingStatic = makePage({
      html: '<div id="dup-id">A</div><div id="dup-id">B</div>',
    });
    const staticFindings = A11Y_008_RULE.evaluate(makeContext([failingStatic]));
    expect(staticFindings).toHaveLength(1);
    expect(staticFindings[0]?.ruleId).toBe("A11Y-008");
    expect(staticFindings[0]?.evidence).toContain("dup-id");
    assertAutomatedA11yMetadata(staticFindings[0]!);

    const failingRendered = makePage({
      html: '<div id="dup-id">A</div><div id="dup-id">B</div>',
      renderedMetrics: makeTelemetry({
        duplicateIds: [
          {
            idValue: "dup-id",
            count: 2,
            firstSelector: "#dup-id",
            html: '<div id="dup-id">B</div>',
            rect: null,
          },
        ],
        axeViolations: [
          {
            id: "duplicate-id",
            impact: "minor",
            description: "IDs must be unique",
            help: "id attribute value must be unique",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/duplicate-id",
            nodes: [
              {
                target: ["#dup-id"],
                html: '<div id="dup-id">A</div>',
                rect: null,
              },
            ],
          },
        ],
      }),
    });
    const renderedFindings = A11Y_008_RULE.evaluate(makeContext([failingRendered]));
    expect(renderedFindings).toHaveLength(1);
    assertAutomatedA11yMetadata(renderedFindings[0]!);
  });

  it("A11Y-009: flags outline: none/0 in inline styles, CSS rules without :focus-visible, and rendered focusIssues", () => {
    const passingPage = makePage({
      html: `
        <html>
          <head>
            <style>
              button:focus:not(:focus-visible) { outline: none; }
              button:focus-visible { outline: 2px solid #D9532F; }
            </style>
          </head>
          <body><main><button type="button">Submit</button></main></body>
        </html>`,
    });
    expect(A11Y_009_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const failingInline = makePage({
      html: '<button style="outline: none">Submit</button>',
    });
    const inlineFindings = A11Y_009_RULE.evaluate(makeContext([failingInline]));
    expect(inlineFindings).toHaveLength(1);
    expect(inlineFindings[0]?.ruleId).toBe("A11Y-009");
    assertAutomatedA11yMetadata(inlineFindings[0]!);

    const failingStyleBlock = makePage({
      html: `
        <html>
          <head><style>a:focus { outline: 0; }</style></head>
          <body><main><a href="/home">Home</a></main></body>
        </html>`,
    });
    const styleFindings = A11Y_009_RULE.evaluate(makeContext([failingStyleBlock]));
    expect(styleFindings).toHaveLength(1);
    expect(styleFindings[0]?.ruleId).toBe("A11Y-009");
    assertAutomatedA11yMetadata(styleFindings[0]!);

    const failingRendered = makePage({
      html: "<button>Focus</button>",
      renderedMetrics: makeTelemetry({
        focusIssues: [
          {
            selector: "button",
            html: "<button>Focus</button>",
            reason: "Element suppresses focus outline without visible fallback.",
            rect: null,
          },
        ],
      }),
    });
    const renderedFindings = A11Y_009_RULE.evaluate(makeContext([failingRendered]));
    expect(renderedFindings).toHaveLength(1);
    assertAutomatedA11yMetadata(renderedFindings[0]!);
  });

  it("A11Y-010: flags missing mobile viewport meta or zoom-blocking directives", () => {
    const passingPage = makePage({
      html: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head><body><main><h1>Ok</h1></main></body></html>',
    });
    expect(A11Y_010_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const missingViewport = makePage({
      html: "<html><head><title>No Viewport</title></head><body><main><h1>Missing</h1></main></body></html>",
      extracted: {
        ...makePage().extracted,
        viewport: null,
      },
    });
    const missingFindings = A11Y_010_RULE.evaluate(makeContext([missingViewport]));
    expect(missingFindings).toHaveLength(1);
    expect(missingFindings[0]?.ruleId).toBe("A11Y-010");
    assertAutomatedA11yMetadata(missingFindings[0]!);

    const zoomBlocked = makePage({
      html: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no, maximum-scale=1" /></head><body><main><h1>Blocked</h1></main></body></html>',
    });
    const blockedFindings = A11Y_010_RULE.evaluate(makeContext([zoomBlocked]));
    expect(blockedFindings).toHaveLength(1);
    expect(blockedFindings[0]?.ruleId).toBe("A11Y-010");
    assertAutomatedA11yMetadata(blockedFindings[0]!);

    const maxScaleLow = makePage({
      html: '<html><head><meta name="viewport" content="width=device-width, maximum-scale=1.5" /></head><body></body></html>',
    });
    expect(A11Y_010_RULE.evaluate(makeContext([maxScaleLow]))).toHaveLength(1);
  });

  it("A11Y-011: detects undersized tap targets (< 48x48px) with highlightRect and escalates < 24px", () => {
    const passingPage = makePage({
      renderedMetrics: makeTelemetry({
        tapTargets: [
          {
            selector: "button.ok",
            html: '<button class="ok">OK</button>',
            width: 48,
            height: 48,
            rect: null,
          },
        ],
      }),
    });
    expect(A11Y_011_RULE.evaluate(makeContext([passingPage]))).toEqual([]);

    const tinyRect = {
      x: 100,
      y: 200,
      width: 18,
      height: 18,
      viewportWidth: 1280,
      viewportHeight: 720,
    };
    const mediumRect = {
      x: 150,
      y: 200,
      width: 36,
      height: 36,
      viewportWidth: 1280,
      viewportHeight: 720,
    };

    const failingPage = makePage({
      screenshotPath: "audits/audit-1/tap.png",
      renderedMetrics: makeTelemetry({
        tapTargets: [
          {
            selector: "button.tiny",
            html: '<button class="tiny">x</button>',
            width: 18,
            height: 18,
            rect: tinyRect,
          },
          {
            selector: "button.small",
            html: '<button class="small">Go</button>',
            width: 36,
            height: 36,
            rect: mediumRect,
          },
        ],
      }),
    });

    const findings = A11Y_011_RULE.evaluate(makeContext([failingPage]));
    expect(findings).toHaveLength(2);
    expect(findings[0]?.ruleId).toBe("A11Y-011");
    expect(findings[0]?.severity).toBe("high");
    expect(findings[0]?.highlightRect).toEqual(tinyRect);
    expect(findings[1]?.severity).toBe("medium");
    expect(findings[1]?.highlightRect).toEqual(mediumRect);
    assertAutomatedA11yMetadata(findings[0]!);
    assertAutomatedA11yMetadata(findings[1]!);
  });

  it("A11Y-012: surfaces remaining axe-core WCAG 2.2 AA violations while deduplicating A11Y-004..011 rules", () => {
    const onlyDedupedAxe = makePage({
      renderedMetrics: makeTelemetry({
        axeViolations: [
          {
            id: "button-name",
            impact: "critical",
            description: "Covered by A11Y-004",
            help: "Buttons must have discernible text",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/button-name",
            nodes: [{ target: ["button"], html: "<button></button>", rect: null }],
          },
          {
            id: "color-contrast",
            impact: "serious",
            description: "Covered by A11Y-005",
            help: "Color contrast",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
            nodes: [{ target: ["p"], html: "<p>Low</p>", rect: null }],
          },
          {
            id: "label",
            impact: "critical",
            description: "Covered by A11Y-006",
            help: "Form label",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/label",
            nodes: [{ target: ["input"], html: "<input />", rect: null }],
          },
          {
            id: "landmark-one-main",
            impact: "moderate",
            description: "Covered by A11Y-007",
            help: "One main",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/landmark-one-main",
            nodes: [{ target: ["html"], html: "<html></html>", rect: null }],
          },
          {
            id: "duplicate-id",
            impact: "minor",
            description: "Covered by A11Y-008",
            help: "Duplicate ID",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/duplicate-id",
            nodes: [{ target: ["#x"], html: '<div id="x"></div>', rect: null }],
          },
          {
            id: "meta-viewport",
            impact: "critical",
            description: "Covered by A11Y-010",
            help: "Meta viewport",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/meta-viewport",
            nodes: [{ target: ["meta"], html: "<meta>", rect: null }],
          },
        ],
      }),
    });

    expect(A11Y_012_RULE.evaluate(makeContext([onlyDedupedAxe]))).toEqual([]);

    const extraAxe = makePage({
      screenshotPath: "audits/audit-1/aria.png",
      renderedMetrics: makeTelemetry({
        axeViolations: [
          {
            id: "aria-required-attr",
            impact: "critical",
            description: "Required ARIA attributes must be provided",
            help: "Required ARIA attributes must be provided",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/aria-required-attr",
            nodes: [
              {
                target: ['[role="checkbox"]'],
                html: '<div role="checkbox">Accept terms</div>',
                failureSummary:
                  "Fix any of the following: Required ARIA attribute not present: aria-checked",
                rect: {
                  x: 12,
                  y: 44,
                  width: 140,
                  height: 28,
                  viewportWidth: 1280,
                  viewportHeight: 720,
                },
              },
            ],
          },
        ],
      }),
    });

    const findings = A11Y_012_RULE.evaluate(makeContext([extraAxe]));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe("A11Y-012");
    expect(findings[0]?.severity).toBe("critical");
    expect(findings[0]?.evidence).toContain("aria-required-attr");
    expect(findings[0]?.highlightRect?.width).toBe(140);
    assertAutomatedA11yMetadata(findings[0]!);
  });
});

describe("Passive Security Hygiene Analyzer (SEC-001 .. SEC-006)", () => {
  const FULL_SECURITY_HEADERS: Record<string, string> = {
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "content-security-policy": "default-src 'self'",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
  };

  it("exports all 6 security rules and emits 0 findings for a fully hardened HTTPS fixture", () => {
    expect(SECURITY_RULES).toHaveLength(6);

    const secureHttpsPage = makePage({
      url: "https://example.com/",
      finalUrl: "https://example.com/",
      headers: FULL_SECURITY_HEADERS,
    });
    expect(analyzeSecurity(makeContext([secureHttpsPage]))).toEqual([]);
  });

  it("skips SEC-001 (HSTS) cleanly on plain http:// responses while still checking SEC-002..006", () => {
    const httpHeaders = { ...FULL_SECURITY_HEADERS };
    delete httpHeaders["strict-transport-security"];

    const cleanHttpPage = makePage({
      url: "http://example.com/",
      finalUrl: "http://example.com/",
      headers: httpHeaders,
    });

    expect(analyzeSecurity(makeContext([cleanHttpPage], "http://example.com"))).toEqual(
      []
    );
  });

  it("SEC-001: reports missing Strict-Transport-Security on HTTPS responses only", () => {
    const headers = { ...FULL_SECURITY_HEADERS };
    delete headers["strict-transport-security"];

    const httpsMissingHsts = makePage({
      url: "https://example.com/",
      headers,
    });
    const findings = SEC_001_RULE.evaluate(makeContext([httpsMissingHsts]));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe("SEC-001");
    assertPassiveSecurityMetadata(findings[0]!);
  });

  it("SEC-002: reports missing Content-Security-Policy header", () => {
    const headers = { ...FULL_SECURITY_HEADERS };
    delete headers["content-security-policy"];

    const page = makePage({ headers });
    const findings = SEC_002_RULE.evaluate(makeContext([page]));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe("SEC-002");
    assertPassiveSecurityMetadata(findings[0]!);
  });

  it("SEC-003: passes with X-Frame-Options OR CSP frame-ancestors, and fails when both are absent", () => {
    const viaFrameAncestors = makePage({
      headers: {
        ...FULL_SECURITY_HEADERS,
        "x-frame-options": "",
        "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
      },
    });
    expect(SEC_003_RULE.evaluate(makeContext([viaFrameAncestors]))).toEqual([]);

    const headersMissingBoth = { ...FULL_SECURITY_HEADERS };
    delete headersMissingBoth["x-frame-options"];
    const failing = makePage({ headers: headersMissingBoth });

    const findings = SEC_003_RULE.evaluate(makeContext([failing]));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe("SEC-003");
    assertPassiveSecurityMetadata(findings[0]!);
  });

  it("SEC-004: verifies X-Content-Type-Options: nosniff (case-insensitive header keys)", () => {
    const mixedCasePass = makePage({
      headers: {
        "X-Content-Type-Options": "nosniff",
      },
    });
    expect(SEC_004_RULE.evaluate(makeContext([mixedCasePass]))).toEqual([]);

    const missing = makePage({ headers: {} });
    const missingFindings = SEC_004_RULE.evaluate(makeContext([missing]));
    expect(missingFindings).toHaveLength(1);
    expect(missingFindings[0]?.ruleId).toBe("SEC-004");
    assertPassiveSecurityMetadata(missingFindings[0]!);

    const invalidVal = makePage({
      headers: { "x-content-type-options": "allow" },
    });
    expect(SEC_004_RULE.evaluate(makeContext([invalidVal]))).toHaveLength(1);
  });

  it("SEC-005: reports missing Referrer-Policy header", () => {
    const headers = { ...FULL_SECURITY_HEADERS };
    delete headers["referrer-policy"];

    const findings = SEC_005_RULE.evaluate(makeContext([makePage({ headers })]));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe("SEC-005");
    assertPassiveSecurityMetadata(findings[0]!);
  });

  it("SEC-006: reports missing Permissions-Policy header", () => {
    const headers = { ...FULL_SECURITY_HEADERS };
    delete headers["permissions-policy"];

    const findings = SEC_006_RULE.evaluate(makeContext([makePage({ headers })]));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe("SEC-006");
    assertPassiveSecurityMetadata(findings[0]!);
  });

  it("aggregates missing security headers per origin across multiple crawled pages cleanly", () => {
    const p1 = makePage({
      pageId: "p1",
      url: "https://example.com/",
      headers: {},
    });
    const p2 = makePage({
      pageId: "p2",
      url: "https://example.com/pricing",
      headers: {},
    });

    const findings = analyzeSecurity(makeContext([p1, p2]));
    expect(findings).toHaveLength(6);
    for (const f of findings) {
      assertPassiveSecurityMetadata(f);
      expect(f.pageUrl).toBe("https://example.com/");
      expect(f.sourcePages).toEqual([
        "https://example.com/",
        "https://example.com/pricing",
      ]);
    }
  });
});
