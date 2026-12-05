import robotsParser from "robots-parser";
import { pinnedFetch } from "@/features/crawler/guard";
import {
  CRAWLER_USER_AGENT,
  type GuardOptions,
  type RobotsEvaluation,
} from "@/features/crawler/types";

const ROBOTS_TIMEOUT_MS = 8_000;
const ROBOTS_MAX_BYTES = 512 * 1024;
const MIN_CRAWL_DELAY_MS = 200;
const MAX_CRAWL_DELAY_MS = 5_000;

function isSameOriginHttpUrl(candidate: string, origin: string): boolean {
  try {
    const parsed = new URL(candidate);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.origin === origin
    );
  } catch {
    return false;
  }
}

function clampCrawlDelayMs(delaySeconds: number | undefined): number | null {
  if (
    typeof delaySeconds !== "number" ||
    !Number.isFinite(delaySeconds) ||
    delaySeconds < 0
  ) {
    return null;
  }
  const ms = Math.round(delaySeconds * 1000);
  return Math.min(MAX_CRAWL_DELAY_MS, Math.max(MIN_CRAWL_DELAY_MS, ms));
}

function normalizeSitemaps(rawSitemaps: string[], origin: string): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const entry of rawSitemaps) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed, origin);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      parsed.hash = "";
      const urlStr = parsed.toString();
      if (!seen.has(urlStr)) {
        seen.add(urlStr);
        normalized.push(urlStr);
      }
    } catch {
      // Ignore malformed Sitemap directive lines
    }
  }

  return normalized;
}

function createBlockedEvaluation(
  fetched: boolean,
  statusCode: number | null,
  blockReason: string
): RobotsEvaluation {
  return {
    fetched,
    statusCode,
    allowSeed: false,
    crawlDelayMs: null,
    sitemaps: [],
    isAllowed: () => false,
    blockReason,
  };
}

export async function fetchAndParseRobots(
  seedUrl: string,
  guardOptions?: GuardOptions
): Promise<RobotsEvaluation> {
  let origin: string;
  try {
    const parsedSeed = new URL(seedUrl);
    if (parsedSeed.protocol !== "http:" && parsedSeed.protocol !== "https:") {
      return createBlockedEvaluation(
        false,
        null,
        `Unsupported seed scheme: ${parsedSeed.protocol}`
      );
    }
    origin = parsedSeed.origin;
  } catch {
    return createBlockedEvaluation(false, null, "Invalid seed URL");
  }

  const robotsUrl = `${origin}/robots.txt`;
  const response = await pinnedFetch({
    url: robotsUrl,
    method: "GET",
    headers: {
      "user-agent": CRAWLER_USER_AGENT,
      accept: "text/plain,*/*;q=0.8",
    },
    timeoutMs: ROBOTS_TIMEOUT_MS,
    maxBytes: ROBOTS_MAX_BYTES,
    guardOptions,
  });

  if (!response.ok) {
    return createBlockedEvaluation(false, response.status ?? null, response.reason);
  }

  const { status } = response;

  // Conservative handling for auth/forbidden and 5xx server errors per RFC 9309
  if (status === 401 || status === 403 || status >= 500) {
    return createBlockedEvaluation(true, status, `HTTP ${status} on robots.txt`);
  }

  // RFC 9309: 4xx (such as 404/410, excluding 401/403 above) means no robots rules -> allow all
  if (status >= 400 && status < 500) {
    const allowSeed = isSameOriginHttpUrl(seedUrl, origin);
    return {
      fetched: true,
      statusCode: status,
      allowSeed,
      crawlDelayMs: null,
      sitemaps: [],
      rawText: null,
      isAllowed: (url: string) => isSameOriginHttpUrl(url, origin),
    };
  }

  // 2xx (or unexpected non-error status): parse rules for WebInspectAI-Bot with fallback to *
  const robot = robotsParser(robotsUrl, response.body);

  const rawDelaySeconds =
    robot.getCrawlDelay(CRAWLER_USER_AGENT) ?? robot.getCrawlDelay("*");
  const crawlDelayMs = clampCrawlDelayMs(rawDelaySeconds);
  const sitemaps = normalizeSitemaps(robot.getSitemaps(), origin);

  const isAllowed = (url: string): boolean => {
    if (!isSameOriginHttpUrl(url, origin)) {
      return false;
    }
    return robot.isAllowed(url, CRAWLER_USER_AGENT) !== false;
  };

  const allowSeed = isAllowed(seedUrl);

  return {
    fetched: true,
    statusCode: status,
    allowSeed,
    crawlDelayMs,
    sitemaps,
    rawText: response.body,
    isAllowed,
    ...(allowSeed
      ? {}
      : {
          blockReason: `Seed URL disallowed by robots.txt for ${CRAWLER_USER_AGENT}`,
        }),
  };
}
