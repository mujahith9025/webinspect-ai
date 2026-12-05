import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import {
  collectMonitoringSnapshot,
  dispatchMonitoringAlerts,
  evaluateOperationalAlerts,
  type OperationalAlert,
} from "@/lib/observability/monitoring";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const TestAlertSchema = z.object({
  mode: z.enum(["synthetic_test", "evaluate_live"]).optional(),
  simulateFailureRatePct: z.number().min(0).max(100).optional(),
  simulateQueueDepth: z.number().int().min(0).max(500).optional(),
});

export async function GET() {
  return withServerSpan("api.monitoring.snapshot", {}, async () => {
    const admin = createSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json(
        {
          ok: true,
          persistenceReady: false,
          snapshot: null,
        },
        { status: 200 }
      );
    }

    const snapshot = await collectMonitoringSnapshot(admin);
    emitProductionMetric("ops.queue.depth", snapshot.queueDepth, {
      stale: String(snapshot.staleLeases > 0),
    });

    return NextResponse.json(
      {
        ok: true,
        persistenceReady: true,
        snapshot,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  });
}

export async function POST(request: NextRequest) {
  return withServerSpan("api.monitoring.test_alert", {}, async () => {
    const admin = createSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json(
        {
          error: "MONITORING_UNAVAILABLE",
          happened: "Database credentials are required to record test alert events.",
          nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
        },
        { status: 503 }
      );
    }

    const user = await getAuthenticatedUser();
    const cookieStore = await cookies();
    const verifiedGuest = verifyGuestTokenCookie(
      cookieStore.get(GUEST_COOKIE_NAME)?.value
    );

    if (!user && !verifiedGuest) {
      return NextResponse.json(
        {
          error: "AUTH_REQUIRED",
          happened:
            "Sign in or start a guest session before firing a test operational alert.",
          nextAction: "Sign in on /sign-in or authenticate to verify alerts.",
        },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const parsed = TestAlertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "INVALID_ALERT_TEST_INPUT",
          happened: "Invalid alert simulation payload.",
          nextAction: "Send { mode: 'synthetic_test' }.",
        },
        { status: 400 }
      );
    }

    const live = await collectMonitoringSnapshot(admin);
    let alertsToDispatch: OperationalAlert[] = [];

    if (
      parsed.data.mode === "evaluate_live" ||
      parsed.data.simulateFailureRatePct !== undefined
    ) {
      const simSnapshot = {
        ...live,
        auditsSucceeded24h:
          parsed.data.simulateFailureRatePct !== undefined
            ? 1
            : live.auditsSucceeded24h,
        auditsFailed24h:
          parsed.data.simulateFailureRatePct !== undefined ? 4 : live.auditsFailed24h,
        auditSuccessRatePct:
          parsed.data.simulateFailureRatePct !== undefined
            ? Math.max(0, 100 - parsed.data.simulateFailureRatePct)
            : live.auditSuccessRatePct,
        queueDepth: parsed.data.simulateQueueDepth ?? live.queueDepth,
      };
      alertsToDispatch = evaluateOperationalAlerts(simSnapshot);
    }

    if (alertsToDispatch.length === 0) {
      alertsToDispatch = [
        {
          code: "SYNTHETIC_TEST_ALERT",
          severity: "warning",
          title: "Phase 9 synthetic alert verification",
          detail:
            "Verified alert pipeline execution, log scrubbing, and persistence cleanly.",
          threshold: "test_trigger",
          observed: `queueDepth=${live.queueDepth}, aiCost24h=$${live.aiCostUsd24h}`,
          triggeredAt: new Date().toISOString(),
        },
      ];
    }

    const dispatchResult = await dispatchMonitoringAlerts({
      admin,
      alerts: alertsToDispatch,
      userId: user?.id ?? null,
      source: "phase9_alert_test",
    });

    logOperationalEvent("info", "monitoring.alert_test_completed", {
      dispatched: dispatchResult.dispatched,
      webhookDelivered: dispatchResult.webhookDelivered,
    });

    return NextResponse.json(
      {
        ok: true,
        alerts: alertsToDispatch,
        dispatched: dispatchResult.dispatched,
        webhookDelivered: dispatchResult.webhookDelivered,
      },
      { status: 200 }
    );
  });
}
