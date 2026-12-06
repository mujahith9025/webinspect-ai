import type { SupabaseClient } from "@supabase/supabase-js";
import type { CategoryAnalysisSummary } from "@/analyzers/index";
import type { PsiCacheStore } from "@/analyzers/performance";
import type {
  AnalyzerFindingDraft,
  ImageProbeResult,
  LinkProbeResult,
  PerfResourceInsights,
  PerfStrategy,
  PsiMetricSnapshot,
  RenderedPageTelemetry,
  ScoringBreakdownLedger,
} from "@/analyzers/types";
import type {
  AuditJobRow,
  AuditLogLevel,
  AuditLogRecord,
  AuditLogStage,
  AuditStatus,
  ExtractedPageData,
  ExtractionImage,
  ExtractionLink,
  FrontierCheckpoint,
} from "@/features/crawler/types";
import type {
  ExtendedFindingSeverity,
  FindingCategory,
  HighlightRect,
} from "@/types/inspection";

export const ACTIVE_JOB_STATUSES: readonly AuditStatus[] = [
  "queued",
  "crawling",
  "analyzing",
  "scoring",
] as const;

export const TERMINAL_AUDIT_STATUSES: readonly AuditStatus[] = [
  "done",
  "partial",
  "failed",
  "cancelled",
] as const;

export function isTerminalAuditStatus(status: AuditStatus): boolean {
  return (TERMINAL_AUDIT_STATUSES as readonly string[]).includes(status);
}

export function isActiveAuditStatus(status: AuditStatus): boolean {
  return (ACTIVE_JOB_STATUSES as readonly string[]).includes(status);
}

/**
 * Exponential backoff delay for transient crawl/step retries.
 * Attempt 1 -> 1s, Attempt 2 -> 2s, Attempt 3 -> 4s, capped cleanly at maxMs (60s default).
 */
export function computeRetryDelayMs(
  attempt: number,
  baseMs = 1_000,
  maxMs = 60_000
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const raw = baseMs * 2 ** (safeAttempt - 1);
  return Math.min(maxMs, raw);
}

/**
 * Deterministic mapping from extracted page telemetry to persisted `pages.crawl_status`.
 */
export function mapExtractedPageToCrawlStatus(
  page: Pick<ExtractedPageData, "httpStatus" | "wordCount" | "title">
): "passed" | "warnings" | "error" {
  if (page.httpStatus >= 400 || page.httpStatus <= 0) {
    return "error";
  }
  if (page.wordCount < 50 || !page.title || page.title.trim().length === 0) {
    return "warnings";
  }
  return "passed";
}

export interface AuditRecord {
  id: string;
  project_id: string | null;
  org_id?: string | null;
  user_id: string | null;
  target_url: string;
  status: AuditStatus;
  progress: number;
  scoring_version: string;
  lighthouse_version: string;
  is_guest: boolean;
  guest_token_hash: string | null;
  max_pages: number;
  max_depth: number;
  pages_discovered: number;
  pages_crawled: number;
  pages_blocked: number;
  sitemap_urls?: string[];
  robots_txt_raw?: string | null;
  robots_txt_status?: number | null;
  llms_txt_probe?: unknown | null;
  overall_score: number | null;
  scoring_breakdown?: ScoringBreakdownLedger | null;
  site_blocker_reason?: string | null;
  error_code: string | null;
  blocked_reason: string | null;
  cancel_requested_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PersistedPageRow {
  id: string;
  audit_id: string;
  user_id: string | null;
  url: string;
  final_url: string | null;
  path: string;
  depth: number;
  http_status: number | null;
  crawl_status:
    | "queued"
    | "crawling"
    | "passed"
    | "warnings"
    | "critical"
    | "not_measured"
    | "error";
  render_mode: "static" | "browser";
  title: string | null;
  load_ms: number | null;
  redirect_chain: unknown[];
  response_headers: Record<string, string>;
  meta_description: string | null;
  meta_tags: Record<string, string>;
  canonical_url: string | null;
  robots_meta: string | null;
  x_robots_tag: string | null;
  headings: unknown[];
  structured_data: unknown[];
  visible_text: string | null;
  word_count: number;
  language: string | null;
  viewport: string | null;
  byte_size: number | null;
  error_reason: string | null;
  screenshot_path: string | null;
  in_sitemap?: boolean;
  static_visible_text?: string | null;
  static_word_count?: number | null;
  static_headings?: unknown[];
  raw_html?: string | null;
  rendered_metrics?: RenderedPageTelemetry | null;
  measured_at: string | null;
  created_at: string;
}

export interface PersistedFindingRow {
  id: string;
  audit_id: string;
  page_id: string | null;
  user_id: string | null;
  guest_token_hash?: string | null;
  rule_id: string;
  category: FindingCategory;
  severity: ExtendedFindingSeverity;
  confidence: "high" | "medium" | "low";
  effort: "quick" | "moderate" | "substantial";
  measurement_status: "measured" | "not_measured";
  is_scored: boolean;
  page_url: string;
  selector: string;
  snippet: string;
  highlight_token: string | null;
  screenshot_path: string | null;
  highlight_rect: HighlightRect | null;
  source_pages: string[];
  finding_fingerprint: string | null;
  evidence: string;
  why_it_matters: string;
  how_to_fix: string;
  code_patch: {
    language: "html" | "tsx" | "css" | "http" | "json";
    before: string;
    after: string;
  } | null;
  status?: "open" | "fixed" | "ignored" | "awaiting_verification";
  status_reason?: string | null;
  status_updated_at?: string | null;
  verified_at?: string | null;
  verify_outcome?: "passed" | "still_failing" | "not_measured" | "error" | null;
  verify_detail?: string | null;
  comment_count?: number;
  created_at: string;
}

export interface PersistedFindingCommentRow {
  id: string;
  finding_id: string;
  audit_id: string;
  user_id: string | null;
  guest_token_hash: string | null;
  author_label: string;
  body: string;
  created_at: string;
}

export interface PersistedScoreRow {
  id: string;
  audit_id: string;
  user_id: string | null;
  category: "seo" | "performance" | "accessibility" | "links" | "images" | "content";
  weight: number;
  status: "measured" | "not_measured";
  score: number | null;
  not_measured_reason: string | null;
  critical_count: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  created_at: string;
}

export interface PersistedPerformanceMetricRow {
  id: string;
  audit_id: string;
  page_id: string | null;
  user_id: string | null;
  guest_token_hash: string | null;
  target_url: string;
  strategy: PerfStrategy;
  status: "measured" | "not_measured";
  not_measured_reason: string | null;
  lighthouse_version: string | null;
  performance_score: number | null;
  lab_lcp_ms: number | null;
  lab_cls: number | null;
  lab_tbt_ms: number | null;
  lab_fcp_ms: number | null;
  lab_speed_index_ms: number | null;
  field_available: boolean;
  field_lcp_ms: number | null;
  field_inp_ms: number | null;
  field_cls: number | null;
  field_overall_category: string | null;
  resources: PerfResourceInsights;
  source: string;
  fetched_at: string | null;
  created_at: string;
}

export interface UpsertFindingInput extends AnalyzerFindingDraft {
  findingFingerprint: string;
  userId: string | null;
  guestTokenHash: string | null;
}

export interface PersistedLinkRow {
  id?: string;
  audit_id: string;
  page_id: string | null;
  user_id: string | null;
  source_url: string;
  target_url: string;
  anchor_text: string | null;
  is_external: boolean;
  rel: string[];
  nofollow: boolean;
  http_status: number | null;
  status: "ok" | "broken" | "redirect" | "not_measured";
}

export interface PersistedImageRow {
  id?: string;
  audit_id: string;
  page_id: string | null;
  user_id: string | null;
  src: string;
  alt_text: string | null;
  has_alt: boolean;
  width: number | null;
  height: number | null;
  byte_size: number | null;
  loading: string | null;
  status: "ok" | "missing_alt" | "broken" | "oversized" | "not_measured";
}

export interface UpsertPageInput {
  auditId: string;
  userId: string | null;
  depth: number;
  page: ExtractedPageData;
  crawlStatus?: PersistedPageRow["crawl_status"];
  errorReason?: string | null;
  rawHtml?: string | null;
  renderedMetrics?: RenderedPageTelemetry | null;
  screenshotPath?: string | null;
  inSitemap?: boolean;
  staticVisibleText?: string | null;
  staticWordCount?: number | null;
  staticHeadings?: unknown[];
}

export interface UpsertFailedPageInput {
  auditId: string;
  userId: string | null;
  url: string;
  path: string;
  depth: number;
  httpStatus?: number | null;
  errorReason: string;
}

export interface ClaimLeaseResult {
  claimed: boolean;
  audit: AuditRecord | null;
  job: AuditJobRow | null;
}

export interface ReclaimStaleJobsResult {
  reclaimedToQueued: number;
  markedFailed: number;
}

export interface PageStatusCounts {
  total: number;
  passed: number;
  warnings: number;
  critical?: number;
  error: number;
}

export interface AppendLogInput {
  audit_id: string;
  user_id?: string | null;
  guest_token_hash?: string | null;
  level: AuditLogLevel;
  stage: AuditLogStage;
  message: string;
  url?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditJobPatch {
  status?: AuditStatus;
  attempt_count?: number;
  max_attempts?: number;
  next_retry_at?: string | null;
  lease_owner?: string | null;
  lease_until?: string | null;
  last_error_code?: string | null;
  last_error_message?: string | null;
  checkpoint?: FrontierCheckpoint;
}

export interface AuditPersistenceStore {
  getAudit(auditId: string): Promise<AuditRecord | null>;
  getJob(auditId: string): Promise<AuditJobRow | null>;
  ensureJobForAudit(
    audit: AuditRecord,
    initialCheckpoint: FrontierCheckpoint
  ): Promise<AuditJobRow>;
  claimLease(
    auditId: string,
    workerId: string,
    leaseSeconds?: number
  ): Promise<ClaimLeaseResult>;
  renewLease(
    auditId: string,
    workerId: string,
    leaseSeconds?: number
  ): Promise<boolean>;
  releaseLease(
    auditId: string,
    workerId: string,
    patch?: AuditJobPatch
  ): Promise<AuditJobRow | null>;
  reclaimStaleJobs(nowIso?: string): Promise<ReclaimStaleJobsResult>;
  updateAudit(
    auditId: string,
    patch: Partial<AuditRecord>
  ): Promise<AuditRecord | null>;
  updateJob(auditId: string, patch: AuditJobPatch): Promise<AuditJobRow | null>;
  upsertPage(input: UpsertPageInput): Promise<{ id: string }>;
  upsertFailedPage(input: UpsertFailedPageInput): Promise<{ id: string }>;
  upsertLinks(
    auditId: string,
    pageId: string,
    userId: string | null,
    links: ExtractionLink[]
  ): Promise<number>;
  upsertImages(
    auditId: string,
    pageId: string,
    userId: string | null,
    images: ExtractionImage[]
  ): Promise<number>;
  appendLog(log: AppendLogInput): Promise<AuditLogRecord | null>;
  getPageCounts(auditId: string): Promise<PageStatusCounts>;
  listPages(auditId: string): Promise<PersistedPageRow[]>;
  listLogs(auditId: string, limit?: number): Promise<AuditLogRecord[]>;
  requestCancel(
    auditId: string
  ): Promise<{ audit: AuditRecord | null; job: AuditJobRow | null }>;
  resetForRetry(
    auditId: string,
    seedCheckpoint: FrontierCheckpoint
  ): Promise<{ audit: AuditRecord | null; job: AuditJobRow | null }>;
  upsertFindings?(
    auditId: string,
    findings: UpsertFindingInput[]
  ): Promise<PersistedFindingRow[]>;
  upsertScores?(
    auditId: string,
    userId: string | null,
    summaries: CategoryAnalysisSummary[]
  ): Promise<PersistedScoreRow[]>;
  listFindings?(auditId: string): Promise<PersistedFindingRow[]>;
  listScores?(auditId: string): Promise<PersistedScoreRow[]>;
  upsertPerformanceMetrics?(
    auditId: string,
    userId: string | null,
    guestTokenHash: string | null,
    metrics: PsiMetricSnapshot[]
  ): Promise<PersistedPerformanceMetricRow[]>;
  listPerformanceMetrics?(auditId: string): Promise<PersistedPerformanceMetricRow[]>;
  getPsiCacheStore?(): PsiCacheStore;
  listLinks?(auditId: string): Promise<PersistedLinkRow[]>;
  listImages?(auditId: string): Promise<PersistedImageRow[]>;
  listCommentsForAudit?(auditId: string): Promise<PersistedFindingCommentRow[]>;
  listIssueLinksForProject?(projectId: string): Promise<
    Array<{
      finding_id: string | null;
      rule_id: string;
      github_issue_number: number;
      github_issue_url: string;
      issue_state: "open" | "closed";
      sync_status:
        | "linked"
        | "awaiting_verification"
        | "fixed"
        | "repo_deleted"
        | "access_revoked";
    }>
  >;
  listAuditsForIdentity?(identity: {
    userId: string | null;
    guestTokenHash: string | null;
    projectId?: string | null;
    targetUrl?: string | null;
  }): Promise<AuditRecord[]>;
  uploadScreenshot?(params: {
    auditId: string;
    userId: string | null;
    guestTokenHash: string | null;
    pageId: string;
    pngBase64: string;
  }): Promise<string | null>;
  updatePageCrawlStatus?(
    auditId: string,
    pageId: string,
    crawlStatus: PersistedPageRow["crawl_status"]
  ): Promise<void>;
  updateLinkProbes?(
    auditId: string,
    probes: Map<string, LinkProbeResult>
  ): Promise<void>;
  updateImageProbes?(
    auditId: string,
    probes: Map<string, ImageProbeResult>
  ): Promise<void>;
  getOrgAuditAccess?(params: {
    orgId: string;
    projectId: string | null;
    userId: string;
  }): Promise<{
    allowed: boolean;
    role: "owner" | "admin" | "analyst" | "client_viewer" | null;
  }>;
}

export function buildEmptyCheckpoint(seedUrl: string): FrontierCheckpoint {
  let origin = seedUrl;
  try {
    origin = new URL(seedUrl).origin;
  } catch {
    origin = seedUrl;
  }
  return {
    seedUrl,
    origin,
    queue: [],
    visited: [],
    robotsBlocked: [],
    skippedCounts: {
      invalid_url: 0,
      cross_origin: 0,
      non_http_asset: 0,
      loop_calendar: 0,
      loop_filter_trap: 0,
      depth_exceeded: 0,
      robots_disallowed: 0,
    },
    sitemapsProcessed: [],
    totalDiscovered: 0,
  };
}

export function deduplicateLinksBatch(
  auditId: string,
  pageId: string,
  userId: string | null,
  links: ExtractionLink[]
): PersistedLinkRow[] {
  const byKey = new Map<string, PersistedLinkRow>();
  for (const link of links) {
    const key = `${auditId}\0${link.sourceUrl}\0${link.targetUrl}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        audit_id: auditId,
        page_id: pageId,
        user_id: userId,
        source_url: link.sourceUrl,
        target_url: link.targetUrl,
        anchor_text: link.anchorText ? link.anchorText.slice(0, 500) : null,
        is_external: link.isExternal,
        rel: link.rel ?? [],
        nofollow: Boolean(link.nofollow),
        http_status: null,
        status: "not_measured",
      });
    }
  }
  return Array.from(byKey.values());
}

export function deduplicateImagesBatch(
  auditId: string,
  pageId: string,
  userId: string | null,
  images: ExtractionImage[]
): PersistedImageRow[] {
  const byKey = new Map<string, PersistedImageRow>();
  for (const image of images) {
    const key = `${auditId}\0${pageId}\0${image.src}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        audit_id: auditId,
        page_id: pageId,
        user_id: userId,
        src: image.src,
        alt_text: image.altText,
        has_alt: Boolean(image.hasAlt),
        width: image.width ?? null,
        height: image.height ?? null,
        byte_size: null,
        loading: image.loading ?? null,
        status: image.hasAlt ? "not_measured" : "missing_alt",
      });
    }
  }
  return Array.from(byKey.values());
}

export interface SupabaseAuditStoreOptions {
  enableRealtimeBroadcast?: boolean;
}

export function createSupabaseAuditStore(
  adminClient: SupabaseClient,
  options: SupabaseAuditStoreOptions = {}
): AuditPersistenceStore {
  const enableRealtimeBroadcast = options.enableRealtimeBroadcast ?? true;

  async function broadcastEvent(
    auditId: string,
    event: string,
    payload: unknown
  ): Promise<void> {
    if (!enableRealtimeBroadcast || typeof adminClient.channel !== "function") {
      return;
    }
    try {
      const ch = adminClient.channel(`audit:${auditId}`);
      if (ch && typeof ch.httpSend === "function") {
        await ch.httpSend(event, payload);
      }
      if (ch && typeof adminClient.removeChannel === "function") {
        await adminClient.removeChannel(ch);
      }
    } catch {
      // Broadcast is best-effort; Postgres tables & Realtime postgres_changes remain authoritative.
    }
  }

  return {
    async getAudit(auditId) {
      const { data, error } = await adminClient
        .from("audits")
        .select("*")
        .eq("id", auditId)
        .maybeSingle();

      if (error || !data) {
        return null;
      }
      return data as AuditRecord;
    },

    async getJob(auditId) {
      const { data, error } = await adminClient
        .from("audit_jobs")
        .select("*")
        .eq("audit_id", auditId)
        .maybeSingle();

      if (error || !data) {
        return null;
      }
      return data as AuditJobRow;
    },

    async ensureJobForAudit(audit, initialCheckpoint) {
      const existing = await this.getJob(audit.id);
      if (existing) {
        return existing;
      }

      const { data, error } = await adminClient
        .from("audit_jobs")
        .upsert(
          {
            audit_id: audit.id,
            user_id: audit.user_id,
            guest_token_hash: audit.guest_token_hash,
            status: audit.status,
            attempt_count: 0,
            max_attempts: 3,
            checkpoint: initialCheckpoint,
          },
          { onConflict: "audit_id", ignoreDuplicates: true }
        )
        .select("*")
        .maybeSingle();

      if (!error && data) {
        return data as AuditJobRow;
      }

      const refetched = await this.getJob(audit.id);
      if (!refetched) {
        throw new Error(
          error?.message ?? `Failed to initialize audit_jobs row for ${audit.id}`
        );
      }
      return refetched;
    },

    async claimLease(auditId, workerId, leaseSeconds = 60) {
      const audit = await this.getAudit(auditId);
      if (!audit) {
        return { claimed: false, audit: null, job: null };
      }

      const existingJob = await this.getJob(auditId);
      if (!existingJob || isTerminalAuditStatus(audit.status)) {
        return { claimed: false, audit, job: existingJob };
      }

      if (existingJob.attempt_count >= existingJob.max_attempts) {
        return { claimed: false, audit, job: existingJob };
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const leaseUntilIso = new Date(
        now.getTime() + leaseSeconds * 1_000
      ).toISOString();

      const { data: claimed, error } = await adminClient
        .from("audit_jobs")
        .update({
          lease_owner: workerId,
          lease_until: leaseUntilIso,
        })
        .eq("audit_id", auditId)
        .in("status", [...ACTIVE_JOB_STATUSES])
        .or(`lease_until.is.null,lease_until.lt.${nowIso}`)
        .or(`next_retry_at.is.null,next_retry_at.lte.${nowIso}`)
        .select("*")
        .maybeSingle();

      if (error || !claimed) {
        return { claimed: false, audit, job: existingJob };
      }

      const claimedJob = claimed as AuditJobRow;
      if (claimedJob.attempt_count >= claimedJob.max_attempts) {
        const released = await this.releaseLease(auditId, workerId, {
          status: "failed",
          last_error_code: "MAX_ATTEMPTS_EXCEEDED",
          last_error_message: "Maximum crawl retry attempts exhausted.",
        });
        await this.updateAudit(auditId, {
          status: "failed",
          error_code: "MAX_ATTEMPTS_EXCEEDED",
          blocked_reason: "Maximum crawl retry attempts exhausted.",
          completed_at: nowIso,
        });
        return {
          claimed: false,
          audit: await this.getAudit(auditId),
          job: released,
        };
      }

      return { claimed: true, audit, job: claimedJob };
    },

    async renewLease(auditId, workerId, leaseSeconds = 60) {
      const leaseUntilIso = new Date(Date.now() + leaseSeconds * 1_000).toISOString();

      const { data, error } = await adminClient
        .from("audit_jobs")
        .update({ lease_until: leaseUntilIso })
        .eq("audit_id", auditId)
        .eq("lease_owner", workerId)
        .in("status", [...ACTIVE_JOB_STATUSES])
        .select("id")
        .maybeSingle();

      return !error && Boolean(data);
    },

    async releaseLease(auditId, workerId, patch = {}) {
      const { data, error } = await adminClient
        .from("audit_jobs")
        .update({
          ...patch,
          lease_owner: null,
          lease_until: null,
        })
        .eq("audit_id", auditId)
        .eq("lease_owner", workerId)
        .select("*")
        .maybeSingle();

      if (error || !data) {
        return null;
      }
      return data as AuditJobRow;
    },

    async reclaimStaleJobs(nowIso = new Date().toISOString()) {
      const { data: staleJobs, error } = await adminClient
        .from("audit_jobs")
        .select("*")
        .in("status", [...ACTIVE_JOB_STATUSES])
        .not("lease_until", "is", null)
        .lt("lease_until", nowIso);

      if (error || !staleJobs || staleJobs.length === 0) {
        return { reclaimedToQueued: 0, markedFailed: 0 };
      }

      let reclaimedToQueued = 0;
      let markedFailed = 0;

      for (const rawJob of staleJobs as AuditJobRow[]) {
        if (rawJob.attempt_count >= rawJob.max_attempts) {
          const { data: updated } = await adminClient
            .from("audit_jobs")
            .update({
              status: "failed",
              lease_owner: null,
              lease_until: null,
              last_error_code: "STALE_LEASE_EXHAUSTED",
              last_error_message:
                "Worker lease expired after reaching maximum retry attempts.",
            })
            .eq("id", rawJob.id)
            .eq("lease_until", rawJob.lease_until)
            .select("audit_id")
            .maybeSingle();

          if (updated) {
            await adminClient
              .from("audits")
              .update({
                status: "failed",
                error_code: "STALE_LEASE_EXHAUSTED",
                blocked_reason:
                  "Worker lease expired after reaching maximum retry attempts.",
                completed_at: nowIso,
              })
              .eq("id", rawJob.audit_id)
              .in("status", [...ACTIVE_JOB_STATUSES]);

            await this.appendLog({
              audit_id: rawJob.audit_id,
              user_id: rawJob.user_id,
              guest_token_hash: rawJob.guest_token_hash,
              level: "error",
              stage: "recovery",
              message:
                "Reclaimed expired worker lease and marked audit failed (max attempts reached).",
            });
            markedFailed += 1;
          }
        } else {
          const { data: updated } = await adminClient
            .from("audit_jobs")
            .update({
              lease_owner: null,
              lease_until: null,
            })
            .eq("id", rawJob.id)
            .eq("lease_until", rawJob.lease_until)
            .select("audit_id")
            .maybeSingle();

          if (updated) {
            await this.appendLog({
              audit_id: rawJob.audit_id,
              user_id: rawJob.user_id,
              guest_token_hash: rawJob.guest_token_hash,
              level: "warn",
              stage: "recovery",
              message:
                "Cleared expired worker lease so crawl can resume from last checkpoint.",
            });
            reclaimedToQueued += 1;
          }
        }
      }

      return { reclaimedToQueued, markedFailed };
    },

    async updateAudit(auditId, patch) {
      const { data, error } = await adminClient
        .from("audits")
        .update(patch)
        .eq("id", auditId)
        .select("*")
        .maybeSingle();

      if (error || !data) {
        return null;
      }
      const record = data as AuditRecord;
      await broadcastEvent(auditId, "audit_update", record);
      return record;
    },

    async updateJob(auditId, patch) {
      const { data, error } = await adminClient
        .from("audit_jobs")
        .update(patch)
        .eq("audit_id", auditId)
        .select("*")
        .maybeSingle();

      if (error || !data) {
        return null;
      }
      return data as AuditJobRow;
    },

    async upsertPage(input) {
      const {
        auditId,
        userId,
        depth,
        page,
        crawlStatus,
        errorReason,
        rawHtml,
        renderedMetrics,
        screenshotPath,
        inSitemap,
        staticVisibleText,
        staticWordCount,
        staticHeadings,
      } = input;
      const status = crawlStatus ?? mapExtractedPageToCrawlStatus(page);
      const nowIso = new Date().toISOString();
      const boundedHtml =
        typeof rawHtml === "string" && rawHtml.length > 512 * 1024
          ? rawHtml.slice(0, 512 * 1024)
          : (rawHtml ?? null);

      // Strip screenshot binary from JSONB metrics if already stored separately in bucket
      const persistedMetrics = renderedMetrics
        ? {
            ...renderedMetrics,
            screenshotPngBase64: undefined,
          }
        : undefined;

      const row: Record<string, unknown> = {
        audit_id: auditId,
        user_id: userId,
        url: page.url,
        final_url: page.finalUrl,
        path: page.path || "/",
        depth,
        http_status: page.httpStatus,
        crawl_status: status,
        render_mode: page.renderMode,
        title: page.title,
        load_ms: page.loadMs,
        redirect_chain: page.redirectChain,
        response_headers: page.headers,
        meta_description: page.metaDescription,
        meta_tags: page.metaTags,
        canonical_url: page.canonicalUrl,
        robots_meta: page.robotsMeta,
        x_robots_tag: page.xRobotsTag,
        headings: page.headings,
        structured_data: page.structuredData,
        visible_text: page.visibleText,
        word_count: page.wordCount,
        language: page.language,
        viewport: page.viewport,
        byte_size: page.byteSize,
        error_reason: errorReason ?? null,
        in_sitemap: Boolean(inSitemap),
        static_visible_text: staticVisibleText ?? null,
        static_word_count: staticWordCount ?? null,
        static_headings: staticHeadings ?? [],
        raw_html: boundedHtml,
        measured_at: nowIso,
      };
      if (persistedMetrics !== undefined) {
        row.rendered_metrics = persistedMetrics;
      }
      if (screenshotPath !== undefined) {
        row.screenshot_path = screenshotPath;
      }

      const { data, error } = await adminClient
        .from("pages")
        .upsert(row, { onConflict: "audit_id,url" })
        .select("*")
        .single();

      if (error || !data) {
        throw new Error(error?.message ?? `Failed to upsert page ${page.url}`);
      }

      await broadcastEvent(auditId, "page_update", data);
      return { id: data.id as string };
    },

    async upsertFailedPage(input) {
      const nowIso = new Date().toISOString();
      const row = {
        audit_id: input.auditId,
        user_id: input.userId,
        url: input.url,
        final_url: input.url,
        path: input.path || "/",
        depth: input.depth,
        http_status: input.httpStatus ?? null,
        crawl_status: "error" as const,
        render_mode: "static" as const,
        error_reason: input.errorReason,
        measured_at: nowIso,
      };

      const { data, error } = await adminClient
        .from("pages")
        .upsert(row, { onConflict: "audit_id,url" })
        .select("*")
        .single();

      if (error || !data) {
        throw new Error(error?.message ?? `Failed to upsert error page ${input.url}`);
      }

      await broadcastEvent(input.auditId, "page_update", data);
      return { id: data.id as string };
    },

    async upsertLinks(auditId, pageId, userId, links) {
      const rows = deduplicateLinksBatch(auditId, pageId, userId, links);
      if (rows.length === 0) {
        return 0;
      }

      const { error } = await adminClient
        .from("links")
        .upsert(rows, { onConflict: "audit_id,source_url,target_url" });

      if (error) {
        throw new Error(`Failed to upsert links: ${error.message}`);
      }

      return rows.length;
    },

    async upsertImages(auditId, pageId, userId, images) {
      const rows = deduplicateImagesBatch(auditId, pageId, userId, images);
      if (rows.length === 0) {
        return 0;
      }

      const { error } = await adminClient
        .from("images")
        .upsert(rows, { onConflict: "audit_id,page_id,src" });

      if (error) {
        throw new Error(`Failed to upsert images: ${error.message}`);
      }

      return rows.length;
    },

    async appendLog(log) {
      const { data, error } = await adminClient
        .from("audit_logs")
        .insert({
          audit_id: log.audit_id,
          user_id: log.user_id ?? null,
          guest_token_hash: log.guest_token_hash ?? null,
          level: log.level,
          stage: log.stage,
          message: log.message,
          url: log.url ?? null,
          metadata: log.metadata ?? {},
        })
        .select("*")
        .single();

      if (error || !data) {
        return null;
      }

      const record = data as AuditLogRecord;
      await broadcastEvent(log.audit_id, "audit_log", record);
      return record;
    },

    async getPageCounts(auditId) {
      const { data, error } = await adminClient
        .from("pages")
        .select("crawl_status")
        .eq("audit_id", auditId);

      if (error || !data) {
        return { total: 0, passed: 0, warnings: 0, critical: 0, error: 0 };
      }

      let passed = 0;
      let warnings = 0;
      let critical = 0;
      let errCount = 0;
      for (const row of data as Array<{ crawl_status: string }>) {
        if (row.crawl_status === "passed") passed += 1;
        else if (row.crawl_status === "warnings") warnings += 1;
        else if (row.crawl_status === "critical") critical += 1;
        else if (row.crawl_status === "error") errCount += 1;
      }

      return {
        total: data.length,
        passed,
        warnings,
        critical,
        error: errCount,
      };
    },

    async listPages(auditId) {
      const { data, error } = await adminClient
        .from("pages")
        .select("*")
        .eq("audit_id", auditId)
        .order("depth", { ascending: true })
        .order("created_at", { ascending: true });

      if (error || !data) {
        return [];
      }
      return data as PersistedPageRow[];
    },

    async listLogs(auditId, limit = 100) {
      const { data, error } = await adminClient
        .from("audit_logs")
        .select("*")
        .eq("audit_id", auditId)
        .order("created_at", { ascending: false })
        .limit(limit);

      if (error || !data) {
        return [];
      }
      return (data as AuditLogRecord[]).reverse();
    },

    async requestCancel(auditId) {
      const nowIso = new Date().toISOString();
      const currentAudit = await this.getAudit(auditId);
      const currentJob = await this.getJob(auditId);
      if (!currentAudit) {
        return { audit: null, job: null };
      }

      if (isTerminalAuditStatus(currentAudit.status)) {
        return { audit: currentAudit, job: currentJob };
      }

      const auditPatch: Partial<AuditRecord> = {
        cancel_requested_at: currentAudit.cancel_requested_at ?? nowIso,
      };

      // If not actively leased by a worker right now, transition immediately to cancelled.
      const hasActiveLease =
        currentJob?.lease_until && Date.parse(currentJob.lease_until) > Date.now();

      if (!hasActiveLease || currentAudit.status === "queued") {
        auditPatch.status = "cancelled";
        auditPatch.completed_at = nowIso;
      }

      const updatedAudit = await this.updateAudit(auditId, auditPatch);

      let updatedJob = currentJob;
      if (currentJob && (!hasActiveLease || currentJob.status === "queued")) {
        updatedJob = await this.updateJob(auditId, {
          status: "cancelled",
          lease_owner: null,
          lease_until: null,
          next_retry_at: null,
        });
      }

      await this.appendLog({
        audit_id: auditId,
        user_id: currentAudit.user_id,
        guest_token_hash: currentAudit.guest_token_hash,
        level: "warn",
        stage: "cancelled",
        message: hasActiveLease
          ? "Cancellation requested; worker will stop before next URL."
          : "Audit cancelled cleanly before execution.",
      });

      return { audit: updatedAudit, job: updatedJob };
    },

    async resetForRetry(auditId, seedCheckpoint) {
      const currentAudit = await this.getAudit(auditId);
      if (!currentAudit) {
        return { audit: null, job: null };
      }

      const currentJob = await this.ensureJobForAudit(currentAudit, seedCheckpoint);

      // Preserve already-crawled checkpoint if retrying from partial/failed/cancelled mid-run,
      // unless queue & visited are both empty or status failed at guard stage.
      const existingCheckpoint = currentJob.checkpoint;
      const hasResumableFrontier =
        existingCheckpoint &&
        Array.isArray(existingCheckpoint.queue) &&
        Array.isArray(existingCheckpoint.visited) &&
        (existingCheckpoint.visited.length > 0 ||
          (existingCheckpoint.queue.length > 0 && !currentAudit.error_code));

      const nextCheckpoint = hasResumableFrontier ? existingCheckpoint : seedCheckpoint;

      const updatedAudit = await this.updateAudit(auditId, {
        status: "queued",
        error_code: null,
        blocked_reason: null,
        cancel_requested_at: null,
        completed_at: null,
      });

      const updatedJob = await this.updateJob(auditId, {
        status: "queued",
        attempt_count: 0,
        next_retry_at: null,
        lease_owner: null,
        lease_until: null,
        last_error_code: null,
        last_error_message: null,
        checkpoint: nextCheckpoint,
      });

      await this.appendLog({
        audit_id: auditId,
        user_id: currentAudit.user_id,
        guest_token_hash: currentAudit.guest_token_hash,
        level: "info",
        stage: "recovery",
        message: hasResumableFrontier
          ? `Re-queued audit from checkpoint (${existingCheckpoint.visited.length} visited, ${existingCheckpoint.queue.length} queued).`
          : "Re-queued audit from seed URL.",
      });

      return { audit: updatedAudit, job: updatedJob };
    },

    async upsertFindings(auditId, findings) {
      if (findings.length === 0) return [];
      const deduped = new Map<string, Record<string, unknown>>();
      for (const f of findings) {
        const snippet =
          f.snippet.length > 500 ? `${f.snippet.slice(0, 497)}...` : f.snippet;
        deduped.set(f.findingFingerprint, {
          audit_id: auditId,
          page_id: f.pageId,
          user_id: f.userId,
          guest_token_hash: f.guestTokenHash,
          rule_id: f.ruleId,
          category: f.category,
          severity: f.severity,
          confidence: f.confidence,
          effort: f.effort,
          measurement_status: f.measurementStatus,
          is_scored: f.isScored,
          page_url: f.pageUrl,
          selector: f.selector,
          snippet,
          highlight_token: f.highlightToken ?? null,
          screenshot_path: f.screenshotPath ?? null,
          highlight_rect: f.highlightRect ?? null,
          source_pages: f.sourcePages ?? [],
          finding_fingerprint: f.findingFingerprint,
          evidence: f.evidence,
          why_it_matters: f.whyItMatters,
          how_to_fix: f.howToFix,
          code_patch: f.codePatch ?? null,
        });
      }

      const rows = Array.from(deduped.values());
      const { data, error } = await adminClient
        .from("findings")
        .upsert(rows, { onConflict: "audit_id,finding_fingerprint" })
        .select("*");

      if (error || !data) {
        throw new Error(`Failed to upsert findings: ${error?.message ?? "unknown"}`);
      }

      const persisted = data as PersistedFindingRow[];
      await broadcastEvent(auditId, "findings_batch", persisted);
      return persisted;
    },

    async upsertScores(auditId, userId, summaries) {
      const WEIGHT_MAP: Record<
        "seo" | "performance" | "accessibility" | "links" | "images" | "content",
        number
      > = {
        seo: 25,
        performance: 25,
        accessibility: 20,
        links: 10,
        images: 10,
        content: 10,
      };

      const rows = summaries
        .filter(
          (
            s
          ): s is CategoryAnalysisSummary & {
            category: keyof typeof WEIGHT_MAP;
          } => s.category !== "security" && s.category in WEIGHT_MAP
        )
        .map((s) => ({
          audit_id: auditId,
          user_id: userId,
          category: s.category,
          weight: WEIGHT_MAP[s.category],
          status: s.status,
          score: s.score ?? null,
          not_measured_reason: s.notMeasuredReason ?? null,
          critical_count: s.criticalCount,
          high_count: s.highCount,
          medium_count: s.mediumCount,
          low_count: s.lowCount + s.infoCount,
        }));

      if (rows.length === 0) return [];

      const { data, error } = await adminClient
        .from("scores")
        .upsert(rows, { onConflict: "audit_id,category" })
        .select("*");

      if (error || !data) {
        throw new Error(`Failed to upsert scores: ${error?.message ?? "unknown"}`);
      }

      const persisted = data as PersistedScoreRow[];
      await broadcastEvent(auditId, "analyzer_progress", persisted);
      return persisted;
    },

    async listFindings(auditId) {
      const { data, error } = await adminClient
        .from("findings")
        .select("*")
        .eq("audit_id", auditId)
        .order("created_at", { ascending: true });

      if (error || !data) return [];
      return data as PersistedFindingRow[];
    },

    async listScores(auditId) {
      const { data, error } = await adminClient
        .from("scores")
        .select("*")
        .eq("audit_id", auditId)
        .order("created_at", { ascending: true });

      if (error || !data) return [];
      return data as PersistedScoreRow[];
    },

    async uploadScreenshot({ auditId, userId, guestTokenHash, pageId, pngBase64 }) {
      if (!pngBase64 || typeof adminClient.storage?.from !== "function") {
        return null;
      }
      const ownerPrefix = userId ? userId : `guest/${guestTokenHash ?? "anonymous"}`;
      const objectPath = `${ownerPrefix}/${auditId}/${pageId}.png`;
      const bytes = Buffer.from(pngBase64, "base64");

      const { error: uploadErr } = await adminClient.storage
        .from("audit-screenshots")
        .upload(objectPath, bytes, {
          contentType: "image/png",
          upsert: true,
        });

      if (uploadErr) {
        return null;
      }

      await adminClient
        .from("pages")
        .update({ screenshot_path: objectPath })
        .eq("id", pageId)
        .eq("audit_id", auditId);

      return objectPath;
    },

    async updatePageCrawlStatus(auditId, pageId, crawlStatus) {
      const { data } = await adminClient
        .from("pages")
        .update({ crawl_status: crawlStatus })
        .eq("id", pageId)
        .eq("audit_id", auditId)
        .select("*")
        .maybeSingle();

      if (data) {
        await broadcastEvent(auditId, "page_update", data);
      }
    },

    async updateLinkProbes(auditId, probes) {
      for (const [baseTarget, probe] of probes.entries()) {
        await adminClient
          .from("links")
          .update({
            http_status: probe.statusCode,
            status: probe.outcome,
            redirect_hops: probe.redirectChain,
            error_reason: probe.errorReason ?? null,
          })
          .eq("audit_id", auditId)
          .or(`target_url.eq.${baseTarget},target_url.like.${baseTarget}#%`);
      }
    },

    async updateImageProbes(auditId, probes) {
      for (const [src, probe] of probes.entries()) {
        const patch: Record<string, unknown> = {
          byte_size: probe.byteSize,
        };
        if (probe.broken) {
          patch.status = "broken";
        } else if (probe.byteSize && probe.byteSize > 200 * 1024) {
          patch.status = "oversized";
        }
        await adminClient
          .from("images")
          .update(patch)
          .eq("audit_id", auditId)
          .eq("src", src);
      }
    },

    async upsertPerformanceMetrics(auditId, userId, guestTokenHash, metrics) {
      if (metrics.length === 0) return [];
      const rows = metrics.map((m) => ({
        audit_id: auditId,
        page_id: m.pageId,
        user_id: userId,
        guest_token_hash: guestTokenHash,
        target_url: m.targetUrl,
        strategy: m.strategy,
        status: m.status,
        not_measured_reason: m.notMeasuredReason,
        lighthouse_version: m.lighthouseVersion,
        performance_score: m.performanceScore,
        lab_lcp_ms: m.lab.lcpMs,
        lab_cls: m.lab.cls,
        lab_tbt_ms: m.lab.tbtMs,
        lab_fcp_ms: m.lab.fcpMs,
        lab_speed_index_ms: m.lab.speedIndexMs,
        field_available: m.field.available,
        field_lcp_ms: m.field.lcpMs,
        field_inp_ms: m.field.inpMs,
        field_cls: m.field.cls,
        field_overall_category: m.field.overallCategory,
        resources: m.resources,
        source: m.source,
        fetched_at: m.fetchedAt ?? new Date().toISOString(),
      }));

      const { data, error } = await adminClient
        .from("performance_metrics")
        .upsert(rows, { onConflict: "audit_id,target_url,strategy" })
        .select("*");

      if (error || !data) {
        throw new Error(
          `Failed to upsert performance metrics: ${error?.message ?? "unknown"}`
        );
      }

      const persisted = data as PersistedPerformanceMetricRow[];
      await broadcastEvent(auditId, "performance_metrics", persisted);
      return persisted;
    },

    async listPerformanceMetrics(auditId) {
      const { data, error } = await adminClient
        .from("performance_metrics")
        .select("*")
        .eq("audit_id", auditId)
        .order("created_at", { ascending: true });

      if (error || !data) return [];
      return data as PersistedPerformanceMetricRow[];
    },

    getPsiCacheStore() {
      return {
        async get(cacheKey) {
          const { data, error } = await adminClient
            .from("psi_cache")
            .select("payload, lighthouse_version, fetched_at, expires_at")
            .eq("cache_key", cacheKey)
            .gt("expires_at", new Date().toISOString())
            .maybeSingle();

          if (error || !data) return null;
          return {
            payload: data.payload,
            lighthouseVersion: data.lighthouse_version ?? null,
            fetchedAt: data.fetched_at,
          };
        },
        async set({
          cacheKey,
          targetUrl,
          strategy,
          lighthouseVersion,
          payload,
          ttlSeconds,
        }) {
          const now = Date.now();
          const expiresAt = new Date(now + ttlSeconds * 1000).toISOString();
          await adminClient.from("psi_cache").upsert(
            {
              cache_key: cacheKey,
              target_url: targetUrl,
              strategy,
              lighthouse_version: lighthouseVersion,
              payload,
              fetched_at: new Date(now).toISOString(),
              expires_at: expiresAt,
            },
            { onConflict: "cache_key" }
          );
        },
      };
    },

    async listLinks(auditId) {
      const { data, error } = await adminClient
        .from("links")
        .select("*")
        .eq("audit_id", auditId)
        .order("created_at", { ascending: true });
      if (error || !data) return [];
      return data as PersistedLinkRow[];
    },

    async listImages(auditId) {
      const { data, error } = await adminClient
        .from("images")
        .select("*")
        .eq("audit_id", auditId)
        .order("created_at", { ascending: true });
      if (error || !data) return [];
      return data as PersistedImageRow[];
    },

    async listCommentsForAudit(auditId) {
      const { data, error } = await adminClient
        .from("finding_comments")
        .select("*")
        .eq("audit_id", auditId)
        .order("created_at", { ascending: true });
      if (error || !data) return [];
      return data as PersistedFindingCommentRow[];
    },

    async listIssueLinksForProject(projectId) {
      const { data, error } = await adminClient
        .from("issue_links")
        .select(
          "finding_id, rule_id, github_issue_number, github_issue_url, issue_state, sync_status"
        )
        .eq("project_id", projectId);
      if (error || !data) return [];
      return data as Array<{
        finding_id: string | null;
        rule_id: string;
        github_issue_number: number;
        github_issue_url: string;
        issue_state: "open" | "closed";
        sync_status:
          | "linked"
          | "awaiting_verification"
          | "fixed"
          | "repo_deleted"
          | "access_revoked";
      }>;
    },

    async listAuditsForIdentity(identity) {
      if (!identity.userId && !identity.guestTokenHash) return [];
      let query = adminClient
        .from("audits")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(30);

      if (identity.userId) {
        query = query.eq("user_id", identity.userId);
      } else if (identity.guestTokenHash) {
        query = query.eq("guest_token_hash", identity.guestTokenHash);
      }

      if (identity.projectId) {
        query = query.eq("project_id", identity.projectId);
      } else if (identity.targetUrl) {
        query = query.eq("target_url", identity.targetUrl);
      }

      const { data, error } = await query;
      if (error || !data) return [];
      return data as AuditRecord[];
    },

    async getOrgAuditAccess({ orgId, projectId, userId }) {
      const { data: mem } = await adminClient
        .from("organization_members")
        .select("role")
        .eq("org_id", orgId)
        .eq("user_id", userId)
        .maybeSingle();

      const role =
        (mem?.role as "owner" | "admin" | "analyst" | "client_viewer" | undefined) ??
        null;
      if (!role) return { allowed: false, role: null };
      if (role !== "client_viewer") return { allowed: true, role };
      if (!projectId) return { allowed: false, role };

      const { data: project } = await adminClient
        .from("projects")
        .select("folder_id")
        .eq("id", projectId)
        .eq("org_id", orgId)
        .maybeSingle();

      const folderId = (project?.folder_id as string | null) ?? null;
      if (!folderId) return { allowed: false, role };

      const { data: assign } = await adminClient
        .from("client_folder_members")
        .select("id")
        .eq("org_id", orgId)
        .eq("folder_id", folderId)
        .eq("user_id", userId)
        .maybeSingle();

      return { allowed: Boolean(assign), role };
    },
  };
}

export interface AuditAccessIdentity {
  userId: string | null;
  guestTokenHash: string | null;
}

export type AuthorizeAuditAccessResult =
  | {
      ok: true;
      audit: AuditRecord;
      orgRole: "owner" | "admin" | "analyst" | "client_viewer" | null;
    }
  | {
      ok: false;
      status: 401 | 403 | 404;
      code: "AUTH_REQUIRED" | "FORBIDDEN" | "NOT_FOUND";
    };

/**
 * Verifies that an authenticated user (personal owner or authorized org member)
 * or guest cookie owns or can access the requested audit.
 */
export async function authorizeAuditAccess(
  store: AuditPersistenceStore,
  auditId: string,
  identity: AuditAccessIdentity,
  options?: { requireWrite?: boolean }
): Promise<AuthorizeAuditAccessResult> {
  if (!identity.userId && !identity.guestTokenHash) {
    return { ok: false, status: 401, code: "AUTH_REQUIRED" };
  }

  const audit = await store.getAudit(auditId);
  if (!audit) {
    return { ok: false, status: 404, code: "NOT_FOUND" };
  }

  if (audit.org_id) {
    if (!identity.userId || !store.getOrgAuditAccess) {
      return { ok: false, status: 404, code: "NOT_FOUND" };
    }
    const orgAccess = await store.getOrgAuditAccess({
      orgId: audit.org_id,
      projectId: audit.project_id,
      userId: identity.userId,
    });
    if (!orgAccess.allowed) {
      return { ok: false, status: 404, code: "NOT_FOUND" };
    }
    if (options?.requireWrite && orgAccess.role === "client_viewer") {
      return { ok: false, status: 403, code: "FORBIDDEN" };
    }
    return { ok: true, audit, orgRole: orgAccess.role };
  }

  const isOwner = Boolean(identity.userId) && audit.user_id === identity.userId;
  const isMatchingGuest =
    Boolean(identity.guestTokenHash) &&
    audit.guest_token_hash === identity.guestTokenHash;

  if (!isOwner && !isMatchingGuest) {
    return { ok: false, status: 404, code: "NOT_FOUND" };
  }

  return { ok: true, audit, orgRole: null };
}
