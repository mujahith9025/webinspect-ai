import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPinnedFetch } = vi.hoisted(() => ({
  mockPinnedFetch: vi.fn(),
}));

vi.mock("@/features/crawler/guard", () => ({
  pinnedFetch: mockPinnedFetch,
  normalizeAndValidateUrlSyntax: vi.fn(),
  guardTargetUrl: vi.fn(),
}));

import {
  TRACKING_QUERY_PARAMS,
  canonicalizeUrl,
  createInitialCheckpoint,
  createPerHostLimiter,
  enqueueDiscoveredUrls,
} from "@/features/crawler/discovery";
import { fetchAndParseRobots } from "@/features/crawler/robots";
import { discoverSitemapUrls } from "@/features/crawler/sitemap";
import {
  CRAWLER_USER_AGENT,
  DEFAULT_CRAWLER_LIMITS,
  type PinnedFetchOptions,
  type PinnedFetchResult,
  type RobotsEvaluation,
} from "@/features/crawler/types";

const ORIGIN = "https://example.com";
const SEED_URL = "https://example.com/";

function makeFetchOk(
  url: string,
  status: number,
  body: string,
  headers: Record<string, string> = {}
): PinnedFetchResult {
  return {
    ok: true,
    finalUrl: url,
    status,
    headers,
    body,
    byteLength: Buffer.byteLength(body, "utf8"),
    redirectChain: [],
    resolvedIp: "93.184.216.34",
    truncated: false,
  };
}

function makeAllowAllRobots(origin: string): RobotsEvaluation {
  return {
    fetched: true,
    statusCode: 200,
    allowSeed: true,
    crawlDelayMs: null,
    sitemaps: [],
    isAllowed: (url: string) => {
      try {
        return new URL(url).origin === origin;
      } catch {
        return false;
      }
    },
  };
}

describe("Politeness & Discovery Module", () => {
  beforeEach(() => {
    mockPinnedFetch.mockReset();
  });

  describe("canonicalizeUrl & tracking param stripping", () => {
    it("exports all expected tracking query params", () => {
      for (const param of [
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "utm_id",
        "fbclid",
        "gclid",
        "dclid",
        "msclkid",
        "mc_cid",
        "mc_eid",
        "_ga",
        "_gl",
        "ref_src",
        "igshid",
        "yclid",
      ]) {
        expect(TRACKING_QUERY_PARAMS.has(param)).toBe(true);
      }
    });

    it("strips utm_*, fbclid, gclid, fragments, trailing slashes, and sorts remaining params", () => {
      const result = canonicalizeUrl(
        "/pricing/?z=2&utm_source=newsletter&fbclid=abc123&a=1&gclid=xyz&utm_custom=foo#plans",
        SEED_URL,
        ORIGIN
      );

      expect(result).toEqual({
        accepted: true,
        canonicalUrl: "https://example.com/pricing?a=1&z=2",
        path: "/pricing?a=1&z=2",
        strippedTrackingParams: ["utm_source", "fbclid", "gclid", "utm_custom"],
      });

      const rootResult = canonicalizeUrl("https://example.com/#top", SEED_URL, ORIGIN);
      expect(rootResult).toEqual({
        accepted: true,
        canonicalUrl: "https://example.com/",
        path: "/",
        strippedTrackingParams: [],
      });
    });

    it("deduplicates canonicalized equivalents across queue and visited", () => {
      const checkpoint = createInitialCheckpoint(SEED_URL, ORIGIN);
      checkpoint.visited.push("https://example.com/about");

      const robots = makeAllowAllRobots(ORIGIN);
      const updated = enqueueDiscoveredUrls(
        checkpoint,
        [
          {
            url: "/about/?utm_medium=social#team",
            source: "link",
            discoveredFrom: SEED_URL,
            depth: 1,
          },
          {
            url: "/features/?b=2&a=1&fbclid=111",
            source: "link",
            discoveredFrom: SEED_URL,
            depth: 1,
          },
          {
            url: "https://example.com/features?a=1&b=2&gclid=222",
            source: "link",
            discoveredFrom: SEED_URL,
            depth: 1,
          },
        ],
        robots,
        DEFAULT_CRAWLER_LIMITS
      );

      // Seed "/" + single deduplicated "/features?a=1&b=2"
      expect(updated.queue.map((e) => e.canonicalUrl)).toEqual([
        "https://example.com/",
        "https://example.com/features?a=1&b=2",
      ]);
      expect(updated.totalDiscovered).toBe(2);
    });

    it("rejects non-HTML assets, cross-origin URLs, and invalid/non-HTTP URLs", () => {
      expect(
        canonicalizeUrl("https://other.example/docs", SEED_URL, ORIGIN)
      ).toMatchObject({
        accepted: false,
        reason: "cross_origin",
      });

      for (const assetPath of [
        "/brochure.pdf",
        "/archive.zip",
        "/hero.png",
        "/styles.css",
        "/app.js",
        "/feed.xml",
        "/font.woff2",
      ]) {
        expect(canonicalizeUrl(assetPath, SEED_URL, ORIGIN)).toMatchObject({
          accepted: false,
          reason: "non_http_asset",
        });
      }

      expect(
        canonicalizeUrl("mailto:hello@example.com", SEED_URL, ORIGIN)
      ).toMatchObject({
        accepted: false,
        reason: "invalid_url",
      });
      expect(
        canonicalizeUrl("https://user:pass@example.com/admin", SEED_URL, ORIGIN)
      ).toMatchObject({
        accepted: false,
        reason: "invalid_url",
      });
    });
  });

  describe("Calendar loops, repeating paths, and faceted filter traps", () => {
    it("rejects calendar loops and repeating path loops as loop_calendar", () => {
      const calendarCases = [
        "/events/2031/12/01",
        "/calendar/2027/05/12",
        "/schedule?year=2028&month=04",
        "/events?month=2027-08",
        "/events?date=2029-03-14",
        "/calendar?month=04&day=19",
        "/docs/a/b/a/b",
        "/docs/item/x/item/y/item",
      ];

      for (const path of calendarCases) {
        const res = canonicalizeUrl(path, SEED_URL, ORIGIN);
        expect(res, `Expected loop_calendar for ${path}`).toMatchObject({
          accepted: false,
          reason: "loop_calendar",
        });
      }

      // Legitimate blog post with year/month/slug should remain accepted
      expect(
        canonicalizeUrl("/blog/2026/05/announcing-webinspect-ai", SEED_URL, ORIGIN)
      ).toMatchObject({
        accepted: true,
        canonicalUrl: "https://example.com/blog/2026/05/announcing-webinspect-ai",
      });
    });

    it("rejects faceted filter traps and deep pagination as loop_filter_trap", () => {
      const filterCases = [
        "/shop?color=red&size=m&brand=x&sort=asc",
        "/shop?sort=asc&filter=in-stock",
        "/catalog?page=25",
        "/catalog?offset=150",
        "/catalog?tag=sale&tag=featured",
        "/catalog?a=same&b=same",
      ];

      for (const path of filterCases) {
        const res = canonicalizeUrl(path, SEED_URL, ORIGIN);
        expect(res, `Expected loop_filter_trap for ${path}`).toMatchObject({
          accepted: false,
          reason: "loop_filter_trap",
        });
      }

      // Reasonable page <= 10 and <= 3 non-conflicting query params should pass
      expect(
        canonicalizeUrl("/catalog?category=shoes&page=3", SEED_URL, ORIGIN)
      ).toMatchObject({
        accepted: true,
        canonicalUrl: "https://example.com/catalog?category=shoes&page=3",
      });
    });
  });

  describe("Frontier limits, depth, cross-origin, and per-host limiter", () => {
    it("rejects depth > 5 and cross-origin URLs and updates skippedCounts accurately", () => {
      const checkpoint = createInitialCheckpoint(SEED_URL, ORIGIN);
      const robots = makeAllowAllRobots(ORIGIN);

      const updated = enqueueDiscoveredUrls(
        checkpoint,
        [
          { url: "/ok-depth-5", source: "link", discoveredFrom: SEED_URL, depth: 5 },
          { url: "/too-deep-6", source: "link", discoveredFrom: SEED_URL, depth: 6 },
          {
            url: "https://external.example/page",
            source: "link",
            discoveredFrom: SEED_URL,
            depth: 1,
          },
          {
            url: "/events/2031/12/01",
            source: "link",
            discoveredFrom: SEED_URL,
            depth: 1,
          },
          { url: "/shop?page=25", source: "link", discoveredFrom: SEED_URL, depth: 1 },
        ],
        robots,
        DEFAULT_CRAWLER_LIMITS
      );

      expect(updated.queue.map((e) => e.canonicalUrl)).toEqual([
        "https://example.com/",
        "https://example.com/ok-depth-5",
      ]);
      expect(updated.skippedCounts.depth_exceeded).toBe(1);
      expect(updated.skippedCounts.cross_origin).toBe(1);
      expect(updated.skippedCounts.loop_calendar).toBe(1);
      expect(updated.skippedCounts.loop_filter_trap).toBe(1);
    });

    it("caps frontier size at maxPages * 2 (100 for maxPages=50)", () => {
      const checkpoint = createInitialCheckpoint(SEED_URL, ORIGIN);
      const robots = makeAllowAllRobots(ORIGIN);

      const candidates = Array.from({ length: 150 }, (_, idx) => ({
        url: `/page-${idx + 1}`,
        source: "link" as const,
        discoveredFrom: SEED_URL,
        depth: 1,
      }));

      const updated = enqueueDiscoveredUrls(checkpoint, candidates, robots, {
        ...DEFAULT_CRAWLER_LIMITS,
        maxPages: 50,
      });

      expect(updated.queue.length).toBe(100);
      expect(updated.totalDiscovered).toBe(100);
    });

    it("serializes requests via createPerHostLimiter with minimum delay", async () => {
      const limiter = createPerHostLimiter(40);
      const timestamps: number[] = [];

      await Promise.all([
        limiter().then(() => timestamps.push(Date.now())),
        limiter().then(() => timestamps.push(Date.now())),
        limiter().then(() => timestamps.push(Date.now())),
      ]);

      expect(timestamps).toHaveLength(3);
      expect(timestamps[1] - timestamps[0]).toBeGreaterThanOrEqual(30);
      expect(timestamps[2] - timestamps[1]).toBeGreaterThanOrEqual(30);
    });
  });

  describe("robots.txt evaluation", () => {
    it("parses allow/disallow rules for WebInspectAI-Bot and *, clamps crawl-delay, and extracts sitemaps", async () => {
      const robotsTxt = [
        "User-agent: *",
        "Disallow: /private",
        "Crawl-delay: 10",
        "",
        "User-agent: WebInspectAI-Bot",
        "Disallow: /admin",
        "Allow: /admin/public",
        "Crawl-delay: 1.5",
        "",
        "Sitemap: https://example.com/sitemap.xml",
        "Sitemap: https://example.com/blog-sitemap.xml",
      ].join("\n");

      mockPinnedFetch.mockResolvedValueOnce(
        makeFetchOk("https://example.com/robots.txt", 200, robotsTxt)
      );

      const evaluation = await fetchAndParseRobots(SEED_URL);

      expect(mockPinnedFetch).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "https://example.com/robots.txt",
          timeoutMs: 8000,
          maxBytes: 512 * 1024,
          headers: expect.objectContaining({
            "user-agent": CRAWLER_USER_AGENT,
          }),
        })
      );

      expect(evaluation.fetched).toBe(true);
      expect(evaluation.statusCode).toBe(200);
      expect(evaluation.allowSeed).toBe(true);
      expect(evaluation.crawlDelayMs).toBe(1500);
      expect(evaluation.sitemaps).toEqual([
        "https://example.com/sitemap.xml",
        "https://example.com/blog-sitemap.xml",
      ]);
      expect(evaluation.isAllowed("https://example.com/admin/users")).toBe(false);
      expect(evaluation.isAllowed("https://example.com/admin/public")).toBe(true);
      expect(evaluation.isAllowed("https://other.example/")).toBe(false);

      // Verify enqueueDiscoveredUrls enforces robots_disallowed
      const checkpoint = createInitialCheckpoint(SEED_URL, ORIGIN);
      const updated = enqueueDiscoveredUrls(
        checkpoint,
        [
          { url: "/admin/users", source: "link", discoveredFrom: SEED_URL, depth: 1 },
          { url: "/admin/public", source: "link", discoveredFrom: SEED_URL, depth: 1 },
        ],
        evaluation,
        DEFAULT_CRAWLER_LIMITS
      );

      expect(updated.robotsBlocked).toEqual(["https://example.com/admin/users"]);
      expect(updated.skippedCounts.robots_disallowed).toBe(1);
      expect(updated.queue.map((e) => e.canonicalUrl)).toEqual([
        "https://example.com/",
        "https://example.com/admin/public",
      ]);
    });

    it("clamps crawl-delay between 200ms and 5000ms", async () => {
      mockPinnedFetch.mockResolvedValueOnce(
        makeFetchOk(
          "https://example.com/robots.txt",
          200,
          "User-agent: *\nCrawl-delay: 0.05\nAllow: /"
        )
      );
      const lowDelay = await fetchAndParseRobots(SEED_URL);
      expect(lowDelay.crawlDelayMs).toBe(200);

      mockPinnedFetch.mockResolvedValueOnce(
        makeFetchOk(
          "https://example.com/robots.txt",
          200,
          "User-agent: *\nCrawl-delay: 30\nAllow: /"
        )
      );
      const highDelay = await fetchAndParseRobots(SEED_URL);
      expect(highDelay.crawlDelayMs).toBe(5000);
    });

    it("handles 401/403 conservatively and treats 404 as allow-all per RFC 9309", async () => {
      mockPinnedFetch.mockResolvedValueOnce(
        makeFetchOk("https://example.com/robots.txt", 403, "Forbidden")
      );
      const forbidden = await fetchAndParseRobots(SEED_URL);
      expect(forbidden.fetched).toBe(true);
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.allowSeed).toBe(false);
      expect(forbidden.blockReason).toBe("HTTP 403 on robots.txt");
      expect(forbidden.isAllowed("https://example.com/pricing")).toBe(false);

      mockPinnedFetch.mockResolvedValueOnce(
        makeFetchOk("https://example.com/robots.txt", 404, "Not Found")
      );
      const notFound = await fetchAndParseRobots(SEED_URL);
      expect(notFound.fetched).toBe(true);
      expect(notFound.statusCode).toBe(404);
      expect(notFound.allowSeed).toBe(true);
      expect(notFound.isAllowed("https://example.com/pricing")).toBe(true);
    });
  });

  describe("sitemap.xml and sitemapindex parsing", () => {
    it("falls back to /sitemap.xml, follows up to 3 sitemapindex children, deduplicates loops, and enforces same-origin + maxUrls", async () => {
      const sitemapIndexXml = `<?xml version="1.0" encoding="UTF-8"?>
        <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap><loc>https://example.com/sitemap-1.xml</loc></sitemap>
          <sitemap><loc>https://example.com/sitemap-2.xml</loc></sitemap>
          <sitemap><loc>https://other.example/sitemap-external.xml</loc></sitemap>
          <sitemap><loc>https://example.com/sitemap-3.xml</loc></sitemap>
          <sitemap><loc>https://example.com/sitemap-4.xml</loc></sitemap>
        </sitemapindex>`;

      const child1Xml = `<?xml version="1.0" encoding="UTF-8"?>
        <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap><loc>https://example.com/sitemap.xml</loc></sitemap>
        </sitemapindex>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://example.com/about</loc></url>
          <url><loc>https://other.example/evil</loc></url>
        </urlset>`;

      const child2Xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://example.com/pricing</loc></url>
          <url><loc>https://example.com/about</loc></url>
        </urlset>`;

      const child3Xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://example.com/docs</loc></url>
          <url><loc>https://example.com/contact</loc></url>
        </urlset>`;

      mockPinnedFetch.mockImplementation(async (opts: PinnedFetchOptions) => {
        if (opts.url === "https://example.com/sitemap.xml") {
          return makeFetchOk(opts.url, 200, sitemapIndexXml);
        }
        if (opts.url === "https://example.com/sitemap-1.xml") {
          return makeFetchOk(opts.url, 200, child1Xml);
        }
        if (opts.url === "https://example.com/sitemap-2.xml") {
          return makeFetchOk(opts.url, 200, child2Xml);
        }
        if (opts.url === "https://example.com/sitemap-3.xml") {
          return makeFetchOk(opts.url, 200, child3Xml);
        }
        throw new Error(`Unexpected sitemap fetch: ${opts.url}`);
      });

      const urls = await discoverSitemapUrls([], ORIGIN, 100);

      // Should have fetched root + 3 children (ignoring cross-origin and 4th child, and not looping back to sitemap.xml)
      expect(mockPinnedFetch).toHaveBeenCalledTimes(4);
      expect(urls).toEqual([
        "https://example.com/about",
        "https://example.com/pricing",
        "https://example.com/docs",
        "https://example.com/contact",
      ]);

      // Respect maxUrls cap
      mockPinnedFetch.mockClear();
      const capped = await discoverSitemapUrls(
        ["https://example.com/sitemap.xml"],
        ORIGIN,
        2
      );
      expect(capped).toHaveLength(2);
      expect(capped).toEqual([
        "https://example.com/about",
        "https://example.com/pricing",
      ]);
    });
  });
});
