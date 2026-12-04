import { describe, expect, it, vi } from "vitest";
import {
  fetchPageSpeedForUrl,
  parsePsiPayload,
  runPerformanceAnalyzer,
  selectPsiKeyPages,
} from "@/analyzers/performance";
import type { AnalyzedPageInput, AnalyzerSiteContext } from "@/analyzers/types";
import type { ExtractedPageData } from "@/features/crawler/types";

function makeExtracted(overrides: Partial<ExtractedPageData> = {}): ExtractedPageData {
  const url = overrides.url ?? "https://example.com/";
  return {
    url,
    finalUrl: overrides.finalUrl ?? url,
    path: overrides.path ?? "/",
    httpStatus: 200,
    redirectChain: [],
    headers: {},
    renderMode: "static",
    jsFallbackReason: null,
    title: "Example Page — WebInspect",
    metaDescription: "Clean page description for performance tests.",
    metaTags: {},
    canonicalUrl: url,
    robotsMeta: null,
    xRobotsTag: null,
    headings: [{ level: 1, text: "Example" }],
    links: [],
    images: [],
    structuredData: [],
    visibleText: "Example body copy",
    wordCount: 150,
    language: "en",
    viewport: "width=device-width, initial-scale=1",
    loadMs: 120,
    byteSize: 4096,
    ...overrides,
  };
}

function makePage(overrides: Partial<AnalyzedPageInput> = {}): AnalyzedPageInput {
  const url = overrides.url ?? "https://example.com/";
  const finalUrl = overrides.finalUrl ?? url;
  const html =
    overrides.html ??
    '<!doctype html><html lang="en"><head><title>Clean</title><script src="/app.js" defer></script></head><body><main><h1>Clean</h1></main></body></html>';
  return {
    auditId: "audit-perf-1",
    pageId: overrides.pageId ?? "page-1",
    url,
    finalUrl,
    httpStatus: overrides.httpStatus ?? 200,
    headers: overrides.headers ?? {
      "content-encoding": "br",
      "cache-control": "public, max-age=300",
    },
    redirectChain: [],
    html,
    byteSize: overrides.byteSize ?? Buffer.byteLength(html),
    renderMode: "static",
    screenshotPath: null,
    extracted: makeExtracted({
      url,
      finalUrl,
      path: new URL(finalUrl).pathname,
      ...overrides.extracted,
    }),
    ...overrides,
  };
}

function buildFakePsiResponse(options: {
  score: number;
  lcpMs?: number;
  cls?: number;
  tbtMs?: number;
  fcpMs?: number;
  speedIndexMs?: number;
  lighthouseVersion?: string;
  includeField?: boolean;
}) {
  return {
    lighthouseResult: {
      lighthouseVersion: options.lighthouseVersion ?? "12.4.0",
      categories: {
        performance: {
          score: options.score / 100,
        },
      },
      audits: {
        "largest-contentful-paint": { numericValue: options.lcpMs ?? 2100 },
        "cumulative-layout-shift": { numericValue: options.cls ?? 0.04 },
        "total-blocking-time": { numericValue: options.tbtMs ?? 120 },
        "first-contentful-paint": { numericValue: options.fcpMs ?? 1100 },
        "speed-index": { numericValue: options.speedIndexMs ?? 2400 },
        "render-blocking-resources": {
          details: {
            items: [{ url: "https://example.com/legacy.css", wastedMs: 320 }],
          },
        },
        "unused-javascript": {
          details: { overallSavingsBytes: 92_000 },
        },
        "uses-text-compression": {
          details: {
            items: [{ url: "https://example.com/raw.js" }],
          },
        },
        "uses-long-cache-ttl": {
          details: {
            items: [{ url: "https://example.com/logo.png" }],
          },
        },
        "font-display": {
          details: {
            items: [{ url: "https://example.com/font.woff2" }],
          },
        },
        "network-requests": {
          details: {
            items: [
              {
                url: "https://example.com/main.js",
                resourceType: "Script",
                transferSize: 360_000,
              },
            ],
          },
        },
      },
    },
    ...(options.includeField
      ? {
          loadingExperience: {
            overall_category: "FAST",
            metrics: {
              LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1950 },
              INTERACTION_TO_NEXT_PAINT: { percentile: 145 },
              CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 5 },
            },
          },
        }
      : {}),
  };
}

describe("Performance analyzer & PageSpeed Insights integration", () => {
  it("selects homepage plus at most 4 key pages (<= 5 total)", () => {
    const pages = Array.from({ length: 8 }, (_, idx) =>
      makePage({
        pageId: `p-${idx}`,
        url:
          idx === 0
            ? "https://example.com/"
            : `https://example.com/section/item-${idx}`,
        extracted: makeExtracted({
          path: idx === 0 ? "/" : `/section/item-${idx}`,
          wordCount: 500 - idx * 20,
        }),
      })
    );

    const selected = selectPsiKeyPages(pages);
    expect(selected).toHaveLength(5);
    expect(selected[0].url).toBe("https://example.com/");
  });

  it("separates Lighthouse Lab metrics cleanly from optional CrUX Field metrics", () => {
    const labOnly = parsePsiPayload({
      payload: buildFakePsiResponse({
        score: 84,
        lcpMs: 2650,
        cls: 0.08,
        tbtMs: 180,
        includeField: false,
      }),
      targetUrl: "https://example.com/",
      pageId: "p-1",
      strategy: "mobile",
      source: "psi_live",
      fetchedAt: "2026-12-04T10:00:00.000Z",
    });

    expect(labOnly.status).toBe("measured");
    expect(labOnly.lighthouseVersion).toBe("12.4.0");
    expect(labOnly.performanceScore).toBe(84);
    expect(labOnly.lab.lcpMs).toBe(2650);
    expect(labOnly.field.available).toBe(false);
    expect(labOnly.field.lcpMs).toBeNull();
    expect(labOnly.field.inpMs).toBeNull();
    expect(labOnly.field.cls).toBeNull();

    const withField = parsePsiPayload({
      payload: buildFakePsiResponse({
        score: 91,
        lcpMs: 2100,
        includeField: true,
      }),
      targetUrl: "https://example.com/",
      pageId: "p-1",
      strategy: "desktop",
      source: "psi_live",
      fetchedAt: "2026-12-04T10:00:00.000Z",
    });

    expect(withField.field.available).toBe(true);
    expect(withField.field.lcpMs).toBe(1950);
    expect(withField.field.inpMs).toBe(145);
    expect(withField.field.cls).toBe(0.05);
  });

  it("retries transient 429/5xx responses with backoff and uses cache hits", async () => {
    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("rate limit", { status: 429 });
      }
      return new Response(
        JSON.stringify(buildFakePsiResponse({ score: 92, includeField: true })),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const memCache = new Map<
      string,
      { payload: unknown; lighthouseVersion: string | null; fetchedAt: string }
    >();
    const cacheStore = {
      get: async (key: string) => memCache.get(key) ?? null,
      set: async (entry: {
        cacheKey: string;
        lighthouseVersion: string | null;
        payload: unknown;
      }) => {
        memCache.set(entry.cacheKey, {
          payload: entry.payload,
          lighthouseVersion: entry.lighthouseVersion,
          fetchedAt: "2026-12-04T10:01:00.000Z",
        });
      },
    };

    const first = await fetchPageSpeedForUrl({
      url: "https://retry-cache.example/",
      strategy: "mobile",
      apiKey: "test-psi-secret",
      maxRetries: 2,
      retryDelayMs: 0,
      fetchFn: mockFetch,
      cacheStore,
    });

    expect(calls).toBe(2);
    expect(first.status).toBe("measured");
    expect(first.performanceScore).toBe(92);
    expect(first.source).toBe("psi_live");

    const second = await fetchPageSpeedForUrl({
      url: "https://retry-cache.example/",
      strategy: "mobile",
      apiKey: "test-psi-secret",
      fetchFn: mockFetch,
      cacheStore,
    });

    expect(calls).toBe(2);
    expect(second.source).toBe("psi_cache");
    expect(second.performanceScore).toBe(92);
  });

  it("marks PSI failures cleanly as not_measured and signals psiFailureOccurred", async () => {
    const failingFetch = vi.fn(async () => {
      return new Response("RESOURCE_EXHAUSTED dailyLimitExceeded", { status: 429 });
    }) as unknown as typeof fetch;

    const ctx: AnalyzerSiteContext = {
      auditId: "audit-fail-psi",
      origin: "https://fail-psi.example",
      pages: [makePage({ url: "https://fail-psi.example/" })],
    };

    const result = await runPerformanceAnalyzer(ctx, {
      fetchFn: failingFetch,
      maxRetries: 1,
      retryDelayMs: 0,
      bypassCache: true,
    });

    expect(result.status).toBe("not_measured");
    expect(result.performanceScore).toBeNull();
    expect(result.psiFailureOccurred).toBe(true);
    expect(result.notMeasuredReason).toMatch(/quota|rate limit/i);
  });

  it("emits PERF-012..017 resource findings from PSI diagnostics + HTML/headers", async () => {
    const dirtyHtml = `<!doctype html>
      <html>
        <head>
          <title>Heavy Site</title>
          <script src="/sync-head.js"></script>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />
        </head>
        <body><main><h1>Hello</h1></main></body>
      </html>`;

    const dirtyPage = makePage({
      url: "https://dirty-perf.example/",
      html: dirtyHtml,
      headers: {},
    });

    // Give it an explicit empty-cache header map so static compression/cache rules trigger when headers present
    dirtyPage.headers = { "content-type": "text/html", "content-encoding": "identity" };
    dirtyPage.byteSize = 3_200;

    const okFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify(buildFakePsiResponse({ score: 68, includeField: false })),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const result = await runPerformanceAnalyzer(
      {
        auditId: "audit-res-1",
        origin: "https://dirty-perf.example",
        pages: [dirtyPage],
      },
      { fetchFn: okFetch, retryDelayMs: 0, bypassCache: true }
    );

    const ruleIds = new Set(result.findings.map((f) => f.ruleId));
    expect(ruleIds.has("PERF-012")).toBe(true);
    expect(ruleIds.has("PERF-013")).toBe(true);
    expect(ruleIds.has("PERF-014")).toBe(true);
    expect(ruleIds.has("PERF-015")).toBe(true);
    expect(ruleIds.has("PERF-016")).toBe(true);
    expect(ruleIds.has("PERF-017")).toBe(true);
    expect(result.performanceScore).toBe(68);
    expect(result.status).toBe("measured");
  });
});
