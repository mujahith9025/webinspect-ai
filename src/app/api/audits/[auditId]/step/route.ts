import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { evaluateAndPersistAuditAlerts } from "@/features/alerts/evaluator";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { runCrawlStep } from "@/features/crawler/runner";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { dispatchAlertEventNotifications } from "@/features/notifications/deliver";
import { dispatchMlCollectionJob } from "@/features/ml/collection";
import { recordScheduleExecutionOutcome } from "@/features/schedules/dispatcher";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 180;

const StepInputSchema = z.object({
  batchSize: z.number().int().min(1).max(5).optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ auditId: string }> }
) {
  const { auditId } = await context.params;
  if (!z.string().uuid().safeParse(auditId).success) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: LEDGER_ERRORS.NOT_FOUND.happened,
        nextAction: LEDGER_ERRORS.NOT_FOUND.nextAction,
      },
      { status: 404 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened:
          "Crawl worker step runner requires SUPABASE_SECRET_KEY on the server.",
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

  const store = createSupabaseAuditStore(admin);
  const auth = await authorizeAuditAccess(store, auditId, {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  });

  if (!auth.ok) {
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return NextResponse.json(
      {
        error: notice.code,
        happened: notice.happened,
        nextAction: notice.nextAction,
      },
      { status: auth.status }
    );
  }

  let batchSize = 5;
  try {
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      const parsed = StepInputSchema.safeParse(JSON.parse(rawText));
      if (parsed.success && parsed.data.batchSize !== undefined) {
        batchSize = parsed.data.batchSize;
      }
    }
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_JSON",
        happened: "Step request body was not valid JSON.",
        nextAction: "Send an empty body or { batchSize: 1..10 } and retry.",
      },
      { status: 400 }
    );
  }

  const startedAt = performance.now();
  const result = await withServerSpan(
    "audit.step.execute",
    { auditId, batchSize },
    () =>
      runCrawlStep({
        store,
        auditId,
        workerId: `api-${crypto.randomUUID()}`,
        batchSize,
        leaseSeconds: 150,
        softTimeBudgetMs: 45_000,
        collectRenderedTelemetry: true,
        runAnalyzers: true,
      })
  );

  const durationMs = Math.round(performance.now() - startedAt);
  emitProductionMetric("audit.step.duration_ms", durationMs, {
    status: result.status,
  });
  if (
    result.status === "done" ||
    result.status === "partial" ||
    result.status === "failed"
  ) {
    emitProductionMetric("audit.completed", 1, { status: result.status });
    logOperationalEvent(
      result.status === "failed" ? "warn" : "info",
      "audit.terminal",
      {
        auditId,
        status: result.status,
        durationMs,
        pagesProcessed: result.pagesProcessedInBatch,
        pagesCrawled: result.pagesCrawled,
      }
    );

    // Phase 10: record scheduled run outcome and evaluate alert rules cleanly
    try {
      const { data: metaAudit } = await admin
        .from("audits")
        .select("user_id, schedule_id, schedule_slot_key, blocked_reason, error_code")
        .eq("id", auditId)
        .maybeSingle();

      if (metaAudit?.schedule_id) {
        await recordScheduleExecutionOutcome({
          admin,
          scheduleId: metaAudit.schedule_id,
          auditId,
          slotKey: metaAudit.schedule_slot_key ?? null,
          succeeded: result.status === "done" || result.status === "partial",
          failureReason: metaAudit.blocked_reason ?? metaAudit.error_code ?? null,
        });
      }

      if (metaAudit?.user_id) {
        const alertOutcome = await evaluateAndPersistAuditAlerts({
          admin,
          auditId,
        });
        if (alertOutcome.insertedAlertIds.length > 0) {
          await dispatchAlertEventNotifications({
            admin,
            alertEventIds: alertOutcome.insertedAlertIds,
          });
        }
        if (result.status === "done" || result.status === "partial") {
          await dispatchMlCollectionJob(admin, {
            kind: "audit_completed",
            auditId,
            userId: metaAudit.user_id,
          });
        }
      }
    } catch {
      // Non-fatal post-audit alerting hook
    }
  }

  return NextResponse.json(result);
}
