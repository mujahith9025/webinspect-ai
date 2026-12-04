import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  IMAGES_RULES,
  probeImagesForSite,
  runImagesAnalyzer,
} from "@/analyzers/images";
import type {
  AnalyzedPageInput,
  AnalyzerSiteContext,
  ImageProbeResult,
  RenderedImageMetric,
} from "@/analyzers/types";
import type { PinnedFetchOptions, PinnedFetchResult } from "@/features/crawler/types";

function makePage(
  overrides: Partial<AnalyzedPageInput> & { html?: string } = {}
): AnalyzedPageInput {
  const url = overrides.url ?? "https://example.com/page";
  const finalUrl = overrides.finalUrl ?? url;
  const html = overrides.html ?? "<html><body></body></html>";
  return {
    auditId: "audit-1",
    pageId: "page-1",
    url,
    finalUrl,
    httpStatus: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    redirectChain: [],
    html,
    byteSize: Buffer.byteLength(html, "utf8"),
    renderMode: "static",
    screenshotPath: "audit-1/page-1.png",
    renderedMetrics: null,
    extracted: {
      url,
      finalUrl,
      path: "/page",
      httpStatus: 200,
      redirectChain: [],
      headers: {},
      renderMode: "static",
      jsFallbackReason: null,
      title: "Test Page",
      metaDescription: "Test description",
      metaTags: {},
      canonicalUrl: finalUrl,
      robotsMeta: null,
      xRobotsTag: null,
      headings: [],
      links: [],
      images: [],
      structuredData: [],
      visibleText: "Test page content",
      wordCount: 3,
      language: "en",
      viewport: "width=device-width, initial-scale=1",
      loadMs: 50,
      byteSize: Buffer.byteLength(html, "utf8"),
    },
    ...overrides,
  };
}

function makeCtx(
  pages: AnalyzedPageInput[],
  imageProbes?: Map<string, ImageProbeResult>
): AnalyzerSiteContext {
  return {
    auditId: "audit-1",
    origin: "https://example.com",
    pages,
    imageProbes,
  };
}

describe("probeImagesForSite", () => {
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/head-ok.webp") {
        const body = Buffer.alloc(1024, 0x61);
        res.writeHead(200, {
          "content-type": "image/webp",
          "content-length": String(body.length),
        });
        if (req.method === "HEAD") {
          res.end();
        } else {
          res.end(body);
        }
        return;
      }

      if (req.url === "/no-cl.png") {
        const body = Buffer.alloc(45_000, 0x62);
        if (req.method === "HEAD") {
          res.writeHead(200, { "content-type": "image/png" });
          res.end();
        } else {
          res.writeHead(200, { "content-type": "image/png" });
          res.end(body);
        }
        return;
      }

      if (req.url === "/missing.jpg") {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not Found");
        return;
      }

      res.writeHead(200);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("probes real HTTP images via pinnedFetch using HEAD and GET fallback when content-length is omitted", async () => {
    const baseUrl = `http://127.0.0.1:${port}`;
    const page = makePage({
      url: `${baseUrl}/`,
      finalUrl: `${baseUrl}/`,
      html: `
        <img src="/head-ok.webp" alt="Ok" width="100" height="100" />
        <img src="/no-cl.png" alt="No CL" width="100" height="100" />
        <img src="/missing.jpg" alt="Missing" width="100" height="100" />
      `,
    });

    const probes = await probeImagesForSite({
      pages: [page],
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });

    expect(probes.get(`${baseUrl}/head-ok.webp`)).toMatchObject({
      statusCode: 200,
      contentType: "image/webp",
      byteSize: 1024,
      broken: false,
    });
    expect(probes.get(`${baseUrl}/no-cl.png`)).toMatchObject({
      statusCode: 200,
      contentType: "image/png",
      byteSize: 45_000,
      broken: false,
    });
    expect(probes.get(`${baseUrl}/missing.jpg`)).toMatchObject({
      statusCode: 404,
      broken: true,
    });
  });

  it("deduplicates URLs across pages, falls back to GET on omitted content-length or 405, and decodes data URIs without fetching", async () => {
    const calls: Array<{
      url: string;
      method: string;
      maxBytes?: number;
      timeoutMs?: number;
    }> = [];
    const mockFetcher = vi.fn(
      async (opts: PinnedFetchOptions): Promise<PinnedFetchResult> => {
        calls.push({
          url: opts.url,
          method: opts.method ?? "GET",
          maxBytes: opts.maxBytes,
          timeoutMs: opts.timeoutMs,
        });

        if (opts.url.endsWith("/with-cl.webp")) {
          return {
            ok: true,
            finalUrl: opts.url,
            status: 200,
            headers: {
              "content-type": "image/webp; charset=utf-8",
              "content-length": "12345",
            },
            body: "",
            byteLength: 0,
            redirectChain: [],
            resolvedIp: "93.184.216.34",
            truncated: false,
          };
        }

        if (opts.url.endsWith("/omit-cl.png")) {
          if (opts.method === "HEAD") {
            return {
              ok: true,
              finalUrl: opts.url,
              status: 200,
              headers: { "content-type": "image/png" },
              body: "",
              byteLength: 0,
              redirectChain: [],
              resolvedIp: "93.184.216.34",
              truncated: false,
            };
          }
          return {
            ok: true,
            finalUrl: opts.url,
            status: 200,
            headers: { "content-type": "image/png" },
            body: "x".repeat(55_000),
            byteLength: 55_000,
            redirectChain: [],
            resolvedIp: "93.184.216.34",
            truncated: false,
          };
        }

        if (opts.url.endsWith("/head-405.jpg")) {
          if (opts.method === "HEAD") {
            return {
              ok: true,
              finalUrl: opts.url,
              status: 405,
              headers: {},
              body: "",
              byteLength: 0,
              redirectChain: [],
              resolvedIp: "93.184.216.34",
              truncated: false,
            };
          }
          return {
            ok: true,
            finalUrl: opts.url,
            status: 200,
            headers: { "content-type": "image/jpeg" },
            body: "y".repeat(2500),
            byteLength: 2500,
            redirectChain: [],
            resolvedIp: "93.184.216.34",
            truncated: false,
          };
        }

        return {
          ok: false,
          code: "NETWORK_ERROR",
          reason: "Connection refused",
          redirectChain: [],
        };
      }
    );

    const rawBytes = Buffer.alloc(1500, 0x41);
    const dataUri = `data:image/png;base64,${rawBytes.toString("base64")}`;
    const svgDataUri =
      "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E";

    const page1 = makePage({
      url: "https://example.com/a",
      html: `
        <img src="/with-cl.webp" alt="A" width="100" height="100" />
        <img src="/omit-cl.png" alt="B" width="100" height="100" />
        <img src="${dataUri}" alt="Data PNG" width="100" height="100" />
      `,
    });
    const page2 = makePage({
      pageId: "page-2",
      url: "https://example.com/b",
      html: `
        <img src="/with-cl.webp" alt="A dup" width="100" height="100" />
        <img src="/head-405.jpg" alt="C" width="100" height="100" />
        <img src="/err.jpg" alt="Err" width="100" height="100" />
        <img src="${svgDataUri}" alt="SVG" width="24" height="24" />
      `,
    });

    const probes = await probeImagesForSite(
      { pages: [page1, page2] },
      { fetcher: mockFetcher }
    );

    // /with-cl.webp only probed once
    const withClCalls = calls.filter(
      (c) => c.url === "https://example.com/with-cl.webp"
    );
    expect(withClCalls).toHaveLength(1);
    expect(withClCalls[0]).toMatchObject({
      method: "HEAD",
      maxBytes: 3 * 1024 * 1024,
      timeoutMs: 8000,
    });

    expect(probes.get("https://example.com/with-cl.webp")).toEqual({
      src: "https://example.com/with-cl.webp",
      statusCode: 200,
      contentType: "image/webp",
      byteSize: 12345,
      broken: false,
    });
    expect(probes.get("https://example.com/omit-cl.png")).toEqual({
      src: "https://example.com/omit-cl.png",
      statusCode: 200,
      contentType: "image/png",
      byteSize: 55_000,
      broken: false,
    });
    expect(probes.get("https://example.com/head-405.jpg")).toEqual({
      src: "https://example.com/head-405.jpg",
      statusCode: 200,
      contentType: "image/jpeg",
      byteSize: 2500,
      broken: false,
    });
    expect(probes.get("https://example.com/err.jpg")?.broken).toBe(true);

    // data: URIs decoded locally without calling fetcher
    expect(calls.some((c) => c.url.startsWith("data:"))).toBe(false);
    expect(probes.get(dataUri)).toEqual({
      src: dataUri,
      statusCode: 200,
      contentType: "image/png",
      byteSize: 1500,
      broken: false,
    });
    expect(probes.get(svgDataUri)).toEqual({
      src: svgDataUri,
      statusCode: 200,
      contentType: "image/svg+xml",
      byteSize: Buffer.byteLength('<svg xmlns="http://www.w3.org/2000/svg"/>', "utf8"),
      broken: false,
    });
  });
});

describe("IMAGES_RULES (IMG-003 .. IMG-010)", () => {
  it("exports all 8 registered rules IMG-003 through IMG-010", () => {
    expect(IMAGES_RULES.map((r) => r.meta.ruleId)).toEqual([
      "IMG-003",
      "IMG-004",
      "IMG-005",
      "IMG-006",
      "IMG-007",
      "IMG-008",
      "IMG-009",
      "IMG-010",
    ]);
  });

  it("IMG-003: flags missing alt attribute while explicitly allowing decorative alt='', role='presentation'|'none', and aria-hidden='true'", async () => {
    const passingPage = makePage({
      html: `
        <img src="/chart.webp" alt="Quarterly traffic rose 18%" width="600" height="320" />
        <img src="/divider.svg" alt="" width="24" height="24" />
        <img src="/ornament.svg" role="presentation" width="24" height="24" />
        <img src="/bg.svg" role="none" width="24" height="24" />
        <img src="/sparkle.svg" aria-hidden="true" width="16" height="16" />
      `,
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage]))).toEqual([]);

    const failingPage = makePage({
      html: `<img src="/product.webp" width="600" height="400" />`,
    });
    const findings = await runImagesAnalyzer(makeCtx([failingPage]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: "IMG-003",
      category: "images",
      severity: "critical",
      highlightToken: 'src="/product.webp"',
      screenshotPath: "audit-1/page-1.png",
    });
  });

  it("IMG-004: flags filename-style and boilerplate alt text while passing descriptive alt", async () => {
    const passingPage = makePage({
      html: `
        <img src="/team.webp" alt="Three engineers reviewing audit findings at a whiteboard" width="800" height="500" />
        <img src="/skyline.webp" alt="Photo of the Seattle skyline at sunset" width="800" height="500" />
      `,
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage]))).toEqual([]);

    const badAlts = [
      "IMG_1234.jpg",
      "dsc_01.png",
      "screenshot-2025.png",
      "image1.webp",
      "photo",
      "untitled",
      "picture",
      "architecture.svg",
    ];
    const failingHtml = badAlts
      .map(
        (alt, idx) =>
          `<img src="/pic-${idx}.webp" alt="${alt}" width="400" height="300" />`
      )
      .join("\n");

    const findings = await runImagesAnalyzer(
      makeCtx([makePage({ html: failingHtml })])
    );
    expect(findings).toHaveLength(badAlts.length);
    for (const f of findings) {
      expect(f.ruleId).toBe("IMG-004");
      expect(f.highlightToken).toMatch(/^alt="/);
    }
  });

  it("IMG-005: flags oversized image payloads (> 200 KB) from imageProbes or data: URIs", async () => {
    const smallDataUri = `data:image/webp;base64,${Buffer.alloc(1024, 1).toString("base64")}`;
    const bigDataUri = `data:image/webp;base64,${Buffer.alloc(210 * 1024, 2).toString("base64")}`;

    const probes = new Map<string, ImageProbeResult>([
      [
        "https://example.com/ok.webp",
        {
          src: "https://example.com/ok.webp",
          statusCode: 200,
          contentType: "image/webp",
          byteSize: 68 * 1024,
          broken: false,
        },
      ],
      [
        "https://example.com/huge.webp",
        {
          src: "https://example.com/huge.webp",
          statusCode: 200,
          contentType: "image/webp",
          byteSize: 350 * 1024,
          broken: false,
        },
      ],
    ]);

    const passingPage = makePage({
      html: `
        <img src="/ok.webp" alt="Optimized" width="800" height="500" />
        <img src="${smallDataUri}" alt="Inline small" width="32" height="32" />
      `,
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage], probes))).toEqual([]);

    const failingPage = makePage({
      html: `
        <img src="/huge.webp" alt="Huge hero" width="1200" height="800" />
        <img src="${bigDataUri}" alt="Huge inline" width="600" height="400" />
      `,
    });
    const findings = await runImagesAnalyzer(makeCtx([failingPage], probes));
    expect(findings.filter((f) => f.ruleId === "IMG-005")).toHaveLength(2);
  });

  it("IMG-006: flags intrinsic dimensions >2x larger than display box (>200px diff) and sets highlightRect", async () => {
    const passMetric: RenderedImageMetric = {
      src: "https://example.com/good.webp",
      selector: "img",
      naturalWidth: 400,
      naturalHeight: 300,
      displayWidth: 320,
      displayHeight: 240,
      aboveFold: true,
      rect: {
        x: 10,
        y: 20,
        width: 320,
        height: 240,
        viewportWidth: 1280,
        viewportHeight: 720,
      },
    };
    const passingPage = makePage({
      html: `<img src="/good.webp" alt="Good dimensions" width="320" height="240" />`,
      renderedMetrics: {
        viewportWidth: 1280,
        viewportHeight: 720,
        axeViolations: [],
        contrastIssues: [],
        orphanedLabels: [],
        unnamedControls: [],
        duplicateIds: [],
        focusIssues: [],
        tapTargets: [],
        renderedImages: [passMetric],
        landmarks: { hasMain: true, mainCount: 1, hasNav: true, unlabeledNavCount: 0 },
      },
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage]))).toEqual([]);

    const failRect = {
      x: 40,
      y: 120,
      width: 160,
      height: 106,
      viewportWidth: 1280,
      viewportHeight: 720,
    };
    const failMetric: RenderedImageMetric = {
      src: "https://example.com/oversized.webp",
      selector: "img",
      naturalWidth: 2400,
      naturalHeight: 1600,
      displayWidth: 160,
      displayHeight: 106,
      aboveFold: true,
      rect: failRect,
    };
    const failingPage = makePage({
      html: `<img src="/oversized.webp" alt="Product preview thumbnail" width="160" height="106" />`,
      renderedMetrics: {
        viewportWidth: 1280,
        viewportHeight: 720,
        axeViolations: [],
        contrastIssues: [],
        orphanedLabels: [],
        unnamedControls: [],
        duplicateIds: [],
        focusIssues: [],
        tapTargets: [],
        renderedImages: [failMetric],
        landmarks: { hasMain: true, mainCount: 1, hasNav: true, unlabeledNavCount: 0 },
      },
    });
    const findings = await runImagesAnalyzer(makeCtx([failingPage]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: "IMG-006",
      highlightRect: failRect,
      screenshotPath: "audit-1/page-1.png",
    });
  });

  it("IMG-007: flags missing width or height HTML attributes", async () => {
    const passingPage = makePage({
      html: `<img src="/cover.webp" alt="Cover" width="800" height="450" />`,
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage]))).toEqual([]);

    const failingPage = makePage({
      html: `
        <img src="/no-dims.webp" alt="No dims" />
        <img src="/no-height.webp" alt="No height" width="800" />
        <img src="/pct-width.webp" alt="Percent width" width="100%" height="400" />
      `,
    });
    const findings = await runImagesAnalyzer(makeCtx([failingPage]));
    expect(findings.map((f) => f.ruleId)).toEqual(["IMG-007", "IMG-007", "IMG-007"]);
  });

  it("IMG-008: flags legacy raster formats (.bmp, >40KB .jpg/.png/.gif) and skips .svg/.webp/.avif and small <=40KB .png", async () => {
    const probes = new Map<string, ImageProbeResult>([
      [
        "https://example.com/small.png",
        {
          src: "https://example.com/small.png",
          statusCode: 200,
          contentType: "image/png",
          byteSize: 18 * 1024,
          broken: false,
        },
      ],
      [
        "https://example.com/large.jpg",
        {
          src: "https://example.com/large.jpg",
          statusCode: 200,
          contentType: "image/jpeg",
          byteSize: 95 * 1024,
          broken: false,
        },
      ],
      [
        "https://example.com/anim.gif",
        {
          src: "https://example.com/anim.gif",
          statusCode: 200,
          contentType: "image/gif",
          byteSize: 120 * 1024,
          broken: false,
        },
      ],
    ]);

    const passingPage = makePage({
      html: `
        <img src="/hero.avif" alt="Avif" width="800" height="450" />
        <img src="/card.webp" alt="WebP" width="400" height="300" />
        <img src="/logo.svg" alt="Vector logo" width="120" height="32" />
        <img src="/small.png" alt="Small icon" width="48" height="48" />
      `,
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage], probes))).toEqual([]);

    const failingPage = makePage({
      html: `
        <img src="/hero.bmp" alt="Legacy BMP" width="800" height="450" />
        <img src="/large.jpg" alt="Large JPEG" width="800" height="450" />
        <img src="/anim.gif" alt="Large GIF" width="400" height="300" />
      `,
    });
    const findings = await runImagesAnalyzer(makeCtx([failingPage], probes));
    expect(findings.map((f) => f.ruleId)).toEqual(["IMG-008", "IMG-008", "IMG-008"]);
  });

  it("IMG-009: flags above-fold/hero loading='lazy' and invalid loading values while allowing below-fold lazy", async () => {
    const passingPage = makePage({
      html: `
        <header><img src="/hero.webp" alt="Hero" width="1200" height="600" fetchpriority="high" /></header>
        <main>
          <img src="/below.webp" alt="Below fold card" loading="lazy" width="400" height="300" />
          <img src="/eager.webp" alt="Eager card" loading="eager" width="400" height="300" />
          <img src="/auto.webp" alt="Auto card" loading="auto" width="400" height="300" />
        </main>
      `,
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage]))).toEqual([]);

    const failingStatic = makePage({
      html: `
        <section class="hero"><img src="/hero.webp" alt="Hero" loading="lazy" width="1200" height="600" /></section>
        <main><img src="/bad-attr.webp" alt="Bad attr" loading="defer" width="400" height="300" /></main>
      `,
    });
    const staticFindings = await runImagesAnalyzer(makeCtx([failingStatic]));
    expect(staticFindings.map((f) => f.ruleId)).toEqual(["IMG-009", "IMG-009"]);

    const failingFirstContent = makePage({
      html: `<main><img src="/lead.webp" alt="Lead visual" loading="lazy" width="800" height="500" /></main>`,
    });
    expect(
      (await runImagesAnalyzer(makeCtx([failingFirstContent]))).map((f) => f.ruleId)
    ).toEqual(["IMG-009"]);

    // Telemetry aboveFold check overrides static position
    const telemetryBelowAndAbove = makePage({
      html: `
        <main>
          <img src="/first-but-below.webp" alt="Below" loading="lazy" width="400" height="300" />
          <img src="/second-but-above.webp" alt="Above" loading="lazy" width="400" height="300" />
        </main>
      `,
      renderedMetrics: {
        viewportWidth: 1280,
        viewportHeight: 720,
        axeViolations: [],
        contrastIssues: [],
        orphanedLabels: [],
        unnamedControls: [],
        duplicateIds: [],
        focusIssues: [],
        tapTargets: [],
        renderedImages: [
          {
            src: "https://example.com/first-but-below.webp",
            selector: "img:nth-of-type(1)",
            naturalWidth: 400,
            naturalHeight: 300,
            displayWidth: 400,
            displayHeight: 300,
            aboveFold: false,
            rect: {
              x: 0,
              y: 900,
              width: 400,
              height: 300,
              viewportWidth: 1280,
              viewportHeight: 720,
            },
          },
          {
            src: "https://example.com/second-but-above.webp",
            selector: "img:nth-of-type(2)",
            naturalWidth: 400,
            naturalHeight: 300,
            displayWidth: 400,
            displayHeight: 300,
            aboveFold: true,
            rect: {
              x: 0,
              y: 120,
              width: 400,
              height: 300,
              viewportWidth: 1280,
              viewportHeight: 720,
            },
          },
        ],
        landmarks: { hasMain: true, mainCount: 1, hasNav: true, unlabeledNavCount: 0 },
      },
    });
    const telemetryFindings = await runImagesAnalyzer(
      makeCtx([telemetryBelowAndAbove])
    );
    expect(telemetryFindings).toHaveLength(1);
    expect(telemetryFindings[0]).toMatchObject({
      ruleId: "IMG-009",
      highlightToken: 'loading="lazy"',
    });
    expect(telemetryFindings[0]?.snippet).toContain("second-but-above.webp");
  });

  it("IMG-010: flags broken images from probe failure/4xx or rendered naturalWidth === 0", async () => {
    const probes = new Map<string, ImageProbeResult>([
      [
        "https://example.com/ok.webp",
        {
          src: "https://example.com/ok.webp",
          statusCode: 200,
          contentType: "image/webp",
          byteSize: 4096,
          broken: false,
        },
      ],
      [
        "https://example.com/missing-404.webp",
        {
          src: "https://example.com/missing-404.webp",
          statusCode: 404,
          contentType: "text/html",
          byteSize: 200,
          broken: true,
          errorReason: "HTTP 404",
        },
      ],
    ]);

    const passingPage = makePage({
      html: `<img src="/ok.webp" alt="Loaded" width="400" height="300" />`,
      renderedMetrics: {
        viewportWidth: 1280,
        viewportHeight: 720,
        axeViolations: [],
        contrastIssues: [],
        orphanedLabels: [],
        unnamedControls: [],
        duplicateIds: [],
        focusIssues: [],
        tapTargets: [],
        renderedImages: [
          {
            src: "https://example.com/ok.webp",
            selector: "img",
            naturalWidth: 400,
            naturalHeight: 300,
            displayWidth: 400,
            displayHeight: 300,
            aboveFold: true,
            rect: {
              x: 0,
              y: 0,
              width: 400,
              height: 300,
              viewportWidth: 1280,
              viewportHeight: 720,
            },
          },
        ],
        landmarks: { hasMain: true, mainCount: 1, hasNav: true, unlabeledNavCount: 0 },
      },
    });
    expect(await runImagesAnalyzer(makeCtx([passingPage], probes))).toEqual([]);

    const brokenRect = {
      x: 16,
      y: 80,
      width: 120,
      height: 32,
      viewportWidth: 1280,
      viewportHeight: 720,
    };
    const failingPage = makePage({
      html: `
        <img src="/missing-404.webp" alt="Missing" width="120" height="32" />
        <img src="/zero-natural.webp" alt="Zero width" width="120" height="32" />
      `,
      renderedMetrics: {
        viewportWidth: 1280,
        viewportHeight: 720,
        axeViolations: [],
        contrastIssues: [],
        orphanedLabels: [],
        unnamedControls: [],
        duplicateIds: [],
        focusIssues: [],
        tapTargets: [],
        renderedImages: [
          {
            src: "https://example.com/zero-natural.webp",
            selector: "img:nth-of-type(2)",
            naturalWidth: 0,
            naturalHeight: 0,
            displayWidth: 120,
            displayHeight: 32,
            aboveFold: true,
            rect: brokenRect,
          },
        ],
        landmarks: { hasMain: true, mainCount: 1, hasNav: true, unlabeledNavCount: 0 },
      },
    });
    const findings = await runImagesAnalyzer(makeCtx([failingPage], probes));
    expect(findings.map((f) => f.ruleId)).toEqual(["IMG-010", "IMG-010"]);
    expect(findings[0]?.severity).toBe("critical");
    expect(findings[1]?.highlightRect).toEqual(brokenRect);
  });
});
