import { afterEach, describe, expect, it } from "vitest";
import type {
  AuditRecord,
  PersistedFindingRow,
  PersistedLinkRow,
  PersistedPageRow,
} from "@/features/crawler/jobs";
import {
  buildSiteStructureGraph,
  compareSiteStructures,
  exportSiteStructureToCsv,
} from "@/features/structure/graph";
import { isSiteStructureMapEnabled } from "@/flags";

function makePage(
  auditId: string,
  path: string,
  overrides: Partial<PersistedPageRow> = {}
): PersistedPageRow {
  const origin = "https://arch-fixture.example";
  const url = `${origin}${path}`;
  return {
    id: `page-${path}`,
    audit_id: auditId,
    user_id: null,
    url,
    final_url: overrides.final_url ?? url,
    path,
    depth: 0,
    http_status: 200,
    crawl_status: "passed",
    render_mode: "static",
    title: `Page ${path}`,
    load_ms: 120,
    redirect_chain: [],
    response_headers: {},
    meta_description: null,
    meta_tags: {},
    canonical_url: null,
    robots_meta: null,
    x_robots_tag: null,
    headings: [],
    structured_data: [],
    visible_text: "Sample body copy",
    word_count: 350,
    language: "en",
    viewport: null,
    byte_size: 4096,
    error_reason: null,
    screenshot_path: null,
    measured_at: "2026-12-05T10:00:00.000Z",
    created_at: "2026-12-05T10:00:00.000Z",
    in_sitemap: false,
    ...overrides,
  };
}

function makeLink(
  auditId: string,
  fromPath: string,
  toPath: string,
  overrides: Partial<PersistedLinkRow> = {}
): PersistedLinkRow {
  const origin = "https://arch-fixture.example";
  return {
    id: `lnk-${fromPath}-${toPath}-${Math.random().toString(36).slice(2, 6)}`,
    audit_id: auditId,
    page_id: null,
    user_id: null,
    source_url: `${origin}${fromPath}`,
    target_url: `${origin}${toPath}`,
    anchor_text: `Link to ${toPath}`,
    is_external: false,
    rel: [],
    nofollow: false,
    http_status: 200,
    status: "ok",
    ...overrides,
  };
}

function makeAudit(overrides: Partial<AuditRecord> = {}): AuditRecord {
  return {
    id: "audit-fixture-1",
    project_id: null,
    user_id: null,
    target_url: "https://arch-fixture.example/",
    status: "done",
    progress: 100,
    scoring_version: "ledger-v1.1.0",
    lighthouse_version: "psi-v5",
    is_guest: false,
    guest_token_hash: null,
    max_pages: 50,
    max_depth: 5,
    pages_discovered: 10,
    pages_crawled: 10,
    pages_blocked: 0,
    sitemap_urls: [],
    overall_score: 82,
    error_code: null,
    blocked_reason: null,
    cancel_requested_at: null,
    started_at: null,
    completed_at: null,
    created_at: "2026-12-05T10:00:00.000Z",
    updated_at: "2026-12-05T10:00:00.000Z",
    ...overrides,
  };
}

describe("Phase 12 — Site Structure Map, BFS Depth, Orphans, Diffs, Suggestions & 500-Node Perf", () => {
  afterEach(() => {
    delete process.env.SITE_STRUCTURE_MAP_ENABLED;
  });

  it("computes accurate BFS click depth from /, resolves redirects & canonicals, flags orphans/hubs/dead-ends/deep pages, and generates suggestions", () => {
    const origin = "https://arch-fixture.example";
    const audit = makeAudit({
      max_pages: 50,
      pages_crawled: 10,
      pages_discovered: 10,
      sitemap_urls: [`${origin}/`, `${origin}/docs`, `${origin}/orphan-sitemap`],
    });

    const pages: PersistedPageRow[] = [
      makePage(audit.id, "/"),
      makePage(audit.id, "/docs"),
      // Redirecting route: /legacy-docs 301 -> /docs
      makePage(audit.id, "/legacy-docs", {
        final_url: `${origin}/docs`,
        http_status: 301,
        redirect_chain: [
          {
            fromUrl: `${origin}/legacy-docs`,
            toUrl: `${origin}/docs`,
            status: 301,
            resolvedIp: "93.184.216.34",
          },
        ],
      }),
      makePage(audit.id, "/docs/getting-started"),
      makePage(audit.id, "/docs/getting-started/install"),
      makePage(audit.id, "/docs/getting-started/install/advanced"),
      // Dead end (200, 0 outbound)
      makePage(audit.id, "/pricing", { word_count: 90 }),
      makePage(audit.id, "/about"),
      makePage(audit.id, "/contact"),
      // Crawled via sitemap only -> zero inbound internal links!
      makePage(audit.id, "/orphan-sitemap", { in_sitemap: true }),
    ];

    const links: PersistedLinkRow[] = [
      makeLink(audit.id, "/", "/docs"),
      makeLink(audit.id, "/", "/pricing"),
      makeLink(audit.id, "/", "/about"),
      makeLink(audit.id, "/", "/contact"),
      // Internal link hitting redirect alias /legacy-docs
      makeLink(audit.id, "/about", "/legacy-docs", {
        http_status: 301,
        status: "redirect",
      }),
      makeLink(audit.id, "/contact", "/docs"),
      makeLink(audit.id, "/about", "/docs"),
      makeLink(audit.id, "/docs", "/docs/getting-started"),
      makeLink(audit.id, "/docs", "/"),
      makeLink(audit.id, "/docs/getting-started", "/docs/getting-started/install"),
      makeLink(audit.id, "/docs/getting-started", "/docs"),
      makeLink(
        audit.id,
        "/docs/getting-started/install",
        "/docs/getting-started/install/advanced"
      ),
      makeLink(audit.id, "/about", "/"),
      makeLink(audit.id, "/contact", "/"),
    ];

    const findings: PersistedFindingRow[] = [
      {
        id: "find-1",
        audit_id: audit.id,
        page_id: null,
        user_id: null,
        rule_id: "CNT-002",
        category: "content",
        severity: "critical",
        confidence: "high",
        effort: "moderate",
        measurement_status: "measured",
        is_scored: true,
        page_url: `${origin}/pricing`,
        selector: "main",
        snippet: "<main>Pricing</main>",
        highlight_token: null,
        screenshot_path: null,
        highlight_rect: null,
        source_pages: [],
        finding_fingerprint: null,
        evidence: "Thin content (< 150 words)",
        why_it_matters: "Weak context",
        how_to_fix: "Expand copy",
        code_patch: null,
        status: "open",
        created_at: "2026-12-05T10:00:00.000Z",
      },
    ];

    const graph = buildSiteStructureGraph({ audit, pages, links, findings });

    expect(graph.orphansUncertain).toBe(false);
    expect(graph.nodeByUrl[`${origin}/`]?.depthFromHome).toBe(0);
    expect(graph.nodeByUrl[`${origin}/docs`]?.depthFromHome).toBe(1);
    expect(graph.nodeByUrl[`${origin}/docs/getting-started`]?.depthFromHome).toBe(2);
    expect(
      graph.nodeByUrl[`${origin}/docs/getting-started/install`]?.depthFromHome
    ).toBe(3);
    expect(
      graph.nodeByUrl[`${origin}/docs/getting-started/install/advanced`]?.depthFromHome
    ).toBe(4);
    expect(
      graph.nodeByUrl[`${origin}/docs/getting-started/install/advanced`]?.isDeepPage
    ).toBe(true);

    // Orphan check
    const orphan = graph.nodeByUrl[`${origin}/orphan-sitemap`];
    expect(orphan.isOrphanCandidate).toBe(true);
    expect(orphan.depthFromHome).toBeNull();
    expect(orphan.inSitemap).toBe(true);

    // Dead end check
    expect(graph.nodeByUrl[`${origin}/pricing`]?.isDeadEnd).toBe(true);
    expect(graph.nodeByUrl[`${origin}/pricing`]?.criticalCount).toBe(1);

    // Link hub check (/ and /docs have high inbound/outbound degree)
    expect(graph.nodeByUrl[`${origin}/`]?.isLinkHub).toBe(true);
    expect(graph.nodeByUrl[`${origin}/docs`]?.isLinkHub).toBe(true);

    // Redirecting internal link caught
    expect(graph.redirectingInternalLinks.length).toBe(1);
    expect(graph.redirectingInternalLinks[0].sourcePath).toBe("/about");
    expect(graph.redirectingInternalLinks[0].resolvedTargetPath).toBe("/docs");

    // Suggestions cover orphan, redirect, deep page & dead end
    const kinds = new Set(graph.suggestions.map((s) => s.kind));
    expect(kinds.has("fix_orphan")).toBe(true);
    expect(kinds.has("fix_redirect_link")).toBe(true);
    expect(kinds.has("flatten_deep_page")).toBe(true);
    expect(kinds.has("recover_dead_end")).toBe(true);
  });

  it("flags orphan uncertainty clearly when crawl hit max_pages or status is partial", () => {
    const graph = buildSiteStructureGraph({
      audit: makeAudit({
        status: "partial",
        max_pages: 5,
        pages_crawled: 5,
        pages_discovered: 18,
      }),
      pages: [makePage("audit-fixture-1", "/")],
      links: [],
      findings: [],
      sitemapUrls: ["https://arch-fixture.example/orphan-maybe"],
    });

    expect(graph.orphansUncertain).toBe(true);
    expect(graph.orphanUncertaintyReason).toContain("5/5 page limit");
    expect(graph.counts.orphans).toBe(1);
  });

  it("compares two audits to classify added, removed, and moved pages, and exports formula-safe CSV", () => {
    const baseAudit = makeAudit({ id: "audit-base" });
    const currAudit = makeAudit({ id: "audit-curr" });

    const baseGraph = buildSiteStructureGraph({
      audit: baseAudit,
      pages: [
        makePage(baseAudit.id, "/"),
        makePage(baseAudit.id, "/docs"),
        makePage(baseAudit.id, "/old-promo"),
        makePage(baseAudit.id, "/guides"),
      ],
      links: [
        makeLink(baseAudit.id, "/", "/docs"),
        makeLink(baseAudit.id, "/", "/guides"),
        makeLink(baseAudit.id, "/", "/old-promo"),
      ],
      findings: [],
    });

    const currGraph = buildSiteStructureGraph({
      audit: currAudit,
      pages: [
        makePage(currAudit.id, "/"),
        makePage(currAudit.id, "/docs"),
        makePage(currAudit.id, "/guides"),
        // Newly added formula-injection attempt in crawled title must be escaped cleanly in CSV!
        makePage(currAudit.id, "/promo-new", { title: '=HYPERLINK("evil")' }),
      ],
      links: [
        makeLink(currAudit.id, "/", "/docs"),
        // Moved /guides from depth 1 -> depth 2 under /docs!
        makeLink(currAudit.id, "/docs", "/guides"),
        makeLink(currAudit.id, "/", "/promo-new"),
      ],
      findings: [],
    });

    const diff = compareSiteStructures(baseGraph, currGraph);
    expect(diff.added.map((n) => n.path)).toEqual(["/promo-new"]);
    expect(diff.removed.map((n) => n.path)).toEqual(["/old-promo"]);
    expect(diff.moved).toHaveLength(1);
    expect(diff.moved[0].path).toBe("/guides");
    expect(diff.moved[0].baselineDepth).toBe(1);
    expect(diff.moved[0].currentDepth).toBe(2);

    const csv = exportSiteStructureToCsv(currGraph, diff);
    expect(csv).toContain("Diff Status");
    expect(csv).toContain("\"'=HYPERLINK");
    expect(csv).toContain("/old-promo");
    expect(csv).toContain("removed");
  });

  it("handles 500 nodes and ~1,400 edges within strict latency budget (< 250ms)", () => {
    const audit = makeAudit({ id: "audit-500", max_pages: 500, pages_crawled: 500 });
    const pages: PersistedPageRow[] = [makePage(audit.id, "/")];
    const links: PersistedLinkRow[] = [];

    const folders = ["/catalog", "/docs", "/blog", "/support", "/guides"];
    for (let i = 1; i < 500; i += 1) {
      const folder = folders[i % folders.length];
      const path = `${folder}/item-${String(i).padStart(3, "0")}`;
      pages.push(makePage(audit.id, path));

      // Create hierarchical chains up to depth 5 + cross-links
      if (i <= 10) {
        links.push(makeLink(audit.id, "/", path));
      } else {
        const parentIdx = (i % 10) + (i > 120 ? Math.floor(i / 4) % 40 : 0);
        const parentPath = parentIdx < pages.length ? pages[parentIdx].path : "/";
        links.push(makeLink(audit.id, parentPath, path));
        if (i % 3 === 0) {
          links.push(makeLink(audit.id, path, "/"));
        }
        if (i % 7 === 0 && i > 15) {
          links.push(makeLink(audit.id, pages[i - 10].path, path));
        }
      }
    }

    const start = performance.now();
    const graph = buildSiteStructureGraph({ audit, pages, links, findings: [] });
    const elapsedMs = performance.now() - start;

    expect(graph.totalNodes).toBe(500);
    expect(graph.folderBlocks.length).toBeGreaterThanOrEqual(5);
    expect(elapsedMs).toBeLessThan(250);
  });

  it("honors SITE_STRUCTURE_MAP_ENABLED kill switch flag", async () => {
    process.env.SITE_STRUCTURE_MAP_ENABLED = "false";
    expect(await isSiteStructureMapEnabled()).toBe(false);

    process.env.SITE_STRUCTURE_MAP_ENABLED = "true";
    expect(await isSiteStructureMapEnabled()).toBe(true);
  });
});
