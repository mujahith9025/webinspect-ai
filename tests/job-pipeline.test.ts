import http from "node:http";
import type { AddressInfo } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createInitialCheckpoint } from "@/features/crawler/discovery";
import {
  ACTIVE_JOB_STATUSES,
  type AppendLogInput,
  type AuditJobPatch,
  type AuditPersistenceStore,
  type AuditRecord,
  authorizeAuditAccess,
  computeRetryDelayMs,
  createSupabaseAuditStore,
  deduplicateImagesBatch,
  deduplicateLinksBatch,
  isTerminalAuditStatus,
  mapExtractedPageToCrawlStatus,
  type PersistedImageRow,
  type PersistedLinkRow,
  type PersistedPageRow,
} from "@/features/crawler/jobs";
import { runCrawlStep, runCrawlToCompletion } from "@/features/crawler/runner";
import type {
  AuditJobRow,
  AuditLogRecord,
  AuditStatus,
  FrontierCheckpoint,
} from "@/features/crawler/types";

/**
 * Transactional in-memory implementation of AuditPersistenceStore mirroring
 * Postgres unique keys (audit_id,url), (audit_id,source_url,target_url),
 * (audit_id,page_id,src) and atomic lease/retry checks.
 */
class InMemoryAuditStore implements AuditPersistenceStore {
  audits = new Map<string, AuditRecord>();
  jobs = new Map<string, AuditJobRow>();
  pages = new Map<string, PersistedPageRow>();
  links = new Map<string, PersistedLinkRow>();
  images = new Map<string, PersistedImageRow>();
  logs: AuditLogRecord[] = [];
  statusHistory: AuditStatus[] = [];
  private seq = 0;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${String(this.seq).padStart(6, "0")}`;
  }

  seedAudit(params: {
    id: string;
    targetUrl: string;
    userId?: string | null;
    guestTokenHash?: string | null;
    maxPages?: number;
    maxDepth?: number;
    maxAttempts?: number;
  }): { audit: AuditRecord; job: AuditJobRow } {
    const nowIso = new Date().toISOString();
    const isGuest = !params.userId;
    const audit: AuditRecord = {
      id: params.id,
      project_id: "proj-1",
      user_id: params.userId ?? null,
      target_url: params.targetUrl,
      status: "queued",
      progress: 0,
      scoring_version: "ledger-v1.0.0",
      lighthouse_version: "psi-v5-pending",
      is_guest: isGuest,
      guest_token_hash: params.guestTokenHash ?? (isGuest ? "guest-hash-1" : null),
      max_pages: params.maxPages ?? 10,
      max_depth: params.maxDepth ?? 5,
      pages_discovered: 0,
      pages_crawled: 0,
      pages_blocked: 0,
      overall_score: null,
      error_code: null,
      blocked_reason: null,
      cancel_requested_at: null,
      started_at: null,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const origin = new URL(params.targetUrl).origin;
    const job: AuditJobRow = {
      id: this.nextId("job"),
      audit_id: params.id,
      user_id: audit.user_id,
      guest_token_hash: audit.guest_token_hash,
      status: "queued",
      attempt_count: 0,
      max_attempts: params.maxAttempts ?? 3,
      next_retry_at: null,
      lease_owner: null,
      lease_until: null,
      last_error_code: null,
      last_error_message: null,
      checkpoint: createInitialCheckpoint(params.targetUrl, origin),
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.audits.set(params.id, audit);
    this.jobs.set(params.id, job);
    this.statusHistory.push("queued");
    return { audit: structuredClone(audit), job: structuredClone(job) };
  }

  async getAudit(auditId: string) {
    const a = this.audits.get(auditId);
    return a ? structuredClone(a) : null;
  }

  async getJob(auditId: string) {
    const j = this.jobs.get(auditId);
    return j ? structuredClone(j) : null;
  }

  async ensureJobForAudit(audit: AuditRecord, initialCheckpoint: FrontierCheckpoint) {
    const existing = this.jobs.get(audit.id);
    if (existing) return structuredClone(existing);
    const nowIso = new Date().toISOString();
    const job: AuditJobRow = {
      id: this.nextId("job"),
      audit_id: audit.id,
      user_id: audit.user_id,
      guest_token_hash: audit.guest_token_hash,
      status: audit.status,
      attempt_count: 0,
      max_attempts: 3,
      next_retry_at: null,
      lease_owner: null,
      lease_until: null,
      last_error_code: null,
      last_error_message: null,
      checkpoint: structuredClone(initialCheckpoint),
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.jobs.set(audit.id, job);
    return structuredClone(job);
  }

  async claimLease(auditId: string, workerId: string, leaseSeconds = 60) {
    const audit = this.audits.get(auditId) ?? null;
    const job = this.jobs.get(auditId) ?? null;
    if (!audit || !job) {
      return { claimed: false, audit: null, job: null };
    }

    const nowMs = Date.now();
    const leaseExpired = !job.lease_until || Date.parse(job.lease_until) < nowMs;
    const retryReady = !job.next_retry_at || Date.parse(job.next_retry_at) <= nowMs;
    const isActive = (ACTIVE_JOB_STATUSES as readonly string[]).includes(job.status);

    if (
      !isActive ||
      isTerminalAuditStatus(audit.status) ||
      !leaseExpired ||
      !retryReady ||
      job.attempt_count >= job.max_attempts
    ) {
      return {
        claimed: false,
        audit: structuredClone(audit),
        job: structuredClone(job),
      };
    }

    const updated: AuditJobRow = {
      ...job,
      lease_owner: workerId,
      lease_until: new Date(nowMs + leaseSeconds * 1000).toISOString(),
      updated_at: new Date(nowMs).toISOString(),
    };
    this.jobs.set(auditId, updated);
    return {
      claimed: true,
      audit: structuredClone(audit),
      job: structuredClone(updated),
    };
  }

  async renewLease(auditId: string, workerId: string, leaseSeconds = 60) {
    const job = this.jobs.get(auditId);
    if (!job || job.lease_owner !== workerId) return false;
    job.lease_until = new Date(Date.now() + leaseSeconds * 1000).toISOString();
    return true;
  }

  async releaseLease(auditId: string, workerId: string, patch: AuditJobPatch = {}) {
    const job = this.jobs.get(auditId);
    if (!job || job.lease_owner !== workerId) return null;
    const updated: AuditJobRow = {
      ...job,
      ...patch,
      lease_owner: null,
      lease_until: null,
      updated_at: new Date().toISOString(),
    };
    this.jobs.set(auditId, updated);
    return structuredClone(updated);
  }

  async reclaimStaleJobs(nowIso = new Date().toISOString()) {
    const nowMs = Date.parse(nowIso);
    let reclaimedToQueued = 0;
    let markedFailed = 0;
    for (const [auditId, job] of this.jobs.entries()) {
      if (
        (ACTIVE_JOB_STATUSES as readonly string[]).includes(job.status) &&
        job.lease_until &&
        Date.parse(job.lease_until) < nowMs
      ) {
        if (job.attempt_count >= job.max_attempts) {
          this.jobs.set(auditId, {
            ...job,
            status: "failed",
            lease_owner: null,
            lease_until: null,
            last_error_code: "STALE_LEASE_EXHAUSTED",
            last_error_message:
              "Worker lease expired after reaching maximum retry attempts.",
          });
          const audit = this.audits.get(auditId);
          if (audit) {
            this.audits.set(auditId, {
              ...audit,
              status: "failed",
              error_code: "STALE_LEASE_EXHAUSTED",
              completed_at: nowIso,
            });
          }
          markedFailed += 1;
        } else {
          this.jobs.set(auditId, {
            ...job,
            lease_owner: null,
            lease_until: null,
          });
          reclaimedToQueued += 1;
        }
      }
    }
    return { reclaimedToQueued, markedFailed };
  }

  async updateAudit(auditId: string, patch: Partial<AuditRecord>) {
    const audit = this.audits.get(auditId);
    if (!audit) return null;
    const updated: AuditRecord = {
      ...audit,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    this.audits.set(auditId, updated);
    if (
      patch.status &&
      this.statusHistory[this.statusHistory.length - 1] !== patch.status
    ) {
      this.statusHistory.push(patch.status);
    }
    return structuredClone(updated);
  }

  async updateJob(auditId: string, patch: AuditJobPatch) {
    const job = this.jobs.get(auditId);
    if (!job) return null;
    const updated: AuditJobRow = {
      ...job,
      ...patch,
      checkpoint: patch.checkpoint ? structuredClone(patch.checkpoint) : job.checkpoint,
      updated_at: new Date().toISOString(),
    };
    this.jobs.set(auditId, updated);
    return structuredClone(updated);
  }

  async upsertPage(input: Parameters<AuditPersistenceStore["upsertPage"]>[0]) {
    const key = `${input.auditId}\0${input.page.url}`;
    const existing = this.pages.get(key);
    const id = existing?.id ?? this.nextId("page");
    const nowIso = new Date().toISOString();
    const row: PersistedPageRow = {
      id,
      audit_id: input.auditId,
      user_id: input.userId,
      url: input.page.url,
      final_url: input.page.finalUrl,
      path: input.page.path || "/",
      depth: input.depth,
      http_status: input.page.httpStatus,
      crawl_status: input.crawlStatus ?? mapExtractedPageToCrawlStatus(input.page),
      render_mode: input.page.renderMode,
      title: input.page.title,
      load_ms: input.page.loadMs,
      redirect_chain: input.page.redirectChain,
      response_headers: input.page.headers,
      meta_description: input.page.metaDescription,
      meta_tags: input.page.metaTags,
      canonical_url: input.page.canonicalUrl,
      robots_meta: input.page.robotsMeta,
      x_robots_tag: input.page.xRobotsTag,
      headings: input.page.headings,
      structured_data: input.page.structuredData,
      visible_text: input.page.visibleText,
      word_count: input.page.wordCount,
      language: input.page.language,
      viewport: input.page.viewport,
      byte_size: input.page.byteSize,
      error_reason: input.errorReason ?? null,
      screenshot_path: null,
      measured_at: nowIso,
      created_at: existing?.created_at ?? nowIso,
    };
    this.pages.set(key, row);
    return { id };
  }

  async upsertFailedPage(
    input: Parameters<AuditPersistenceStore["upsertFailedPage"]>[0]
  ) {
    const key = `${input.auditId}\0${input.url}`;
    const existing = this.pages.get(key);
    const id = existing?.id ?? this.nextId("page");
    const nowIso = new Date().toISOString();
    const row: PersistedPageRow = {
      id,
      audit_id: input.auditId,
      user_id: input.userId,
      url: input.url,
      final_url: input.url,
      path: input.path || "/",
      depth: input.depth,
      http_status: input.httpStatus ?? null,
      crawl_status: "error",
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
      error_reason: input.errorReason,
      screenshot_path: null,
      measured_at: nowIso,
      created_at: existing?.created_at ?? nowIso,
    };
    this.pages.set(key, row);
    return { id };
  }

  async upsertLinks(
    auditId: string,
    pageId: string,
    userId: string | null,
    links: Parameters<AuditPersistenceStore["upsertLinks"]>[3]
  ) {
    const deduped = deduplicateLinksBatch(auditId, pageId, userId, links);
    for (const row of deduped) {
      const key = `${auditId}\0${row.source_url}\0${row.target_url}`;
      const existing = this.links.get(key);
      this.links.set(key, {
        ...row,
        id: existing?.id ?? this.nextId("link"),
      });
    }
    return deduped.length;
  }

  async upsertImages(
    auditId: string,
    pageId: string,
    userId: string | null,
    images: Parameters<AuditPersistenceStore["upsertImages"]>[3]
  ) {
    const deduped = deduplicateImagesBatch(auditId, pageId, userId, images);
    for (const row of deduped) {
      const key = `${auditId}\0${pageId}\0${row.src}`;
      const existing = this.images.get(key);
      this.images.set(key, {
        ...row,
        id: existing?.id ?? this.nextId("img"),
      });
    }
    return deduped.length;
  }

  async appendLog(log: AppendLogInput) {
    const rec: AuditLogRecord = {
      id: this.nextId("log"),
      audit_id: log.audit_id,
      level: log.level,
      stage: log.stage,
      message: log.message,
      url: log.url ?? null,
      metadata: log.metadata ?? {},
      created_at: new Date().toISOString(),
    };
    this.logs.push(rec);
    return structuredClone(rec);
  }

  async getPageCounts(auditId: string) {
    const all = Array.from(this.pages.values()).filter((p) => p.audit_id === auditId);
    let passed = 0;
    let warnings = 0;
    let error = 0;
    for (const p of all) {
      if (p.crawl_status === "passed") passed += 1;
      else if (p.crawl_status === "warnings") warnings += 1;
      else if (p.crawl_status === "error" || p.crawl_status === "critical") {
        error += 1;
      }
    }
    return { total: all.length, passed, warnings, error };
  }

  async listPages(auditId: string) {
    return Array.from(this.pages.values())
      .filter((p) => p.audit_id === auditId)
      .map((p) => structuredClone(p));
  }

  async listLogs(auditId: string, limit = 200) {
    return this.logs
      .filter((l) => l.audit_id === auditId)
      .slice(-limit)
      .map((l) => structuredClone(l));
  }

  async requestCancel(auditId: string) {
    const audit = this.audits.get(auditId) ?? null;
    const job = this.jobs.get(auditId) ?? null;
    if (!audit) return { audit: null, job: null };
    if (isTerminalAuditStatus(audit.status)) {
      return { audit: structuredClone(audit), job: job ? structuredClone(job) : null };
    }

    const nowIso = new Date().toISOString();
    const hasActiveLease =
      Boolean(job?.lease_until) && Date.parse(job!.lease_until!) > Date.now();

    const updatedAudit = await this.updateAudit(auditId, {
      cancel_requested_at: audit.cancel_requested_at ?? nowIso,
      ...(hasActiveLease && audit.status !== "queued"
        ? {}
        : { status: "cancelled", completed_at: nowIso }),
    });

    let updatedJob = job;
    if (job && (!hasActiveLease || job.status === "queued")) {
      updatedJob = await this.updateJob(auditId, {
        status: "cancelled",
        lease_owner: null,
        lease_until: null,
        next_retry_at: null,
      });
    }

    await this.appendLog({
      audit_id: auditId,
      level: "warn",
      stage: "cancelled",
      message: hasActiveLease
        ? "Cancellation requested; worker will stop before next URL."
        : "Audit cancelled cleanly.",
    });

    return { audit: updatedAudit, job: updatedJob };
  }

  async resetForRetry(auditId: string, seedCheckpoint: FrontierCheckpoint) {
    const audit = this.audits.get(auditId) ?? null;
    const job = this.jobs.get(auditId) ?? null;
    if (!audit || !job) return { audit: null, job: null };

    const hasResumable =
      job.checkpoint.visited.length > 0 ||
      (job.checkpoint.queue.length > 0 && !audit.error_code);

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
      checkpoint: hasResumable ? job.checkpoint : seedCheckpoint,
    });
    await this.appendLog({
      audit_id: auditId,
      level: "info",
      stage: "recovery",
      message: "Re-queued audit for retry.",
    });
    return { audit: updatedAudit, job: updatedJob };
  }
}

function makeRichHtml(
  title: string,
  bodyText: string,
  links: string[],
  imgs: string[] = []
): string {
  const linkTags = links
    .map((href, idx) => `<a href="${href}">Link ${idx + 1}</a>`)
    .join("\n");
  const imgTags = imgs
    .map(
      (src, idx) =>
        `<img src="${src}" alt="Sample image ${idx + 1}" width="100" height="80" />`
    )
    .join("\n");
  const filler = `${bodyText} `.repeat(12).trim();
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="description" content="${title} inspection fixture page." />
    <title>${title}</title>
  </head>
  <body>
    <main>
      <h1>${title}</h1>
      <p>${filler}</p>
      <nav>${linkTags}</nav>
      ${imgTags}
    </main>
  </body>
</html>`;
}

describe("Phase 3 Durable Job Pipeline & Crawl Control", () => {
  let server: http.Server;
  let port = 0;
  let baseUrl = "";
  let failTransientRemaining = 0;
  let includeSsrfBounceLink = false;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const reqUrl = req.url ?? "/";

      if (failTransientRemaining > 0 && reqUrl === "/") {
        failTransientRemaining -= 1;
        req.socket.destroy();
        return;
      }

      if (reqUrl === "/robots.txt") {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        res.end(
          [
            "User-agent: *",
            "Disallow: /private-secret",
            `Sitemap: ${baseUrl}/sitemap.xml`,
          ].join("\n")
        );
        return;
      }

      if (reqUrl === "/sitemap.xml") {
        res.writeHead(200, { "content-type": "application/xml; charset=utf-8" });
        res.end(
          `<?xml version="1.0" encoding="UTF-8"?>
          <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
            <url><loc>${baseUrl}/</loc></url>
            <url><loc>${baseUrl}/about</loc></url>
            <url><loc>${baseUrl}/private-secret</loc></url>
          </urlset>`
        );
        return;
      }

      if (reqUrl === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        const homeLinks = [
          "/about",
          "/pricing",
          "/old-page",
          "/js-app",
          "/private-secret",
          "/calendar/2026/05/01",
          "/products?sort=asc&category=shoes",
          ...(includeSsrfBounceLink ? ["/ssrf-bounce"] : []),
        ];
        res.end(
          makeRichHtml(
            "Fixture Home",
            "Welcome to the WebInspect AI deterministic crawl fixture home page.",
            homeLinks,
            ["/logo.png", "/logo.png"] // duplicate img src on purpose to test deduplication
          )
        );
        return;
      }

      if (reqUrl === "/about") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(
          makeRichHtml(
            "About Us",
            "About page with canonical link back to home and pricing.",
            ["/", "/pricing?utm_source=nav"]
          )
        );
        return;
      }

      if (reqUrl === "/pricing") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(
          makeRichHtml(
            "Pricing Plans",
            "Transparent pricing inspection ledger page with zero trackers.",
            ["/about", "/"]
          )
        );
        return;
      }

      if (reqUrl === "/old-page") {
        res.writeHead(301, { location: "/redirected" });
        res.end();
        return;
      }

      if (reqUrl === "/redirected") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(
          makeRichHtml(
            "Redirected Destination",
            "Final destination page reached after HTTP 301 redirect from old-page.",
            ["/"]
          )
        );
        return;
      }

      if (reqUrl === "/js-app") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Static Shell</title>
  </head>
  <body>
    <noscript>Please enable JavaScript to view this application.</noscript>
    <div id="root"></div>
    <script>
      document.title = "Hydrated JS App";
      document.getElementById("root").innerHTML =
        "<h1>Client Rendered Workspace</h1><p>" +
        "Dynamic browser-rendered inspection content verified via Playwright sandbox. ".repeat(8) +
        "</p>";
    </script>
  </body>
</html>`);
        return;
      }

      if (reqUrl === "/ssrf-bounce") {
        res.writeHead(302, {
          location: "http://169.254.169.254/latest/meta-data/",
        });
        res.end();
        return;
      }

      if (reqUrl === "/private-secret") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(
          makeRichHtml(
            "Secret Disallowed Page",
            "This route must never be crawled because robots.txt disallows it.",
            []
          )
        );
        return;
      }

      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><head><title>Not Found</title></head><body>404</body></html>");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        port = addr.port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("transitions cleanly queued -> crawling -> analyzing -> scoring -> done on local fixture server with redirects, loops, robots, and JS browser render", async () => {
    includeSsrfBounceLink = false;
    failTransientRemaining = 0;

    const store = new InMemoryAuditStore();
    const auditId = "11111111-1111-4111-8111-111111111111";
    store.seedAudit({
      id: auditId,
      targetUrl: `${baseUrl}/`,
      maxPages: 10,
      maxDepth: 5,
    });

    const result = await runCrawlToCompletion({
      store,
      auditId,
      workerId: "worker-integration",
      batchSize: 2,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: {
        perHostDelayMs: 5,
      },
    });

    expect(result.completed).toBe(true);
    expect(result.status).toBe("done");
    expect(store.statusHistory).toEqual([
      "queued",
      "crawling",
      "analyzing",
      "scoring",
      "done",
    ]);

    const pages = await store.listPages(auditId);
    const crawledUrls = pages.map((p) => p.url);
    expect(crawledUrls).toContain(`${baseUrl}/`);
    expect(crawledUrls).toContain(`${baseUrl}/about`);
    expect(crawledUrls).toContain(`${baseUrl}/pricing`);
    expect(crawledUrls).toContain(`${baseUrl}/old-page`);
    expect(crawledUrls).toContain(`${baseUrl}/js-app`);
    expect(crawledUrls).not.toContain(`${baseUrl}/private-secret`);
    expect(crawledUrls).not.toContain(`${baseUrl}/calendar/2026/05/01`);
    expect(crawledUrls).not.toContain(`${baseUrl}/products?category=shoes&sort=asc`);

    const oldPage = pages.find((p) => p.url === `${baseUrl}/old-page`);
    expect(oldPage?.final_url).toBe(`${baseUrl}/redirected`);
    expect(oldPage?.redirect_chain).toHaveLength(1);

    const jsPage = pages.find((p) => p.url === `${baseUrl}/js-app`);
    expect(jsPage?.render_mode).toBe("browser");
    expect(jsPage?.title).toBe("Hydrated JS App");
    expect(jsPage?.word_count).toBeGreaterThanOrEqual(40);

    const job = await store.getJob(auditId);
    expect(job?.checkpoint.robotsBlocked).toContain(`${baseUrl}/private-secret`);
    expect(job?.checkpoint.skippedCounts.loop_calendar).toBeGreaterThanOrEqual(1);
    expect(job?.checkpoint.skippedCounts.loop_filter_trap).toBeGreaterThanOrEqual(1);

    // Verify duplicate image src on home page was deduplicated to 1 row
    const homeImages = Array.from(store.images.values()).filter(
      (img) => img.audit_id === auditId
    );
    expect(homeImages).toHaveLength(1);

    const logs = await store.listLogs(auditId);
    const stages = logs.map((l) => l.stage);
    expect(stages).toContain("guard");
    expect(stages).toContain("discovery");
    expect(stages).toContain("extraction");
    expect(stages).toContain("analyzing");
    expect(stages).toContain("scoring");
    expect(stages).toContain("done");
  });

  it("supports kill mid-run and lease reclaim by a second worker with zero duplicate pages, links, or images", async () => {
    includeSsrfBounceLink = false;
    failTransientRemaining = 0;

    const store = new InMemoryAuditStore();
    const auditId = "22222222-2222-4222-8222-222222222222";
    store.seedAudit({
      id: auditId,
      targetUrl: `${baseUrl}/`,
      maxPages: 5,
      maxDepth: 5,
    });

    // Worker 1 crawls first 2 of 5 pages
    const step1 = await runCrawlStep({
      store,
      auditId,
      workerId: "worker-1",
      batchSize: 2,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });

    expect(step1.completed).toBe(false);
    expect(step1.status).toBe("crawling");
    expect(step1.pagesCrawled).toBe(2);

    // Simulate Worker 1 crashing mid-run while holding a lease that subsequently expires
    const crashedLeaseUntil = new Date(Date.now() - 5_000).toISOString();
    await store.updateJob(auditId, {
      lease_owner: "worker-1-crashed",
      lease_until: crashedLeaseUntil,
    });

    // While an active lease exists (test non-expired first), Worker 2 must NOT double-run
    await store.updateJob(auditId, {
      lease_owner: "worker-1-alive",
      lease_until: new Date(Date.now() + 30_000).toISOString(),
    });
    const blockedStep = await runCrawlStep({
      store,
      auditId,
      workerId: "worker-2",
      batchSize: 5,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });
    expect(blockedStep.pagesProcessedInBatch).toBe(0);
    expect(blockedStep.pagesCrawled).toBe(2);

    // Expire the lease again & reclaim with Worker 2 to finish remaining 3 pages
    await store.updateJob(auditId, {
      lease_owner: "worker-1-crashed",
      lease_until: crashedLeaseUntil,
    });

    const reclaimed = await store.reclaimStaleJobs();
    expect(reclaimed.reclaimedToQueued).toBe(1);

    const step2 = await runCrawlToCompletion({
      store,
      auditId,
      workerId: "worker-2",
      batchSize: 5,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });

    expect(step2.completed).toBe(true);
    expect(step2.status).toBe("done");
    expect(step2.pagesCrawled).toBe(5);

    const finalPages = await store.listPages(auditId);
    expect(finalPages).toHaveLength(5);
    expect(new Set(finalPages.map((p) => p.url)).size).toBe(5);

    // Verify no duplicate (audit_id, source_url, target_url) links or (audit_id, page_id, src) images
    const linkKeys = Array.from(store.links.values()).map(
      (l) => `${l.audit_id}::${l.source_url}::${l.target_url}`
    );
    expect(new Set(linkKeys).size).toBe(linkKeys.length);

    const imageKeys = Array.from(store.images.values()).map(
      (i) => `${i.audit_id}::${i.page_id}::${i.src}`
    );
    expect(new Set(imageKeys).size).toBe(imageKeys.length);
  });

  it("cancels cleanly mid-run when cancel_requested_at is set before next URL", async () => {
    includeSsrfBounceLink = false;
    failTransientRemaining = 0;

    const store = new InMemoryAuditStore();
    const auditId = "33333333-3333-4333-8333-333333333333";
    store.seedAudit({
      id: auditId,
      targetUrl: `${baseUrl}/`,
      maxPages: 10,
      maxDepth: 5,
    });

    const step1 = await runCrawlStep({
      store,
      auditId,
      workerId: "worker-cancel",
      batchSize: 2,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });
    expect(step1.status).toBe("crawling");
    expect(step1.pagesCrawled).toBe(2);

    const cancelRes = await store.requestCancel(auditId);
    expect(cancelRes.audit?.status).toBe("cancelled");
    expect(cancelRes.job?.status).toBe("cancelled");

    const stepAfterCancel = await runCrawlStep({
      store,
      auditId,
      workerId: "worker-cancel",
      batchSize: 5,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });
    expect(stepAfterCancel.status).toBe("cancelled");
    expect(stepAfterCancel.pagesProcessedInBatch).toBe(0);
    expect(stepAfterCancel.completed).toBe(true);
  });

  it("retries transient network failures with exponential backoff and then completes done", async () => {
    expect(computeRetryDelayMs(1)).toBe(1_000);
    expect(computeRetryDelayMs(2)).toBe(2_000);
    expect(computeRetryDelayMs(3)).toBe(4_000);
    expect(computeRetryDelayMs(10)).toBe(60_000);

    includeSsrfBounceLink = false;
    failTransientRemaining = 1; // Drop first connection to /

    const store = new InMemoryAuditStore();
    const auditId = "44444444-4444-4444-8444-444444444444";
    store.seedAudit({
      id: auditId,
      targetUrl: `${baseUrl}/`,
      maxPages: 5,
      maxDepth: 5,
      maxAttempts: 3,
    });

    const firstAttempt = await runCrawlStep({
      store,
      auditId,
      workerId: "worker-retry",
      batchSize: 3,
      retryBaseDelayMs: 60,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });

    expect(firstAttempt.completed).toBe(false);
    const jobAfterError = await store.getJob(auditId);
    expect(jobAfterError?.attempt_count).toBe(1);
    expect(jobAfterError?.next_retry_at).not.toBeNull();
    expect(jobAfterError?.lease_owner).toBeNull();

    // Immediately trying before next_retry_at should not claim
    const tooEarly = await runCrawlStep({
      store,
      auditId,
      workerId: "worker-retry-2",
      batchSize: 3,
      retryBaseDelayMs: 60,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });
    expect(tooEarly.pagesProcessedInBatch).toBe(0);

    const finished = await runCrawlToCompletion({
      store,
      auditId,
      workerId: "worker-retry-2",
      batchSize: 5,
      retryBaseDelayMs: 60,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });

    expect(finished.completed).toBe(true);
    expect(finished.status).toBe("done");
    expect(finished.pagesCrawled).toBe(5);
  });

  it("blocks SSRF seed URLs immediately and marks partial when a subpage redirects to an internal IP", async () => {
    const store = new InMemoryAuditStore();
    const ssrfSeedId = "55555555-5555-4555-8555-555555555555";
    store.seedAudit({
      id: ssrfSeedId,
      targetUrl: "http://169.254.169.254/latest/meta-data/",
      maxPages: 5,
    });

    const seedBlocked = await runCrawlStep({
      store,
      auditId: ssrfSeedId,
      workerId: "worker-guard",
    });
    expect(seedBlocked.completed).toBe(true);
    expect(seedBlocked.status).toBe("failed");
    const ssrfAudit = await store.getAudit(ssrfSeedId);
    expect(ssrfAudit?.error_code).toBe("TARGET_BLOCKED_SSRF");

    // Subpage redirecting to metadata IP
    includeSsrfBounceLink = true;
    const partialId = "66666666-6666-4666-8666-666666666666";
    store.seedAudit({
      id: partialId,
      targetUrl: `${baseUrl}/`,
      maxPages: 10,
    });

    const partialResult = await runCrawlToCompletion({
      store,
      auditId: partialId,
      workerId: "worker-partial",
      batchSize: 5,
      guardOptions: {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [port],
      },
      limits: { perHostDelayMs: 0 },
    });

    expect(partialResult.completed).toBe(true);
    expect(partialResult.status).toBe("partial");
    const partialAudit = await store.getAudit(partialId);
    expect(partialAudit?.pages_blocked).toBe(1);

    const pages = await store.listPages(partialId);
    const ssrfPage = pages.find((p) => p.url === `${baseUrl}/ssrf-bounce`);
    expect(ssrfPage?.crawl_status).toBe("error");
    expect(ssrfPage?.error_reason).toContain("TARGET_BLOCKED_SSRF");
    includeSsrfBounceLink = false;
  });

  it("enforces owner or matching guest token authorization and Supabase upsert conflict keys", async () => {
    const store = new InMemoryAuditStore();
    const auditId = "77777777-7777-4777-8777-777777777777";
    store.seedAudit({
      id: auditId,
      targetUrl: `${baseUrl}/`,
      userId: "user-owner-1",
    });

    expect(
      await authorizeAuditAccess(store, auditId, {
        userId: null,
        guestTokenHash: null,
      })
    ).toEqual({ ok: false, status: 401, code: "AUTH_REQUIRED" });

    expect(
      await authorizeAuditAccess(store, auditId, {
        userId: "user-other-2",
        guestTokenHash: null,
      })
    ).toEqual({ ok: false, status: 404, code: "NOT_FOUND" });

    const ownerAuth = await authorizeAuditAccess(store, auditId, {
      userId: "user-owner-1",
      guestTokenHash: null,
    });
    expect(ownerAuth.ok).toBe(true);

    // Verify Supabase adapter calls exact onConflict keys & Realtime broadcast
    const recordedCalls: Array<{
      table: string;
      op: string;
      onConflict?: string;
      rowCount?: number;
    }> = [];
    const broadcasts: Array<{ channel: string; event: string }> = [];

    const mockSupabase = {
      from(table: string) {
        const builder = {
          upsert(rows: unknown, opts?: { onConflict?: string }) {
            recordedCalls.push({
              table,
              op: "upsert",
              onConflict: opts?.onConflict,
              rowCount: Array.isArray(rows) ? rows.length : 1,
            });
            return {
              select() {
                return {
                  single: async () => ({
                    data: { id: "supa-page-1" },
                    error: null,
                  }),
                };
              },
              then: (resolve: (val: { data: null; error: null }) => unknown) =>
                Promise.resolve(resolve({ data: null, error: null })),
            };
          },
          insert(row: unknown) {
            recordedCalls.push({ table, op: "insert", rowCount: 1 });
            return {
              select() {
                return {
                  single: async () => ({
                    data: { id: "supa-log-1", ...(row as object) },
                    error: null,
                  }),
                };
              },
            };
          },
        };
        return builder;
      },
      channel(name: string) {
        return {
          async httpSend(event: string) {
            broadcasts.push({ channel: name, event });
            return { success: true };
          },
        };
      },
      async removeChannel() {
        return "ok";
      },
    } as unknown as SupabaseClient;

    const supaStore = createSupabaseAuditStore(mockSupabase);
    await supaStore.upsertLinks(auditId, "supa-page-1", null, [
      {
        sourceUrl: `${baseUrl}/`,
        targetUrl: `${baseUrl}/about`,
        anchorText: "About",
        isExternal: false,
        rel: [],
        nofollow: false,
      },
      {
        sourceUrl: `${baseUrl}/`,
        targetUrl: `${baseUrl}/about`,
        anchorText: "About Duplicate",
        isExternal: false,
        rel: [],
        nofollow: false,
      },
    ]);
    await supaStore.upsertImages(auditId, "supa-page-1", null, [
      {
        src: `${baseUrl}/a.png`,
        altText: "A",
        hasAlt: true,
        width: 10,
        height: 10,
        loading: null,
      },
      {
        src: `${baseUrl}/a.png`,
        altText: "A dup",
        hasAlt: true,
        width: 10,
        height: 10,
        loading: null,
      },
    ]);
    await supaStore.appendLog({
      audit_id: auditId,
      level: "info",
      stage: "crawling",
      message: "Broadcast test",
    });

    expect(recordedCalls.find((c) => c.table === "links")).toEqual({
      table: "links",
      op: "upsert",
      onConflict: "audit_id,source_url,target_url",
      rowCount: 1,
    });
    expect(recordedCalls.find((c) => c.table === "images")).toEqual({
      table: "images",
      op: "upsert",
      onConflict: "audit_id,page_id,src",
      rowCount: 1,
    });
    expect(broadcasts).toEqual([{ channel: `audit:${auditId}`, event: "audit_log" }]);
  });

  it("yields status 'partial' and proportional reweighting when PageSpeed Insights call fails", async () => {
    const store = new InMemoryAuditStore();
    const persistedScores: Array<{
      category: string;
      status: string;
      score: number | null;
    }> = [];
    const persistedPerf: Array<{ strategy: string; status: string }> = [];

    const scoringStore: AuditPersistenceStore = Object.assign(store, {
      async upsertFindings() {
        return [];
      },
      async upsertScores(
        _auditId: string,
        _userId: string | null,
        summaries: Array<{ category: string; status: string; score?: number | null }>
      ) {
        for (const s of summaries) {
          const idx = persistedScores.findIndex((r) => r.category === s.category);
          const row = {
            category: s.category,
            status: s.status,
            score: s.score ?? null,
          };
          if (idx >= 0) persistedScores[idx] = row;
          else persistedScores.push(row);
        }
        return [];
      },
      async upsertPerformanceMetrics(
        _auditId: string,
        _userId: string | null,
        _guestHash: string | null,
        metrics: Array<{ strategy: string; status: string }>
      ) {
        persistedPerf.push(
          ...metrics.map((m) => ({ strategy: m.strategy, status: m.status }))
        );
        return [];
      },
    });

    const auditId = "audit-psi-partial";
    store.seedAudit({
      id: auditId,
      targetUrl: `${baseUrl}/`,
    });

    const failingPsiFetch = (async () =>
      new Response("quotaExceeded", { status: 429 })) as unknown as typeof fetch;

    const result = await runCrawlToCompletion({
      store: scoringStore,
      auditId,
      workerId: "worker-psi-partial",
      batchSize: 5,
      runAnalyzers: true,
      guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
      limits: { maxPages: 3, maxDepth: 2, perHostDelayMs: 10 },
      performanceOptions: {
        allowLocalForTest: true,
        bypassCache: true,
        maxRetries: 0,
        retryDelayMs: 0,
        fetchFn: failingPsiFetch,
      },
    });

    expect(result.status).toBe("partial");
    const updatedAudit = await scoringStore.getAudit(auditId);
    expect(updatedAudit?.status).toBe("partial");
    expect(updatedAudit?.scoring_breakdown?.reweighted).toBe(true);
    expect(updatedAudit?.scoring_breakdown?.measuredBaseWeightSum).toBe(75);
    expect(updatedAudit?.overall_score).toBeTypeOf("number");
    const perfScoreRow = persistedScores.find((s) => s.category === "performance");
    expect(perfScoreRow?.status).toBe("not_measured");
    expect(perfScoreRow?.score).toBeNull();
    expect(persistedPerf.some((m) => m.status === "not_measured")).toBe(true);
  });
});
