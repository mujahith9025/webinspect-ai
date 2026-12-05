import http from "node:http";
import type { AddressInfo } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { escapeHtmlForSafeDisplay } from "@/features/ai/guardrails";
import { createInitialCheckpoint } from "@/features/crawler/discovery";
import { guardTargetUrl, pinnedFetch } from "@/features/crawler/guard";
import {
  ACTIVE_JOB_STATUSES,
  type AppendLogInput,
  type AuditJobPatch,
  type AuditPersistenceStore,
  type AuditRecord,
  deduplicateImagesBatch,
  deduplicateLinksBatch,
  isTerminalAuditStatus,
  mapExtractedPageToCrawlStatus,
  type PersistedImageRow,
  type PersistedLinkRow,
  type PersistedPageRow,
} from "@/features/crawler/jobs";
import { runCrawlToCompletion } from "@/features/crawler/runner";
import type {
  AuditJobRow,
  AuditLogRecord,
  FrontierCheckpoint,
} from "@/features/crawler/types";
import { safeCsvEscape } from "@/features/workspace/compare";
import {
  checkAndRecordIpRateLimit,
  hashClientIp,
  verifyRouteBotProtection,
} from "@/lib/security/abuse-guard";
import { applyLedgerSecurityHeaders } from "@/lib/supabase/proxy";

class LoadTestAuditStore implements AuditPersistenceStore {
  audits = new Map<string, AuditRecord>();
  jobs = new Map<string, AuditJobRow>();
  pages = new Map<string, PersistedPageRow>();
  links = new Map<string, PersistedLinkRow>();
  images = new Map<string, PersistedImageRow>();
  logs: AuditLogRecord[] = [];
  seq = 0;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  seedAudit(id: string, targetUrl: string, maxPages = 6): void {
    const nowIso = new Date().toISOString();
    const audit: AuditRecord = {
      id,
      project_id: "proj-load",
      user_id: "user-load",
      target_url: targetUrl,
      status: "queued",
      progress: 0,
      scoring_version: "ledger-v1.1.0",
      lighthouse_version: "12.4.0",
      is_guest: false,
      guest_token_hash: null,
      max_pages: maxPages,
      max_depth: 2,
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
    this.audits.set(id, audit);
    this.jobs.set(id, {
      id: `job-${id}`,
      audit_id: id,
      user_id: "user-load",
      guest_token_hash: null,
      status: "queued",
      attempt_count: 0,
      max_attempts: 3,
      next_retry_at: null,
      lease_owner: null,
      lease_until: null,
      last_error_code: null,
      last_error_message: null,
      checkpoint: createInitialCheckpoint(targetUrl, new URL(targetUrl).origin),
      created_at: nowIso,
      updated_at: nowIso,
    });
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
    this.seedAudit(audit.id, audit.target_url, audit.max_pages);
    const created = this.jobs.get(audit.id)!;
    created.checkpoint = structuredClone(initialCheckpoint);
    return structuredClone(created);
  }
  async claimLease(auditId: string, workerId: string, leaseSeconds = 60) {
    const audit = this.audits.get(auditId) ?? null;
    const job = this.jobs.get(auditId) ?? null;
    if (!audit || !job) return { claimed: false, audit: null, job: null };
    const nowMs = Date.now();
    const leaseExpired = !job.lease_until || Date.parse(job.lease_until) < nowMs;
    const isActive = (ACTIVE_JOB_STATUSES as readonly string[]).includes(job.status);
    if (!isActive || isTerminalAuditStatus(audit.status) || !leaseExpired) {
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
  async reclaimStaleJobs() {
    return { reclaimedToQueued: 0, markedFailed: 0 };
  }
  async updateAudit(auditId: string, patch: Partial<AuditRecord>) {
    const prev = this.audits.get(auditId);
    if (!prev) return null;
    const updated = { ...prev, ...patch, updated_at: new Date().toISOString() };
    this.audits.set(auditId, updated);
    return structuredClone(updated);
  }
  async updateJob(auditId: string, patch: AuditJobPatch) {
    const prev = this.jobs.get(auditId);
    if (!prev) return null;
    const updated = { ...prev, ...patch, updated_at: new Date().toISOString() };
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
    const id = this.nextId("page");
    const nowIso = new Date().toISOString();
    this.pages.set(`${input.auditId}\0${input.url}`, {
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
      created_at: nowIso,
    });
    return { id };
  }
  async upsertLinks(
    auditId: string,
    pageId: string,
    userId: string | null,
    links: Parameters<AuditPersistenceStore["upsertLinks"]>[3]
  ) {
    const deduped = deduplicateLinksBatch(auditId, pageId, userId, links);
    for (const r of deduped) {
      this.links.set(`${auditId}\0${r.source_url}\0${r.target_url}`, r);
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
    for (const r of deduped) {
      this.images.set(`${auditId}\0${pageId}\0${r.src}`, r);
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
    return rec;
  }
  async getPageCounts(auditId: string) {
    const list = await this.listPages(auditId);
    return { total: list.length, passed: list.length, warnings: 0, error: 0 };
  }
  async listPages(auditId: string) {
    return Array.from(this.pages.values())
      .filter((p) => p.audit_id === auditId)
      .map((p) => structuredClone(p));
  }
  async listLogs(auditId: string, limit = 200) {
    return this.logs.filter((l) => l.audit_id === auditId).slice(-limit);
  }
  async requestCancel(auditId: string) {
    const audit = await this.updateAudit(auditId, {
      status: "cancelled",
      completed_at: new Date().toISOString(),
    });
    const job = await this.updateJob(auditId, {
      status: "cancelled",
      lease_owner: null,
      lease_until: null,
    });
    return { audit, job };
  }
  async resetForRetry(auditId: string, seedCheckpoint: FrontierCheckpoint) {
    const audit = await this.updateAudit(auditId, {
      status: "queued",
      error_code: null,
      completed_at: null,
    });
    const job = await this.updateJob(auditId, {
      status: "queued",
      attempt_count: 0,
      lease_owner: null,
      lease_until: null,
      checkpoint: seedCheckpoint,
    });
    return { audit, job };
  }
}

describe("Phase 8 Security, Reliability, Hostile Targets & Queue Load Suite", () => {
  let server: http.Server;
  let port = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const urlPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

      if (urlPath === "/slow") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200);
            res.end("late");
          }
        }, 1200);
        return;
      }

      if (urlPath === "/huge") {
        res.writeHead(200, { "Content-Type": "text/html" });
        const chunk = "A".repeat(16 * 1024);
        for (let i = 0; i < 40; i += 1) {
          res.write(chunk);
        }
        res.end();
        return;
      }

      if (urlPath === "/loop-a") {
        res.writeHead(302, { Location: "/loop-b" });
        res.end();
        return;
      }

      if (urlPath === "/loop-b") {
        res.writeHead(302, { Location: "/loop-a" });
        res.end();
        return;
      }

      if (urlPath === "/broken-500") {
        res.writeHead(500, { "Content-Type": "text/html" });
        res.end("<html><body><h1>Internal Error</h1></body></html>");
        return;
      }

      if (urlPath === "/robots.txt") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("User-agent: *\nAllow: /\n");
        return;
      }

      const idx = urlPath.startsWith("/page-") ? urlPath.slice(6) : "home";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="description" content="Load test target route ${idx}."><title>Target ${idx}</title></head><body><main><h1>Target ${idx}</h1><p>Structured content for queue concurrency load benchmark.</p><a href="/page-1">P1</a><a href="/page-2">P2</a><a href="/page-3">P3</a></main></body></html>`
      );
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("blocks DNS rebinding & internal IP redirects across lookups", async () => {
    let callCount = 0;
    const rebindingLookup = async () => {
      callCount += 1;
      if (callCount === 1) {
        return [{ address: "93.184.216.34", family: 4 as const }];
      }
      return [{ address: "127.0.0.1", family: 4 as const }];
    };

    const firstCheck = await guardTargetUrl("https://rebind-attacker.example/", {
      lookup: rebindingLookup,
    });
    expect(firstCheck.ok).toBe(true);
    if (firstCheck.ok) {
      expect(firstCheck.target.resolvedIp).toBe("93.184.216.34");
    }

    const secondCheck = await guardTargetUrl("https://rebind-attacker.example/step2", {
      lookup: rebindingLookup,
    });
    expect(secondCheck.ok).toBe(false);
    if (!secondCheck.ok) {
      expect(secondCheck.code).toBe("TARGET_BLOCKED_SSRF");
    }
  });

  it("neutralizes CSV formula injection (including leading whitespace), XSS markup, and emits CSP+HSTS headers", () => {
    expect(safeCsvEscape("=CMD|' /C calc'!A0")).toBe(`"'=CMD|' /C calc'!A0"`);
    expect(safeCsvEscape(" =1+1")).toBe(`"' =1+1"`);
    expect(safeCsvEscape("+SUM(A1:A2)")).toBe(`"'+SUM(A1:A2)"`);
    expect(safeCsvEscape("-2+3")).toBe(`"'-2+3"`);
    expect(safeCsvEscape("@SUM(1,1)")).toBe(`"'@SUM(1,1)"`);
    expect(safeCsvEscape("\t=IMPORTXML()")).toBe(`"'\t=IMPORTXML()"`);

    const safeHtml = escapeHtmlForSafeDisplay(`<img src=x onerror="alert(1)">`);
    expect(safeHtml).not.toContain("<");
    expect(safeHtml).not.toContain(">");

    const res = applyLedgerSecurityHeaders(NextResponse.next(), "req-test-1");
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=63072000");
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it("enforces BotID rejection and hashed-IP sliding window rate limits", async () => {
    const botBlocked = await verifyRouteBotProtection({
      developmentBypass: "BAD-BOT",
    });
    expect(botBlocked.allowed).toBe(false);
    expect(botBlocked.isBot).toBe(true);

    const humanAllowed = await verifyRouteBotProtection({
      developmentBypass: "HUMAN",
    });
    expect(humanAllowed.allowed).toBe(true);

    const ipHash = hashClientIp("203.0.113.42", "unit-salt");
    expect(ipHash).not.toContain("203.0.113.42");

    const fakeAdmin = {
      from() {
        return {
          select() {
            const chain = {
              eq() {
                return chain;
              },
              async gte() {
                return { count: 12 };
              },
            };
            return chain;
          },
        };
      },
    } as unknown as SupabaseClient;

    const rate = await checkAndRecordIpRateLimit({
      admin: fakeAdmin,
      ipHash,
      eventType: "guest_audit_started",
      maxPerWindow: 12,
    });
    expect(rate.allowed).toBe(false);
    expect(rate.count).toBe(12);
  });

  it("handles hostile test targets gracefully: slow timeouts, oversized streams, redirect loops & 500 responses", async () => {
    const slowRes = await pinnedFetch({
      url: `http://127.0.0.1:${port}/slow`,
      timeoutMs: 250,
      guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
    });
    expect(slowRes.ok).toBe(false);
    if (!slowRes.ok) {
      expect(slowRes.code).toBe("TIMEOUT");
    }

    const hugeRes = await pinnedFetch({
      url: `http://127.0.0.1:${port}/huge`,
      maxBytes: 32 * 1024,
      guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
    });
    expect(hugeRes.ok).toBe(false);
    if (!hugeRes.ok) {
      expect(hugeRes.code).toBe("RESPONSE_TOO_LARGE");
    }

    const loopRes = await pinnedFetch({
      url: `http://127.0.0.1:${port}/loop-a`,
      maxRedirects: 4,
      guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
    });
    expect(loopRes.ok).toBe(false);

    const brokenRes = await pinnedFetch({
      url: `http://127.0.0.1:${port}/broken-500`,
      guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
    });
    expect(brokenRes.ok).toBe(true);
    if (brokenRes.ok) {
      expect(brokenRes.status).toBe(500);
    }
  });

  it("prevents duplicate concurrent job leases and load-tests 12 parallel audits on local fixture", async () => {
    const store = new LoadTestAuditStore();
    const jobIds = Array.from({ length: 12 }, (_, idx) => `load-audit-${idx + 1}`);
    for (const id of jobIds) {
      store.seedAudit(id, `http://127.0.0.1:${port}/`, 6);
    }

    // Verify duplicate worker contention on the same audit job yields strictly one lease winner
    const [claimA, claimB] = await Promise.all([
      store.claimLease(jobIds[0], "worker-alpha", 60),
      store.claimLease(jobIds[0], "worker-beta", 60),
    ]);
    expect([claimA.claimed, claimB.claimed].filter(Boolean)).toHaveLength(1);
    await store.releaseLease(
      jobIds[0],
      claimA.claimed ? "worker-alpha" : "worker-beta"
    );

    const t0 = performance.now();
    const results = await Promise.all(
      jobIds.map((id, idx) =>
        runCrawlToCompletion({
          store,
          auditId: id,
          workerId: `load-worker-${idx + 1}`,
          batchSize: 4,
          collectRenderedTelemetry: false,
          runAnalyzers: true,
          guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
          limits: { maxPages: 6, maxDepth: 2, perHostDelayMs: 5 },
        })
      )
    );
    const totalMs = performance.now() - t0;

    for (const res of results) {
      expect(["done", "partial"]).toContain(res.status);
    }

    for (const id of jobIds) {
      const auditPages = await store.listPages(id);
      const uniqueUrls = new Set(auditPages.map((p) => p.url));
      expect(uniqueUrls.size).toBe(auditPages.length);
      expect(auditPages.length).toBeGreaterThanOrEqual(4);
    }

    expect(totalMs).toBeLessThan(15_000);
  });
});
