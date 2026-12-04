import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAllPhase4Analyzers, probeSitemapEntriesForSeo } from "@/analyzers/index";
import type { AnalyzedPageInput, AnalyzerSiteContext } from "@/analyzers/types";
import { renderPageInSandbox } from "@/features/crawler/browser-render";
import { extractPageData } from "@/features/crawler/extract";
import { pinnedFetch } from "@/features/crawler/guard";
import { fetchAndParseRobots } from "@/features/crawler/robots";

const SVG_120X80 = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="120" height="80" fill="#161615"/><rect x="10" y="10" width="100" height="60" fill="#D9532F"/></svg>`;
const SVG_24X24 = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><line x1="0" y1="12" x2="24" y2="12" stroke="#161615"/></svg>`;
const HUGE_SVG_2400 = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600" viewBox="0 0 2400 1600"><rect width="2400" height="1600" fill="#161615"/></svg>`;

function generatePlainEnglishParagraph(seedSentence: string, count: number): string {
  return Array.from(
    { length: count },
    (_, idx) => `${seedSentence} Item ${idx + 1} stays clear.`
  ).join(" ");
}

async function startPlantedDefectServer(): Promise<{
  baseUrl: string;
  port: number;
  close: () => Promise<void>;
}> {
  let port = 0;
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const origin = `http://127.0.0.1:${port}`;

    if (reqUrl.pathname === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end(
        ["User-agent: *", "Disallow: /private", `Sitemap: ${origin}/sitemap.xml`].join(
          "\n"
        )
      );
      return;
    }

    if (reqUrl.pathname === "/sitemap.xml") {
      res.writeHead(200, { "content-type": "application/xml; charset=utf-8" });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/hop-1</loc></url></urlset>`
      );
      return;
    }

    if (reqUrl.pathname === "/hop-1") {
      res.writeHead(302, { location: "/hop-2" });
      res.end("hop1");
      return;
    }
    if (reqUrl.pathname === "/hop-2") {
      res.writeHead(302, { location: "/guide" });
      res.end("hop2");
      return;
    }

    if (reqUrl.pathname === "/bot-blocked") {
      res.writeHead(403, {
        "content-type": "text/html; charset=utf-8",
        "cf-mitigated": "challenge",
      });
      res.end("<html><body>Verify you are human</body></html>");
      return;
    }

    if (reqUrl.pathname === "/missing-img.png" || reqUrl.pathname === "/broken-404") {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not Found");
      return;
    }

    if (reqUrl.pathname === "/big-hero.png") {
      res.writeHead(200, {
        "content-type": "image/png",
        "content-length": String(260 * 1024),
      });
      res.end(Buffer.alloc(req.method === "HEAD" ? 0 : 260 * 1024, 0x41));
      return;
    }

    if (reqUrl.pathname === "/oversized-box.svg") {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end(HUGE_SVG_2400);
      return;
    }

    if (reqUrl.pathname === "/decor.svg") {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end(SVG_24X24);
      return;
    }

    if (reqUrl.pathname === "/guide") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html lang="en">
          <head>
            <title>Shared Duplicate Title</title>
            <meta name="description" content="Duplicate meta description shared across pages." />
            <link rel="canonical" href="${origin}/guide" />
            <meta property="og:title" content="Guide" />
            <meta property="og:description" content="Guide copy" />
            <meta property="og:image" content="${origin}/decor.svg" />
            <meta name="twitter:card" content="summary" />
          </head>
          <body>
            <main>
              <h1>Duplicate Content Route One</h1>
              <p id="anchor-ok">${generatePlainEnglishParagraph("Consistent workflow prose repeated cleanly across two routes.", 14)}</p>
              <a href="/broken-404">Broken Reference Also Here</a>
            </main>
          </body>
        </html>`);
      return;
    }

    if (reqUrl.pathname === "/dup-2") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html lang="en">
          <head>
            <title>Shared Duplicate Title</title>
            <meta name="description" content="Duplicate meta description shared across pages." />
            <link rel="canonical" href="${origin}/dup-2" />
            <meta property="og:title" content="Dup 2" />
            <meta property="og:description" content="Guide copy" />
            <meta property="og:image" content="${origin}/decor.svg" />
            <meta name="twitter:card" content="summary" />
          </head>
          <body>
            <main>
              <h1>Duplicate Content Route Two</h1>
              <p>${generatePlainEnglishParagraph("Consistent workflow prose repeated cleanly across two routes.", 14)}</p>
            </main>
          </body>
        </html>`);
      return;
    }

    // Defect-loaded homepage `/`
    const veryLongParagraph = Array.from({ length: 165 }, () => "jargonization").join(
      " "
    );
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex",
    });
    res.end(`<!doctype html>
      <html>
        <head>
          <title>Short</title>
          <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />
          <script type="application/ld+json">{invalid json</script>
        </head>
        <body style="background:#FAF9F6;color:#161615;">
          <header>
            <img src="/big-hero.png" alt="IMG_0012.jpg" loading="lazy" />
          </header>
          <div id="dup-id">First</div>
          <div id="dup-id">Second</div>
          <h1>Defect Fixture Heading</h1>
          <h3>Skipped From H1 Directly To H3</h3>
          <p style="color:#C9C6BE;background:#FAF9F6;">Low contrast text sample</p>
          <p>Lorem ipsum dolor sit amet TBD coming soon.</p>
          <p>${veryLongParagraph}</p>
          <form>
            <input type="text" placeholder="Orphaned input" />
            <button type="submit" style="width:16px;height:16px;padding:0;outline:none;"><svg width="10" height="10"></svg></button>
          </form>
          <img src="/decor.svg" width="24" height="24" />
          <img src="/decor.svg" alt="" role="presentation" width="24" height="24" />
          <img src="/oversized-box.svg" alt="Scaled graphic" width="120" height="80" style="width:120px;height:80px" />
          <img src="/missing-img.png" alt="Missing asset" width="40" height="40" />
          <a href="/broken-404">Broken 404 Link</a>
          <a href="/hop-1">Redirect Chain Link</a>
          <a href="/guide#missing-anchor">Missing Anchor Link</a>
          <a href="/bot-blocked">Bot Protected External Link</a>
          <a href="/guide">Duplicate Content Route</a>
          <a href="/dup-2">Duplicate Copy Mirror</a>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

async function startCleanFixtureServer(): Promise<{
  baseUrl: string;
  port: number;
  close: () => Promise<void>;
}> {
  let port = 0;
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const origin = `http://127.0.0.1:${port}`;
    const secHeaders = {
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
    };

    if (reqUrl.pathname === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`);
      return;
    }

    if (reqUrl.pathname === "/sitemap.xml") {
      res.writeHead(200, { "content-type": "application/xml; charset=utf-8" });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/guide</loc></url></urlset>`
      );
      return;
    }

    if (reqUrl.pathname === "/ok.svg") {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end(SVG_120X80);
      return;
    }

    if (reqUrl.pathname === "/decor.svg") {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end(SVG_24X24);
      return;
    }

    const isGuide = reqUrl.pathname === "/guide";
    const pageUrl = isGuide ? `${origin}/guide` : `${origin}/`;
    const title = isGuide
      ? "Technical Reference Guide — WebInspect Clean Site"
      : "Clean Inspection Fixture Home — WebInspect Verified";
    const description = isGuide
      ? "Comprehensive reference guide documenting deterministic checks across links, images, metadata, and accessible HTML landmarks."
      : "Verified clean starting point demonstrating valid canonical URLs, unique metadata, clear accessible controls, and fast markup.";
    const proseA = isGuide
      ? generatePlainEnglishParagraph(
          "Every route in the guide explains plain-language engineering steps clearly.",
          12
        )
      : generatePlainEnglishParagraph(
          "The home overview introduces real audit features and deterministic verification.",
          12
        );
    const proseB = isGuide
      ? generatePlainEnglishParagraph(
          "Clean heading structure helps both readers and assistive navigation tools.",
          10
        )
      : generatePlainEnglishParagraph(
          "Each section uses short readable English sentences without placeholder text.",
          10
        );

    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "index, follow",
      ...secHeaders,
    });
    res.end(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>${title}</title>
          <meta name="description" content="${description}" />
          <link rel="canonical" href="${pageUrl}" />
          <meta name="robots" content="index, follow" />
          <meta property="og:title" content="${title}" />
          <meta property="og:description" content="${description}" />
          <meta property="og:image" content="${origin}/ok.svg" />
          <meta name="twitter:card" content="summary_large_image" />
          <script type="application/ld+json">${JSON.stringify({
            "@context": "https://schema.org",
            "@type": "WebPage",
            name: title,
            url: pageUrl,
          })}</script>
        </head>
        <body style="background:#FAF9F6;color:#161615;">
          <nav aria-label="Primary navigation">
            <a href="${origin}/" style="display:inline-flex;align-items:center;min-width:48px;min-height:48px;padding:12px 16px;color:#161615;background:#FAF9F6;">Home Sheet</a>
            <a href="${origin}/guide#details" style="display:inline-flex;align-items:center;min-width:48px;min-height:48px;padding:12px 16px;color:#161615;background:#FAF9F6;">Reference Guide</a>
          </nav>
          <main>
            <h1>${isGuide ? "Reference Guide" : "Verified Inspection Home"}</h1>
            <h2>Section Overview</h2>
            <p id="details">${proseA}</p>
            <h2>Follow-up Notes</h2>
            <p>${proseB}</p>
            <img src="${origin}/ok.svg" alt="Sample architectural bar diagram" width="120" height="80" style="width:120px;height:80px" />
            <img src="${origin}/decor.svg" alt="" role="presentation" width="24" height="24" style="width:24px;height:24px" />
            <form>
              <label for="clean-query-${isGuide ? "g" : "h"}">Filter route</label>
              <input id="clean-query-${isGuide ? "g" : "h"}" type="search" style="min-width:160px;min-height:48px;color:#161615;background:#FFFFFF;" />
              <button type="submit" style="min-width:48px;min-height:48px;color:#FFFFFF;background:#161615;">Submit Query</button>
            </form>
          </main>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

async function buildAnalyzedPage(
  url: string,
  pageId: string,
  guardOptions: { allowLoopbackForTestOnly: true; allowedTestPorts: number[] }
): Promise<AnalyzedPageInput> {
  const fetchRes = await pinnedFetch({ url, guardOptions });
  expect(fetchRes.ok).toBe(true);
  if (!fetchRes.ok) throw new Error(fetchRes.reason);

  const renderRes = await renderPageInSandbox({
    url: fetchRes.finalUrl,
    guardOptions,
    collectTelemetry: true,
    useVercelSandbox: false,
  });

  const html = fetchRes.body;
  const extracted = extractPageData({
    url,
    finalUrl: fetchRes.finalUrl,
    httpStatus: fetchRes.status,
    redirectChain: fetchRes.redirectChain,
    headers: fetchRes.headers,
    html,
    renderMode: "static",
    loadMs: 25,
    byteSize: fetchRes.byteLength,
  });

  return {
    auditId: "audit-integration",
    pageId,
    url,
    finalUrl: fetchRes.finalUrl,
    httpStatus: fetchRes.status,
    headers: fetchRes.headers,
    redirectChain: fetchRes.redirectChain,
    html,
    byteSize: fetchRes.byteLength,
    renderMode: "static",
    screenshotPath: null,
    renderedMetrics: renderRes.ok ? (renderRes.telemetry ?? null) : null,
    extracted,
  };
}

describe("Phase 4 Full-Site Defect & Clean Fixture Integration", () => {
  let defectSite: Awaited<ReturnType<typeof startPlantedDefectServer>>;
  let cleanSite: Awaited<ReturnType<typeof startCleanFixtureServer>>;

  beforeAll(async () => {
    defectSite = await startPlantedDefectServer();
    cleanSite = await startCleanFixtureServer();
  });

  afterAll(async () => {
    await Promise.all([defectSite.close(), cleanSite.close()]);
  });

  it("detects every planted defect category across SEO, Links (with source pages & unverified bot-blocks), Images, Content, Accessibility (axe + screenshot telemetry), and Passive Security with complete evidence", async () => {
    const guardOptions = {
      allowLoopbackForTestOnly: true as const,
      allowedTestPorts: [defectSite.port],
    };

    const robots = await fetchAndParseRobots(defectSite.baseUrl, guardOptions);
    const sitemapEntries = await probeSitemapEntriesForSeo(
      [`${defectSite.baseUrl}/`, `${defectSite.baseUrl}/hop-1`],
      guardOptions
    );

    const pages = await Promise.all([
      buildAnalyzedPage(`${defectSite.baseUrl}/`, "p1", guardOptions),
      buildAnalyzedPage(`${defectSite.baseUrl}/guide`, "p2", guardOptions),
      buildAnalyzedPage(`${defectSite.baseUrl}/dup-2`, "p3", guardOptions),
    ]);

    const ctx: AnalyzerSiteContext = {
      auditId: "audit-defect-1",
      origin: defectSite.baseUrl,
      pages,
      robotsTxt: {
        fetched: robots.fetched,
        statusCode: robots.statusCode,
        allowSeed: robots.allowSeed,
        sitemaps: robots.sitemaps,
        blockReason: robots.blockReason,
      },
      sitemapStatus: { present: true, entries: sitemapEntries },
      guardOptions,
    };

    const result = await runAllPhase4Analyzers(ctx);
    const ruleIds = new Set(result.findings.map((f) => f.ruleId));

    // Technical SEO planted defects
    expect(ruleIds.has("SEO-001")).toBe(true);
    expect(ruleIds.has("SEO-002")).toBe(true);
    expect(ruleIds.has("SEO-003")).toBe(true);
    expect(ruleIds.has("SEO-004")).toBe(true);
    expect(ruleIds.has("SEO-006")).toBe(true);
    expect(ruleIds.has("SEO-007")).toBe(true);
    expect(ruleIds.has("SEO-009")).toBe(true);
    expect(ruleIds.has("SEO-010")).toBe(true);
    expect(ruleIds.has("SEO-012")).toBe(true);

    // Links: broken 404 citing multiple source pages, redirect chain, missing anchor, and bot-block UNVERIFIED (never broken!)
    expect(ruleIds.has("LNK-007")).toBe(true);
    const broken404 = result.findings.find(
      (f) => f.ruleId === "LNK-007" && f.snippet.includes("/broken-404")
    );
    expect(broken404?.sourcePages?.length).toBeGreaterThanOrEqual(2);
    expect(ruleIds.has("LNK-009")).toBe(true);
    expect(ruleIds.has("LNK-010")).toBe(true);
    expect(ruleIds.has("LNK-011")).toBe(true);
    const botFinding = result.findings.find((f) => f.ruleId === "LNK-011");
    expect(botFinding?.evidence.toLowerCase()).toContain("unverified");

    // Images: missing alt, filename alt, >200KB, scaled box, missing width/height, legacy format, hero lazy, broken
    expect(ruleIds.has("IMG-003")).toBe(true);
    expect(ruleIds.has("IMG-004")).toBe(true);
    expect(ruleIds.has("IMG-005")).toBe(true);
    expect(ruleIds.has("IMG-006")).toBe(true);
    expect(ruleIds.has("IMG-007")).toBe(true);
    expect(ruleIds.has("IMG-008")).toBe(true);
    expect(ruleIds.has("IMG-009")).toBe(true);
    expect(ruleIds.has("IMG-010")).toBe(true);

    // Decorative image alt="" on /decor.svg must NOT be flagged by IMG-003
    const decorMissingAlt = result.findings.filter(
      (f) => f.ruleId === "IMG-003" && f.snippet.includes('role="presentation"')
    );
    expect(decorMissingAlt).toHaveLength(0);

    // Content: duplicate copy, flat outline, long paragraph, English readability, placeholder text
    expect(ruleIds.has("CNT-002")).toBe(true);
    expect(ruleIds.has("CNT-004")).toBe(true);
    expect(ruleIds.has("CNT-005")).toBe(true);
    expect(ruleIds.has("CNT-006")).toBe(true);

    // Accessibility (rendered axe-core + DOM checks + tap targets + screenshot telemetry)
    expect(ruleIds.has("A11Y-004")).toBe(true);
    expect(ruleIds.has("A11Y-005")).toBe(true);
    expect(ruleIds.has("A11Y-006")).toBe(true);
    expect(ruleIds.has("A11Y-007")).toBe(true);
    expect(ruleIds.has("A11Y-008")).toBe(true);
    expect(ruleIds.has("A11Y-009")).toBe(true);
    expect(ruleIds.has("A11Y-010")).toBe(true);
    expect(ruleIds.has("A11Y-011")).toBe(true);

    const a11yFinding = result.findings.find((f) => f.ruleId === "A11Y-004");
    expect(a11yFinding?.automatedCheck).toBe(true);
    expect(a11yFinding?.manualReviewRequired?.length).toBeGreaterThanOrEqual(2);
    expect(pages[0]?.renderedMetrics?.screenshotPngBase64?.length).toBeGreaterThan(500);

    // Security Hygiene: informational only & unscored
    const secFindings = result.findings.filter((f) => f.category === "security");
    expect(secFindings.length).toBeGreaterThanOrEqual(4);
    for (const sf of secFindings) {
      expect(sf.isScored).toBe(false);
      expect(sf.severity).toBe("info");
    }

    // Performance remains NOT MEASURED until Phase 5
    const perfSummary = result.categorySummaries.find(
      (s) => s.category === "performance"
    );
    expect(perfSummary?.status).toBe("not_measured");

    // Every finding must carry complete evidence fields
    for (const f of result.findings) {
      expect(f.ruleId.length).toBeGreaterThan(3);
      expect(f.selector.length).toBeGreaterThan(0);
      expect(f.snippet.length).toBeGreaterThan(0);
      expect(f.evidence.length).toBeGreaterThan(0);
      expect(f.whyItMatters.length).toBeGreaterThan(0);
      expect(f.howToFix.length).toBeGreaterThan(0);
    }
  }, 20_000);

  it("reports zero false critical issues and clean pass status across all categories on the clean fixture site", async () => {
    const guardOptions = {
      allowLoopbackForTestOnly: true as const,
      allowedTestPorts: [cleanSite.port],
    };

    const robots = await fetchAndParseRobots(cleanSite.baseUrl, guardOptions);
    const sitemapEntries = await probeSitemapEntriesForSeo(
      [`${cleanSite.baseUrl}/`, `${cleanSite.baseUrl}/guide`],
      guardOptions
    );

    const pages = await Promise.all([
      buildAnalyzedPage(`${cleanSite.baseUrl}/`, "clean-1", guardOptions),
      buildAnalyzedPage(`${cleanSite.baseUrl}/guide`, "clean-2", guardOptions),
    ]);

    const result = await runAllPhase4Analyzers({
      auditId: "audit-clean-1",
      origin: cleanSite.baseUrl,
      pages,
      robotsTxt: {
        fetched: robots.fetched,
        statusCode: robots.statusCode,
        allowSeed: robots.allowSeed,
        sitemaps: robots.sitemaps,
        blockReason: robots.blockReason,
      },
      sitemapStatus: { present: true, entries: sitemapEntries },
      guardOptions,
    });

    const criticalFindings = result.findings.filter((f) => f.severity === "critical");
    const highFindings = result.findings.filter((f) => f.severity === "high");
    expect(criticalFindings).toEqual([]);
    expect(highFindings).toEqual([]);
    expect(result.findings.filter((f) => f.category === "security")).toEqual([]);
  }, 20_000);
});
