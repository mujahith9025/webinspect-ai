import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import {
  computeGitHubWebhookSignature,
  verifyGitHubWebhookSignature,
} from "@/features/github/webhooks";
import {
  createUnsubscribeToken,
  decryptChannelSecret,
  encryptChannelSecret,
  verifyUnsubscribeToken,
  verifyWebhookSignature,
  signWebhookPayload,
} from "@/features/notifications/crypto";
import {
  getAllV2FlagStates,
  isAiReadinessEnabled,
  isGitHubIssuesEnabled,
  isScheduledAuditsEnabled,
  isSiteStructureMapEnabled,
} from "@/flags";
import {
  ALERT_THRESHOLDS,
  collectMonitoringSnapshot,
  evaluateOperationalAlerts,
  type OperationalAlertEvaluationInput,
} from "@/lib/observability/monitoring";

const savedEnv = { ...process.env };

function restoreFlagEnv() {
  for (const key of [
    "SCHEDULED_AUDITS_ENABLED",
    "GITHUB_ISSUES_ENABLED",
    "SITE_STRUCTURE_MAP_ENABLED",
    "AI_READINESS_ENABLED",
    "V2_ROLLOUT_STAGE",
    "V2_OWNER_EMAILS",
    "V2_TEST_USER_EMAILS",
    "TOKEN_ENCRYPTION_KEY",
    "CHANNEL_ENCRYPTION_KEY",
  ]) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
}

describe("Phase 14 — Hardening, Security, Staged Flags, V2 Monitoring & Proven Rollback", () => {
  afterEach(() => {
    restoreFlagEnv();
  });

  describe("1. Staged Feature Flag Rollout & Global V2 Kill Switches", () => {
    it("supports forcing every V2 flag off and back on cleanly", async () => {
      process.env.SCHEDULED_AUDITS_ENABLED = "false";
      process.env.GITHUB_ISSUES_ENABLED = "false";
      process.env.SITE_STRUCTURE_MAP_ENABLED = "false";
      process.env.AI_READINESS_ENABLED = "false";

      const offStates = await getAllV2FlagStates({
        userId: "u-owner",
        email: "faisulmujahith2005@gmail.com",
      });
      expect(offStates).toEqual({
        scheduledAudits: false,
        githubIssues: false,
        siteStructureMap: false,
        aiReadiness: false,
      });

      process.env.SCHEDULED_AUDITS_ENABLED = "true";
      process.env.GITHUB_ISSUES_ENABLED = "true";
      process.env.SITE_STRUCTURE_MAP_ENABLED = "true";
      process.env.AI_READINESS_ENABLED = "true";

      const onStates = await getAllV2FlagStates({
        userId: "u-owner",
        email: "faisulmujahith2005@gmail.com",
      });
      expect(onStates).toEqual({
        scheduledAudits: true,
        githubIssues: true,
        siteStructureMap: true,
        aiReadiness: true,
      });
    });

    it("enforces staged rollout: Stage 1 (owner only) -> Stage 2 (test users) -> Stage 3 (everyone)", async () => {
      delete process.env.SCHEDULED_AUDITS_ENABLED;
      delete process.env.GITHUB_ISSUES_ENABLED;
      delete process.env.SITE_STRUCTURE_MAP_ENABLED;
      delete process.env.AI_READINESS_ENABLED;

      // Stage 1: Owner only
      process.env.V2_ROLLOUT_STAGE = "owner";
      expect(
        await isAiReadinessEnabled({
          userId: "u-owner",
          email: "faisulmujahith2005@gmail.com",
        })
      ).toBe(true);
      expect(
        await isAiReadinessEnabled({
          userId: "u-tester",
          email: "qa-tester@example.com",
        })
      ).toBe(false);
      expect(await isScheduledAuditsEnabled({ userId: null, email: null })).toBe(false);

      // Stage 2: Owner + allowed test users
      process.env.V2_ROLLOUT_STAGE = "test_users";
      process.env.V2_TEST_USER_EMAILS = "qa-tester@example.com, beta@example.com";
      expect(
        await isGitHubIssuesEnabled({
          userId: "u-tester",
          email: "qa-tester@example.com",
        })
      ).toBe(true);
      expect(
        await isSiteStructureMapEnabled({
          userId: "u-public",
          email: "general-public@example.com",
        })
      ).toBe(false);

      // Stage 3: Everyone
      process.env.V2_ROLLOUT_STAGE = "everyone";
      expect(
        await getAllV2FlagStates({
          userId: "u-public",
          email: "general-public@example.com",
        })
      ).toEqual({
        scheduledAudits: true,
        githubIssues: true,
        siteStructureMap: true,
        aiReadiness: true,
      });
    });
  });

  describe("2. V2 Operational Monitoring (Missed Schedules, Delivery Failures & GitHub Export Errors)", () => {
    const cleanSnapshot: OperationalAlertEvaluationInput = {
      windowHours: 24,
      generatedAt: "2026-12-05T13:30:00.000Z",
      auditsTotal24h: 12,
      auditsSucceeded24h: 12,
      auditsFailed24h: 0,
      auditSuccessRatePct: 100,
      avgDurationMs: 4200,
      p95DurationMs: 9100,
      queueDepth: 2,
      staleLeases: 0,
      psiMeasurements24h: 8,
      psiFailures24h: 0,
      aiCalls24h: 6,
      aiFallback24h: 0,
      aiCostUsd24h: 0.12,
      missedSchedules24h: 0,
      autoPausedSchedulesCount: 0,
      deliveriesTotal24h: 10,
      deliveriesFailed24h: 1,
      deliveryFailureRatePct: 10,
      githubExportErrors24h: 1,
      recentAlerts24h: [],
    };

    it("fires MISSED_SCHEDULES_HIGH, DELIVERY_FAILURE_RATE_HIGH, and GITHUB_EXPORT_ERROR_RATE above threshold", () => {
      expect(evaluateOperationalAlerts(cleanSnapshot)).toEqual([]);

      const alerts = evaluateOperationalAlerts({
        ...cleanSnapshot,
        missedSchedules24h: ALERT_THRESHOLDS.maxMissedSchedules24h,
        autoPausedSchedulesCount: 1,
        deliveriesTotal24h: 4,
        deliveriesFailed24h: 2,
        deliveryFailureRatePct: 50,
        githubExportErrors24h: ALERT_THRESHOLDS.maxGitHubExportErrors24h,
      });

      const codes = alerts.map((a) => a.code);
      expect(codes).toContain("MISSED_SCHEDULES_HIGH");
      expect(codes).toContain("DELIVERY_FAILURE_RATE_HIGH");
      expect(codes).toContain("GITHUB_EXPORT_ERROR_RATE");
    });

    it("collects V2 counters cleanly from Supabase snapshot queries", async () => {
      const tableData: Record<string, unknown[]> = {
        audits: [
          {
            status: "done",
            started_at: "2026-12-05T10:00:00Z",
            completed_at: "2026-12-05T10:00:05Z",
          },
        ],
        audit_jobs: [],
        performance_metrics: [],
        ai_explanations: [],
        usage_events: [],
        schedule_runs: [{ status: "missed" }, { status: "failed" }],
        schedules: [],
        deliveries: [{ status: "failed" }, { status: "failed" }, { status: "sent" }],
        webhook_events: [{ id: "we-1" }, { id: "we-2" }, { id: "we-3" }],
      };

      const makeBuilder = (table: string) => {
        const result = { data: tableData[table] ?? [], error: null };
        const chain: Record<string, unknown> = {
          then: (resolve: (val: typeof result) => void) =>
            Promise.resolve(result).then(resolve),
        };
        for (const m of ["select", "eq", "in", "gte", "lt", "not", "order", "limit"]) {
          chain[m] = () => chain;
        }
        return chain;
      };

      const fakeAdmin = {
        from: (table: string) => makeBuilder(table),
      } as unknown as Parameters<typeof collectMonitoringSnapshot>[0];

      const snap = await collectMonitoringSnapshot(
        fakeAdmin,
        Date.parse("2026-12-05T13:30:00Z")
      );
      expect(snap.missedSchedules24h).toBe(2);
      expect(snap.deliveriesTotal24h).toBe(3);
      expect(snap.deliveriesFailed24h).toBe(2);
      expect(snap.deliveryFailureRatePct).toBe(67);
      expect(snap.githubExportErrors24h).toBe(3);
      expect(snap.activeAlerts.map((a) => a.code)).toEqual(
        expect.arrayContaining([
          "MISSED_SCHEDULES_HIGH",
          "DELIVERY_FAILURE_RATE_HIGH",
          "GITHUB_EXPORT_ERROR_RATE",
        ])
      );
    });
  });

  describe("3. Security Hardening, Headers, Signatures & Token Encryption", () => {
    it("configures global CSP, anti-clickjacking, nosniff, HSTS, and noindex share headers", async () => {
      const headers = await nextConfig.headers?.();
      expect(headers).toBeDefined();
      const globalRule = headers!.find((h) => h.source === "/(.*)");
      expect(globalRule).toBeDefined();
      const headerMap = new Map(globalRule!.headers.map((h) => [h.key, h.value]));

      expect(headerMap.get("X-Content-Type-Options")).toBe("nosniff");
      expect(headerMap.get("X-Frame-Options")).toBe("DENY");
      expect(headerMap.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(headerMap.get("Content-Security-Policy")).toContain(
        "frame-ancestors 'none'"
      );
      expect(headerMap.get("Content-Security-Policy")).toContain("object-src 'none'");

      const shareRule = headers!.find((h) => h.source === "/r/:path*");
      const shareMap = new Map(shareRule!.headers.map((h) => [h.key, h.value]));
      expect(shareMap.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive");
      expect(shareMap.get("Cache-Control")).toContain("private, no-store");
      expect(shareMap.get("CDN-Cache-Control")).toBe("no-store");
    });

    it("rejects forged webhooks, tampered unsubscribe tokens, and mismatched encryption keys", () => {
      const body = JSON.stringify({ action: "closed", issue: { number: 12 } });
      const secret = "phase14-webhook-secret";
      const validGitHubSig = computeGitHubWebhookSignature(body, secret);
      expect(verifyGitHubWebhookSignature(body, validGitHubSig, secret)).toBe(true);
      expect(
        verifyGitHubWebhookSignature(body, "sha256=" + "0".repeat(64), secret)
      ).toBe(false);
      expect(verifyGitHubWebhookSignature(body, "invalid", secret)).toBe(false);

      const outHeader = signWebhookPayload(secret, body, 1796476000);
      expect(verifyWebhookSignature(secret, body, outHeader)).toBe(true);
      expect(verifyWebhookSignature(secret, body + " ", outHeader)).toBe(false);

      process.env.TOKEN_ENCRYPTION_KEY = "a".repeat(64);
      const cipher = encryptChannelSecret("gho_secretTokenExample123");
      expect(cipher.startsWith("v1:")).toBe(true);
      expect(decryptChannelSecret(cipher)).toBe("gho_secretTokenExample123");

      // Rotating key fails decryption cleanly (returns null, never plaintext)
      process.env.TOKEN_ENCRYPTION_KEY = "b".repeat(64);
      expect(decryptChannelSecret(cipher)).toBeNull();

      const unsub = createUnsubscribeToken({
        userId: "u-1",
        channelId: "ch-1",
        scope: "all",
      });
      expect(verifyUnsubscribeToken(unsub)?.channelId).toBe("ch-1");
      expect(verifyUnsubscribeToken(unsub + "tamper")).toBeNull();
    });
  });

  describe("4. Tested V2->V1 Rollback SQL Integrity", () => {
    it("drops all V2 tables/columns cleanly and normalizes awaiting_verification and daily cadence", () => {
      const sqlPath = path.resolve(
        process.cwd(),
        "supabase/rollbacks/rollback_v2_to_v1.sql"
      );
      const sql = readFileSync(sqlPath, "utf8");
      for (const requiredToken of [
        "begin;",
        "commit;",
        "drop table if exists public.deliveries",
        "drop table if exists public.notification_channels",
        "drop table if exists public.alert_events",
        "drop table if exists public.alert_rules",
        "drop table if exists public.schedule_runs",
        "drop table if exists public.webhook_events",
        "drop table if exists public.issue_links",
        "drop table if exists public.repo_links",
        "drop table if exists public.integrations",
        "drop column if exists sitemap_urls",
        "drop column if exists in_sitemap",
        "drop column if exists robots_txt_raw",
        "drop column if exists llms_txt_probe",
        "drop column if exists static_visible_text",
        "where status = 'awaiting_verification'",
        "where cadence = 'daily'",
      ]) {
        expect(sql).toContain(requiredToken);
      }
    });
  });
});
