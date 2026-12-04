import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderPageInSandbox } from "@/features/crawler/browser-render";
import {
  assessJsDependency,
  extractPageData,
} from "@/features/crawler/extract";

describe("extractPageData", () => {
  it("extracts metadata, headings, links, images, JSON-LD, and visible text cleanly", () => {
    const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>  WebInspect AI   —   Technical Audit  </title>
    <meta name="description" content="  Automated SEO and accessibility auditing ledger.  " />
    <meta name="Viewport" content="width=device-width, initial-scale=1" />
    <meta name="Robots" content="noindex, nofollow" />
    <meta name="googlebot" content="noarchive" />
    <meta property="OG:Title" content="WebInspect OG Title" />
    <meta property="og:type" content="website" />
    <link rel="canonical" href="/reports/overview?ref=clean" />
    <style>.hidden { display: none; }</style>
    <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"WebApplication","name":"WebInspect AI"}
    </script>
    <script type="application/ld+json">
      { malformed json: [not valid }
    </script>
  </head>
  <body>
    <svg><title>Inline SVG Icon</title><path d="M0 0h10v10z" /></svg>
    <template><p>Template text should be stripped</p></template>
    <noscript><p>Noscript text should be stripped</p></noscript>
    <script>console.log("inline script should be stripped");</script>
    <header>
      <h1>  Primary   Audit Heading </h1>
    </header>
    <main>
      <h2>Overview Section</h2>
      <p>Inspect technical signals across every crawled page accurately.</p>
      <h3>Link Targets</h3>
      <a href="/pricing">Pricing Plan</a>
      <a href="https://external.example.org/docs" rel="noopener nofollow">External Docs</a>
      <a href="#top">Jump to top</a>
      <a href="javascript:void(0)">JS Link</a>
      <a href="mailto:hello@example.com">Email Us</a>
      <a href="tel:+15550100">Call Us</a>
      <img src="/assets/hero.webp" alt="  Audit dashboard preview  " width="1200" height="630px" loading="LAZY" />
      <img src="https://cdn.example.org/badge.png" />
    </main>
  </body>
</html>`;

    const extracted = extractPageData({
      url: "https://example.com/start",
      finalUrl: "https://example.com/reports/overview",
      httpStatus: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "noindex, noarchive",
      },
      html,
      renderMode: "static",
      loadMs: 42,
    });

    expect(extracted.title).toBe("WebInspect AI — Technical Audit");
    expect(extracted.metaDescription).toBe(
      "Automated SEO and accessibility auditing ledger."
    );
    expect(extracted.metaTags["og:title"]).toBe("WebInspect OG Title");
    expect(extracted.metaTags["og:type"]).toBe("website");
    expect(extracted.metaTags["viewport"]).toBe(
      "width=device-width, initial-scale=1"
    );
    expect(extracted.canonicalUrl).toBe(
      "https://example.com/reports/overview?ref=clean"
    );
    expect(extracted.robotsMeta).toBe("noindex, nofollow, noarchive");
    expect(extracted.xRobotsTag).toBe("noindex, noarchive");
    expect(extracted.language).toBe("en");
    expect(extracted.viewport).toBe("width=device-width, initial-scale=1");

    expect(extracted.headings).toEqual([
      { level: 1, text: "Primary Audit Heading" },
      { level: 2, text: "Overview Section" },
      { level: 3, text: "Link Targets" },
    ]);

    expect(extracted.links).toEqual([
      {
        sourceUrl: "https://example.com/reports/overview",
        targetUrl: "https://example.com/pricing",
        anchorText: "Pricing Plan",
        isExternal: false,
        rel: [],
        nofollow: false,
      },
      {
        sourceUrl: "https://example.com/reports/overview",
        targetUrl: "https://external.example.org/docs",
        anchorText: "External Docs",
        isExternal: true,
        rel: ["noopener", "nofollow"],
        nofollow: true,
      },
    ]);

    expect(extracted.images).toEqual([
      {
        src: "https://example.com/assets/hero.webp",
        altText: "Audit dashboard preview",
        hasAlt: true,
        width: 1200,
        height: 630,
        loading: "lazy",
      },
      {
        src: "https://cdn.example.org/badge.png",
        altText: null,
        hasAlt: false,
        width: null,
        height: null,
        loading: null,
      },
    ]);

    expect(extracted.structuredData).toEqual([
      {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        name: "WebInspect AI",
      },
    ]);

    expect(extracted.visibleText).not.toContain("Template text");
    expect(extracted.visibleText).not.toContain("Noscript text");
    expect(extracted.visibleText).not.toContain("inline script");
    expect(extracted.visibleText).not.toContain("Inline SVG Icon");
    expect(extracted.visibleText).toContain("Primary Audit Heading");
    expect(extracted.visibleText).toContain(
      "Inspect technical signals across every crawled page accurately."
    );
    expect(extracted.wordCount).toBeGreaterThanOrEqual(15);
  });

  it("caps visibleText at 50,000 characters", () => {
    const longParagraph = "word ".repeat(15_000);
    const html = `<html><body><main><p>${longParagraph}</p></main></body></html>`;
    const extracted = extractPageData({
      url: "https://example.com/long",
      html,
    });

    expect(extracted.visibleText.length).toBeLessThanOrEqual(50_000);
    expect(extracted.visibleText.length).toBe(50_000);
  });
});

describe("assessJsDependency", () => {
  it("returns needsBrowserRender=false for SSR/static HTML with meaningful content", () => {
    const ssrHtml = `<!doctype html>
<html lang="en">
  <head><title>SSR Documentation</title></head>
  <body>
    <div id="__next">
      <main>
        <h1>Server Rendered Architecture Guide</h1>
        <p>
          This page contains complete server-rendered documentation covering crawling pipelines,
          static HTML parsing, metadata validation, accessibility scoring, and performance telemetry
          without requiring client-side hydration to expose its primary text content.
        </p>
      </main>
    </div>
    <script type="module" src="/_next/static/chunks/main.js"></script>
  </body>
</html>`;

    expect(assessJsDependency(ssrHtml)).toEqual({
      needsBrowserRender: false,
      reason: null,
    });
  });

  it("returns needsBrowserRender=true for an empty #root SPA shell with bundle scripts", () => {
    const spaShellHtml = `<!doctype html>
<html lang="en">
  <head><title>Vite React App</title></head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/index-abc123.js"></script>
  </body>
</html>`;

    const result = assessJsDependency(spaShellHtml);
    expect(result.needsBrowserRender).toBe(true);
    expect(result.reason).toBeTruthy();
  });

  it("returns needsBrowserRender=true when explicit JS-required <noscript> notice is present", () => {
    const noscriptHtml = `<!doctype html>
<html lang="en">
  <body>
    <noscript>You need to enable JavaScript to run this app.</noscript>
    <div id="app"></div>
  </body>
</html>`;

    const result = assessJsDependency(noscriptHtml);
    expect(result.needsBrowserRender).toBe(true);
    expect(result.reason).toBeTruthy();
  });
});

describe("renderPageInSandbox", () => {
  let server: http.Server;
  let baseUrl: string;
  let port: number;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const reqUrl = req.url ?? "/";

      if (reqUrl === "/spa") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "X-Custom-Mode": "spa-fixture",
        });
        res.end(`<!doctype html>
<html lang="en">
  <head><title>Dynamic SPA Fixture</title></head>
  <body>
    <div id="app"></div>
    <script src="http://169.254.169.254/latest/meta-data/iam.js"></script>
    <script>
      const app = document.getElementById("app");
      app.innerHTML = '<h1>Hydrated Application Heading</h1><p>Content injected dynamically by client JavaScript execution.</p><a href="/details">Details</a>';
      fetch("http://169.254.169.254/latest/meta-data/").catch(() => {});
    </script>
  </body>
</html>`);
        return;
      }

      if (reqUrl === "/redirect-to-spa") {
        res.writeHead(302, {
          Location: "/spa",
        });
        res.end();
        return;
      }

      if (reqUrl === "/redirect-to-metadata") {
        res.writeHead(302, {
          Location: "http://169.254.169.254/latest/meta-data/",
        });
        res.end();
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    port = address.port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("blocks direct SSRF targets before launching the sandboxed browser", async () => {
    const result = await renderPageInSandbox({
      url: "http://169.254.169.254/latest/meta-data/",
      useVercelSandbox: false,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("TARGET_BLOCKED_SSRF");
      expect(result.blockedSubrequests).toBe(0);
    }
  });

  it("renders dynamic #app DOM via JS and intercepts/blocks embedded metadata SSRF subrequests", async () => {
    const renderResult = await renderPageInSandbox({
      url: `${baseUrl}/spa`,
      timeoutMs: 15_000,
      useVercelSandbox: false,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });

    expect(renderResult.ok).toBe(true);
    if (!renderResult.ok) return;

    expect(renderResult.renderMode).toBe("browser");
    expect(renderResult.status).toBe(200);
    expect(renderResult.headers["x-custom-mode"]).toBe("spa-fixture");
    expect(renderResult.blockedSubrequests).toBeGreaterThanOrEqual(1);

    const extracted = extractPageData({
      url: `${baseUrl}/spa`,
      finalUrl: renderResult.finalUrl,
      httpStatus: renderResult.status,
      headers: renderResult.headers,
      html: renderResult.html,
      renderMode: "browser",
      jsFallbackReason: "Empty SPA root",
      loadMs: renderResult.loadMs,
    });

    expect(extracted.headings).toEqual([
      { level: 1, text: "Hydrated Application Heading" },
    ]);
    expect(extracted.visibleText).toContain(
      "Content injected dynamically by client JavaScript execution."
    );
    expect(extracted.links).toHaveLength(1);
    expect(extracted.links[0]?.targetUrl).toBe(`${baseUrl}/details`);
  });

  it("follows safe redirects while recording redirectChain and still rendering dynamic content", async () => {
    const renderResult = await renderPageInSandbox({
      url: `${baseUrl}/redirect-to-spa`,
      timeoutMs: 15_000,
      useVercelSandbox: false,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });

    expect(renderResult.ok).toBe(true);
    if (!renderResult.ok) return;

    expect(renderResult.finalUrl).toBe(`${baseUrl}/spa`);
    expect(renderResult.redirectChain).toHaveLength(1);
    expect(renderResult.redirectChain[0]?.fromUrl).toBe(
      `${baseUrl}/redirect-to-spa`
    );
    expect(renderResult.redirectChain[0]?.toUrl).toBe(`${baseUrl}/spa`);
    expect(renderResult.redirectChain[0]?.status).toBe(302);
    expect(renderResult.html).toContain("Hydrated Application Heading");
    expect(renderResult.blockedSubrequests).toBeGreaterThanOrEqual(1);
  });

  it("blocks HTTP redirects targeting cloud metadata IPs inside the browser", async () => {
    const renderResult = await renderPageInSandbox({
      url: `${baseUrl}/redirect-to-metadata`,
      timeoutMs: 15_000,
      useVercelSandbox: false,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
    });

    expect(renderResult.ok).toBe(false);
    if (!renderResult.ok) {
      expect(renderResult.code).toBe("TARGET_BLOCKED_SSRF");
      expect(renderResult.blockedSubrequests).toBeGreaterThanOrEqual(1);
    }
  });
});
