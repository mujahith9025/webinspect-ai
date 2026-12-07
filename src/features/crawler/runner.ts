import { probeSitemapEntriesForSeo, runAllPhase4Analyzers } from "@/analyzers/index";
import type { PerformanceRunOptions } from "@/analyzers/performance";
import type {
  AnalyzedPageInput,
  AnalyzerSiteContext,
  RenderedPageTelemetry,
  ScoringBreakdownLedger,
} from "@/analyzers/types";
import { probeLlmsTxtFiles } from "@/features/ai-readiness/probes";
import { renderPageInSandbox } from "@/features/crawler/browser-render";
import {
  createInitialCheckpoint,
  createPerHostLimiter,
  enqueueDiscoveredUrls,
} from "@/features/crawler/discovery";
import { assessJsDependency, extractPageData } from "@/features/crawler/extract";
import { guardTargetUrl, pinnedFetch } from "@/features/crawler/guard";
import {
  type AuditPersistenceStore,
  type AuditRecord,
  computeRetryDelayMs,
  isTerminalAuditStatus,
} from "@/features/crawler/jobs";
import { fetchAndParseRobots } from "@/features/crawler/robots";
import { discoverSitemapUrls } from "@/features/crawler/sitemap";
import {
  CRAWLER_USER_AGENT,
  DEFAULT_CRAWLER_LIMITS,
  type AuditJobRow,
  type AuditStatus,
  type CrawlerLimits,
  type FrontierCheckpoint,
  type GuardOptions,
  type RobotsEvaluation,
  type StepRunResult,
} from "@/features/crawler/types";

export interface RunCrawlStepOptions {
  store: AuditPersistenceStore;
  auditId: string;
  workerId: string;
  batchSize?: number;
  leaseSeconds?: number;
  guardOptions?: GuardOptions;
  limits?: Partial<CrawlerLimits>;
  useVercelSandbox?: boolean;
  retryBaseDelayMs?: number;
  /** Capture live Chromium axe-core, tap targets, focus & screenshots on every crawled page. */
  collectRenderedTelemetry?: boolean;
  /** Run all analyzers + Phase 5 PSI/scoring upon crawl completion (defaults to true when store supports finding persistence). */
  runAnalyzers?: boolean;
  /** Optional Phase 5 PageSpeed Insights overrides (timeouts, mock fetchFn, etc.). */
  performanceOptions?: PerformanceRunOptions;
  /** Optional soft wall-clock budget (ms) before yielding cleanly mid-crawl for Fluid Compute checkpoints. */
  softTimeBudgetMs?: number;
}

export interface RunCrawlToCompletionOptions extends RunCrawlStepOptions {
  maxSteps?: number;
  pollBackoffMs?: number;
}

const GUARD_BLOCK_CODES = new Set<string>([
  "URL_REQUIRED",
  "INVALID_URL_SYNTAX",
  "UNSUPPORTED_SCHEME",
  "DISALLOWED_PORT",
  "CREDENTIALS_NOT_ALLOWED",
  "TARGET_BLOCKED_SSRF",
  "TOO_MANY_REDIRECTS",
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeOriginFromUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return rawUrl;
  }
}

function safePathFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.pathname || "/"}${parsed.search}`;
  } catch {
    return "/";
  }
}

function createPermissiveRobotsEvaluation(origin: string): RobotsEvaluation {
  return {
    fetched: false,
    statusCode: null,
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

function resolveEffectiveLimits(
  audit: AuditRecord,
  overrides?: Partial<CrawlerLimits>
): CrawlerLimits {
  return {
    maxPages: overrides?.maxPages ?? audit.max_pages ?? DEFAULT_CRAWLER_LIMITS.maxPages,
    maxDepth: overrides?.maxDepth ?? audit.max_depth ?? DEFAULT_CRAWLER_LIMITS.maxDepth,
    respectRobots: overrides?.respectRobots ?? DEFAULT_CRAWLER_LIMITS.respectRobots,
    perHostDelayMs: overrides?.perHostDelayMs ?? DEFAULT_CRAWLER_LIMITS.perHostDelayMs,
    requestTimeoutMs:
      overrides?.requestTimeoutMs ?? DEFAULT_CRAWLER_LIMITS.requestTimeoutMs,
    maxResponseBytes:
      overrides?.maxResponseBytes ?? DEFAULT_CRAWLER_LIMITS.maxResponseBytes,
  };
}

function computeCrawlProgress(
  crawledCount: number,
  discoveredCount: number,
  maxPages: number
): number {
  const denom = Math.max(1, Math.min(maxPages, Math.max(discoveredCount, 1)));
  return Math.min(80, Math.max(5, Math.round((crawledCount / denom) * 75) + 5));
}

function makeStepResult(
  auditId: string,
  status: AuditStatus,
  pagesProcessedInBatch: number,
  pagesDiscovered: number,
  pagesCrawled: number,
  remainingInQueue: number,
  blockedReason: string | null
): StepRunResult {
  return {
    auditId,
    status,
    pagesProcessedInBatch,
    pagesDiscovered,
    pagesCrawled,
    remainingInQueue,
    blockedReason,
    completed: isTerminalAuditStatus(status),
  };
}

async function finalizeAnalyzingScoringDone(params: {
  store: AuditPersistenceStore;
  audit: AuditRecord;
  job: AuditJobRow;
  workerId: string;
  checkpoint: FrontierCheckpoint;
  pagesBlocked: number;
  pagesProcessedInBatch: number;
  runAnalyzers: boolean;
  guardOptions?: GuardOptions;
  robots?: RobotsEvaluation;
  performanceOptions?: PerformanceRunOptions;
}): Promise<StepRunResult> {
  const {
    store,
    audit,
    workerId,
    checkpoint,
    pagesBlocked,
    pagesProcessedInBatch,
    runAnalyzers,
    guardOptions,
    robots,
    performanceOptions,
  } = params;
  const auditId = audit.id;

  const cleanCheckpoint: FrontierCheckpoint =
    checkpoint.queue.length > 0 ? { ...checkpoint, queue: [] } : checkpoint;

  if (audit.status === "crawling" || audit.status === "queued") {
    await store.updateJob(auditId, {
      status: "analyzing",
      checkpoint: cleanCheckpoint,
    });
    await store.updateAudit(auditId, {
      status: "analyzing",
      progress: 85,
      pages_discovered: cleanCheckpoint.totalDiscovered,
      pages_crawled: cleanCheckpoint.visited.length,
      pages_blocked: pagesBlocked,
    });
    await store.appendLog({
      audit_id: auditId,
      user_id: audit.user_id,
      guest_token_hash: audit.guest_token_hash,
      level: "info",
      stage: "analyzing",
      message: `Crawl frontier complete (${cleanCheckpoint.visited.length} page(s) visited). Running Phase 4–5 analyzers & telemetry.`,
    });
  }

  let totalFindingsCount = 0;
  let psiFailureOccurred = false;
  let computedBreakdown: ScoringBreakdownLedger | null = null;
  let computedLighthouseVersion: string | null = null;

  if (runAnalyzers) {
    const persistedPages = await store.listPages(auditId);
    const analyzablePages = persistedPages.filter(
      (p) => p.crawl_status !== "error" && (p.http_status ?? 200) < 400
    );

    if (analyzablePages.length > 0) {
      const pageIdByUrl = new Map<string, string>();
      const screenshotByUrl = new Map<string, string | null>();
      const analyzedInputs: AnalyzedPageInput[] = analyzablePages.map((row) => {
        pageIdByUrl.set(row.url, row.id);
        screenshotByUrl.set(row.url, row.screenshot_path ?? null);

        const rawHtml =
          row.raw_html ??
          `<!doctype html><html lang="${row.language ?? ""}"><head><title>${row.title ?? ""}</title></head><body><main>${row.visible_text ?? ""}</main></body></html>`;

        const extracted = extractPageData({
          url: row.url,
          finalUrl: row.final_url || row.url,
          httpStatus: row.http_status ?? 200,
          redirectChain: Array.isArray(row.redirect_chain)
            ? (row.redirect_chain as AnalyzedPageInput["redirectChain"])
            : [],
          headers: row.response_headers ?? {},
          html: rawHtml,
          renderMode: row.render_mode ?? "static",
          loadMs: row.load_ms ?? 0,
          byteSize: row.byte_size ?? Buffer.byteLength(rawHtml, "utf8"),
        });

        return {
          auditId,
          pageId: row.id,
          url: row.url,
          finalUrl: row.final_url || row.url,
          httpStatus: row.http_status ?? 200,
          headers: row.response_headers ?? {},
          redirectChain: extracted.redirectChain,
          html: rawHtml,
          byteSize: extracted.byteSize,
          renderMode: row.render_mode ?? "static",
          screenshotPath: row.screenshot_path ?? null,
          renderedMetrics:
            row.rendered_metrics && Array.isArray(row.rendered_metrics.axeViolations)
              ? row.rendered_metrics
              : null,
          extracted,
        };
      });

      const sitemapUrlsToCheck = cleanCheckpoint.visited
        .slice(0, 25)
        .filter((u) => !cleanCheckpoint.robotsBlocked.includes(u));
      const sitemapEntries =
        sitemapUrlsToCheck.length > 0 && cleanCheckpoint.sitemapsProcessed.length > 0
          ? await probeSitemapEntriesForSeo(sitemapUrlsToCheck, guardOptions, 15)
          : [];

      const siteContext: AnalyzerSiteContext = {
        auditId,
        origin: cleanCheckpoint.origin || safeOriginFromUrl(audit.target_url),
        pages: analyzedInputs,
        robotsTxt: robots
          ? {
              fetched: robots.fetched,
              statusCode: robots.statusCode,
              allowSeed: robots.allowSeed,
              sitemaps: robots.sitemaps,
              blockReason: robots.blockReason,
            }
          : undefined,
        sitemapStatus:
          cleanCheckpoint.sitemapsProcessed.length > 0
            ? {
                present: true,
                entries: sitemapEntries,
              }
            : { present: false, entries: [] },
        guardOptions,
      };

      const resolvedPerfOptions: PerformanceRunOptions = {
        ...performanceOptions,
        cacheStore: performanceOptions?.cacheStore ?? store.getPsiCacheStore?.(),
      };

      const suiteResult = await runAllPhase4Analyzers(siteContext, {
        performanceOptions: resolvedPerfOptions,
        onCategoryComplete: async (summary, categoryFindings) => {
          if (categoryFindings.length > 0 && store.upsertFindings) {
            await store.upsertFindings(
              auditId,
              categoryFindings.map((f) => ({
                ...f,
                pageId: f.pageId ?? pageIdByUrl.get(f.pageUrl) ?? null,
                screenshotPath:
                  f.screenshotPath ?? screenshotByUrl.get(f.pageUrl) ?? null,
                userId: audit.user_id,
                guestTokenHash: audit.guest_token_hash,
              }))
            );
          }

          if (summary.category !== "security" && store.upsertScores) {
            await store.upsertScores(auditId, audit.user_id, [summary]);
          }

          totalFindingsCount += categoryFindings.length;
          await store.appendLog({
            audit_id: auditId,
            user_id: audit.user_id,
            guest_token_hash: audit.guest_token_hash,
            level: summary.criticalCount > 0 ? "warn" : "info",
            stage: "analyzing",
            message:
              summary.status === "not_measured"
                ? `[${summary.category}] NOT MEASURED: ${summary.notMeasuredReason}`
                : summary.category === "security"
                  ? `[security] Passive header hygiene: ${summary.totalFindings} unscored informational note(s).`
                  : `[${summary.category}] ${summary.totalFindings} finding(s) (${summary.criticalCount} critical, ${summary.highCount} high, ${summary.mediumCount} medium).`,
            metadata: {
              category: summary.category,
              status: summary.status,
              counts: summary,
            },
          });
        },
      });

      psiFailureOccurred = suiteResult.psiFailureOccurred;
      computedBreakdown = suiteResult.scoringBreakdown;
      computedLighthouseVersion = suiteResult.lighthouseVersion;

      if (suiteResult.performanceMetrics.length > 0 && store.upsertPerformanceMetrics) {
        await store.upsertPerformanceMetrics(
          auditId,
          audit.user_id,
          audit.guest_token_hash,
          suiteResult.performanceMetrics
        );
      }

      if (store.upsertScores) {
        await store.upsertScores(
          auditId,
          audit.user_id,
          suiteResult.categorySummaries.filter((s) => s.category !== "security")
        );
      }

      await store.updateLinkProbes?.(auditId, suiteResult.linkProbes);
      await store.updateImageProbes?.(auditId, suiteResult.imageProbes);

      // Update per-page crawl_status based on scored findings so PageField reflects critical/warnings accurately
      if (store.updatePageCrawlStatus) {
        const pageSeverities = new Map<string, Set<string>>();
        for (const f of suiteResult.findings) {
          if (!f.isScored) continue;
          const set = pageSeverities.get(f.pageUrl) ?? new Set<string>();
          set.add(f.severity);
          pageSeverities.set(f.pageUrl, set);
        }

        for (const p of analyzablePages) {
          const sevs = pageSeverities.get(p.url);
          let nextCrawlStatus = p.crawl_status;
          if (sevs?.has("critical")) {
            nextCrawlStatus = "critical";
          } else if (sevs?.has("high") || sevs?.has("medium")) {
            nextCrawlStatus = "warnings";
          } else {
            nextCrawlStatus = "passed";
          }
          if (nextCrawlStatus !== p.crawl_status) {
            await store.updatePageCrawlStatus(auditId, p.id, nextCrawlStatus);
          }
        }
      }
    }
  }

  const counts = await store.getPageCounts(auditId);

  if (audit.status !== "scoring") {
    await store.updateJob(auditId, { status: "scoring" });
    await store.updateAudit(auditId, {
      status: "scoring",
      progress: 92,
    });
    await store.appendLog({
      audit_id: auditId,
      user_id: audit.user_id,
      guest_token_hash: audit.guest_token_hash,
      level: "info",
      stage: "scoring",
      message: `Analysis complete (${totalFindingsCount} finding(s); ${counts.passed} passed, ${counts.warnings} warnings, ${counts.error} critical/error pages, ${pagesBlocked} blocked).`,
    });
  }

  const succeededPages = counts.passed + counts.warnings + (counts.critical ?? 0);
  let finalStatus: AuditStatus = "done";
  let blockedReason: string | null = audit.blocked_reason ?? null;

  if (succeededPages === 0 && (counts.error > 0 || pagesBlocked > 0)) {
    finalStatus = "failed";
    blockedReason =
      blockedReason ?? "All crawled pages failed or were blocked during inspection.";
  } else if (counts.error > 0 || pagesBlocked > 0 || psiFailureOccurred) {
    finalStatus = "partial";
  }

  const nowIso = new Date().toISOString();
  await store.updateAudit(auditId, {
    status: finalStatus,
    progress: 100,
    pages_discovered: cleanCheckpoint.totalDiscovered,
    pages_crawled: cleanCheckpoint.visited.length,
    pages_blocked: pagesBlocked,
    blocked_reason: blockedReason,
    ...(computedBreakdown
      ? {
          overall_score: computedBreakdown.overallScore,
          scoring_version: computedBreakdown.scoringVersion,
          lighthouse_version: computedLighthouseVersion ?? "not-measured",
          scoring_breakdown: computedBreakdown,
          site_blocker_reason: computedBreakdown.siteBlockerReason,
        }
      : {}),
    completed_at: nowIso,
  });

  await store.releaseLease(auditId, workerId, {
    status: finalStatus,
    checkpoint: cleanCheckpoint,
    next_retry_at: null,
    last_error_code: null,
    last_error_message: null,
  });

  await store.appendLog({
    audit_id: auditId,
    user_id: audit.user_id,
    guest_token_hash: audit.guest_token_hash,
    level:
      finalStatus === "failed" ? "error" : finalStatus === "partial" ? "warn" : "info",
    stage: finalStatus,
    message: `Audit completed with status '${finalStatus}' (${cleanCheckpoint.visited.length} crawled, ${counts.passed} passed, ${counts.warnings} warnings, ${counts.error} error, ${pagesBlocked} blocked).`,
  });

  return makeStepResult(
    auditId,
    finalStatus,
    pagesProcessedInBatch,
    cleanCheckpoint.totalDiscovered,
    cleanCheckpoint.visited.length,
    0,
    blockedReason
  );
}

/**
 * Executes a single bounded crawl step under a lease, persisting progress after each page
 * so worker interruption mid-batch can resume cleanly without duplicate rows.
 */
export async function runCrawlStep(
  options: RunCrawlStepOptions
): Promise<StepRunResult> {
  const {
    store,
    auditId,
    workerId,
    batchSize = 5,
    leaseSeconds = 60,
    guardOptions,
    limits: limitOverrides,
    useVercelSandbox,
    retryBaseDelayMs = 1_000,
    collectRenderedTelemetry = false,
    runAnalyzers = typeof store.upsertFindings === "function",
    performanceOptions,
    softTimeBudgetMs,
  } = options;
  const stepStartedAtMs = Date.now();

  const existingAudit = await store.getAudit(auditId);
  if (!existingAudit) {
    return makeStepResult(auditId, "failed", 0, 0, 0, 0, "Audit not found.");
  }

  if (!isTerminalAuditStatus(existingAudit.status)) {
    const existingJob = await store.getJob(auditId);
    if (!existingJob) {
      const origin = safeOriginFromUrl(existingAudit.target_url);
      await store.ensureJobForAudit(
        existingAudit,
        createInitialCheckpoint(existingAudit.target_url, origin)
      );
    }
  }

  const claim = await store.claimLease(auditId, workerId, leaseSeconds);
  if (!claim.claimed || !claim.audit || !claim.job) {
    const currentAudit = claim.audit ?? existingAudit;
    const currentJob = claim.job ?? (await store.getJob(auditId));
    return makeStepResult(
      auditId,
      currentAudit.status,
      0,
      currentAudit.pages_discovered,
      currentAudit.pages_crawled,
      currentJob?.checkpoint?.queue?.length ?? 0,
      currentAudit.blocked_reason
    );
  }

  let audit = claim.audit;
  let job = claim.job;
  let leaseHeld = true;
  const effectiveLimits = resolveEffectiveLimits(audit, limitOverrides);

  let checkpoint: FrontierCheckpoint =
    job.checkpoint &&
    Array.isArray(job.checkpoint.queue) &&
    Array.isArray(job.checkpoint.visited)
      ? job.checkpoint
      : createInitialCheckpoint(audit.target_url, safeOriginFromUrl(audit.target_url));
  let pagesBlocked = audit.pages_blocked ?? 0;
  let pagesProcessedInBatch = 0;

  async function abortCancelled(message: string): Promise<StepRunResult> {
    const nowIso = new Date().toISOString();
    await store.updateAudit(auditId, {
      status: "cancelled",
      completed_at: nowIso,
      pages_discovered: checkpoint.totalDiscovered,
      pages_crawled: checkpoint.visited.length,
      pages_blocked: pagesBlocked,
    });
    await store.releaseLease(auditId, workerId, {
      status: "cancelled",
      checkpoint,
      next_retry_at: null,
    });
    leaseHeld = false;
    await store.appendLog({
      audit_id: auditId,
      user_id: audit.user_id,
      guest_token_hash: audit.guest_token_hash,
      level: "warn",
      stage: "cancelled",
      message,
    });
    return makeStepResult(
      auditId,
      "cancelled",
      pagesProcessedInBatch,
      checkpoint.totalDiscovered,
      checkpoint.visited.length,
      checkpoint.queue.length,
      audit.blocked_reason
    );
  }

  async function handleTransientFailure(
    code: string,
    reason: string,
    url?: string
  ): Promise<StepRunResult> {
    const nextAttempt = job.attempt_count + 1;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    if (nextAttempt < job.max_attempts) {
      const delayMs = computeRetryDelayMs(nextAttempt, retryBaseDelayMs);
      const nextRetryAt = new Date(now + delayMs).toISOString();
      const resumeStatus: AuditStatus =
        audit.status === "queued" ? "queued" : "crawling";

      await store.updateAudit(auditId, {
        status: resumeStatus,
        pages_discovered: checkpoint.totalDiscovered,
        pages_crawled: checkpoint.visited.length,
        pages_blocked: pagesBlocked,
      });
      await store.releaseLease(auditId, workerId, {
        status: resumeStatus,
        attempt_count: nextAttempt,
        next_retry_at: nextRetryAt,
        last_error_code: code,
        last_error_message: reason,
        checkpoint,
      });
      leaseHeld = false;

      await store.appendLog({
        audit_id: auditId,
        user_id: audit.user_id,
        guest_token_hash: audit.guest_token_hash,
        level: "warn",
        stage: "recovery",
        url: url ?? null,
        message: `Transient failure (${code}): ${reason}. Scheduled retry ${nextAttempt}/${job.max_attempts} in ${delayMs}ms.`,
        metadata: { attempt: nextAttempt, maxAttempts: job.max_attempts, delayMs },
      });

      return makeStepResult(
        auditId,
        resumeStatus,
        pagesProcessedInBatch,
        checkpoint.totalDiscovered,
        checkpoint.visited.length,
        checkpoint.queue.length,
        audit.blocked_reason
      );
    }

    const counts = await store.getPageCounts(auditId);
    const hasSucceeded = counts.passed + counts.warnings > 0;
    const terminalStatus: AuditStatus = hasSucceeded ? "partial" : "failed";

    await store.updateAudit(auditId, {
      status: terminalStatus,
      error_code: code,
      blocked_reason: reason,
      completed_at: nowIso,
      pages_discovered: checkpoint.totalDiscovered,
      pages_crawled: checkpoint.visited.length,
      pages_blocked: pagesBlocked,
    });
    await store.releaseLease(auditId, workerId, {
      status: terminalStatus,
      attempt_count: nextAttempt,
      next_retry_at: null,
      last_error_code: code,
      last_error_message: reason,
      checkpoint,
    });
    leaseHeld = false;

    await store.appendLog({
      audit_id: auditId,
      user_id: audit.user_id,
      guest_token_hash: audit.guest_token_hash,
      level: "error",
      stage: terminalStatus,
      url: url ?? null,
      message: `Retry attempts exhausted (${nextAttempt}/${job.max_attempts}) after ${code}: ${reason}. Marked '${terminalStatus}'.`,
    });

    return makeStepResult(
      auditId,
      terminalStatus,
      pagesProcessedInBatch,
      checkpoint.totalDiscovered,
      checkpoint.visited.length,
      checkpoint.queue.length,
      reason
    );
  }

  try {
    // Check cancellation before starting any work
    const preCheckAudit = await store.getAudit(auditId);
    if (preCheckAudit?.cancel_requested_at) {
      return await abortCancelled("Cancellation requested before step started.");
    }

    // Resume analyzing/scoring directly if crawling already finished
    if (audit.status === "analyzing" || audit.status === "scoring") {
      const res = await finalizeAnalyzingScoringDone({
        store,
        audit,
        job,
        workerId,
        checkpoint,
        pagesBlocked,
        pagesProcessedInBatch,
        runAnalyzers,
        guardOptions,
        performanceOptions,
      });
      leaseHeld = false;
      return res;
    }

    let robots: RobotsEvaluation;
    const isInitialBootstrap =
      audit.status === "queued" &&
      checkpoint.visited.length === 0 &&
      checkpoint.sitemapsProcessed.length === 0;

    if (isInitialBootstrap) {
      const nowIso = new Date().toISOString();
      const guardResult = await guardTargetUrl(audit.target_url, guardOptions);
      if (!guardResult.ok) {
        await store.updateAudit(auditId, {
          status: "failed",
          error_code: guardResult.code,
          blocked_reason: guardResult.reason,
          completed_at: nowIso,
        });
        await store.releaseLease(auditId, workerId, {
          status: "failed",
          last_error_code: guardResult.code,
          last_error_message: guardResult.reason,
          checkpoint,
        });
        leaseHeld = false;

        await store.appendLog({
          audit_id: auditId,
          user_id: audit.user_id,
          guest_token_hash: audit.guest_token_hash,
          level: "error",
          stage: "guard",
          url: audit.target_url,
          message: guardResult.reason,
          metadata: { code: guardResult.code },
        });

        return makeStepResult(auditId, "failed", 0, 0, 0, 0, guardResult.reason);
      }

      await store.appendLog({
        audit_id: auditId,
        user_id: audit.user_id,
        guest_token_hash: audit.guest_token_hash,
        level: "info",
        stage: "guard",
        url: guardResult.target.normalizedUrl,
        message: `Target passed SSRF & URL guard (${guardResult.target.resolvedIp}).`,
      });

      const seedOrigin = new URL(guardResult.target.normalizedUrl).origin;
      if (effectiveLimits.respectRobots) {
        robots = await fetchAndParseRobots(
          guardResult.target.normalizedUrl,
          guardOptions
        );

        if (!robots.fetched && robots.statusCode === null) {
          const reason = robots.blockReason ?? "Failed to fetch robots.txt.";
          if (reason.toLowerCase().includes("blocked")) {
            await store.updateAudit(auditId, {
              status: "failed",
              error_code: "TARGET_BLOCKED_SSRF",
              blocked_reason: reason,
              completed_at: nowIso,
            });
            await store.releaseLease(auditId, workerId, {
              status: "failed",
              last_error_code: "TARGET_BLOCKED_SSRF",
              last_error_message: reason,
              checkpoint,
            });
            leaseHeld = false;
            await store.appendLog({
              audit_id: auditId,
              user_id: audit.user_id,
              guest_token_hash: audit.guest_token_hash,
              level: "error",
              stage: "guard",
              url: `${seedOrigin}/robots.txt`,
              message: reason,
            });
            return makeStepResult(auditId, "failed", 0, 0, 0, 0, reason);
          }

          return await handleTransientFailure(
            "ROBOTS_FETCH_ERROR",
            reason,
            `${seedOrigin}/robots.txt`
          );
        }

        if (!robots.allowSeed) {
          const reason =
            robots.blockReason ??
            `Crawling disallowed by robots.txt for ${CRAWLER_USER_AGENT}.`;
          await store.updateAudit(auditId, {
            status: "failed",
            error_code: "CRAWL_DISALLOWED",
            blocked_reason: reason,
            completed_at: nowIso,
          });
          await store.releaseLease(auditId, workerId, {
            status: "failed",
            last_error_code: "CRAWL_DISALLOWED",
            last_error_message: reason,
            checkpoint,
          });
          leaseHeld = false;

          await store.appendLog({
            audit_id: auditId,
            user_id: audit.user_id,
            guest_token_hash: audit.guest_token_hash,
            level: "error",
            stage: "guard",
            url: `${seedOrigin}/robots.txt`,
            message: reason,
            metadata: { code: "CRAWL_DISALLOWED", statusCode: robots.statusCode },
          });

          return makeStepResult(auditId, "failed", 0, 0, 0, 0, reason);
        }
      } else {
        robots = createPermissiveRobotsEvaluation(seedOrigin);
      }

      checkpoint = createInitialCheckpoint(
        guardResult.target.normalizedUrl,
        seedOrigin
      );

      const [discoveredSitemaps, llmsTxtProbe] = await Promise.all([
        discoverSitemapUrls(
          robots.sitemaps,
          checkpoint.origin,
          effectiveLimits.maxPages,
          guardOptions
        ),
        probeLlmsTxtFiles(checkpoint.origin, guardOptions).catch(() => null),
      ]);

      if (discoveredSitemaps.length > 0) {
        checkpoint = enqueueDiscoveredUrls(
          checkpoint,
          discoveredSitemaps.map((url) => ({
            url,
            source: "sitemap" as const,
            discoveredFrom: checkpoint.seedUrl,
            depth: 1,
          })),
          robots,
          effectiveLimits
        );
      }

      checkpoint = {
        ...checkpoint,
        sitemapsProcessed:
          robots.sitemaps.length > 0
            ? robots.sitemaps
            : [`${checkpoint.origin}/sitemap.xml`],
        sitemapUrls: discoveredSitemaps,
      };

      const updatedAudit = await store.updateAudit(auditId, {
        status: "crawling",
        started_at: audit.started_at ?? nowIso,
        pages_discovered: checkpoint.totalDiscovered,
        sitemap_urls: discoveredSitemaps,
        robots_txt_raw: robots?.rawText ?? null,
        robots_txt_status: robots?.statusCode ?? null,
        llms_txt_probe: llmsTxtProbe,
        progress: 5,
      });
      if (updatedAudit) audit = updatedAudit;

      const updatedJob = await store.updateJob(auditId, {
        status: "crawling",
        next_retry_at: null,
        checkpoint,
      });
      if (updatedJob) job = updatedJob;

      await store.appendLog({
        audit_id: auditId,
        user_id: audit.user_id,
        guest_token_hash: audit.guest_token_hash,
        level: "info",
        stage: "discovery",
        url: checkpoint.seedUrl,
        message: `Initialized frontier with ${checkpoint.totalDiscovered} URL(s) (seed + ${discoveredSitemaps.length} sitemap URL(s)).`,
        metadata: {
          maxPages: effectiveLimits.maxPages,
          maxDepth: effectiveLimits.maxDepth,
          crawlDelayMs: robots.crawlDelayMs,
        },
      });
    } else if (effectiveLimits.respectRobots) {
      const fetchedRobots = await fetchAndParseRobots(checkpoint.seedUrl, guardOptions);
      robots = fetchedRobots.fetched
        ? fetchedRobots
        : createPermissiveRobotsEvaluation(checkpoint.origin);
    } else {
      robots = createPermissiveRobotsEvaluation(checkpoint.origin);
    }

    const effectiveDelayMs = Math.max(
      effectiveLimits.perHostDelayMs,
      robots.crawlDelayMs ?? 0
    );
    const waitHostTurn = createPerHostLimiter(effectiveDelayMs);
    const visitedSet = new Set<string>(checkpoint.visited);
    let yieldedByBudget = false;

    while (
      pagesProcessedInBatch < batchSize &&
      checkpoint.queue.length > 0 &&
      visitedSet.size < effectiveLimits.maxPages
    ) {
      if (
        pagesProcessedInBatch > 0 &&
        typeof softTimeBudgetMs === "number" &&
        softTimeBudgetMs > 0 &&
        Date.now() - stepStartedAtMs >= softTimeBudgetMs
      ) {
        yieldedByBudget = true;
        break;
      }
      // Check cancel_requested_at before each URL in batch
      const latestAudit = await store.getAudit(auditId);
      if (latestAudit?.cancel_requested_at) {
        return await abortCancelled(
          "Cancellation requested mid-batch; stopped before next URL."
        );
      }

      const nextEntry = checkpoint.queue[0];
      if (!nextEntry) break;

      // Consume from queue only after checking cancellation
      checkpoint = {
        ...checkpoint,
        queue: checkpoint.queue.slice(1),
      };

      if (visitedSet.has(nextEntry.canonicalUrl)) {
        await store.updateJob(auditId, { checkpoint });
        continue;
      }

      if (effectiveLimits.respectRobots && !robots.isAllowed(nextEntry.canonicalUrl)) {
        const robotsBlocked = checkpoint.robotsBlocked.includes(nextEntry.canonicalUrl)
          ? checkpoint.robotsBlocked
          : [...checkpoint.robotsBlocked, nextEntry.canonicalUrl];
        checkpoint = {
          ...checkpoint,
          robotsBlocked,
          skippedCounts: {
            ...checkpoint.skippedCounts,
            robots_disallowed: (checkpoint.skippedCounts.robots_disallowed ?? 0) + 1,
          },
        };
        await store.updateJob(auditId, { checkpoint });
        await store.appendLog({
          audit_id: auditId,
          user_id: audit.user_id,
          guest_token_hash: audit.guest_token_hash,
          level: "warn",
          stage: "guard",
          url: nextEntry.canonicalUrl,
          message: `Skipped ${nextEntry.canonicalUrl} (disallowed by robots.txt).`,
        });
        continue;
      }

      await waitHostTurn();
      const fetchStartMs = Date.now();
      const fetchRes = await pinnedFetch({
        url: nextEntry.url,
        method: "GET",
        headers: {
          "user-agent": CRAWLER_USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        timeoutMs: effectiveLimits.requestTimeoutMs,
        maxBytes: effectiveLimits.maxResponseBytes,
        guardOptions,
      });
      const staticLoadMs = Date.now() - fetchStartMs;

      if (!fetchRes.ok) {
        if (GUARD_BLOCK_CODES.has(fetchRes.code)) {
          visitedSet.add(nextEntry.canonicalUrl);
          checkpoint = {
            ...checkpoint,
            visited: [...checkpoint.visited, nextEntry.canonicalUrl],
          };
          pagesBlocked += 1;
          pagesProcessedInBatch += 1;

          await store.upsertFailedPage({
            auditId,
            userId: audit.user_id,
            url: nextEntry.canonicalUrl,
            path: safePathFromUrl(nextEntry.canonicalUrl),
            depth: nextEntry.depth,
            httpStatus: fetchRes.status ?? null,
            errorReason: `${fetchRes.code}: ${fetchRes.reason}`,
          });

          await store.appendLog({
            audit_id: auditId,
            user_id: audit.user_id,
            guest_token_hash: audit.guest_token_hash,
            level: "error",
            stage: "guard",
            url: nextEntry.canonicalUrl,
            message: `[guard] Blocked ${nextEntry.canonicalUrl} (${fetchRes.code}): ${fetchRes.reason}`,
            metadata: {
              code: fetchRes.code,
              redirectChain: fetchRes.redirectChain,
            },
          });

          await store.updateJob(auditId, { checkpoint });
          await store.updateAudit(auditId, {
            pages_discovered: checkpoint.totalDiscovered,
            pages_crawled: checkpoint.visited.length,
            pages_blocked: pagesBlocked,
            progress: computeCrawlProgress(
              checkpoint.visited.length,
              checkpoint.totalDiscovered,
              effectiveLimits.maxPages
            ),
          });
          continue;
        }

        // Transient transport/timeout failure
        if (
          (fetchRes.code === "TIMEOUT" || fetchRes.code === "NETWORK_ERROR") &&
          job.attempt_count + 1 < job.max_attempts
        ) {
          // Put entry back at the front of the queue before scheduling backoff retry
          checkpoint = {
            ...checkpoint,
            queue: [nextEntry, ...checkpoint.queue],
          };
          return await handleTransientFailure(
            fetchRes.code,
            fetchRes.reason,
            nextEntry.canonicalUrl
          );
        }

        // Non-retryable or retries exhausted on this URL -> persist as error page
        visitedSet.add(nextEntry.canonicalUrl);
        checkpoint = {
          ...checkpoint,
          visited: [...checkpoint.visited, nextEntry.canonicalUrl],
        };
        pagesProcessedInBatch += 1;

        await store.upsertFailedPage({
          auditId,
          userId: audit.user_id,
          url: nextEntry.canonicalUrl,
          path: safePathFromUrl(nextEntry.canonicalUrl),
          depth: nextEntry.depth,
          httpStatus: fetchRes.status ?? null,
          errorReason: `${fetchRes.code}: ${fetchRes.reason}`,
        });

        await store.appendLog({
          audit_id: auditId,
          user_id: audit.user_id,
          guest_token_hash: audit.guest_token_hash,
          level: "error",
          stage: "crawling",
          url: nextEntry.canonicalUrl,
          message: `Failed to fetch ${nextEntry.canonicalUrl} (${fetchRes.code}): ${fetchRes.reason}`,
        });

        await store.updateJob(auditId, { checkpoint });
        await store.updateAudit(auditId, {
          pages_discovered: checkpoint.totalDiscovered,
          pages_crawled: checkpoint.visited.length,
          pages_blocked: pagesBlocked,
          progress: computeCrawlProgress(
            checkpoint.visited.length,
            checkpoint.totalDiscovered,
            effectiveLimits.maxPages
          ),
        });
        continue;
      }

      // Extract static HTML first and preserve pre-JS text/headings for Phase 13 diff
      const staticExtracted = extractPageData({
        url: nextEntry.canonicalUrl,
        finalUrl: fetchRes.finalUrl,
        httpStatus: fetchRes.status,
        redirectChain: fetchRes.redirectChain,
        headers: fetchRes.headers,
        html: fetchRes.body,
        renderMode: "static",
        loadMs: staticLoadMs,
        byteSize: fetchRes.byteLength,
      });
      let extracted = staticExtracted;

      const jsAssessment = assessJsDependency(fetchRes.body);
      let renderedMetrics: RenderedPageTelemetry | null = null;
      let rawHtml = fetchRes.body;

      if (jsAssessment.needsBrowserRender && fetchRes.status < 400) {
        await store.appendLog({
          audit_id: auditId,
          user_id: audit.user_id,
          guest_token_hash: audit.guest_token_hash,
          level: "info",
          stage: "extraction",
          url: nextEntry.canonicalUrl,
          message: `Static HTML looks JS-dependent (${jsAssessment.reason}); running sandboxed browser render.`,
        });

        const browserRes = await renderPageInSandbox({
          url: fetchRes.finalUrl,
          timeoutMs: effectiveLimits.requestTimeoutMs,
          guardOptions,
          useVercelSandbox,
          collectTelemetry: collectRenderedTelemetry,
        });

        if (browserRes.ok) {
          rawHtml = browserRes.html;
          renderedMetrics = browserRes.telemetry ?? null;
          extracted = extractPageData({
            url: nextEntry.canonicalUrl,
            finalUrl: browserRes.finalUrl,
            httpStatus: browserRes.status,
            redirectChain:
              browserRes.redirectChain.length > 0
                ? browserRes.redirectChain
                : fetchRes.redirectChain,
            headers: browserRes.headers,
            html: browserRes.html,
            renderMode: "browser",
            jsFallbackReason: jsAssessment.reason,
            loadMs: browserRes.loadMs,
            byteSize: Buffer.byteLength(browserRes.html, "utf8"),
          });

          await store.appendLog({
            audit_id: auditId,
            user_id: audit.user_id,
            guest_token_hash: audit.guest_token_hash,
            level: "info",
            stage: "extraction",
            url: nextEntry.canonicalUrl,
            message: `Extracted ${extracted.wordCount} words via browser render mode (blocked ${browserRes.blockedSubrequests} unsafe subrequests).`,
            metadata: {
              renderMode: "browser",
              wordCount: extracted.wordCount,
              blockedSubrequests: browserRes.blockedSubrequests,
            },
          });
        } else {
          extracted = {
            ...extracted,
            jsFallbackReason: `${jsAssessment.reason} (Browser fallback ${browserRes.code}: ${browserRes.reason})`,
          };
          await store.appendLog({
            audit_id: auditId,
            user_id: audit.user_id,
            guest_token_hash: audit.guest_token_hash,
            level: "warn",
            stage: "extraction",
            url: nextEntry.canonicalUrl,
            message: `Browser render unavailable (${browserRes.code}): ${browserRes.reason}. Retained static HTML extraction.`,
            metadata: { renderMode: "static", code: browserRes.code },
          });
        }
      } else {
        if (collectRenderedTelemetry && fetchRes.status < 400) {
          const telemetryRes = await renderPageInSandbox({
            url: fetchRes.finalUrl,
            timeoutMs: effectiveLimits.requestTimeoutMs,
            guardOptions,
            useVercelSandbox,
            collectTelemetry: true,
          });
          if (telemetryRes.ok && telemetryRes.telemetry) {
            renderedMetrics = telemetryRes.telemetry;
          }
        }

        await store.appendLog({
          audit_id: auditId,
          user_id: audit.user_id,
          guest_token_hash: audit.guest_token_hash,
          level: "info",
          stage: "extraction",
          url: nextEntry.canonicalUrl,
          message: `Extracted HTTP ${extracted.httpStatus} (${extracted.wordCount} words, ${extracted.links.length} links) via static render mode.`,
          metadata: {
            renderMode: "static",
            httpStatus: extracted.httpStatus,
            wordCount: extracted.wordCount,
          },
        });
      }

      // Idempotent page + links + images + screenshot persistence
      const { id: pageId } = await store.upsertPage({
        auditId,
        userId: audit.user_id,
        depth: nextEntry.depth,
        page: extracted,
        rawHtml,
        renderedMetrics,
        inSitemap:
          nextEntry.source === "sitemap" ||
          Boolean(checkpoint.sitemapUrls?.includes(nextEntry.canonicalUrl)),
        staticVisibleText: staticExtracted.visibleText,
        staticWordCount: staticExtracted.wordCount,
        staticHeadings: staticExtracted.headings,
      });
      if (renderedMetrics?.screenshotPngBase64 && store.uploadScreenshot) {
        await store.uploadScreenshot({
          auditId,
          userId: audit.user_id,
          guestTokenHash: audit.guest_token_hash,
          pageId,
          pngBase64: renderedMetrics.screenshotPngBase64,
        });
      }
      await store.upsertLinks(auditId, pageId, audit.user_id, extracted.links);
      await store.upsertImages(auditId, pageId, audit.user_id, extracted.images);

      visitedSet.add(nextEntry.canonicalUrl);
      checkpoint = {
        ...checkpoint,
        visited: [...checkpoint.visited, nextEntry.canonicalUrl],
      };

      const internalCandidates = extracted.links
        .filter((link) => !link.isExternal)
        .map((link) => ({
          url: link.targetUrl,
          source: "link" as const,
          discoveredFrom: nextEntry.canonicalUrl,
          depth: nextEntry.depth + 1,
        }));

      checkpoint = enqueueDiscoveredUrls(
        checkpoint,
        internalCandidates,
        robots,
        effectiveLimits
      );

      pagesProcessedInBatch += 1;

      // Persist checkpoint & progress after EVERY page so mid-batch kill resumes cleanly
      await store.updateJob(auditId, {
        checkpoint,
        last_error_code: null,
        last_error_message: null,
        next_retry_at: null,
      });
      await store.updateAudit(auditId, {
        pages_discovered: checkpoint.totalDiscovered,
        pages_crawled: checkpoint.visited.length,
        pages_blocked: pagesBlocked,
        progress: computeCrawlProgress(
          checkpoint.visited.length,
          checkpoint.totalDiscovered,
          effectiveLimits.maxPages
        ),
      });
    }

    const crawlDone =
      !yieldedByBudget &&
      (checkpoint.queue.length === 0 || visitedSet.size >= effectiveLimits.maxPages);

    if (!crawlDone) {
      await store.releaseLease(auditId, workerId, {
        status: "crawling",
        checkpoint,
        next_retry_at: null,
      });
      leaseHeld = false;
      return makeStepResult(
        auditId,
        "crawling",
        pagesProcessedInBatch,
        checkpoint.totalDiscovered,
        checkpoint.visited.length,
        checkpoint.queue.length,
        audit.blocked_reason
      );
    }

    const latestAuditState = (await store.getAudit(auditId)) ?? audit;
    const latestJobState = (await store.getJob(auditId)) ?? job;
    const finalResult = await finalizeAnalyzingScoringDone({
      store,
      audit: latestAuditState,
      job: latestJobState,
      workerId,
      checkpoint,
      pagesBlocked,
      pagesProcessedInBatch,
      runAnalyzers,
      guardOptions,
      robots,
      performanceOptions,
    });
    leaseHeld = false;
    return finalResult;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected crawler error.";
    if (leaseHeld) {
      return await handleTransientFailure("CRAWLER_STEP_ERROR", message);
    }
    throw err;
  } finally {
    if (leaseHeld) {
      await store.releaseLease(auditId, workerId).catch(() => {});
    }
  }
}

/**
 * Runs bounded crawl steps sequentially until completion or maxSteps reached,
 * respecting exponential retry backoff delays when transient failures occur.
 */
export async function runCrawlToCompletion(
  options: RunCrawlToCompletionOptions
): Promise<StepRunResult> {
  const maxSteps = options.maxSteps ?? 50;
  const pollBackoffMs = options.pollBackoffMs ?? 50;

  let lastResult = await runCrawlStep(options);
  for (let step = 1; step < maxSteps && !lastResult.completed; step++) {
    const job = await options.store.getJob(options.auditId);
    if (job?.next_retry_at) {
      const waitMs = Math.max(0, Date.parse(job.next_retry_at) - Date.now());
      if (waitMs > 0) {
        await sleep(Math.min(waitMs + 10, 15_000));
      }
    } else if (lastResult.pagesProcessedInBatch === 0 && pollBackoffMs > 0) {
      await sleep(pollBackoffMs);
    }

    lastResult = await runCrawlStep(options);
  }

  return lastResult;
}
