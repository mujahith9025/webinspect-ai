import { cookies } from "next/headers";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  type AuditRecord,
  authorizeAuditAccess,
  createSupabaseAuditStore,
  type PersistedFindingCommentRow,
  type PersistedFindingRow,
  type PersistedImageRow,
  type PersistedLinkRow,
  type PersistedPageRow,
  type PersistedPerformanceMetricRow,
  type PersistedScoreRow,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import {
  SAMPLE_FINDINGS,
  SAMPLE_INSPECTION_RUN,
  SAMPLE_LINKS,
  SAMPLE_PAGES,
  SAMPLE_SITEMAP_URLS,
} from "@/lib/sample-report";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  SITE_CORE_LAYERS,
  type CategoryScore,
  type CrawledPageSummary,
  type Finding,
  type FindingCommentRecord,
  type InspectionRunSummary,
} from "@/types/inspection";

export interface WorkspaceCategoryDelta {
  category: CategoryScore["category"];
  previousScore: number | null;
  delta: number | null;
}

export interface LoadedWorkspaceContext {
  isSample: boolean;
  isAuthenticated: boolean;
  userEmail: string | null;
  audit: AuditRecord | null;
  previousAudit: AuditRecord | null;
  previousScores: PersistedScoreRow[];
  categoryDeltas: Record<string, WorkspaceCategoryDelta>;
  historyAudits: AuditRecord[];
  availableAudits: AuditRecord[];
  pages: PersistedPageRow[];
  links: PersistedLinkRow[];
  images: PersistedImageRow[];
  rawFindings: PersistedFindingRow[];
  findings: Finding[];
  scores: PersistedScoreRow[];
  performanceMetrics: PersistedPerformanceMetricRow[];
  comments: FindingCommentRecord[];
  runSummary: InspectionRunSummary;
}

export function mapPersistedFindingToView(row: PersistedFindingRow): Finding {
  return {
    id: row.id,
    ruleId: row.rule_id,
    category: row.category,
    severity: row.severity,
    confidence: row.confidence,
    effort: row.effort,
    status: row.status ?? "open",
    statusReason: row.status_reason ?? null,
    statusUpdatedAt: row.status_updated_at ?? null,
    verifiedAt: row.verified_at ?? null,
    verifyOutcome: row.verify_outcome ?? null,
    verifyDetail: row.verify_detail ?? null,
    commentCount: row.comment_count ?? 0,
    isScored: row.is_scored,
    pageUrl: row.page_url,
    selector: row.selector,
    snippet: row.snippet,
    highlightToken: row.highlight_token,
    screenshotPath: row.screenshot_path,
    highlightRect: row.highlight_rect,
    sourcePages: row.source_pages ?? [],
    evidence: row.evidence,
    whyItMatters: row.why_it_matters,
    howToFix: row.how_to_fix,
    codePatch: row.code_patch ?? undefined,
  };
}

function buildSampleWorkspaceContext(params: {
  isAuthenticated: boolean;
  userEmail: string | null;
}): LoadedWorkspaceContext {
  const nowIso = "2026-12-04T09:00:00.000Z";
  const samplePages: PersistedPageRow[] = SAMPLE_PAGES.map((p, i) => ({
    id: `sample-page-${i + 1}`,
    audit_id: SAMPLE_INSPECTION_RUN.id,
    user_id: null,
    url: p.url,
    final_url: p.url,
    path: p.path,
    depth: p.path === "/" ? 0 : 1,
    http_status: p.httpStatus,
    crawl_status: p.status,
    render_mode: "static",
    title: `${p.path === "/" ? "Home" : p.path.replace("/", "")} — Northwind Press`,
    load_ms: 145 + i * 22,
    redirect_chain: [],
    response_headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
    meta_description: `Sample ledger metadata description for ${p.path}.`,
    meta_tags: {
      "og:title": `Northwind Press — ${p.path}`,
      "og:description": `Sample Open Graph summary for ${p.path}.`,
    },
    canonical_url: p.url,
    robots_meta: "index, follow",
    x_robots_tag: null,
    headings: [
      { level: 1, text: `Northwind Press ${p.path}` },
      { level: 2, text: "Editorial Specifications" },
      { level: 3, text: "Print & Archival Editions" },
    ],
    structured_data: [],
    visible_text:
      "Sample extracted visible document copy for inspection workspace preview.",
    word_count: 420 + i * 35,
    language: "en",
    viewport: "width=device-width, initial-scale=1",
    byte_size: 18400,
    error_reason: null,
    screenshot_path: null,
    raw_html: null,
    rendered_metrics: null,
    measured_at: p.measuredAt ?? nowIso,
    created_at: nowIso,
  }));

  const rawFindings: PersistedFindingRow[] = SAMPLE_FINDINGS.map((f, idx) => ({
    id: `sample-finding-${idx + 1}`,
    audit_id: SAMPLE_INSPECTION_RUN.id,
    page_id: samplePages.find((p) => p.url === f.pageUrl)?.id ?? null,
    user_id: null,
    rule_id: f.ruleId,
    category: f.category,
    severity: f.severity,
    confidence: f.confidence,
    effort: f.effort,
    measurement_status: "measured",
    is_scored: f.category !== "security",
    page_url: f.pageUrl,
    selector: f.selector,
    snippet: f.snippet,
    highlight_token: null,
    screenshot_path: null,
    highlight_rect: null,
    source_pages: f.sourcePages ?? [],
    finding_fingerprint: `sample-${f.ruleId}-${idx}`,
    evidence: f.evidence,
    why_it_matters: f.whyItMatters,
    how_to_fix: f.howToFix,
    code_patch: f.codePatch ?? null,
    status: "open",
    status_reason: null,
    status_updated_at: null,
    verified_at: null,
    verify_outcome: null,
    verify_detail: null,
    comment_count: 0,
    created_at: nowIso,
  }));

  return {
    isSample: true,
    isAuthenticated: params.isAuthenticated,
    userEmail: params.userEmail,
    audit: null,
    previousAudit: null,
    previousScores: [],
    categoryDeltas: {},
    historyAudits: [],
    availableAudits: [],
    pages: samplePages.map((p, i) => ({
      ...p,
      depth:
        p.path === "/"
          ? 0
          : p.path.startsWith("/docs/") && p.path !== "/docs/print-spec"
            ? p.path === "/docs/glossary"
              ? 4
              : p.path === "/docs/typography"
                ? 3
                : 2
            : 1,
      in_sitemap: SAMPLE_SITEMAP_URLS.includes(`${p.url}`),
      word_count: p.path === "/press" ? 65 : 420 + i * 35,
      static_visible_text:
        p.path === "/catalog/field-manuals"
          ? "Loading field manuals catalog shell..."
          : `Sample static document copy for ${p.path}. Detailed specifications and archival edition guidelines for readers.`,
      static_word_count: p.path === "/catalog/field-manuals" ? 5 : 40 + i * 30,
      visible_text:
        p.path === "/catalog/field-manuals"
          ? "Northwind Field Manuals Edition 2025. Complete field specifications, archival ink permanence ratings, and ordering table rendered via JavaScript client bundle."
          : `Sample static document copy for ${p.path}. Detailed specifications and archival edition guidelines for readers.`,
      static_headings:
        p.path === "/catalog/field-manuals"
          ? []
          : [{ level: 1, text: `Northwind Press ${p.path}` }],
      structured_data:
        p.path === "/docs/print-spec"
          ? [
              {
                "@context": "https://schema.org",
                "@type": "TechArticle",
                headline: `Northwind Press ${p.path}`,
                author: { "@type": "Person", name: "Northwind Editorial Desk" },
                datePublished: "2026-11-12",
              },
            ]
          : p.path === "/catalog/field-manuals"
            ? [
                {
                  "@context": "https://schema.org",
                  "@type": "Product",
                  name: "Unlisted Secret Edition Monograph",
                },
              ]
            : [],
      meta_tags: (p.path === "/docs/print-spec"
        ? {
            author: "Northwind Editorial Desk",
            "article:published_time": "2026-11-12",
          }
        : {}) as Record<string, string>,
      robots_meta: p.path === "/admin/preview" ? "noindex, nosnippet" : "index, follow",
    })),
    links: SAMPLE_LINKS,
    images: [],
    rawFindings,
    findings: SAMPLE_FINDINGS.map((f, idx) => ({
      ...f,
      id: `sample-finding-${idx + 1}`,
      status: "open",
      commentCount: 0,
    })),
    scores: [],
    performanceMetrics: [],
    comments: [],
    runSummary: SAMPLE_INSPECTION_RUN,
  };
}

/**
 * Resolves either a specific requested audit (`?auditId=...`), the most recent audit
 * owned by the signed-in user or guest cookie, or falls back cleanly to the Sample Report
 * when unauthenticated / `?sample=1`.
 */
export async function loadWorkspaceContext(options?: {
  auditId?: string | null;
  forceSample?: boolean;
}): Promise<LoadedWorkspaceContext> {
  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  if (options?.forceSample) {
    return buildSampleWorkspaceContext({
      isAuthenticated: Boolean(user),
      userEmail: user?.email ?? null,
    });
  }

  const admin = createSupabaseAdminClient();
  const identity = {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };

  if (!admin || (!identity.userId && !identity.guestTokenHash)) {
    return buildSampleWorkspaceContext({
      isAuthenticated: Boolean(user),
      userEmail: user?.email ?? null,
    });
  }

  const store = createSupabaseAuditStore(admin);
  const availableAudits = (await store.listAuditsForIdentity?.(identity)) ?? [];

  let targetAudit: AuditRecord | null = null;
  if (options?.auditId) {
    const auth = await authorizeAuditAccess(store, options.auditId, identity);
    if (auth.ok) {
      targetAudit = auth.audit;
    }
  }

  if (!targetAudit) {
    targetAudit =
      availableAudits.find((a) => a.status === "done" || a.status === "partial") ??
      availableAudits[0] ??
      null;
  }

  if (!targetAudit) {
    return buildSampleWorkspaceContext({
      isAuthenticated: Boolean(user),
      userEmail: user?.email ?? null,
    });
  }

  return hydrateWorkspaceFromAudit(store, targetAudit, {
    availableAudits,
    isAuthenticated: Boolean(user),
    userEmail: user?.email ?? null,
  });
}

export async function hydrateWorkspaceFromAudit(
  store: ReturnType<typeof createSupabaseAuditStore>,
  targetAudit: AuditRecord,
  options?: {
    availableAudits?: AuditRecord[];
    isAuthenticated?: boolean;
    userEmail?: string | null;
  }
): Promise<LoadedWorkspaceContext> {
  const availableAudits = options?.availableAudits ?? [targetAudit];
  const projectHistory = availableAudits
    .filter((a) =>
      targetAudit.project_id
        ? a.project_id === targetAudit.project_id
        : a.target_url === targetAudit.target_url
    )
    .sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );

  const currentIdx = projectHistory.findIndex((a) => a.id === targetAudit.id);
  const previousAudit =
    currentIdx > 0
      ? (projectHistory
          .slice(0, currentIdx)
          .reverse()
          .find((a) => a.status === "done" || a.status === "partial") ?? null)
      : null;

  const [
    pages,
    links,
    images,
    rawFindings,
    scores,
    previousScores,
    performanceMetrics,
    rawComments,
    projectIssueLinks,
  ] = await Promise.all([
    store.listPages(targetAudit.id),
    store.listLinks ? store.listLinks(targetAudit.id) : Promise.resolve([]),
    store.listImages ? store.listImages(targetAudit.id) : Promise.resolve([]),
    store.listFindings ? store.listFindings(targetAudit.id) : Promise.resolve([]),
    store.listScores ? store.listScores(targetAudit.id) : Promise.resolve([]),
    previousAudit && store.listScores
      ? store.listScores(previousAudit.id)
      : Promise.resolve([]),
    store.listPerformanceMetrics
      ? store.listPerformanceMetrics(targetAudit.id)
      : Promise.resolve([]),
    store.listCommentsForAudit
      ? store.listCommentsForAudit(targetAudit.id)
      : Promise.resolve([]),
    targetAudit.project_id && store.listIssueLinksForProject
      ? store.listIssueLinksForProject(targetAudit.project_id)
      : Promise.resolve([]),
  ]);

  const issueLinkByFindingId = new Map<
    string,
    {
      github_issue_number: number;
      github_issue_url: string;
      sync_status: Finding["githubSyncStatus"];
    }
  >();
  const issueLinkByRuleId = new Map<
    string,
    {
      github_issue_number: number;
      github_issue_url: string;
      sync_status: Finding["githubSyncStatus"];
    }
  >();
  for (const link of projectIssueLinks) {
    if (link.finding_id) {
      issueLinkByFindingId.set(link.finding_id, link);
    }
    issueLinkByRuleId.set(link.rule_id, link);
  }

  const findings = rawFindings.map((row) => {
    const view = mapPersistedFindingToView(row);
    const linked =
      issueLinkByFindingId.get(row.id) ?? issueLinkByRuleId.get(row.rule_id);
    if (linked) {
      view.githubIssueNumber = linked.github_issue_number;
      view.githubIssueUrl = linked.github_issue_url;
      view.githubSyncStatus = linked.sync_status;
    }
    return view;
  });
  const scoreMap = new Map(scores.map((s) => [s.category, s]));
  const prevScoreMap = new Map(previousScores.map((s) => [s.category, s]));
  const categoryDeltas: Record<string, WorkspaceCategoryDelta> = {};

  const categories: CategoryScore[] = SITE_CORE_LAYERS.map((layer) => {
    const row = scoreMap.get(layer.category);
    const prev = prevScoreMap.get(layer.category);
    const currVal = row?.score ?? null;
    const prevVal = prev?.score ?? null;
    categoryDeltas[layer.category] = {
      category: layer.category,
      previousScore: prevVal,
      delta: currVal !== null && prevVal !== null ? currVal - prevVal : null,
    };

    return {
      category: layer.category,
      label: layer.label,
      weight: layer.weight,
      status: row?.status ?? "not_measured",
      score: currVal,
      notMeasuredReason: row?.not_measured_reason ?? undefined,
      findingCounts: {
        critical: row?.critical_count ?? 0,
        high: row?.high_count ?? 0,
        medium: row?.medium_count ?? 0,
        low: row?.low_count ?? 0,
      },
    };
  });

  const findingCountsByPage = new Map<string, { count: number; crit: number }>();
  for (const f of rawFindings) {
    if (!f.is_scored) continue;
    const prev = findingCountsByPage.get(f.page_url) ?? { count: 0, crit: 0 };
    prev.count += 1;
    if (f.severity === "critical") prev.crit += 1;
    findingCountsByPage.set(f.page_url, prev);
  }

  const pageSummaries: CrawledPageSummary[] = pages.map((p) => {
    const counts = findingCountsByPage.get(p.url) ?? { count: 0, crit: 0 };
    return {
      url: p.url,
      path: p.path || "/",
      httpStatus: p.http_status,
      status: p.crawl_status,
      findingCount: counts.count,
      criticalCount: counts.crit,
      measuredAt: p.measured_at,
    };
  });

  const comments: FindingCommentRecord[] = (
    rawComments as PersistedFindingCommentRow[]
  ).map((c) => ({
    id: c.id,
    findingId: c.finding_id,
    auditId: c.audit_id,
    authorLabel: c.author_label,
    body: c.body,
    createdAt: c.created_at,
  }));

  const runSummary: InspectionRunSummary = {
    id: targetAudit.id,
    targetUrl: targetAudit.target_url,
    status:
      targetAudit.status === "done" || targetAudit.status === "partial"
        ? "completed"
        : targetAudit.status === "failed" || targetAudit.status === "cancelled"
          ? "failed"
          : "crawling",
    overallStatus: targetAudit.overall_score !== null ? "measured" : "not_measured",
    overallScore: targetAudit.overall_score,
    isSample: false,
    categories,
    pages: pageSummaries,
    findings,
    startedAt: targetAudit.started_at,
    completedAt: targetAudit.completed_at,
  };

  return {
    isSample: false,
    isAuthenticated: options?.isAuthenticated ?? false,
    userEmail: options?.userEmail ?? null,
    audit: targetAudit,
    previousAudit,
    previousScores,
    categoryDeltas,
    historyAudits: projectHistory,
    availableAudits,
    pages,
    links,
    images,
    rawFindings,
    findings,
    scores,
    performanceMetrics,
    comments,
    runSummary,
  };
}
