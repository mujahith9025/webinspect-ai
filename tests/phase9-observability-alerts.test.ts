import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALERT_THRESHOLDS,
  dispatchMonitoringAlerts,
  evaluateOperationalAlerts,
} from "@/lib/observability/monitoring";
import { redactSensitiveLogData } from "@/lib/observability/telemetry";

describe("Phase 9 Observability, Log Redaction & Alert Rules", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.OPS_ALERT_WEBHOOK_URL;
  });

  it("scrubs secrets, tokens, emails, cookies, and auth headers recursively", () => {
    const raw = {
      auditId: "11111111-1111-4111-8111-111111111111",
      targetOrigin: "https://example.com",
      apiKey: "sb_secret_super_sensitive_123456",
      authorizationHeader: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def",
      userEmail: "founder@example.com",
      nested: {
        cookie: "webinspect_guest=signed_cookie",
        message:
          "Contact admin@example.com or use Bearer tok_secret_xyz and sb_secret_abcd9999",
      },
    };

    const scrubbed = redactSensitiveLogData(raw);
    const serialized = JSON.stringify(scrubbed);

    expect(serialized).not.toContain("sb_secret_super_sensitive_123456");
    expect(serialized).not.toContain("founder@example.com");
    expect(serialized).not.toContain("admin@example.com");
    expect(serialized).not.toContain("tok_secret_xyz");
    expect(serialized).not.toContain("signed_cookie");
    expect(serialized).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(scrubbed.auditId).toBe("11111111-1111-4111-8111-111111111111");
    expect(scrubbed.targetOrigin).toBe("https://example.com");
  });

  it("returns zero alerts when all operational metrics sit within healthy SLOs", () => {
    const alerts = evaluateOperationalAlerts({
      windowHours: 24,
      generatedAt: "2026-12-05T09:00:00.000Z",
      auditsTotal24h: 12,
      auditsSucceeded24h: 12,
      auditsFailed24h: 0,
      auditSuccessRatePct: 100,
      avgDurationMs: 14_500,
      p95DurationMs: 28_000,
      queueDepth: 2,
      staleLeases: 0,
      psiMeasurements24h: 16,
      psiFailures24h: 0,
      aiCalls24h: 24,
      aiFallback24h: 0,
      aiCostUsd24h: 0.42,
      recentAlerts24h: [],
    });

    expect(alerts).toHaveLength(0);
  });

  it("fires all 4 SLO alerts when thresholds are breached", () => {
    const alerts = evaluateOperationalAlerts({
      windowHours: 24,
      generatedAt: "2026-12-05T09:00:00.000Z",
      auditsTotal24h: 10,
      auditsSucceeded24h: 5,
      auditsFailed24h: 5,
      auditSuccessRatePct: 50,
      avgDurationMs: 42_000,
      p95DurationMs: 90_000,
      queueDepth: ALERT_THRESHOLDS.maxQueueDepth + 5,
      staleLeases: ALERT_THRESHOLDS.maxStaleLeases + 1,
      psiMeasurements24h: 10,
      psiFailures24h: ALERT_THRESHOLDS.maxPsiFailures24h,
      aiCalls24h: 200,
      aiFallback24h: 4,
      aiCostUsd24h: ALERT_THRESHOLDS.maxAiCostUsd24h + 1.25,
      recentAlerts24h: [],
    });

    const codes = alerts.map((a) => a.code);
    expect(codes).toContain("AUDIT_FAILURE_RATE_HIGH");
    expect(codes).toContain("QUEUE_BACKLOG_HIGH");
    expect(codes).toContain("PSI_OUTAGE_RATE");
    expect(codes).toContain("AI_DAILY_BUDGET_ALERT");
  });

  it("dispatches triggered alerts to Supabase usage_events and HTTPS webhook cleanly", async () => {
    const insertedRows: Array<Record<string, unknown>> = [];
    const fakeAdmin = {
      from(table: string) {
        expect(table).toBe("usage_events");
        return {
          async insert(payload: Record<string, unknown>) {
            insertedRows.push(payload);
            return { error: null };
          },
        };
      },
    };

    process.env.OPS_ALERT_WEBHOOK_URL = "https://ops.example.com/hook";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const alerts = evaluateOperationalAlerts({
      windowHours: 24,
      generatedAt: "2026-12-05T09:00:00.000Z",
      auditsTotal24h: 5,
      auditsSucceeded24h: 1,
      auditsFailed24h: 4,
      auditSuccessRatePct: 20,
      avgDurationMs: null,
      p95DurationMs: null,
      queueDepth: 32,
      staleLeases: 0,
      psiMeasurements24h: 0,
      psiFailures24h: 0,
      aiCalls24h: 0,
      aiFallback24h: 0,
      aiCostUsd24h: 0,
      recentAlerts24h: [],
    });

    const result = await dispatchMonitoringAlerts({
      admin: fakeAdmin as unknown as Parameters<
        typeof dispatchMonitoringAlerts
      >[0]["admin"],
      alerts,
      source: "vitest_synthetic_alert",
    });

    expect(result.dispatched).toBe(2);
    expect(result.webhookDelivered).toBe(true);
    expect(insertedRows).toHaveLength(2);
    expect(insertedRows[0]?.event_type).toBe("ops_alert_fired");
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://ops.example.com/hook",
      expect.objectContaining({ method: "POST" })
    );
  });
});
