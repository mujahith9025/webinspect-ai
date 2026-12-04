import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LINKS_RULES, probeLinksForSite, runLinksAnalyzer } from "@/analyzers/links";
import type {
  AnalyzedPageInput,
  AnalyzerSiteContext,
  LinkProbeResult,
} from "@/analyzers/types";
import type { pinnedFetch } from "@/features/crawler/guard";
import type { ExtractionLink } from "@/features/crawler/types";

type PinnedFetchFn = typeof pinnedFetch;
type PinnedFetchResult = Awaited<ReturnType<PinnedFetchFn>>;

function makePage(params: {
  pageId: string;
  url: string;
  html?: string;
  links?: Array<Partial<ExtractionLink> & { targetUrl: string }>;
}): AnalyzedPageInput {
  const links: ExtractionLink[] = (params.links ?? []).map((link) => ({
    sourceUrl: link.sourceUrl ?? params.url,
    targetUrl: link.targetUrl,
    anchorText: link.anchorText ?? link.targetUrl,
    isExternal: link.isExternal ?? false,
    rel: link.rel ?? [],
    nofollow: link.nofollow ?? false,
  }));

  return {
    auditId: "audit-links-test",
    pageId: params.pageId,
    url: params.url,
    finalUrl: params.url,
    httpStatus: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    redirectChain: [],
    html: params.html ?? "<html><body><main><h1>Test</h1></main></body></html>",
    byteSize: 128,
    renderMode: "static",
    screenshotPath: null,
    extracted: {
      url: params.url,
      finalUrl: params.url,
      path: new URL(params.url).pathname,
      httpStatus: 200,
      redirectChain: [],
      headers: { "content-type": "text/html; charset=utf-8" },
      renderMode: "static",
      jsFallbackReason: null,
      title: "Test Page",
      metaDescription: "Description",
      metaTags: {},
      canonicalUrl: params.url,
      robotsMeta: null,
      xRobotsTag: null,
      headings: [{ level: 1, text: "Test" }],
      links,
      images: [],
      structuredData: [],
      visibleText: "Test",
      wordCount: 1,
      language: "en",
      viewport: "width=device-width, initial-scale=1",
      loadMs: 10,
      byteSize: 128,
    },
  };
}

function makeSiteContext(
  pages: AnalyzedPageInput[],
  extra?: Partial<AnalyzerSiteContext>
): AnalyzerSiteContext {
  return {
    auditId: "audit-links-test",
    origin: "https://example.com",
    pages,
    ...extra,
  };
}

function okResponse(
  url: string,
  overrides?: Partial<Extract<PinnedFetchResult, { ok: true }>>
): Extract<PinnedFetchResult, { ok: true }> {
  return {
    ok: true,
    finalUrl: url,
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: "",
    byteLength: 0,
    redirectChain: [],
    resolvedIp: "93.184.216.34",
    truncated: false,
    ...overrides,
  };
}

describe("probeLinksForSite", () => {
  it("probes unique base URLs with HEAD first (8s timeout, 256KB cap) and aggregates all unique sourcePages", async () => {
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/page-1",
        links: [
          { targetUrl: "https://example.com/shared#intro" },
          { targetUrl: "https://example.com/shared#pricing" },
        ],
      }),
      makePage({
        pageId: "p2",
        url: "https://example.com/page-2",
        links: [{ targetUrl: "https://example.com/shared" }],
      }),
      makePage({
        pageId: "p3",
        url: "https://example.com/page-3",
        links: [{ targetUrl: "https://example.com/shared#intro" }],
      }),
    ];

    const fetcher = vi.fn<PinnedFetchFn>(async (opts) => {
      if (opts.method === "HEAD") {
        return okResponse(opts.url, { status: 200 });
      }
      return okResponse(opts.url, {
        status: 200,
        body: '<h2 id="intro">Intro</h2><h2 id="pricing">Pricing</h2>',
      });
    });

    const results = await probeLinksForSite({ pages }, { fetcher });

    expect(results.size).toBe(1);
    const shared = results.get("https://example.com/shared");
    expect(shared).toBeDefined();
    expect(shared?.outcome).toBe("ok");
    expect(shared?.methodUsed).toBe("GET");
    expect(shared?.sourcePages).toEqual([
      "https://example.com/page-1",
      "https://example.com/page-2",
      "https://example.com/page-3",
    ]);
    expect(shared?.missingAnchor).toBeUndefined();

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]?.[0]).toMatchObject({
      url: "https://example.com/shared",
      method: "HEAD",
      timeoutMs: 8000,
      maxBytes: 256 * 1024,
    });
    expect(fetcher.mock.calls[1]?.[0]).toMatchObject({
      url: "https://example.com/shared",
      method: "GET",
      timeoutMs: 8000,
      maxBytes: 256 * 1024,
    });
  });

  it("falls back from HEAD to GET when HEAD returns 405, 501, 403, 400, or 406", async () => {
    const fallbackStatuses = [405, 501, 403, 400, 406];
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/",
        links: fallbackStatuses.map((status) => ({
          targetUrl: `https://example.com/status-${status}`,
        })),
      }),
    ];

    const fetcher = vi.fn<PinnedFetchFn>(async (opts) => {
      if (opts.method === "HEAD") {
        const match = opts.url.match(/status-(\d+)/);
        const status = match ? Number(match[1]) : 200;
        return okResponse(opts.url, { status });
      }
      return okResponse(opts.url, { status: 200, body: "<html>ok</html>" });
    });

    const results = await probeLinksForSite({ pages }, { fetcher });

    for (const status of fallbackStatuses) {
      const probe = results.get(`https://example.com/status-${status}`);
      expect(probe?.methodUsed).toBe("GET");
      expect(probe?.outcome).toBe("ok");
      expect(probe?.statusCode).toBe(200);
    }
    expect(fetcher).toHaveBeenCalledTimes(fallbackStatuses.length * 2);
  });

  it("classifies 403, 429, and WAF/challenge headers or bodies as unverified (botBlocked: true, never broken)", async () => {
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/",
        links: [
          { targetUrl: "https://blocked-403.example/doc" },
          { targetUrl: "https://ratelimit-429.example/doc" },
          { targetUrl: "https://cf-header.example/doc" },
          { targetUrl: "https://datadome.example/doc" },
          { targetUrl: "https://waf-server.example/doc" },
          { targetUrl: "https://challenge-body.example/doc" },
          { targetUrl: "https://normal-cf-cdn.example/doc" },
        ],
      }),
    ];

    const fetcher = vi.fn<PinnedFetchFn>(async (opts) => {
      if (opts.url.includes("blocked-403")) {
        return okResponse(opts.url, { status: 403, body: "" });
      }
      if (opts.url.includes("ratelimit-429")) {
        return okResponse(opts.url, { status: 429, body: "Too many requests" });
      }
      if (opts.url.includes("cf-header")) {
        return okResponse(opts.url, {
          status: 503,
          headers: { "cf-mitigated": "challenge" },
        });
      }
      if (opts.url.includes("datadome")) {
        return okResponse(opts.url, {
          status: 200,
          headers: { "x-datadome": "protected" },
        });
      }
      if (opts.url.includes("waf-server")) {
        return okResponse(opts.url, {
          status: 503,
          headers: { server: "Cloudflare WAF" },
        });
      }
      if (opts.url.includes("challenge-body")) {
        if (opts.method === "HEAD") {
          return okResponse(opts.url, { status: 200 });
        }
        return okResponse(opts.url, {
          status: 200,
          body: "<html><title>Attention Required!</title><p>Verify you are human</p></html>",
        });
      }
      return okResponse(opts.url, {
        status: 200,
        headers: { server: "cloudflare" },
        body: "<html><body>Normal page</body></html>",
      });
    });

    const results = await probeLinksForSite({ pages }, { fetcher });

    for (const host of [
      "https://blocked-403.example/doc",
      "https://ratelimit-429.example/doc",
      "https://cf-header.example/doc",
      "https://datadome.example/doc",
      "https://waf-server.example/doc",
    ]) {
      const probe = results.get(host);
      expect(probe?.outcome, host).toBe("unverified");
      expect(probe?.botBlocked, host).toBe(true);
      expect(probe?.outcome, host).not.toBe("broken");
    }

    const normalCf = results.get("https://normal-cf-cdn.example/doc");
    expect(normalCf?.outcome).toBe("ok");
    expect(normalCf?.botBlocked).toBeUndefined();
  });

  it("detects body-based WAF blocks (Access Denied / bot protection) on GET fallback", async () => {
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/",
        links: [{ targetUrl: "https://waf-405.example/page" }],
      }),
    ];

    const fetcher = vi.fn<PinnedFetchFn>(async (opts) => {
      if (opts.method === "HEAD") {
        return okResponse(opts.url, { status: 405 });
      }
      return okResponse(opts.url, {
        status: 503,
        body: "<html><body>Access Denied by bot protection</body></html>",
      });
    });

    const results = await probeLinksForSite({ pages }, { fetcher });
    const probe = results.get("https://waf-405.example/page");
    expect(probe?.outcome).toBe("unverified");
    expect(probe?.botBlocked).toBe(true);
  });

  it("classifies redirect loops (TOO_MANY_REDIRECTS and cyclic chains) and >= 2-hop redirect chains", async () => {
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/",
        links: [
          { targetUrl: "https://example.com/loop" },
          { targetUrl: "https://example.com/chain" },
          { targetUrl: "https://example.com/single-hop" },
        ],
      }),
    ];

    const fetcher = vi.fn<PinnedFetchFn>(async (opts) => {
      if (opts.url.endsWith("/loop")) {
        return {
          ok: false,
          code: "TOO_MANY_REDIRECTS",
          reason: "Exceeded maximum redirect limit (8).",
          status: 302,
          redirectChain: [
            {
              fromUrl: "https://example.com/loop",
              toUrl: "https://example.com/loop-b",
              status: 302,
              resolvedIp: "93.184.216.34",
            },
            {
              fromUrl: "https://example.com/loop-b",
              toUrl: "https://example.com/loop",
              status: 302,
              resolvedIp: "93.184.216.34",
            },
          ],
        };
      }
      if (opts.url.endsWith("/chain")) {
        return okResponse("https://example.com/final", {
          status: 200,
          redirectChain: [
            {
              fromUrl: "https://example.com/chain",
              toUrl: "https://example.com/hop-1",
              status: 301,
              resolvedIp: "93.184.216.34",
            },
            {
              fromUrl: "https://example.com/hop-1",
              toUrl: "https://example.com/final",
              status: 302,
              resolvedIp: "93.184.216.34",
            },
          ],
        });
      }
      return okResponse("https://example.com/direct", {
        status: 200,
        redirectChain: [
          {
            fromUrl: "https://example.com/single-hop",
            toUrl: "https://example.com/direct",
            status: 301,
            resolvedIp: "93.184.216.34",
          },
        ],
      });
    });

    const results = await probeLinksForSite({ pages }, { fetcher });

    const loopProbe = results.get("https://example.com/loop");
    expect(loopProbe?.outcome).toBe("redirect");
    expect(loopProbe?.hasRedirectLoop).toBe(true);
    expect(loopProbe?.redirectChain).toHaveLength(2);

    const chainProbe = results.get("https://example.com/chain");
    expect(chainProbe?.outcome).toBe("redirect");
    expect(chainProbe?.hasRedirectLoop).toBeUndefined();
    expect(chainProbe?.redirectChain).toHaveLength(2);

    const singleHopProbe = results.get("https://example.com/single-hop");
    expect(singleHopProbe?.outcome).toBe("ok");
  });

  it("verifies #fragment anchors across crawled ctx.pages and fetched GET HTML (exact and decoded)", async () => {
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/home",
        links: [
          { targetUrl: "https://example.com/crawled#section%20one" },
          { targetUrl: "https://example.com/crawled#named-anchor" },
          { targetUrl: "https://example.com/crawled#missing-on-crawled" },
          { targetUrl: "https://external.example.org/docs#missing-remote" },
        ],
      }),
      makePage({
        pageId: "p2",
        url: "https://example.com/crawled",
        html: '<section id="section one"></section><a name="named-anchor">Named</a>',
      }),
    ];

    const fetcher = vi.fn<PinnedFetchFn>(async (opts) => {
      if (opts.url.startsWith("https://external.example.org/docs")) {
        if (opts.method === "HEAD") {
          return okResponse(opts.url, { status: 200 });
        }
        return okResponse(opts.url, {
          status: 200,
          body: '<html><body><h2 id="overview">Overview</h2></body></html>',
        });
      }
      return okResponse(opts.url, { status: 200 });
    });

    const results = await probeLinksForSite({ pages }, { fetcher });

    const crawledProbe = results.get("https://example.com/crawled");
    expect(crawledProbe?.outcome).toBe("ok");
    expect(crawledProbe?.missingAnchor).toBe("missing-on-crawled");

    const remoteProbe = results.get("https://external.example.org/docs");
    expect(remoteProbe?.methodUsed).toBe("GET");
    expect(remoteProbe?.missingAnchor).toBe("missing-remote");
  });

  it("classifies TIMEOUT, DNS_RESOLUTION_FAILED, TARGET_BLOCKED_SSRF, and NETWORK_ERROR as broken with errorReason", async () => {
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/",
        links: [
          { targetUrl: "https://slow.example/a" },
          { targetUrl: "https://missing.invalid/b" },
          { targetUrl: "http://169.254.169.254/latest/meta-data" },
          { targetUrl: "https://reset.example/d" },
        ],
      }),
    ];

    const fetcher = vi.fn<PinnedFetchFn>(async (opts) => {
      if (opts.url.includes("slow.example")) {
        return {
          ok: false,
          code: "TIMEOUT",
          reason: "Request timed out after 8000ms.",
          redirectChain: [],
        };
      }
      if (opts.url.includes("missing.invalid")) {
        return {
          ok: false,
          code: "DNS_RESOLUTION_FAILED",
          reason: "DNS resolution failed for missing.invalid",
          redirectChain: [],
        };
      }
      if (opts.url.includes("169.254.169.254")) {
        return {
          ok: false,
          code: "TARGET_BLOCKED_SSRF",
          reason: "Target IP 169.254.169.254 is blocked (link_local).",
          redirectChain: [],
        };
      }
      return {
        ok: false,
        code: "NETWORK_ERROR",
        reason: "ECONNRESET",
        redirectChain: [],
      };
    });

    const results = await probeLinksForSite({ pages }, { fetcher });

    for (const [url, expectedToken] of [
      ["https://slow.example/a", "TIMEOUT"],
      ["https://missing.invalid/b", "DNS_RESOLUTION_FAILED"],
      ["http://169.254.169.254/latest/meta-data", "TARGET_BLOCKED_SSRF"],
      ["https://reset.example/d", "NETWORK_ERROR"],
    ] as const) {
      const probe = results.get(url);
      expect(probe?.outcome).toBe("broken");
      expect(probe?.statusCode).toBeNull();
      expect(probe?.errorReason).toContain(expectedToken);
    }
  });
});

describe("LINKS_RULES (LNK-007 .. LNK-011) & runLinksAnalyzer", () => {
  function getRule(ruleId: string) {
    const rule = LINKS_RULES.find((entry) => entry.meta.ruleId === ruleId);
    if (!rule) throw new Error(`Missing rule ${ruleId}`);
    return rule;
  }

  it("LNK-007: passes for 2xx/3xx/bot-blocked and fails for 4xx/5xx with all sourcePages, summary evidence, and highlightToken", async () => {
    const rule = getRule("LNK-007");
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/a",
        links: [{ targetUrl: "https://example.com/dead", anchorText: "Dead Page" }],
      }),
      makePage({
        pageId: "p2",
        url: "https://example.com/b",
        links: [{ targetUrl: "https://example.com/dead", anchorText: "Broken" }],
      }),
    ];

    const passingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/ok",
        {
          targetUrl: "https://example.com/ok",
          methodUsed: "HEAD",
          outcome: "ok",
          statusCode: 200,
          redirectChain: [],
          sourcePages: ["https://example.com/a"],
        },
      ],
      [
        "https://protected.example/403",
        {
          targetUrl: "https://protected.example/403",
          methodUsed: "GET",
          outcome: "unverified",
          statusCode: 403,
          redirectChain: [],
          botBlocked: true,
          sourcePages: ["https://example.com/a"],
        },
      ],
    ]);

    expect(
      await rule.evaluate(makeSiteContext(pages, { linkProbes: passingProbes }))
    ).toEqual([]);

    const failingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/dead",
        {
          targetUrl: "https://example.com/dead",
          methodUsed: "HEAD",
          outcome: "broken",
          statusCode: 404,
          redirectChain: [],
          botBlocked: false,
          sourcePages: ["https://example.com/a", "https://example.com/b"],
        },
      ],
    ]);

    const findings = await rule.evaluate(
      makeSiteContext(pages, { linkProbes: failingProbes })
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: "LNK-007",
      category: "links",
      severity: "high",
      highlightToken: "https://example.com/dead",
      sourcePages: ["https://example.com/a", "https://example.com/b"],
    });
    expect(findings[0]?.evidence).toContain("404");
    expect(findings[0]?.evidence).toContain("2 source pages");
  });

  it("LNK-008: passes on healthy targets and fails on timeout/DNS/SSRF errors with all sourcePages", async () => {
    const rule = getRule("LNK-008");
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/p1",
        links: [{ targetUrl: "https://dead-host.invalid/guide" }],
      }),
      makePage({
        pageId: "p2",
        url: "https://example.com/p2",
        links: [{ targetUrl: "https://dead-host.invalid/guide" }],
      }),
    ];

    const passingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/good",
        {
          targetUrl: "https://example.com/good",
          methodUsed: "HEAD",
          outcome: "ok",
          statusCode: 200,
          redirectChain: [],
          sourcePages: ["https://example.com/p1"],
        },
      ],
    ]);
    expect(
      await rule.evaluate(makeSiteContext(pages, { linkProbes: passingProbes }))
    ).toEqual([]);

    const failingProbes = new Map<string, LinkProbeResult>([
      [
        "https://dead-host.invalid/guide",
        {
          targetUrl: "https://dead-host.invalid/guide",
          methodUsed: "HEAD",
          outcome: "broken",
          statusCode: null,
          redirectChain: [],
          errorReason: "DNS_RESOLUTION_FAILED: ENOTFOUND dead-host.invalid",
          sourcePages: ["https://example.com/p1", "https://example.com/p2"],
        },
      ],
    ]);

    const findings = await rule.evaluate(
      makeSiteContext(pages, { linkProbes: failingProbes })
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: "LNK-008",
      severity: "high",
      sourcePages: ["https://example.com/p1", "https://example.com/p2"],
    });
    expect(findings[0]?.evidence).toContain("DNS_RESOLUTION_FAILED");
  });

  it("LNK-009: passes on single hop and fails on >= 2-hop chains or redirect loops with hop chain & sourcePages", async () => {
    const rule = getRule("LNK-009");
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/nav",
        links: [
          { targetUrl: "https://example.com/legacy" },
          { targetUrl: "https://example.com/cycle" },
        ],
      }),
      makePage({
        pageId: "p2",
        url: "https://example.com/footer",
        links: [{ targetUrl: "https://example.com/legacy" }],
      }),
    ];

    const passingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/one-hop",
        {
          targetUrl: "https://example.com/one-hop",
          methodUsed: "HEAD",
          outcome: "ok",
          statusCode: 200,
          redirectChain: [
            {
              fromUrl: "https://example.com/one-hop",
              toUrl: "https://example.com/dest",
              status: 301,
              resolvedIp: "93.184.216.34",
            },
          ],
          sourcePages: ["https://example.com/nav"],
        },
      ],
    ]);
    expect(
      await rule.evaluate(makeSiteContext(pages, { linkProbes: passingProbes }))
    ).toEqual([]);

    const failingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/legacy",
        {
          targetUrl: "https://example.com/legacy",
          methodUsed: "HEAD",
          outcome: "redirect",
          statusCode: 200,
          redirectChain: [
            {
              fromUrl: "https://example.com/legacy",
              toUrl: "https://example.com/v2",
              status: 301,
              resolvedIp: "93.184.216.34",
            },
            {
              fromUrl: "https://example.com/v2",
              toUrl: "https://example.com/v3",
              status: 302,
              resolvedIp: "93.184.216.34",
            },
          ],
          sourcePages: ["https://example.com/nav", "https://example.com/footer"],
        },
      ],
      [
        "https://example.com/cycle",
        {
          targetUrl: "https://example.com/cycle",
          methodUsed: "HEAD",
          outcome: "redirect",
          statusCode: 302,
          hasRedirectLoop: true,
          redirectChain: [
            {
              fromUrl: "https://example.com/cycle",
              toUrl: "https://example.com/cycle-2",
              status: 302,
              resolvedIp: "93.184.216.34",
            },
            {
              fromUrl: "https://example.com/cycle-2",
              toUrl: "https://example.com/cycle",
              status: 302,
              resolvedIp: "93.184.216.34",
            },
          ],
          sourcePages: ["https://example.com/nav"],
        },
      ],
    ]);

    const findings = await rule.evaluate(
      makeSiteContext(pages, { linkProbes: failingProbes })
    );
    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      ruleId: "LNK-009",
      severity: "medium",
      sourcePages: ["https://example.com/nav", "https://example.com/footer"],
    });
    expect(findings[0]?.evidence).toContain("https://example.com/legacy");
    expect(findings[0]?.evidence).toContain("https://example.com/v3");
    expect(findings[1]?.evidence).toContain("loop");
  });

  it("LNK-010: passes when anchors exist and fails on missing #anchor in linkProbes or same-page HTML", async () => {
    const rule = getRule("LNK-010");

    const passingPage = makePage({
      pageId: "p-pass",
      url: "https://example.com/faq",
      html: '<a href="#q1">Q1</a><section id="q1">Answer</section>',
    });
    const passingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/faq",
        {
          targetUrl: "https://example.com/faq",
          methodUsed: "GET",
          outcome: "ok",
          statusCode: 200,
          redirectChain: [],
          sourcePages: ["https://example.com/faq"],
        },
      ],
    ]);
    expect(
      await rule.evaluate(makeSiteContext([passingPage], { linkProbes: passingProbes }))
    ).toEqual([]);

    const failingPages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/page-1",
        html: '<a href="#local-missing">Jump</a><div id="present"></div>',
        links: [{ targetUrl: "https://example.com/docs#missing-section" }],
      }),
      makePage({
        pageId: "p2",
        url: "https://example.com/page-2",
        links: [{ targetUrl: "https://example.com/docs#missing-section" }],
      }),
    ];

    const failingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/docs",
        {
          targetUrl: "https://example.com/docs",
          methodUsed: "GET",
          outcome: "ok",
          statusCode: 200,
          redirectChain: [],
          missingAnchor: "missing-section",
          sourcePages: ["https://example.com/page-1", "https://example.com/page-2"],
        },
      ],
    ]);

    const findings = await rule.evaluate(
      makeSiteContext(failingPages, { linkProbes: failingProbes })
    );
    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      ruleId: "LNK-010",
      severity: "medium",
      sourcePages: ["https://example.com/page-1", "https://example.com/page-2"],
    });
    expect(findings[0]?.evidence).toContain("#missing-section");
    expect(findings[1]).toMatchObject({
      ruleId: "LNK-010",
      severity: "medium",
      sourcePages: ["https://example.com/page-1"],
    });
    expect(findings[1]?.evidence).toContain("#local-missing");
  });

  it("LNK-011: passes on open links and reports bot-blocked URLs as low-severity unverified advice", async () => {
    const rule = getRule("LNK-011");
    const pages = [
      makePage({
        pageId: "p1",
        url: "https://example.com/blog",
        links: [{ targetUrl: "https://waf-site.example/article" }],
      }),
      makePage({
        pageId: "p2",
        url: "https://example.com/press",
        links: [{ targetUrl: "https://waf-site.example/article" }],
      }),
    ];

    const passingProbes = new Map<string, LinkProbeResult>([
      [
        "https://example.com/open",
        {
          targetUrl: "https://example.com/open",
          methodUsed: "HEAD",
          outcome: "ok",
          statusCode: 200,
          redirectChain: [],
          sourcePages: ["https://example.com/blog"],
        },
      ],
    ]);
    expect(
      await rule.evaluate(makeSiteContext(pages, { linkProbes: passingProbes }))
    ).toEqual([]);

    const failingProbes = new Map<string, LinkProbeResult>([
      [
        "https://waf-site.example/article",
        {
          targetUrl: "https://waf-site.example/article",
          methodUsed: "GET",
          outcome: "unverified",
          statusCode: 403,
          redirectChain: [],
          botBlocked: true,
          sourcePages: ["https://example.com/blog", "https://example.com/press"],
        },
      ],
    ]);

    const findings = await rule.evaluate(
      makeSiteContext(pages, { linkProbes: failingProbes })
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: "LNK-011",
      severity: "low",
      sourcePages: ["https://example.com/blog", "https://example.com/press"],
    });
    expect(findings[0]?.evidence.toLowerCase()).toContain("unverified");
    expect(findings[0]?.manualReviewRequired?.length).toBeGreaterThan(0);
  });

  describe("end-to-end runLinksAnalyzer with local HTTP fixture server", () => {
    let server: http.Server;
    let baseUrl = "";
    let port = 0;

    beforeAll(async () => {
      server = http.createServer((req, res) => {
        const reqPath = req.url ?? "/";
        if (reqPath === "/head-rejected") {
          if (req.method === "HEAD") {
            res.writeHead(405, { "content-type": "text/plain" });
            res.end();
            return;
          }
          res.writeHead(200, { "content-type": "text/html" });
          res.end("<html><body><h2 id='present'>OK</h2></body></html>");
          return;
        }
        if (reqPath === "/missing-404") {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("Not Found");
          return;
        }
        if (reqPath === "/bot-403") {
          res.writeHead(403, {
            "content-type": "text/html",
            "cf-mitigated": "challenge",
          });
          res.end(
            "<html><body>Attention Required! Verify you are human.</body></html>"
          );
          return;
        }
        if (reqPath === "/hop-1") {
          res.writeHead(301, { location: `${baseUrl}/hop-2` });
          res.end();
          return;
        }
        if (reqPath === "/hop-2") {
          res.writeHead(302, { location: `${baseUrl}/final` });
          res.end();
          return;
        }
        if (reqPath === "/final") {
          res.writeHead(200, { "content-type": "text/html" });
          res.end("<html><body>Final</body></html>");
          return;
        }
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<html><body>Home</body></html>");
      });

      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const addr = server.address() as AddressInfo;
      port = addr.port;
      baseUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    it("probes live HTTP endpoints through pinnedFetch and produces accurate findings", async () => {
      const ctx = makeSiteContext(
        [
          makePage({
            pageId: "home",
            url: `${baseUrl}/`,
            links: [
              { targetUrl: `${baseUrl}/head-rejected#absent` },
              { targetUrl: `${baseUrl}/missing-404` },
              { targetUrl: `${baseUrl}/bot-403` },
              { targetUrl: `${baseUrl}/hop-1` },
            ],
          }),
        ],
        {
          origin: baseUrl,
          guardOptions: {
            allowLoopbackForTestOnly: true,
            allowedTestPorts: [port],
          },
        }
      );

      const findings = await runLinksAnalyzer(ctx);
      const ruleIds = findings.map((f) => f.ruleId).sort();
      expect(ruleIds).toEqual(["LNK-007", "LNK-009", "LNK-010", "LNK-011"]);

      const botFinding = findings.find((f) => f.ruleId === "LNK-011");
      expect(botFinding?.severity).toBe("low");
      expect(botFinding?.evidence.toLowerCase()).toContain("unverified");

      const missingAnchorFinding = findings.find((f) => f.ruleId === "LNK-010");
      expect(missingAnchorFinding?.evidence).toContain("#absent");
    });
  });
});
