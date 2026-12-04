import * as cheerio from "cheerio";
import { pinnedFetch } from "@/features/crawler/guard";
import { CRAWLER_USER_AGENT, type GuardOptions } from "@/features/crawler/types";

const DEFAULT_MAX_SITEMAP_URLS = 100;
const MAX_CHILD_SITEMAPS = 3;
const MAX_TOTAL_SITEMAPS_FETCHED = 10;
const SITEMAP_TIMEOUT_MS = 8_000;
const SITEMAP_MAX_BYTES = 1024 * 1024;

function resolveSameOriginHttpUrl(rawUrl: string, origin: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed, origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.origin !== origin) {
      return null;
    }
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

interface SitemapQueueItem {
  url: string;
  isChild: boolean;
}

export async function discoverSitemapUrls(
  sitemapUrls: string[],
  origin: string,
  maxUrls: number = DEFAULT_MAX_SITEMAP_URLS,
  guardOptions?: GuardOptions
): Promise<string[]> {
  let normalizedOrigin: string;
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
      return [];
    }
    normalizedOrigin = parsedOrigin.origin;
  } catch {
    return [];
  }

  if (!Number.isFinite(maxUrls) || maxUrls <= 0) {
    return [];
  }

  const initialInputs =
    sitemapUrls.length > 0 ? sitemapUrls : [`${normalizedOrigin}/sitemap.xml`];

  const queue: SitemapQueueItem[] = [];
  const queuedSitemaps = new Set<string>();

  for (const candidate of initialInputs) {
    const resolved = resolveSameOriginHttpUrl(candidate, normalizedOrigin);
    if (resolved && !queuedSitemaps.has(resolved)) {
      queuedSitemaps.add(resolved);
      queue.push({ url: resolved, isChild: false });
    }
  }

  const visitedSitemaps = new Set<string>();
  const discoveredUrls: string[] = [];
  const seenPageUrls = new Set<string>();

  let childSitemapsFollowed = 0;
  let totalSitemapsFetched = 0;

  while (
    queue.length > 0 &&
    discoveredUrls.length < maxUrls &&
    totalSitemapsFetched < MAX_TOTAL_SITEMAPS_FETCHED
  ) {
    const next = queue.shift();
    if (!next) break;

    if (visitedSitemaps.has(next.url)) {
      continue;
    }

    if (next.isChild && childSitemapsFollowed >= MAX_CHILD_SITEMAPS) {
      continue;
    }

    visitedSitemaps.add(next.url);
    totalSitemapsFetched += 1;
    if (next.isChild) {
      childSitemapsFollowed += 1;
    }

    const response = await pinnedFetch({
      url: next.url,
      method: "GET",
      headers: {
        "user-agent": CRAWLER_USER_AGENT,
        accept: "application/xml,text/xml,*/*;q=0.8",
      },
      timeoutMs: SITEMAP_TIMEOUT_MS,
      maxBytes: SITEMAP_MAX_BYTES,
      guardOptions,
    });

    if (
      !response.ok ||
      response.status < 200 ||
      response.status >= 300 ||
      !response.body.trim()
    ) {
      continue;
    }

    const $ = cheerio.load(response.body, { xml: true });

    // Extract nested sitemaps from <sitemapindex><sitemap><loc>
    if (childSitemapsFollowed < MAX_CHILD_SITEMAPS) {
      const childLocs = $("sitemap > loc");
      childLocs.each((_, el) => {
        if (
          queue.filter((q) => q.isChild).length + childSitemapsFollowed >=
          MAX_CHILD_SITEMAPS
        ) {
          return false;
        }
        const childUrl = resolveSameOriginHttpUrl($(el).text(), normalizedOrigin);
        if (
          childUrl &&
          !visitedSitemaps.has(childUrl) &&
          !queuedSitemaps.has(childUrl)
        ) {
          queuedSitemaps.add(childUrl);
          queue.push({ url: childUrl, isChild: true });
        }
      });
    }

    // Extract page URLs from <urlset><url><loc>
    $("url > loc").each((_, el) => {
      if (discoveredUrls.length >= maxUrls) {
        return false;
      }
      const pageUrl = resolveSameOriginHttpUrl($(el).text(), normalizedOrigin);
      if (pageUrl && !seenPageUrls.has(pageUrl)) {
        seenPageUrls.add(pageUrl);
        discoveredUrls.push(pageUrl);
      }
    });
  }

  return discoveredUrls;
}
