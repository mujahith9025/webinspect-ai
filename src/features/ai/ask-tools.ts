import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCache } from "@vercel/functions";
import { sanitizeUntrustedCrawledText } from "@/features/ai/guardrails";
import type {
  PersistedFindingRow,
  PersistedPageRow,
  PersistedPerformanceMetricRow,
  PersistedScoreRow,
} from "@/features/crawler/jobs";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";
import {
  type AskToolName,
  type GetComparisonsArgs,
  GetComparisonsArgsSchema,
  type GetFindingsArgs,
  GetFindingsArgsSchema,
  type GetPagesArgs,
  GetPagesArgsSchema,
  type GetScoresArgs,
  GetScoresArgsSchema,
  SQL_INJECTION_QUERY_PATTERNS,
} from "./ask-schemas";

export interface AskSnapshotAuditMeta {
  id: string;
  targetUrl: string;
  overallScore: number | null;
  scoringVersion: string | null;
  siteBlockerReason: string | null;
  previousAuditId: string | null;
  previousOverallScore: number | null;
  createdAt: string;
  ownerUserId?: string | null;
  ownerGuestTokenHash?: string | null;
  isPublicSample?: boolean;
}

export interface AskAuditSnapshot {
  audit: AskSnapshotAuditMeta;
  pages: PersistedPageRow[];
  findings: PersistedFindingRow[];
  scores: PersistedScoreRow[];
  performanceMetrics?: PersistedPerformanceMetricRow[];
  comparisonAudit?: AskSnapshotAuditMeta | null;
  comparisonScores?: PersistedScoreRow[];
  comparisonFindings?: PersistedFindingRow[];
}

export interface AskToolExecutionContext {
  auditId: string;
  compareAuditId?: string | null;
  userId: string | null;
  guestTokenHash: string | null;
  /** User-scoped Supabase client (enforces PostgreSQL RLS directly per query). */
  rlsClient?: SupabaseClient | null;
  /** Admin Supabase client, used only after strict ownership verification. */
  adminClient?: SupabaseClient | null;
  /** In-memory snapshot for sample preview or deterministic offline testing. */
  snapshot?: AskAuditSnapshot | null;
  /** Optional runtime-cache hooks for unit tests or Vercel Fluid Runtime Cache. */
  cacheGet?: (key: string) => Promise<unknown | null>;
  cacheSet?: (
    key: string,
    value: unknown,
    options: { ttl: number; tags: string[] }
  ) => Promise<void>;
  /** Single-request verified access cache (never shared across requests/users). */
  _verifiedAccessCache?: Map<string, Promise<unknown>>;
}

export class AskToolAccessError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 503;
  readonly code:
    | "AUTH_REQUIRED"
    | "ACCESS_DENIED"
    | "NOT_FOUND"
    | "INVALID_TOOL_ARGS"
    | "SERVICE_UNAVAILABLE";

  constructor(
    code: AskToolAccessError["code"],
    status: AskToolAccessError["status"],
    message: string
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface FixedFindingRow {
  id: string;
  ruleId: string;
  category: string;
  severity: string;
  status: string;
  effort: string;
  isScored: boolean;
  pageUrl: string;
  selector: string;
  snippet: string;
  evidence: string;
  whyItMatters: string;
  howToFix: string;
  sourcePageCount: number;
}

export interface GetFindingsResult {
  tool: "getFindings";
  auditId: string;
  totalMatching: number;
  returnedCount: number;
  cached: boolean;
  findings: FixedFindingRow[];
  sharedRuleClusters: Array<{
    ruleId: string;
    category: string;
    severity: string;
    pageCount: number;
    pageUrls: string[];
  }>;
}

export interface FixedPageRow {
  id: string;
  url: string;
  path: string;
  httpStatus: number | null;
  crawlStatus: string;
  renderMode: string;
  title: string | null;
  loadMs: number | null;
  wordCount: number;
  metaDescription: string | null;
  canonicalUrl: string | null;
  robotsMeta: string | null;
  inSitemap: boolean;
  findingCount: number;
}

export interface GetPagesResult {
  tool: "getPages";
  auditId: string;
  totalPages: number;
  returnedCount: number;
  cached: boolean;
  pages: FixedPageRow[];
}

export interface GetScoresResult {
  tool: "getScores";
  auditId: string;
  targetUrl: string;
  overallScore: number | null;
  scoringVersion: string | null;
  siteBlockerReason: string | null;
  previousOverallScore: number | null;
  fieldDataAvailable: boolean;
  cached: boolean;
  categoryScores: Array<{
    category: string;
    status: "measured" | "not_measured";
    score: number | null;
    weight: number;
    notMeasuredReason: string | null;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  }>;
}

export interface GetComparisonsResult {
  tool: "getComparisons";
  auditId: string;
  hasComparison: boolean;
  baselineAuditId: string | null;
  baselineTargetUrl: string | null;
  baselineCreatedAt: string | null;
  cached: boolean;
  overallDelta: number | null;
  categoryDeltas: Array<{
    category: string;
    currentScore: number | null;
    baselineScore: number | null;
    delta: number | null;
  }>;
  resolvedFindings: Array<{ ruleId: string; pageUrl: string; severity: string }>;
  introducedFindings: Array<{ ruleId: string; pageUrl: string; severity: string }>;
  message: string;
}

const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

function assertNoSqlInString(value: string | undefined, field: string): void {
  if (!value) return;
  if (SQL_INJECTION_QUERY_PATTERNS.some((re) => re.test(value))) {
    throw new AskToolAccessError(
      "INVALID_TOOL_ARGS",
      400,
      `Rejected unsafe query pattern in ${field}. Only fixed typed filters are allowed.`
    );
  }
}

function buildTenantCacheKey(
  ctx: AskToolExecutionContext,
  tool: AskToolName,
  args: Record<string, unknown>
): string {
  const actorScope = ctx.userId
    ? `u:${ctx.userId}`
    : ctx.guestTokenHash
      ? `g:${ctx.guestTokenHash.slice(0, 16)}`
      : "sample";
  const digest = crypto
    .createHash("sha256")
    .update(JSON.stringify(args))
    .digest("hex")
    .slice(0, 16);
  return `ask:v1:${actorScope}:${ctx.auditId}:${tool}:${digest}`;
}

async function readRuntimeCache<T>(
  ctx: AskToolExecutionContext,
  key: string
): Promise<T | null> {
  if (ctx.cacheGet) {
    return (await ctx.cacheGet(key)) as T | null;
  }
  try {
    const cache = getCache();
    const hit = await cache.get(key);
    return (hit as T | null) ?? null;
  } catch {
    return null;
  }
}

async function writeRuntimeCache(
  ctx: AskToolExecutionContext,
  key: string,
  value: unknown
): Promise<void> {
  const actorTag = ctx.userId
    ? `actor:u:${ctx.userId}`
    : ctx.guestTokenHash
      ? `actor:g:${ctx.guestTokenHash.slice(0, 16)}`
      : "actor:sample";
  const opts = {
    ttl: 120,
    tags: [`audit:${ctx.auditId}`, actorTag],
  };
  if (ctx.cacheSet) {
    await ctx.cacheSet(key, value, opts);
    return;
  }
  try {
    const cache = getCache();
    await cache.set(key, value, opts);
  } catch {
    // Outside Vercel Runtime Cache (local dev/tests), proceed without failing.
  }
}

function assertSnapshotOwnership(
  snapshot: AskAuditSnapshot,
  ctx: AskToolExecutionContext,
  targetAuditId: string
): boolean {
  const meta =
    snapshot.audit.id === targetAuditId
      ? snapshot.audit
      : snapshot.comparisonAudit?.id === targetAuditId
        ? snapshot.comparisonAudit
        : null;
  if (!meta) {
    return false;
  }
  if (meta.isPublicSample || meta.id === SAMPLE_INSPECTION_RUN.id) {
    return true;
  }
  if (meta.ownerUserId && ctx.userId === meta.ownerUserId) {
    return true;
  }
  if (meta.ownerGuestTokenHash && ctx.guestTokenHash === meta.ownerGuestTokenHash) {
    return true;
  }
  return false;
}

interface VerifiedDbAccess {
  mode: "snapshot" | "db";
  client: SupabaseClient | null;
  ownerColumn: "user_id" | "guest_token_hash" | null;
  ownerValue: string | null;
  auditMeta: {
    id: string;
    target_url: string;
    overall_score: number | null;
    scoring_version: string | null;
    site_blocker_reason: string | null;
    previous_audit_id: string | null;
    previous_overall_score: number | null;
    created_at: string;
  };
}

/**
 * Enforces Row Level Security (when `rlsClient` is supplied) and strict ownership
 * checks before any fixed read-only tool query executes.
 */
async function verifyAuditToolAccess(
  ctx: AskToolExecutionContext,
  targetAuditId: string
): Promise<VerifiedDbAccess> {
  const actorScope = ctx.userId ?? ctx.guestTokenHash ?? "sample";
  const cacheKey = `${actorScope}:${targetAuditId}`;
  const cachedPromise = ctx._verifiedAccessCache?.get(cacheKey);
  if (cachedPromise) {
    return cachedPromise as Promise<VerifiedDbAccess>;
  }

  const work = verifyAuditToolAccessUncached(ctx, targetAuditId);
  ctx._verifiedAccessCache?.set(cacheKey, work);
  work.catch(() => {
    ctx._verifiedAccessCache?.delete(cacheKey);
  });
  return work;
}

async function verifyAuditToolAccessUncached(
  ctx: AskToolExecutionContext,
  targetAuditId: string
): Promise<VerifiedDbAccess> {
  if (ctx.snapshot) {
    const allowed = assertSnapshotOwnership(ctx.snapshot, ctx, targetAuditId);
    if (!allowed) {
      throw new AskToolAccessError(
        "ACCESS_DENIED",
        403,
        "Access denied: audit belongs to another owner."
      );
    }
    const meta =
      ctx.snapshot.audit.id === targetAuditId
        ? ctx.snapshot.audit
        : ctx.snapshot.comparisonAudit!;
    return {
      mode: "snapshot",
      client: null,
      ownerColumn: null,
      ownerValue: null,
      auditMeta: {
        id: meta.id,
        target_url: meta.targetUrl,
        overall_score: meta.overallScore,
        scoring_version: meta.scoringVersion,
        site_blocker_reason: meta.siteBlockerReason,
        previous_audit_id: meta.previousAuditId,
        previous_overall_score: meta.previousOverallScore,
        created_at: meta.createdAt,
      },
    };
  }

  if (!ctx.userId && !ctx.guestTokenHash) {
    throw new AskToolAccessError(
      "AUTH_REQUIRED",
      401,
      "Authentication or valid guest token required for audit enquiry tools."
    );
  }

  // Prefer user-scoped RLS Supabase client whenever an authenticated user session exists.
  const activeClient = ctx.userId && ctx.rlsClient ? ctx.rlsClient : ctx.adminClient;
  if (!activeClient) {
    throw new AskToolAccessError(
      "SERVICE_UNAVAILABLE",
      503,
      "Database client is unavailable for audit enquiry tools."
    );
  }

  const { data: auditRow, error } = await activeClient
    .from("audits")
    .select(
      "id, project_id, org_id, user_id, guest_token_hash, target_url, overall_score, scoring_version, site_blocker_reason, created_at"
    )
    .eq("id", targetAuditId)
    .maybeSingle();

  if (error || !auditRow) {
    throw new AskToolAccessError(
      "NOT_FOUND",
      404,
      "Audit not found or excluded by Row Level Security."
    );
  }

  const orgId = (auditRow.org_id as string | null) ?? null;
  if (orgId) {
    if (!ctx.userId) {
      throw new AskToolAccessError(
        "AUTH_REQUIRED",
        401,
        "Authenticated organization membership is required to query team audits."
      );
    }
    const { data: mem } = await activeClient
      .from("organization_members")
      .select("role")
      .eq("org_id", orgId)
      .eq("user_id", ctx.userId)
      .maybeSingle();

    const orgRole = mem?.role as string | undefined;
    if (!orgRole) {
      throw new AskToolAccessError(
        "NOT_FOUND",
        404,
        "Audit not found or excluded by organization Row Level Security."
      );
    }
    if (orgRole === "client_viewer") {
      const projId = (auditRow.project_id as string | null) ?? null;
      let folderAllowed = false;
      if (projId) {
        const { data: proj } = await activeClient
          .from("projects")
          .select("folder_id")
          .eq("id", projId)
          .maybeSingle();
        if (proj?.folder_id) {
          const { data: cfm } = await activeClient
            .from("client_folder_members")
            .select("id")
            .eq("org_id", orgId)
            .eq("folder_id", proj.folder_id as string)
            .eq("user_id", ctx.userId)
            .maybeSingle();
          folderAllowed = Boolean(cfm);
        }
      }
      if (!folderAllowed) {
        throw new AskToolAccessError(
          "ACCESS_DENIED",
          403,
          "Client viewer is not assigned to this client folder."
        );
      }
    }

    return {
      mode: "db",
      client: activeClient,
      ownerColumn: "org_id" as "user_id",
      ownerValue: orgId,
      auditMeta: {
        id: auditRow.id as string,
        target_url: auditRow.target_url as string,
        overall_score: (auditRow.overall_score as number | null) ?? null,
        scoring_version: (auditRow.scoring_version as string | null) ?? null,
        site_blocker_reason: (auditRow.site_blocker_reason as string | null) ?? null,
        previous_audit_id: null,
        previous_overall_score: null,
        created_at: auditRow.created_at as string,
      },
    };
  }

  const ownsViaUser = Boolean(ctx.userId) && auditRow.user_id === ctx.userId;
  const ownsViaGuest =
    Boolean(ctx.guestTokenHash) && auditRow.guest_token_hash === ctx.guestTokenHash;

  if (!ownsViaUser && !ownsViaGuest) {
    throw new AskToolAccessError(
      "NOT_FOUND",
      404,
      "Audit not found or excluded by Row Level Security."
    );
  }

  return {
    mode: "db",
    client: activeClient,
    ownerColumn: ownsViaUser ? "user_id" : "guest_token_hash",
    ownerValue: (ownsViaUser ? ctx.userId : ctx.guestTokenHash) as string,
    auditMeta: {
      id: auditRow.id as string,
      target_url: auditRow.target_url as string,
      overall_score: (auditRow.overall_score as number | null) ?? null,
      scoring_version: (auditRow.scoring_version as string | null) ?? null,
      site_blocker_reason: (auditRow.site_blocker_reason as string | null) ?? null,
      previous_audit_id: null,
      previous_overall_score: null,
      created_at: auditRow.created_at as string,
    },
  };
}

function applyDbOwnerFilter<T extends { eq: (col: string, val: string) => T }>(
  query: T,
  access: VerifiedDbAccess,
  hasGuestHashColumn = true
): T {
  if (!access.ownerColumn || !access.ownerValue) {
    return query;
  }
  if (access.ownerColumn === "guest_token_hash" && !hasGuestHashColumn) {
    return query;
  }
  return query.eq(access.ownerColumn, access.ownerValue);
}

async function resolvePreviousBaselineAudit(
  access: VerifiedDbAccess
): Promise<{ id: string; overall_score: number | null } | null> {
  if (access.mode === "snapshot") {
    return access.auditMeta.previous_audit_id
      ? {
          id: access.auditMeta.previous_audit_id,
          overall_score: access.auditMeta.previous_overall_score,
        }
      : null;
  }
  if (!access.client) return null;

  let prevQuery = access.client
    .from("audits")
    .select("id, overall_score")
    .eq("target_url", access.auditMeta.target_url)
    .eq("status", "done")
    .lt("created_at", access.auditMeta.created_at)
    .order("created_at", { ascending: false })
    .limit(1);

  prevQuery = applyDbOwnerFilter(prevQuery, access, true);
  const { data } = await prevQuery.maybeSingle();
  return data
    ? {
        id: data.id as string,
        overall_score: (data.overall_score as number | null) ?? null,
      }
    : null;
}

function mapFindingRow(row: PersistedFindingRow): FixedFindingRow {
  return {
    id: row.id,
    ruleId: row.rule_id,
    category: row.category,
    severity: row.severity,
    status: row.status ?? "open",
    effort: row.effort,
    isScored: row.is_scored,
    pageUrl: sanitizeUntrustedCrawledText(row.page_url, 220),
    selector: sanitizeUntrustedCrawledText(row.selector, 160),
    snippet: sanitizeUntrustedCrawledText(row.snippet, 240),
    evidence: sanitizeUntrustedCrawledText(row.evidence, 280),
    whyItMatters: sanitizeUntrustedCrawledText(row.why_it_matters, 240),
    howToFix: sanitizeUntrustedCrawledText(row.how_to_fix, 260),
    sourcePageCount: Array.isArray(row.source_pages) ? row.source_pages.length : 0,
  };
}

function buildSharedClusters(rows: FixedFindingRow[]) {
  const byRule = new Map<
    string,
    { category: string; severity: string; urls: Set<string> }
  >();
  for (const row of rows) {
    const existing = byRule.get(row.ruleId);
    if (existing) {
      existing.urls.add(row.pageUrl);
    } else {
      byRule.set(row.ruleId, {
        category: row.category,
        severity: row.severity,
        urls: new Set([row.pageUrl]),
      });
    }
  }
  return Array.from(byRule.entries())
    .map(([ruleId, info]) => ({
      ruleId,
      category: info.category,
      severity: info.severity,
      pageCount: info.urls.size,
      pageUrls: Array.from(info.urls).slice(0, 8),
    }))
    .sort(
      (a, b) =>
        b.pageCount - a.pageCount ||
        (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
    )
    .slice(0, 8);
}

/**
 * Tool 1: Fixed parameterized read-only query over findings + shared rule clusters.
 */
export async function executeGetFindings(
  ctx: AskToolExecutionContext,
  rawArgs: Partial<GetFindingsArgs> = {}
): Promise<GetFindingsResult> {
  const parsed = GetFindingsArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new AskToolAccessError(
      "INVALID_TOOL_ARGS",
      400,
      parsed.error.issues[0]?.message ?? "Invalid getFindings arguments."
    );
  }
  const args = parsed.data;
  assertNoSqlInString(args.ruleId, "ruleId");
  assertNoSqlInString(args.pageUrlContains, "pageUrlContains");

  const access = await verifyAuditToolAccess(ctx, ctx.auditId);
  const cacheKey = buildTenantCacheKey(ctx, "getFindings", args);
  const cachedHit = await readRuntimeCache<GetFindingsResult>(ctx, cacheKey);
  if (cachedHit) {
    return { ...cachedHit, cached: true };
  }

  let rawRows: PersistedFindingRow[] = [];
  if (access.mode === "snapshot" && ctx.snapshot) {
    rawRows = ctx.snapshot.findings;
  } else if (access.client) {
    let query = access.client
      .from("findings")
      .select(
        "id, audit_id, page_id, user_id, guest_token_hash, rule_id, category, severity, confidence, effort, measurement_status, is_scored, page_url, selector, snippet, source_pages, evidence, why_it_matters, how_to_fix, status"
      )
      .eq("audit_id", ctx.auditId);

    query = applyDbOwnerFilter(query, access);
    if (args.category) query = query.eq("category", args.category);
    if (args.severity) query = query.eq("severity", args.severity);
    if (args.status) query = query.eq("status", args.status);
    if (args.ruleId) query = query.eq("rule_id", args.ruleId);

    const { data, error } = await query.limit(200);
    if (error) {
      throw new AskToolAccessError(
        "NOT_FOUND",
        404,
        "Unable to query findings under current security context."
      );
    }
    rawRows = (data ?? []) as PersistedFindingRow[];
  }

  const filtered = rawRows.filter((row) => {
    if (args.category && row.category !== args.category) return false;
    if (args.severity && row.severity !== args.severity) return false;
    if (args.status && (row.status ?? "open") !== args.status) return false;
    if (args.ruleId && row.rule_id !== args.ruleId) return false;
    if (
      args.pageUrlContains &&
      !row.page_url.toLowerCase().includes(args.pageUrlContains.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const aOpen = (a.status ?? "open") === "open" ? 0 : 1;
    const bOpen = (b.status ?? "open") === "open" ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    const sevDiff =
      (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sevDiff !== 0) return sevDiff;
    return a.rule_id.localeCompare(b.rule_id);
  });

  const mappedAll = sorted.map(mapFindingRow);
  const result: GetFindingsResult = {
    tool: "getFindings",
    auditId: ctx.auditId,
    totalMatching: mappedAll.length,
    returnedCount: Math.min(mappedAll.length, args.limit),
    cached: false,
    findings: mappedAll.slice(0, args.limit),
    sharedRuleClusters: buildSharedClusters(mappedAll),
  };

  await writeRuntimeCache(ctx, cacheKey, result);
  return result;
}

/**
 * Tool 2: Fixed parameterized read-only query over crawled pages + per-page finding counts.
 */
export async function executeGetPages(
  ctx: AskToolExecutionContext,
  rawArgs: Partial<GetPagesArgs> = {}
): Promise<GetPagesResult> {
  const parsed = GetPagesArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new AskToolAccessError(
      "INVALID_TOOL_ARGS",
      400,
      parsed.error.issues[0]?.message ?? "Invalid getPages arguments."
    );
  }
  const args = parsed.data;
  assertNoSqlInString(args.pathPrefix, "pathPrefix");
  assertNoSqlInString(args.urlContains, "urlContains");

  const access = await verifyAuditToolAccess(ctx, ctx.auditId);
  const cacheKey = buildTenantCacheKey(ctx, "getPages", args);
  const cachedHit = await readRuntimeCache<GetPagesResult>(ctx, cacheKey);
  if (cachedHit) {
    return { ...cachedHit, cached: true };
  }

  let rawPages: PersistedPageRow[] = [];
  let rawFindingUrls: string[] = [];

  if (access.mode === "snapshot" && ctx.snapshot) {
    rawPages = ctx.snapshot.pages;
    rawFindingUrls = ctx.snapshot.findings
      .filter((f) => (f.status ?? "open") === "open")
      .map((f) => f.page_url);
  } else if (access.client) {
    let pageQuery = access.client
      .from("pages")
      .select(
        "id, audit_id, user_id, url, path, http_status, crawl_status, render_mode, title, load_ms, word_count, meta_description, canonical_url, robots_meta, in_sitemap"
      )
      .eq("audit_id", ctx.auditId);
    pageQuery = applyDbOwnerFilter(pageQuery, access, false);
    if (args.crawlStatus) pageQuery = pageQuery.eq("crawl_status", args.crawlStatus);

    let findingUrlQuery = access.client
      .from("findings")
      .select("page_url, status")
      .eq("audit_id", ctx.auditId);
    findingUrlQuery = applyDbOwnerFilter(findingUrlQuery, access);

    const [pagesRes, fRes] = await Promise.all([
      pageQuery.limit(200),
      findingUrlQuery.limit(300),
    ]);
    if (pagesRes.error) {
      throw new AskToolAccessError(
        "NOT_FOUND",
        404,
        "Unable to query pages under current security context."
      );
    }
    rawPages = (pagesRes.data ?? []) as unknown as PersistedPageRow[];
    rawFindingUrls = ((fRes.data ?? []) as Array<{ page_url: string; status?: string }>)
      .filter((f) => (f.status ?? "open") === "open")
      .map((f) => f.page_url);
  }

  const countByUrl = new Map<string, number>();
  for (const url of rawFindingUrls) {
    countByUrl.set(url, (countByUrl.get(url) ?? 0) + 1);
  }

  const filtered = rawPages.filter((page) => {
    if (args.crawlStatus && page.crawl_status !== args.crawlStatus) return false;
    if (args.pathPrefix && !page.path.startsWith(args.pathPrefix)) return false;
    if (
      args.urlContains &&
      !page.url.toLowerCase().includes(args.urlContains.toLowerCase()) &&
      !page.path.toLowerCase().includes(args.urlContains.toLowerCase())
    ) {
      return false;
    }
    if (args.onlyWithIssues && (countByUrl.get(page.url) ?? 0) === 0) return false;
    return true;
  });

  const sorted = [...filtered].sort(
    (a, b) => (countByUrl.get(b.url) ?? 0) - (countByUrl.get(a.url) ?? 0)
  );

  const mapped: FixedPageRow[] = sorted.slice(0, args.limit).map((p) => ({
    id: p.id,
    url: sanitizeUntrustedCrawledText(p.url, 220),
    path: sanitizeUntrustedCrawledText(p.path, 120),
    httpStatus: p.http_status,
    crawlStatus: p.crawl_status,
    renderMode: p.render_mode,
    title: p.title ? sanitizeUntrustedCrawledText(p.title, 160) : null,
    loadMs: p.load_ms,
    wordCount: p.word_count,
    metaDescription: p.meta_description
      ? sanitizeUntrustedCrawledText(p.meta_description, 200)
      : null,
    canonicalUrl: p.canonical_url
      ? sanitizeUntrustedCrawledText(p.canonical_url, 220)
      : null,
    robotsMeta: p.robots_meta ? sanitizeUntrustedCrawledText(p.robots_meta, 80) : null,
    inSitemap: Boolean(p.in_sitemap),
    findingCount: countByUrl.get(p.url) ?? 0,
  }));

  const result: GetPagesResult = {
    tool: "getPages",
    auditId: ctx.auditId,
    totalPages: filtered.length,
    returnedCount: mapped.length,
    cached: false,
    pages: mapped,
  };

  await writeRuntimeCache(ctx, cacheKey, result);
  return result;
}

/**
 * Tool 3: Fixed parameterized read-only query over audit & category scores.
 */
export async function executeGetScores(
  ctx: AskToolExecutionContext,
  rawArgs: Partial<GetScoresArgs> = {}
): Promise<GetScoresResult> {
  const parsed = GetScoresArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new AskToolAccessError(
      "INVALID_TOOL_ARGS",
      400,
      parsed.error.issues[0]?.message ?? "Invalid getScores arguments."
    );
  }
  const args = parsed.data;
  const access = await verifyAuditToolAccess(ctx, ctx.auditId);

  const cacheKey = buildTenantCacheKey(ctx, "getScores", args);
  const cachedHit = await readRuntimeCache<GetScoresResult>(ctx, cacheKey);
  if (cachedHit) {
    return { ...cachedHit, cached: true };
  }

  let rawScores: PersistedScoreRow[] = [];
  let fieldDataAvailable = false;

  if (access.mode === "snapshot" && ctx.snapshot) {
    rawScores = ctx.snapshot.scores;
    fieldDataAvailable = Boolean(
      ctx.snapshot.performanceMetrics?.some((m) => m.field_available)
    );
  } else if (access.client) {
    let scoreQuery = access.client
      .from("scores")
      .select(
        "id, audit_id, user_id, category, weight, status, score, not_measured_reason, critical_count, high_count, medium_count, low_count, created_at"
      )
      .eq("audit_id", ctx.auditId);
    scoreQuery = applyDbOwnerFilter(scoreQuery, access, false);
    if (args.category) scoreQuery = scoreQuery.eq("category", args.category);

    let perfQuery = access.client
      .from("performance_metrics")
      .select("field_available")
      .eq("audit_id", ctx.auditId)
      .eq("field_available", true)
      .limit(1);
    perfQuery = applyDbOwnerFilter(perfQuery, access);

    const [scoreRes, perfRes, prevBaseline] = await Promise.all([
      scoreQuery,
      perfQuery,
      resolvePreviousBaselineAudit(access),
    ]);
    if (scoreRes.error) {
      throw new AskToolAccessError(
        "NOT_FOUND",
        404,
        "Unable to query scores under current security context."
      );
    }
    rawScores = (scoreRes.data ?? []) as PersistedScoreRow[];
    fieldDataAvailable = Boolean(perfRes.data && perfRes.data.length > 0);

    const filtered = args.category
      ? rawScores.filter((s) => s.category === args.category)
      : rawScores;

    const result: GetScoresResult = {
      tool: "getScores",
      auditId: ctx.auditId,
      targetUrl: access.auditMeta.target_url,
      overallScore: access.auditMeta.overall_score,
      scoringVersion: access.auditMeta.scoring_version,
      siteBlockerReason: access.auditMeta.site_blocker_reason,
      previousOverallScore: prevBaseline?.overall_score ?? null,
      fieldDataAvailable,
      cached: false,
      categoryScores: filtered.map((s) => ({
        category: s.category,
        status: s.status,
        score: s.score,
        weight: s.weight,
        notMeasuredReason: s.not_measured_reason,
        criticalCount: s.critical_count,
        highCount: s.high_count,
        mediumCount: s.medium_count,
        lowCount: s.low_count,
      })),
    };

    await writeRuntimeCache(ctx, cacheKey, result);
    return result;
  }

  const filtered = args.category
    ? rawScores.filter((s) => s.category === args.category)
    : rawScores;

  const prevBaseline = await resolvePreviousBaselineAudit(access);

  const result: GetScoresResult = {
    tool: "getScores",
    auditId: ctx.auditId,
    targetUrl: access.auditMeta.target_url,
    overallScore: access.auditMeta.overall_score,
    scoringVersion: access.auditMeta.scoring_version,
    siteBlockerReason: access.auditMeta.site_blocker_reason,
    previousOverallScore: prevBaseline?.overall_score ?? null,
    fieldDataAvailable,
    cached: false,
    categoryScores: filtered.map((s) => ({
      category: s.category,
      status: s.status,
      score: s.score,
      weight: s.weight,
      notMeasuredReason: s.not_measured_reason,
      criticalCount: s.critical_count,
      highCount: s.high_count,
      mediumCount: s.medium_count,
      lowCount: s.low_count,
    })),
  };

  await writeRuntimeCache(ctx, cacheKey, result);
  return result;
}

/**
 * Tool 4: Fixed parameterized read-only comparison between current audit and baseline audit.
 * Enforces ownership/RLS on BOTH current and comparison audit IDs.
 */
export async function executeGetComparisons(
  ctx: AskToolExecutionContext,
  rawArgs: Partial<GetComparisonsArgs> = {}
): Promise<GetComparisonsResult> {
  const parsed = GetComparisonsArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new AskToolAccessError(
      "INVALID_TOOL_ARGS",
      400,
      parsed.error.issues[0]?.message ?? "Invalid getComparisons arguments."
    );
  }
  const args = parsed.data;
  assertNoSqlInString(args.compareAuditId, "compareAuditId");

  const currentAccess = await verifyAuditToolAccess(ctx, ctx.auditId);
  const autoBaseline =
    args.compareAuditId || ctx.compareAuditId
      ? null
      : await resolvePreviousBaselineAudit(currentAccess);
  const requestedBaselineId =
    args.compareAuditId ?? ctx.compareAuditId ?? autoBaseline?.id ?? null;

  const cacheKey = buildTenantCacheKey(ctx, "getComparisons", {
    compareAuditId: requestedBaselineId,
    category: args.category ?? null,
    limit: args.limit,
  });
  const cachedHit = await readRuntimeCache<GetComparisonsResult>(ctx, cacheKey);
  if (cachedHit) {
    return { ...cachedHit, cached: true };
  }

  if (!requestedBaselineId || requestedBaselineId === ctx.auditId) {
    return {
      tool: "getComparisons",
      auditId: ctx.auditId,
      hasComparison: false,
      baselineAuditId: null,
      baselineTargetUrl: null,
      baselineCreatedAt: null,
      cached: false,
      overallDelta: null,
      categoryDeltas: [],
      resolvedFindings: [],
      introducedFindings: [],
      message:
        "No prior or comparison audit baseline exists in this workspace for this site.",
    };
  }

  const baselineAccess = await verifyAuditToolAccess(ctx, requestedBaselineId);

  let currentScores: PersistedScoreRow[] = [];
  let baselineScores: PersistedScoreRow[] = [];
  let currentFindings: PersistedFindingRow[] = [];
  let baselineFindings: PersistedFindingRow[] = [];

  if (currentAccess.mode === "snapshot" && ctx.snapshot) {
    currentScores = ctx.snapshot.scores;
    baselineScores = ctx.snapshot.comparisonScores ?? [];
    currentFindings = ctx.snapshot.findings;
    baselineFindings = ctx.snapshot.comparisonFindings ?? [];
  } else if (currentAccess.client && baselineAccess.client) {
    let csQ = currentAccess.client
      .from("scores")
      .select("category, score, status")
      .eq("audit_id", ctx.auditId);
    csQ = applyDbOwnerFilter(csQ, currentAccess, false);

    let bsQ = baselineAccess.client
      .from("scores")
      .select("category, score, status")
      .eq("audit_id", requestedBaselineId);
    bsQ = applyDbOwnerFilter(bsQ, baselineAccess, false);

    let cfQ = currentAccess.client
      .from("findings")
      .select("rule_id, page_url, severity, category, status")
      .eq("audit_id", ctx.auditId)
      .limit(200);
    cfQ = applyDbOwnerFilter(cfQ, currentAccess);

    let bfQ = baselineAccess.client
      .from("findings")
      .select("rule_id, page_url, severity, category, status")
      .eq("audit_id", requestedBaselineId)
      .limit(200);
    bfQ = applyDbOwnerFilter(bfQ, baselineAccess);

    const [csRes, bsRes, cfRes, bfRes] = await Promise.all([csQ, bsQ, cfQ, bfQ]);
    currentScores = (csRes.data ?? []) as PersistedScoreRow[];
    baselineScores = (bsRes.data ?? []) as PersistedScoreRow[];
    currentFindings = (cfRes.data ?? []) as PersistedFindingRow[];
    baselineFindings = (bfRes.data ?? []) as PersistedFindingRow[];
  }

  const baselineByCat = new Map(baselineScores.map((s) => [s.category, s.score]));
  const categoryDeltas = currentScores
    .filter((s) => !args.category || s.category === args.category)
    .map((s) => {
      const prev = baselineByCat.get(s.category) ?? null;
      const delta = s.score !== null && prev !== null ? s.score - prev : null;
      return {
        category: s.category,
        currentScore: s.score,
        baselineScore: prev,
        delta,
      };
    });

  const findingKey = (f: PersistedFindingRow) => `${f.rule_id}::${f.page_url}`;
  const currentOpen = currentFindings.filter((f) => (f.status ?? "open") === "open");
  const baselineOpen = baselineFindings.filter((f) => (f.status ?? "open") === "open");

  const currentKeys = new Set(currentOpen.map(findingKey));
  const baselineKeys = new Set(baselineOpen.map(findingKey));

  const resolvedFindings = baselineOpen
    .filter((f) => !currentKeys.has(findingKey(f)))
    .slice(0, args.limit)
    .map((f) => ({
      ruleId: f.rule_id,
      pageUrl: sanitizeUntrustedCrawledText(f.page_url, 220),
      severity: f.severity,
    }));

  const introducedFindings = currentOpen
    .filter((f) => !baselineKeys.has(findingKey(f)))
    .slice(0, args.limit)
    .map((f) => ({
      ruleId: f.rule_id,
      pageUrl: sanitizeUntrustedCrawledText(f.page_url, 220),
      severity: f.severity,
    }));

  const overallDelta =
    currentAccess.auditMeta.overall_score !== null &&
    baselineAccess.auditMeta.overall_score !== null
      ? currentAccess.auditMeta.overall_score - baselineAccess.auditMeta.overall_score
      : null;

  const result: GetComparisonsResult = {
    tool: "getComparisons",
    auditId: ctx.auditId,
    hasComparison: true,
    baselineAuditId: baselineAccess.auditMeta.id,
    baselineTargetUrl: baselineAccess.auditMeta.target_url,
    baselineCreatedAt: baselineAccess.auditMeta.created_at,
    cached: false,
    overallDelta,
    categoryDeltas,
    resolvedFindings,
    introducedFindings,
    message:
      overallDelta === null
        ? "Baseline audit retrieved, overall score delta unavailable because one run was unscored."
        : `Compared against baseline run (${baselineAccess.auditMeta.created_at.slice(0, 10)}): overall score delta ${overallDelta >= 0 ? "+" : ""}${overallDelta} pts.`,
  };

  await writeRuntimeCache(ctx, cacheKey, result);
  return result;
}
