import {
  DEFAULT_CRAWLER_LIMITS,
  type CanonicalRejectionReason,
  type CrawlerLimits,
  type DiscoverySource,
  type FrontierCheckpoint,
  type FrontierEntry,
  type RobotsEvaluation,
  type UrlFilterResult,
} from "@/features/crawler/types";

export const TRACKING_QUERY_PARAMS = new Set<string>([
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
]);

const NON_HTML_EXTENSIONS = new Set<string>([
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".rar",
  ".7z",
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".svg",
  ".avif",
  ".ico",
  ".bmp",
  ".tiff",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".css",
  ".js",
  ".mjs",
  ".mp4",
  ".mp3",
  ".wav",
  ".ogg",
  ".webm",
  ".mov",
  ".avi",
  ".xml",
]);

const SORT_PARAM_KEYS = new Set<string>([
  "sort",
  "sort_by",
  "sortby",
  "order",
  "orderby",
  "order_by",
  "dir",
]);

const FILTER_PARAM_KEYS = new Set<string>([
  "filter",
  "filters",
  "facet",
  "facets",
  "category",
  "brand",
  "color",
  "size",
  "tag",
  "tags",
  "price",
  "min_price",
  "max_price",
]);

const PAGE_PARAM_KEYS = new Set<string>(["page", "p", "pg", "pagenum"]);
const OFFSET_PARAM_KEYS = new Set<string>(["offset", "start", "skip"]);

const CALENDAR_PATH_PREFIX_RE =
  /(?:^|\/)(?:calendar|events?|schedule|agenda|bookings?|appointments?)\/(?:.*\/)?(?:19|20)\d{2}(?:\/(?:0?[1-9]|1[0-2])(?:\/(?:0?[1-9]|[12]\d|3[01]))?)?(?:\/|$)/i;
const DATE_YMD_PATH_RE =
  /\/(?:19|20)\d{2}\/(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/|$)/;
const ISO_DATE_IN_PATH_RE =
  /(?:^|\/)(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:\/|$)/;
const CALENDAR_VALUE_RE =
  /^(?:19|20)\d{2}(?:[-/](?:0?[1-9]|1[0-2])(?:[-/](?:0?[1-9]|[12]\d|3[01]))?)?$/;

function createEmptySkippedCounts(): Record<CanonicalRejectionReason, number> {
  return {
    invalid_url: 0,
    cross_origin: 0,
    non_http_asset: 0,
    loop_calendar: 0,
    loop_filter_trap: 0,
    depth_exceeded: 0,
    robots_disallowed: 0,
  };
}

function getPathExtension(pathname: string): string | null {
  const lastSegment = pathname.split("/").pop() ?? "";
  const dotIndex = lastSegment.lastIndexOf(".");
  if (dotIndex <= 0) return null;
  return lastSegment.slice(dotIndex).toLowerCase();
}

function hasRepeatingPathSegments(pathname: string): boolean {
  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((s) => s.toLowerCase());

  if (segments.length < 3) {
    return false;
  }

  // >2 identical path tokens anywhere in the path
  const tokenCounts = new Map<string, number>();
  for (const segment of segments) {
    const nextCount = (tokenCounts.get(segment) ?? 0) + 1;
    if (nextCount > 2) {
      return true;
    }
    tokenCounts.set(segment, nextCount);
  }

  // Consecutive repeating segment sequences of length >= 2 (e.g. /a/b/a/b)
  const maxPatternLen = Math.floor(segments.length / 2);
  for (let len = 2; len <= maxPatternLen; len += 1) {
    for (let start = 0; start <= segments.length - len * 2; start += 1) {
      let matches = true;
      for (let offset = 0; offset < len; offset += 1) {
        if (segments[start + offset] !== segments[start + len + offset]) {
          matches = false;
          break;
        }
      }
      if (matches) {
        return true;
      }
    }
  }

  return false;
}

function detectCalendarTrap(
  pathname: string,
  params: Array<[string, string]>
): string | null {
  if (
    CALENDAR_PATH_PREFIX_RE.test(pathname) ||
    DATE_YMD_PATH_RE.test(pathname) ||
    ISO_DATE_IN_PATH_RE.test(pathname)
  ) {
    return `Calendar date path pattern detected: ${pathname}`;
  }

  if (hasRepeatingPathSegments(pathname)) {
    return `Repeating path segment loop detected: ${pathname}`;
  }

  const keyValues = new Map<string, string>();
  for (const [rawKey, rawVal] of params) {
    keyValues.set(rawKey.toLowerCase(), rawVal.trim());
  }

  const hasYear = keyValues.has("year");
  const hasMonth = keyValues.has("month");
  const hasDay = keyValues.has("day");
  const hasWeek = keyValues.has("week");

  if ((hasYear && (hasMonth || hasDay || hasWeek)) || (hasMonth && hasDay)) {
    return "Calendar query combination detected";
  }

  for (const dateKey of ["date", "month", "day", "cal", "calendar", "cal_date"]) {
    const val = keyValues.get(dateKey);
    if (val && CALENDAR_VALUE_RE.test(val)) {
      return `Calendar query parameter detected: ${dateKey}=${val}`;
    }
    if (dateKey === "date" && val && /^(?:19|20)\d{2}-/.test(val)) {
      return `Calendar date query parameter detected: ${dateKey}=${val}`;
    }
  }

  return null;
}

function detectFilterTrap(params: Array<[string, string]>): string | null {
  if (params.length > 3) {
    return `Excessive query parameters (${params.length} > 3)`;
  }

  const seenKeys = new Set<string>();
  const seenValues = new Set<string>();
  let hasSort = false;
  let filterKeyCount = 0;

  for (const [rawKey, rawVal] of params) {
    const key = rawKey.toLowerCase();
    const val = rawVal.trim();

    if (seenKeys.has(key)) {
      return `Duplicate query parameter key: ${key}`;
    }
    seenKeys.add(key);

    if (val.length > 0) {
      const normalizedVal = val.toLowerCase();
      if (seenValues.has(normalizedVal)) {
        return `Duplicate query parameter value: ${val}`;
      }
      seenValues.add(normalizedVal);
    }

    if (SORT_PARAM_KEYS.has(key)) {
      hasSort = true;
    }
    if (FILTER_PARAM_KEYS.has(key)) {
      filterKeyCount += 1;
    }

    if (PAGE_PARAM_KEYS.has(key)) {
      const pageNum = Number(val);
      if (Number.isFinite(pageNum) && pageNum > 10) {
        return `Pagination depth exceeds limit (${key}=${pageNum} > 10)`;
      }
    }

    if (OFFSET_PARAM_KEYS.has(key)) {
      const offsetNum = Number(val);
      if (Number.isFinite(offsetNum) && offsetNum > 100) {
        return `Pagination offset exceeds limit (${key}=${offsetNum} > 100)`;
      }
    }
  }

  if (hasSort && filterKeyCount > 0) {
    return "Multi-facet sort and filter combination detected";
  }

  if (filterKeyCount >= 2) {
    return "Multi-facet filter combination detected";
  }

  return null;
}

export function canonicalizeUrl(
  rawUrl: string,
  baseUrl: string,
  origin: string
): UrlFilterResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      accepted: false,
      reason: "invalid_url",
      detail: "URL is empty",
    };
  }

  let normalizedOrigin: string;
  try {
    const originParsed = new URL(origin);
    if (originParsed.protocol !== "http:" && originParsed.protocol !== "https:") {
      return {
        accepted: false,
        reason: "invalid_url",
        detail: `Unsupported origin protocol: ${originParsed.protocol}`,
      };
    }
    normalizedOrigin = originParsed.origin;
  } catch {
    return {
      accepted: false,
      reason: "invalid_url",
      detail: "Invalid origin URL",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, baseUrl);
  } catch {
    return {
      accepted: false,
      reason: "invalid_url",
      detail: `Failed to parse URL: ${trimmed}`,
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      accepted: false,
      reason: "invalid_url",
      detail: `Unsupported URL scheme: ${parsed.protocol}`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      accepted: false,
      reason: "invalid_url",
      detail: "URLs with embedded credentials are not allowed",
    };
  }

  if (parsed.origin !== normalizedOrigin) {
    return {
      accepted: false,
      reason: "cross_origin",
      detail: `Cross-origin URL ${parsed.origin} does not match ${normalizedOrigin}`,
    };
  }

  // Strip fragment and normalize trailing slash (keep "/" for root)
  parsed.hash = "";
  if (parsed.pathname.length > 1) {
    const strippedSlash = parsed.pathname.replace(/\/+$/, "");
    parsed.pathname = strippedSlash || "/";
  } else if (!parsed.pathname) {
    parsed.pathname = "/";
  }

  const ext = getPathExtension(parsed.pathname);
  if (ext && NON_HTML_EXTENSIONS.has(ext)) {
    return {
      accepted: false,
      reason: "non_http_asset",
      detail: `Non-HTML asset extension rejected: ${ext}`,
    };
  }

  // Strip tracking query params and deterministically sort remaining params
  const strippedTrackingParams: string[] = [];
  const keptParams: Array<[string, string]> = [];

  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (TRACKING_QUERY_PARAMS.has(lowerKey) || lowerKey.startsWith("utm_")) {
      strippedTrackingParams.push(key);
    } else {
      keptParams.push([key, value]);
    }
  }

  const calendarTrap = detectCalendarTrap(parsed.pathname, keptParams);
  if (calendarTrap) {
    return {
      accepted: false,
      reason: "loop_calendar",
      detail: calendarTrap,
    };
  }

  const filterTrap = detectFilterTrap(keptParams);
  if (filterTrap) {
    return {
      accepted: false,
      reason: "loop_filter_trap",
      detail: filterTrap,
    };
  }

  keptParams.sort((a, b) => {
    if (a[0] < b[0]) return -1;
    if (a[0] > b[0]) return 1;
    if (a[1] < b[1]) return -1;
    if (a[1] > b[1]) return 1;
    return 0;
  });

  const sortedSearchParams = new URLSearchParams();
  for (const [key, value] of keptParams) {
    sortedSearchParams.append(key, value);
  }

  const queryString = sortedSearchParams.toString();
  const path = `${parsed.pathname}${queryString ? `?${queryString}` : ""}`;
  const canonicalUrl = `${normalizedOrigin}${path}`;

  return {
    accepted: true,
    canonicalUrl,
    path,
    strippedTrackingParams,
  };
}

export function createInitialCheckpoint(
  seedUrl: string,
  origin: string
): FrontierCheckpoint {
  let normalizedOrigin = origin;
  try {
    normalizedOrigin = new URL(origin).origin;
  } catch {
    // Keep provided origin string so canonicalizeUrl records invalid_url cleanly
  }

  const skippedCounts = createEmptySkippedCounts();
  const queue: FrontierEntry[] = [];
  const seedResult = canonicalizeUrl(seedUrl, normalizedOrigin, normalizedOrigin);

  if (seedResult.accepted) {
    queue.push({
      url: seedResult.canonicalUrl,
      canonicalUrl: seedResult.canonicalUrl,
      depth: 0,
      discoveredFrom: null,
      source: "seed",
    });
  } else {
    skippedCounts[seedResult.reason] += 1;
  }

  return {
    seedUrl,
    origin: normalizedOrigin,
    queue,
    visited: [],
    robotsBlocked: [],
    skippedCounts,
    sitemapsProcessed: [],
    totalDiscovered: queue.length,
  };
}

export function createPerHostLimiter(delayMs: number): () => Promise<void> {
  const safeDelayMs = Math.max(0, Number.isFinite(delayMs) ? Math.round(delayMs) : 0);
  let nextAllowedAt = 0;
  let queueChain: Promise<void> = Promise.resolve();

  return () => {
    const ticket = queueChain.then(async () => {
      if (safeDelayMs <= 0) {
        return;
      }
      const now = Date.now();
      const waitMs = nextAllowedAt - now;
      if (waitMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
      }
      nextAllowedAt = Date.now() + safeDelayMs;
    });

    queueChain = ticket.catch(() => {});
    return ticket;
  };
}

export function enqueueDiscoveredUrls(
  checkpoint: FrontierCheckpoint,
  candidates: Array<{
    url: string;
    source: DiscoverySource;
    discoveredFrom: string | null;
    depth: number;
  }>,
  robots: RobotsEvaluation,
  limits: CrawlerLimits = DEFAULT_CRAWLER_LIMITS
): FrontierCheckpoint {
  const maxDepth = limits.maxDepth ?? DEFAULT_CRAWLER_LIMITS.maxDepth;
  const maxPages = limits.maxPages ?? DEFAULT_CRAWLER_LIMITS.maxPages;
  const maxFrontierSize = Math.max(0, maxPages * 2);

  const queue = [...checkpoint.queue];
  const visited = [...checkpoint.visited];
  const robotsBlocked = [...checkpoint.robotsBlocked];
  const skippedCounts: Record<CanonicalRejectionReason, number> = {
    ...createEmptySkippedCounts(),
    ...checkpoint.skippedCounts,
  };

  const visitedSet = new Set<string>(visited);
  const queuedSet = new Set<string>(queue.map((entry) => entry.canonicalUrl));
  const robotsBlockedSet = new Set<string>(robotsBlocked);

  let totalDiscovered = checkpoint.totalDiscovered;

  for (const candidate of candidates) {
    if (visitedSet.size + queue.length >= maxFrontierSize) {
      break;
    }

    const baseUrl = candidate.discoveredFrom ?? checkpoint.seedUrl;
    const filtered = canonicalizeUrl(candidate.url, baseUrl, checkpoint.origin);

    if (!filtered.accepted) {
      skippedCounts[filtered.reason] += 1;
      continue;
    }

    if (candidate.depth > maxDepth) {
      skippedCounts.depth_exceeded += 1;
      continue;
    }

    if (visitedSet.has(filtered.canonicalUrl) || queuedSet.has(filtered.canonicalUrl)) {
      continue;
    }

    if (limits.respectRobots && !robots.isAllowed(filtered.canonicalUrl)) {
      skippedCounts.robots_disallowed += 1;
      if (!robotsBlockedSet.has(filtered.canonicalUrl)) {
        robotsBlockedSet.add(filtered.canonicalUrl);
        robotsBlocked.push(filtered.canonicalUrl);
      }
      continue;
    }

    queuedSet.add(filtered.canonicalUrl);
    queue.push({
      url: filtered.canonicalUrl,
      canonicalUrl: filtered.canonicalUrl,
      depth: candidate.depth,
      discoveredFrom: candidate.discoveredFrom,
      source: candidate.source,
    });
    totalDiscovered += 1;
  }

  return {
    ...checkpoint,
    queue,
    visited,
    robotsBlocked,
    skippedCounts,
    sitemapsProcessed: [...checkpoint.sitemapsProcessed],
    totalDiscovered,
  };
}
