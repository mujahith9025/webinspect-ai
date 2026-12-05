import { TRACKING_QUERY_PARAMS } from "@/features/crawler/discovery";
import type {
  AuditRecord,
  PersistedFindingRow,
  PersistedLinkRow,
  PersistedPageRow,
} from "@/features/crawler/jobs";
import { safeCsvEscape } from "@/features/workspace/compare";
import type { ExtendedFindingSeverity, PageCrawlStatus } from "@/types/inspection";

export type StructureOverlayMode = "health" | "severity" | "status_code" | "word_count";

export type StructureIssueFilter =
  | "all"
  | "orphan"
  | "hub"
  | "dead_end"
  | "deep"
  | "redirect_link"
  | "has_issues"
  | "critical";

export interface StructureEdge {
  sourceUrl: string;
  sourcePath: string;
  targetUrl: string;
  resolvedTargetUrl: string;
  resolvedTargetPath: string;
  targetNodeExists: boolean;
  anchorText: string;
  rel: string[];
  nofollow: boolean;
  isExternal: boolean;
  httpStatus: number | null;
  linkStatus: PersistedLinkRow["status"];
  isRedirecting: boolean;
}

export interface StructureNode {
  id: string;
  url: string;
  finalUrl: string;
  canonicalUrl: string | null;
  path: string;
  folder: string;
  origin: string;
  title: string;
  httpStatus: number | null;
  crawlStatus: PageCrawlStatus;
  wordCount: number;
  depthFromHome: number | null;
  storedDepth: number;
  inboundCount: number;
  outboundCount: number;
  externalOutboundCount: number;
  openFindingCount: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  maxSeverity: ExtendedFindingSeverity | "none";
  inSitemap: boolean;
  isOrphanCandidate: boolean;
  orphanReason: string | null;
  isLinkHub: boolean;
  isDeadEnd: boolean;
  isDeepPage: boolean;
  hasRedirectingInbound: boolean;
  hasRedirectingOutbound: boolean;
  canonicalTargetDifferent: boolean;
  redirectHopCount: number;
}

export interface StructureFolderBlock {
  folder: string;
  label: string;
  minDepth: number | null;
  maxDepth: number | null;
  nodeCount: number;
  orphanCount: number;
  criticalCount: number;
  nodeUrls: string[];
}

export interface InternalLinkSuggestion {
  id: string;
  priority: "high" | "medium" | "low";
  kind: "fix_orphan" | "recover_dead_end" | "flatten_deep_page" | "fix_redirect_link";
  sourceUrl: string;
  sourcePath: string;
  targetUrl: string;
  targetPath: string;
  reason: string;
  expectedImpact: string;
}

export interface SiteStructureGraph {
  auditId: string;
  origin: string;
  homeUrl: string;
  homePath: string;
  totalNodes: number;
  maxDepthReached: number;
  maxPagesLimit: number;
  pagesCrawled: number;
  pagesDiscovered: number;
  orphansUncertain: boolean;
  orphanUncertaintyReason: string | null;
  nodes: StructureNode[];
  nodeByUrl: Record<string, StructureNode>;
  internalEdges: StructureEdge[];
  externalEdges: StructureEdge[];
  inboundByUrl: Record<string, StructureEdge[]>;
  outboundByUrl: Record<string, StructureEdge[]>;
  redirectingInternalLinks: StructureEdge[];
  folderBlocks: StructureFolderBlock[];
  depthColumns: Array<{
    key: string;
    label: string;
    depthValue: number | null;
    count: number;
  }>;
  suggestions: InternalLinkSuggestion[];
  counts: {
    orphans: number;
    hubs: number;
    deadEnds: number;
    deepPages: number;
    redirectingLinks: number;
    unreachable: number;
  };
}

export interface StructureMovedPageDiff {
  path: string;
  baselineDepth: number | null;
  currentDepth: number | null;
  baselineFolder: string;
  currentFolder: string;
  baselineFinalUrl: string;
  currentFinalUrl: string;
  reasons: string[];
}

export interface SiteStructureDiff {
  baselineAuditId: string;
  currentAuditId: string;
  added: StructureNode[];
  removed: StructureNode[];
  moved: StructureMovedPageDiff[];
  unchangedCount: number;
}

const SEVERITY_ORDER: Record<ExtendedFindingSeverity | "none", number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
  none: 0,
};

export function normalizeStructureUrl(rawUrl: string, fallbackOrigin?: string): string {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return "";

  try {
    const parsed = fallbackOrigin ? new URL(trimmed, fallbackOrigin) : new URL(trimmed);
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    if (!parsed.pathname) {
      parsed.pathname = "/";
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function extractRoutePath(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname || "/";
  } catch {
    if (url.startsWith("/")) return url;
    return `/${url}`;
  }
}

export function getFolderFromPath(path: string): string {
  const clean = path.split("?")[0] || "/";
  if (clean === "/") return "/";
  const segments = clean.split("/").filter(Boolean);
  if (segments.length <= 1) return "/";
  return `/${segments[0]}`;
}

function getRedirectHopsCount(rawChain: unknown[]): number {
  if (!Array.isArray(rawChain)) return 0;
  return rawChain.length;
}

export interface BuildSiteStructureInput {
  audit: Pick<
    AuditRecord,
    "id" | "target_url" | "status" | "max_pages" | "pages_crawled" | "pages_discovered"
  > & { sitemap_urls?: string[] | null };
  pages: PersistedPageRow[];
  links: PersistedLinkRow[];
  findings: PersistedFindingRow[];
  sitemapUrls?: string[];
}

/**
 * Builds an architectural deterministic site graph from stored crawl pages, links,
 * findings, redirect chains, canonical tags, and sitemap discoveries.
 * Runs in O(V + E) so 500+ node audits execute in a few milliseconds.
 */
export function buildSiteStructureGraph(
  input: BuildSiteStructureInput
): SiteStructureGraph {
  const origin = (() => {
    try {
      return new URL(input.audit.target_url).origin;
    } catch {
      return "https://example.com";
    }
  })();

  const combinedSitemapSet = new Set<string>();
  for (const url of input.sitemapUrls ?? []) {
    const norm = normalizeStructureUrl(url, origin);
    if (norm) combinedSitemapSet.add(norm);
  }
  for (const url of input.audit.sitemap_urls ?? []) {
    const norm = normalizeStructureUrl(url, origin);
    if (norm) combinedSitemapSet.add(norm);
  }
  for (const p of input.pages) {
    if (p.in_sitemap) {
      combinedSitemapSet.add(normalizeStructureUrl(p.url, origin));
      if (p.final_url) {
        combinedSitemapSet.add(normalizeStructureUrl(p.final_url, origin));
      }
    }
  }

  // 1. Canonical / redirect resolution map from persisted redirect chains + 3xx status.
  const redirectAlias = new Map<string, string>();
  const canonicalAlias = new Map<string, string>();
  const pageByNormUrl = new Map<string, PersistedPageRow>();

  for (const page of input.pages) {
    const normUrl = normalizeStructureUrl(page.url, origin);
    const normFinal = normalizeStructureUrl(page.final_url || page.url, origin);
    const hops = getRedirectHopsCount(page.redirect_chain);

    if (
      (normFinal && normFinal !== normUrl) ||
      (page.http_status !== null &&
        page.http_status >= 300 &&
        page.http_status < 400 &&
        normFinal)
    ) {
      redirectAlias.set(normUrl, normFinal);
    }

    if (Array.isArray(page.redirect_chain)) {
      for (const rawHop of page.redirect_chain) {
        if (
          rawHop &&
          typeof rawHop === "object" &&
          "fromUrl" in rawHop &&
          typeof (rawHop as { fromUrl?: unknown }).fromUrl === "string"
        ) {
          const hopFrom = normalizeStructureUrl(
            (rawHop as { fromUrl: string }).fromUrl,
            origin
          );
          if (hopFrom && hopFrom !== normFinal) {
            redirectAlias.set(hopFrom, normFinal);
          }
        }
      }
    }

    // Deduplicate against final URL when both source redirect and final target are stored,
    // preferring non-3xx / richer page telemetry.
    const existing = pageByNormUrl.get(normFinal);
    if (
      !existing ||
      (hops === 0 && getRedirectHopsCount(existing.redirect_chain) > 0) ||
      (page.http_status === 200 && existing.http_status !== 200)
    ) {
      pageByNormUrl.set(normFinal, { ...page, url: normFinal, final_url: normFinal });
    }
    if (!redirectAlias.has(normUrl)) {
      if (!pageByNormUrl.has(normUrl)) {
        pageByNormUrl.set(normUrl, page);
      }
    }

    if (page.canonical_url) {
      try {
        const parsedCanonical = new URL(page.canonical_url, normFinal);
        if (parsedCanonical.origin === origin) {
          const normCanonical = normalizeStructureUrl(
            parsedCanonical.toString(),
            origin
          );
          if (normCanonical && normCanonical !== normFinal) {
            canonicalAlias.set(normFinal, normCanonical);
          }
        }
      } catch {
        // Ignore invalid canonical URL syntax; SEO analyzer handles reporting it.
      }
    }
  }

  function resolveUrlThroughRedirects(url: string): {
    resolved: string;
    redirected: boolean;
  } {
    let curr = normalizeStructureUrl(url, origin);
    let redirected = false;
    const seen = new Set<string>();
    while (redirectAlias.has(curr) && !seen.has(curr)) {
      seen.add(curr);
      curr = redirectAlias.get(curr)!;
      redirected = true;
    }
    return { resolved: curr, redirected };
  }

  // Ensure any sitemap URLs not yet present as crawled pages are represented as uncrawled candidates.
  for (const sitemapUrl of combinedSitemapSet) {
    const resolved = resolveUrlThroughRedirects(sitemapUrl).resolved;
    if (!pageByNormUrl.has(resolved)) {
      try {
        const parsed = new URL(resolved);
        if (parsed.origin !== origin) continue;
        pageByNormUrl.set(resolved, {
          id: `sitemap-only:${resolved}`,
          audit_id: input.audit.id,
          user_id: null,
          url: resolved,
          final_url: resolved,
          path: parsed.pathname || "/",
          depth: 0,
          http_status: null,
          crawl_status: "not_measured",
          render_mode: "static",
          title: null,
          load_ms: null,
          redirect_chain: [],
          response_headers: {},
          meta_description: null,
          meta_tags: {},
          canonical_url: null,
          robots_meta: null,
          x_robots_tag: null,
          headings: [],
          structured_data: [],
          visible_text: null,
          word_count: 0,
          language: null,
          viewport: null,
          byte_size: null,
          error_reason: null,
          screenshot_path: null,
          measured_at: null,
          created_at: "",
          in_sitemap: true,
        });
      } catch {
        // Ignore malformed sitemap URL
      }
    }
  }

  // Also infer same-origin internal link targets not yet crawled as minimal placeholder nodes
  // when they are broken internal 4xx/5xx targets so links are visible in the plan.
  for (const link of input.links) {
    if (link.is_external) continue;
    const { resolved } = resolveUrlThroughRedirects(link.target_url);
    if (!pageByNormUrl.has(resolved)) {
      try {
        const parsed = new URL(resolved, origin);
        if (parsed.origin !== origin) continue;
        const brokenStatus = link.status === "broken";
        pageByNormUrl.set(resolved, {
          id: `link-target:${resolved}`,
          audit_id: input.audit.id,
          user_id: null,
          url: resolved,
          final_url: resolved,
          path: parsed.pathname || "/",
          depth: 0,
          http_status: link.http_status ?? null,
          crawl_status: brokenStatus ? "error" : "queued",
          render_mode: "static",
          title: null,
          load_ms: null,
          redirect_chain: [],
          response_headers: {},
          meta_description: null,
          meta_tags: {},
          canonical_url: null,
          robots_meta: null,
          x_robots_tag: null,
          headings: [],
          structured_data: [],
          visible_text: null,
          word_count: 0,
          language: null,
          viewport: null,
          byte_size: null,
          error_reason: brokenStatus ? `HTTP ${link.http_status ?? 404}` : null,
          screenshot_path: null,
          measured_at: null,
          created_at: "",
          in_sitemap: combinedSitemapSet.has(resolved),
        });
      } catch {
        // Ignore malformed URL
      }
    }
  }

  // 2. Group open findings by resolved page URL
  const findingsByUrl = new Map<string, PersistedFindingRow[]>();
  for (const finding of input.findings) {
    if (finding.status === "fixed" || finding.status === "ignored") continue;
    const resolved = resolveUrlThroughRedirects(finding.page_url).resolved;
    const list = findingsByUrl.get(resolved) ?? [];
    list.push(finding);
    findingsByUrl.set(resolved, list);
  }

  // 3. Process links into internal vs external edges + unique internal adjacency map
  const internalEdges: StructureEdge[] = [];
  const externalEdges: StructureEdge[] = [];
  const inboundByUrl = new Map<string, StructureEdge[]>();
  const outboundByUrl = new Map<string, StructureEdge[]>();
  const bfsAdjacency = new Map<string, Set<string>>();
  const redirectingInternalLinks: StructureEdge[] = [];
  const redirectingInboundSet = new Set<string>();
  const redirectingOutboundSet = new Set<string>();

  for (const link of input.links) {
    const sourceResolved = resolveUrlThroughRedirects(link.source_url).resolved;
    const targetRaw = normalizeStructureUrl(link.target_url, origin);
    const sourcePath = extractRoutePath(sourceResolved);

    if (link.is_external) {
      const extEdge: StructureEdge = {
        sourceUrl: sourceResolved,
        sourcePath,
        targetUrl: targetRaw,
        resolvedTargetUrl: targetRaw,
        resolvedTargetPath: targetRaw,
        targetNodeExists: false,
        anchorText: link.anchor_text?.trim() || "(no anchor text)",
        rel: link.rel ?? [],
        nofollow: Boolean(link.nofollow),
        isExternal: true,
        httpStatus: link.http_status ?? null,
        linkStatus: link.status,
        isRedirecting: link.status === "redirect",
      };
      externalEdges.push(extEdge);
      const outList = outboundByUrl.get(sourceResolved) ?? [];
      outList.push(extEdge);
      outboundByUrl.set(sourceResolved, outList);
      continue;
    }

    const { resolved: targetResolved, redirected } =
      resolveUrlThroughRedirects(targetRaw);
    const canonicalTarget = canonicalAlias.get(targetResolved);
    const effectiveTarget =
      canonicalTarget && pageByNormUrl.has(canonicalTarget)
        ? canonicalTarget
        : targetResolved;

    const isRedirecting =
      redirected ||
      link.status === "redirect" ||
      Boolean(canonicalTarget && canonicalTarget !== targetResolved);

    const edge: StructureEdge = {
      sourceUrl: sourceResolved,
      sourcePath,
      targetUrl: targetRaw,
      resolvedTargetUrl: effectiveTarget,
      resolvedTargetPath: extractRoutePath(effectiveTarget),
      targetNodeExists: pageByNormUrl.has(effectiveTarget),
      anchorText: link.anchor_text?.trim() || "(no anchor text)",
      rel: link.rel ?? [],
      nofollow: Boolean(link.nofollow),
      isExternal: false,
      httpStatus: link.http_status ?? null,
      linkStatus: link.status,
      isRedirecting,
    };

    internalEdges.push(edge);

    const outList = outboundByUrl.get(sourceResolved) ?? [];
    outList.push(edge);
    outboundByUrl.set(sourceResolved, outList);

    const inList = inboundByUrl.get(effectiveTarget) ?? [];
    inList.push(edge);
    inboundByUrl.set(effectiveTarget, inList);

    if (isRedirecting) {
      redirectingInternalLinks.push(edge);
      redirectingInboundSet.add(effectiveTarget);
      redirectingOutboundSet.add(sourceResolved);
    }

    if (sourceResolved !== effectiveTarget && pageByNormUrl.has(effectiveTarget)) {
      const adj = bfsAdjacency.get(sourceResolved) ?? new Set<string>();
      adj.add(effectiveTarget);
      bfsAdjacency.set(sourceResolved, adj);
    }
  }

  // 4. Identify Home node & compute true BFS click depth from Home
  const normalizedHome = resolveUrlThroughRedirects(input.audit.target_url).resolved;
  let homeUrl = normalizedHome;
  if (!pageByNormUrl.has(homeUrl)) {
    const slashNode = Array.from(pageByNormUrl.values()).find((p) => p.path === "/");
    homeUrl = slashNode ? slashNode.url : normalizedHome;
  }

  const clickDepthMap = new Map<string, number>();
  if (pageByNormUrl.has(homeUrl)) {
    clickDepthMap.set(homeUrl, 0);
    const queue: string[] = [homeUrl];
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      const currDepth = clickDepthMap.get(current) ?? 0;
      const neighbors = bfsAdjacency.get(current);
      if (!neighbors) continue;
      for (const next of neighbors) {
        if (!clickDepthMap.has(next)) {
          clickDepthMap.set(next, currDepth + 1);
          queue.push(next);
        }
      }
    }
  }

  const totalNodes = pageByNormUrl.size;
  const hubInboundThreshold = Math.max(4, Math.ceil(totalNodes * 0.15));
  const hubOutboundThreshold = Math.max(6, Math.ceil(totalNodes * 0.2));
  const hubDegreeThreshold = Math.max(6, Math.ceil(totalNodes * 0.3));

  // Detect crawl-limit truncation uncertainty for orphan reporting
  const maxPagesLimit = input.audit.max_pages ?? 50;
  const pagesCrawled = input.audit.pages_crawled ?? input.pages.length;
  const pagesDiscovered = input.audit.pages_discovered ?? totalNodes;
  const orphansUncertain =
    input.audit.status === "partial" ||
    pagesCrawled >= maxPagesLimit ||
    pagesDiscovered > pagesCrawled;
  const orphanUncertaintyReason = orphansUncertain
    ? `Crawl reached ${pagesCrawled}/${maxPagesLimit} page limit (${pagesDiscovered} discovered). Links from uncrawled pages may still point to flagged orphans.`
    : null;

  // 5. Build StructureNode[]
  const nodes: StructureNode[] = [];
  const nodeByUrl: Record<string, StructureNode> = {};
  const inboundRecord: Record<string, StructureEdge[]> = {};
  const outboundRecord: Record<string, StructureEdge[]> = {};
  let maxDepthReached = 0;

  for (const [normUrl, page] of pageByNormUrl.entries()) {
    const isHome = normUrl === homeUrl || page.path === "/";
    const depthFromHome = isHome ? 0 : (clickDepthMap.get(normUrl) ?? null);
    if (depthFromHome !== null && depthFromHome > maxDepthReached) {
      maxDepthReached = depthFromHome;
    }

    const inbound = inboundByUrl.get(normUrl) ?? [];
    const allOutbound = outboundByUrl.get(normUrl) ?? [];
    const internalOut = allOutbound.filter((e) => !e.isExternal);
    const externalOut = allOutbound.filter((e) => e.isExternal);

    // Count distinct internal referring pages (excluding self-links)
    const uniqueReferrers = new Set(
      inbound.filter((e) => e.sourceUrl !== normUrl).map((e) => e.sourceUrl)
    );
    const uniqueInternalTargets = new Set(
      internalOut
        .filter((e) => e.resolvedTargetUrl !== normUrl)
        .map((e) => e.resolvedTargetUrl)
    );

    const inboundCount = uniqueReferrers.size;
    const outboundCount = uniqueInternalTargets.size;
    const inSitemap = Boolean(page.in_sitemap || combinedSitemapSet.has(normUrl));

    const openFindings = findingsByUrl.get(normUrl) ?? [];
    let criticalCount = 0;
    let highCount = 0;
    let mediumCount = 0;
    let lowCount = 0;
    let maxSeverity: StructureNode["maxSeverity"] = "none";

    for (const f of openFindings) {
      if (f.severity === "critical") criticalCount += 1;
      else if (f.severity === "high") highCount += 1;
      else if (f.severity === "medium") mediumCount += 1;
      else if (f.severity === "low") lowCount += 1;
      if (SEVERITY_ORDER[f.severity] > SEVERITY_ORDER[maxSeverity]) {
        maxSeverity = f.severity;
      }
    }

    const isOrphanCandidate =
      !isHome &&
      inboundCount === 0 &&
      (inSitemap ||
        (page.http_status !== null &&
          page.http_status >= 200 &&
          page.http_status < 400));

    const orphanReason = !isOrphanCandidate
      ? null
      : inSitemap
        ? "In sitemap with 0 internal inbound links found"
        : "Uncrawled/unlinked from internal navigation (0 inbound links)";

    const isLinkHub =
      inboundCount >= hubInboundThreshold ||
      outboundCount >= hubOutboundThreshold ||
      inboundCount + outboundCount >= hubDegreeThreshold;

    const isDeadEnd =
      page.http_status !== null &&
      page.http_status >= 200 &&
      page.http_status < 300 &&
      outboundCount === 0;

    const isDeepPage = depthFromHome !== null && depthFromHome >= 4;
    const path = page.path || extractRoutePath(normUrl);

    const node: StructureNode = {
      id: page.id,
      url: normUrl,
      finalUrl: page.final_url || normUrl,
      canonicalUrl: page.canonical_url,
      path,
      folder: getFolderFromPath(path),
      origin,
      title: page.title?.trim() || path,
      httpStatus: page.http_status,
      crawlStatus: page.crawl_status,
      wordCount: page.word_count ?? 0,
      depthFromHome,
      storedDepth: page.depth ?? 0,
      inboundCount,
      outboundCount,
      externalOutboundCount: externalOut.length,
      openFindingCount: openFindings.length,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      maxSeverity,
      inSitemap,
      isOrphanCandidate,
      orphanReason,
      isLinkHub,
      isDeadEnd,
      isDeepPage,
      hasRedirectingInbound: redirectingInboundSet.has(normUrl),
      hasRedirectingOutbound: redirectingOutboundSet.has(normUrl),
      canonicalTargetDifferent: canonicalAlias.has(normUrl),
      redirectHopCount: getRedirectHopsCount(page.redirect_chain),
    };

    nodes.push(node);
    nodeByUrl[normUrl] = node;
    inboundRecord[normUrl] = inbound;
    outboundRecord[normUrl] = allOutbound;
  }

  nodes.sort((a, b) => {
    const dA = a.depthFromHome ?? 999;
    const dB = b.depthFromHome ?? 999;
    if (dA !== dB) return dA - dB;
    if (a.inboundCount !== b.inboundCount) return b.inboundCount - a.inboundCount;
    return a.path.localeCompare(b.path);
  });

  // 6. Group into labeled Folder Blocks
  const folderMap = new Map<string, StructureNode[]>();
  for (const node of nodes) {
    const list = folderMap.get(node.folder) ?? [];
    list.push(node);
    folderMap.set(node.folder, list);
  }

  const folderBlocks: StructureFolderBlock[] = Array.from(folderMap.entries())
    .map(([folder, members]) => {
      const reachableDepths = members
        .map((m) => m.depthFromHome)
        .filter((d): d is number => d !== null);
      return {
        folder,
        label: folder === "/" ? "Root (/)" : folder,
        minDepth: reachableDepths.length > 0 ? Math.min(...reachableDepths) : null,
        maxDepth: reachableDepths.length > 0 ? Math.max(...reachableDepths) : null,
        nodeCount: members.length,
        orphanCount: members.filter((m) => m.isOrphanCandidate).length,
        criticalCount: members.filter((m) => m.criticalCount > 0).length,
        nodeUrls: members.map((m) => m.url),
      };
    })
    .sort((a, b) => {
      if (a.folder === "/") return -1;
      if (b.folder === "/") return 1;
      if (b.nodeCount !== a.nodeCount) return b.nodeCount - a.nodeCount;
      return a.folder.localeCompare(b.folder);
    });

  // 7. Ruled depth columns (0, 1, 2, 3, 4+, unreachable)
  const depthColumns = [
    {
      key: "0",
      label: "Depth 0 · Home",
      depthValue: 0,
      count: nodes.filter((n) => n.depthFromHome === 0).length,
    },
    {
      key: "1",
      label: "Depth 1 · Primary",
      depthValue: 1,
      count: nodes.filter((n) => n.depthFromHome === 1).length,
    },
    {
      key: "2",
      label: "Depth 2 · Section",
      depthValue: 2,
      count: nodes.filter((n) => n.depthFromHome === 2).length,
    },
    {
      key: "3",
      label: "Depth 3 · Branch",
      depthValue: 3,
      count: nodes.filter((n) => n.depthFromHome === 3).length,
    },
    {
      key: "4+",
      label: "Depth 4+ · Deep",
      depthValue: 4,
      count: nodes.filter((n) => n.depthFromHome !== null && n.depthFromHome >= 4)
        .length,
    },
    {
      key: "unreachable",
      label: "Unlinked / Orphan",
      depthValue: null,
      count: nodes.filter((n) => n.depthFromHome === null).length,
    },
  ];

  // 8. Rule-based internal link suggestions
  const suggestions = suggestInternalLinks({
    nodes,
    nodeByUrl,
    homeUrl,
    redirectingInternalLinks,
    orphansUncertain,
  });

  return {
    auditId: input.audit.id,
    origin,
    homeUrl,
    homePath: extractRoutePath(homeUrl),
    totalNodes,
    maxDepthReached,
    maxPagesLimit,
    pagesCrawled,
    pagesDiscovered,
    orphansUncertain,
    orphanUncertaintyReason,
    nodes,
    nodeByUrl,
    internalEdges,
    externalEdges,
    inboundByUrl: inboundRecord,
    outboundByUrl: outboundRecord,
    redirectingInternalLinks,
    folderBlocks,
    depthColumns,
    suggestions,
    counts: {
      orphans: nodes.filter((n) => n.isOrphanCandidate).length,
      hubs: nodes.filter((n) => n.isLinkHub).length,
      deadEnds: nodes.filter((n) => n.isDeadEnd).length,
      deepPages: nodes.filter((n) => n.isDeepPage).length,
      redirectingLinks: redirectingInternalLinks.length,
      unreachable: nodes.filter((n) => n.depthFromHome === null).length,
    },
  };
}

function suggestInternalLinks(params: {
  nodes: StructureNode[];
  nodeByUrl: Record<string, StructureNode>;
  homeUrl: string;
  redirectingInternalLinks: StructureEdge[];
  orphansUncertain: boolean;
}): InternalLinkSuggestion[] {
  const suggestions: InternalLinkSuggestion[] = [];
  const seenKey = new Set<string>();

  function pushSuggestion(item: Omit<InternalLinkSuggestion, "id">) {
    const dedupeKey = `${item.kind}::${item.sourcePath}->${item.targetPath}`;
    if (seenKey.has(dedupeKey) || item.sourcePath === item.targetPath) return;
    seenKey.add(dedupeKey);
    suggestions.push({ id: `sug-${suggestions.length + 1}`, ...item });
  }

  const healthyHubs = params.nodes.filter(
    (n) =>
      n.isLinkHub &&
      (n.httpStatus === null || (n.httpStatus >= 200 && n.httpStatus < 300))
  );
  const topAnchorSource =
    healthyHubs[0] ??
    params.nodeByUrl[params.homeUrl] ??
    params.nodes.find((n) => n.depthFromHome === 0 || n.depthFromHome === 1) ??
    null;

  // A. Fix Orphan Candidates from same-folder parent/hub or main hub
  for (const orphan of params.nodes.filter((n) => n.isOrphanCandidate)) {
    const sameFolderParent =
      params.nodes.find(
        (candidate) =>
          candidate.url !== orphan.url &&
          candidate.folder === orphan.folder &&
          !candidate.isOrphanCandidate &&
          candidate.depthFromHome !== null &&
          candidate.depthFromHome <= 2
      ) ?? topAnchorSource;

    if (!sameFolderParent) continue;
    pushSuggestion({
      priority: "high",
      kind: "fix_orphan",
      sourceUrl: sameFolderParent.url,
      sourcePath: sameFolderParent.path,
      targetUrl: orphan.url,
      targetPath: orphan.path,
      reason: orphan.inSitemap
        ? `Listed in sitemap.xml with 0 inbound internal links${
            params.orphansUncertain ? " (verify against full crawl coverage)" : ""
          }.`
        : "Page has 0 internal inbound links from site navigation.",
      expectedImpact: `Eliminates orphan state and places ${orphan.path} at depth ${(sameFolderParent.depthFromHome ?? 0) + 1}.`,
    });
  }

  // B. Update Redirecting Internal Links to Final URL
  for (const edge of params.redirectingInternalLinks.slice(0, 15)) {
    pushSuggestion({
      priority: "medium",
      kind: "fix_redirect_link",
      sourceUrl: edge.sourceUrl,
      sourcePath: edge.sourcePath,
      targetUrl: edge.resolvedTargetUrl,
      targetPath: edge.resolvedTargetPath,
      reason: `Internal link on ${edge.sourcePath} targets ${extractRoutePath(edge.targetUrl)} (HTTP ${edge.httpStatus ?? 301}/canonical redirect) instead of final destination ${edge.resolvedTargetPath}.`,
      expectedImpact: "Eliminates redirect hop overhead and consolidates link equity.",
    });
  }

  // C. Flatten Deep Pages (depth >= 4) via depth-1 folder hub or root
  for (const deep of params.nodes.filter((n) => n.isDeepPage).slice(0, 15)) {
    const shallowParent =
      params.nodes.find(
        (c) =>
          c.url !== deep.url &&
          c.folder === deep.folder &&
          c.depthFromHome !== null &&
          c.depthFromHome <= 1
      ) ?? topAnchorSource;
    if (!shallowParent) continue;
    pushSuggestion({
      priority: "medium",
      kind: "flatten_deep_page",
      sourceUrl: shallowParent.url,
      sourcePath: shallowParent.path,
      targetUrl: deep.url,
      targetPath: deep.path,
      reason: `Requires ${deep.depthFromHome} clicks from ${params.nodeByUrl[params.homeUrl]?.path ?? "/"} (threshold <= 3).`,
      expectedImpact: `Compresses click depth from ${deep.depthFromHome} to ${(shallowParent.depthFromHome ?? 0) + 1}.`,
    });
  }

  // D. Recover Dead Ends (2xx pages with 0 internal outlinks)
  for (const deadEnd of params.nodes.filter((n) => n.isDeadEnd).slice(0, 15)) {
    const returnTarget =
      params.nodes.find(
        (c) =>
          c.url !== deadEnd.url &&
          c.folder === deadEnd.folder &&
          c.depthFromHome !== null &&
          c.depthFromHome < (deadEnd.depthFromHome ?? 99)
      ) ?? topAnchorSource;

    if (!returnTarget) continue;
    pushSuggestion({
      priority: "low",
      kind: "recover_dead_end",
      sourceUrl: deadEnd.url,
      sourcePath: deadEnd.path,
      targetUrl: returnTarget.url,
      targetPath: returnTarget.path,
      reason: `Crawled HTTP ${deadEnd.httpStatus} page has 0 outbound internal links (dead end).`,
      expectedImpact:
        "Keeps users and crawlers circulating cleanly inside the site hierarchy.",
    });
  }

  return suggestions.slice(0, 50);
}

/**
 * Compares two site graphs by route path to surface added, removed, and moved pages.
 */
export function compareSiteStructures(
  baseline: SiteStructureGraph,
  current: SiteStructureGraph
): SiteStructureDiff {
  const baseByPath = new Map<string, StructureNode>();
  const currByPath = new Map<string, StructureNode>();

  for (const node of baseline.nodes) {
    baseByPath.set(node.path, node);
  }
  for (const node of current.nodes) {
    currByPath.set(node.path, node);
  }

  const added: StructureNode[] = [];
  const removed: StructureNode[] = [];
  const moved: StructureMovedPageDiff[] = [];
  let unchangedCount = 0;

  for (const [path, currNode] of currByPath.entries()) {
    const baseNode = baseByPath.get(path);
    if (!baseNode) {
      added.push(currNode);
      continue;
    }

    const reasons: string[] = [];
    if (baseNode.depthFromHome !== currNode.depthFromHome) {
      reasons.push(
        `Click depth shifted: ${baseNode.depthFromHome ?? "unreachable"} -> ${currNode.depthFromHome ?? "unreachable"}`
      );
    }
    if (extractRoutePath(baseNode.finalUrl) !== extractRoutePath(currNode.finalUrl)) {
      reasons.push(
        `Final resolved route changed: ${extractRoutePath(baseNode.finalUrl)} -> ${extractRoutePath(currNode.finalUrl)}`
      );
    }
    if (baseNode.folder !== currNode.folder) {
      reasons.push(`Folder changed: ${baseNode.folder} -> ${currNode.folder}`);
    }

    if (reasons.length > 0) {
      moved.push({
        path,
        baselineDepth: baseNode.depthFromHome,
        currentDepth: currNode.depthFromHome,
        baselineFolder: baseNode.folder,
        currentFolder: currNode.folder,
        baselineFinalUrl: baseNode.finalUrl,
        currentFinalUrl: currNode.finalUrl,
        reasons,
      });
    } else {
      unchangedCount += 1;
    }
  }

  for (const [path, baseNode] of baseByPath.entries()) {
    if (!currByPath.has(path)) {
      removed.push(baseNode);
    }
  }

  added.sort((a, b) => a.path.localeCompare(b.path));
  removed.sort((a, b) => a.path.localeCompare(b.path));
  moved.sort((a, b) => a.path.localeCompare(b.path));

  return {
    baselineAuditId: baseline.auditId,
    currentAuditId: current.auditId,
    added,
    removed,
    moved,
    unchangedCount,
  };
}

/**
 * Exports all nodes (with optional structure comparison diff tag) as formula-safe CSV.
 */
export function exportSiteStructureToCsv(
  graph: SiteStructureGraph,
  diff?: SiteStructureDiff | null
): string {
  const diffStatusByPath = new Map<string, string>();
  if (diff) {
    for (const n of diff.added) diffStatusByPath.set(n.path, "added");
    for (const m of diff.moved)
      diffStatusByPath.set(m.path, `moved (${m.reasons.join("; ")})`);
    for (const r of diff.removed) diffStatusByPath.set(r.path, "removed");
  }

  const header = [
    "Path",
    "Title",
    "URL",
    "Folder",
    "Click Depth",
    "HTTP Status",
    "Crawl Status",
    "Word Count",
    "Inbound Internal Links",
    "Outbound Internal Links",
    "In Sitemap",
    "Role Flags",
    "Max Issue Severity",
    "Open Issues",
    ...(diff ? ["Diff Status"] : []),
  ]
    .map(safeCsvEscape)
    .join(",");

  const bodyRows: string[] = graph.nodes.map((node) => {
    const flags = [
      node.isOrphanCandidate ? "ORPHAN_CANDIDATE" : null,
      node.isLinkHub ? "LINK_HUB" : null,
      node.isDeadEnd ? "DEAD_END" : null,
      node.isDeepPage ? "DEEP_PAGE" : null,
      node.hasRedirectingInbound ? "REDIRECT_TARGET" : null,
    ]
      .filter(Boolean)
      .join(" | ");

    return [
      node.path,
      node.title,
      node.url,
      node.folder,
      node.depthFromHome ?? "unreachable",
      node.httpStatus ?? "not_measured",
      node.crawlStatus,
      node.wordCount,
      node.inboundCount,
      node.outboundCount,
      node.inSitemap ? "yes" : "no",
      flags || "standard",
      node.maxSeverity,
      node.openFindingCount,
      ...(diff ? [diffStatusByPath.get(node.path) ?? "unchanged"] : []),
    ]
      .map(safeCsvEscape)
      .join(",");
  });

  if (diff) {
    for (const removed of diff.removed) {
      bodyRows.push(
        [
          removed.path,
          removed.title,
          removed.url,
          removed.folder,
          removed.depthFromHome ?? "unreachable",
          removed.httpStatus ?? "not_measured",
          removed.crawlStatus,
          removed.wordCount,
          removed.inboundCount,
          removed.outboundCount,
          removed.inSitemap ? "yes" : "no",
          "REMOVED_FROM_CURRENT",
          removed.maxSeverity,
          removed.openFindingCount,
          "removed",
        ]
          .map(safeCsvEscape)
          .join(",")
      );
    }
  }

  return [header, ...bodyRows].join("\r\n");
}
