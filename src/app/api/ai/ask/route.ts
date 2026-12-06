import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { askYourAudit } from "@/features/ai/ask-agent";
import {
  buildSampleAskSnapshot,
  createSupabaseAskQuotaStore,
  insertAuditEnquiry,
} from "@/features/ai/ask-store";
import { AskToolAccessError } from "@/features/ai/ask-tools";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { getOrgQuotaUsage } from "@/features/orgs/store";
import { isAskYourAuditEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";
import { verifyRouteBotProtection } from "@/lib/security/abuse-guard";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const AskRequestSchema = z.object({
  auditId: z.string().trim().min(1).max(120),
  compareAuditId: z.string().uuid().optional().nullable(),
  question: z.string().trim().min(2).max(800),
  save: z.boolean().optional(),
  preferDeterministic: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const botCheck = await verifyRouteBotProtection();
  if (!botCheck.allowed) {
    return NextResponse.json(
      {
        error: "BOT_DETECTED",
        happened: botCheck.reason ?? "Automated request rejected on Ask Your Audit.",
        nextAction: "Submit your enquiry directly from the /ask sheet.",
      },
      { status: 403 }
    );
  }

  const user = await getAuthenticatedUser();
  if (!(await isAskYourAuditEnabled({ userId: user?.id, email: user?.email }))) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Ask Your Audit is currently disabled by feature flag.",
        nextAction: "Enable ask-your-audit-enabled flag to access /ask.",
      },
      { status: 503 }
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = AskRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_ENQUIRY_INPUT",
        happened: parsed.error.issues[0]?.message ?? "Invalid enquiry payload.",
        nextAction: "Enter a plain-language question (2–800 characters).",
      },
      { status: 400 }
    );
  }

  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );
  const identity = {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };

  // Sample demo audit path (no DB write, full grounded read-only tools over sample snapshot)
  if (parsed.data.auditId === SAMPLE_INSPECTION_RUN.id) {
    const result = await askYourAudit({
      question: parsed.data.question,
      preferDeterministic: parsed.data.preferDeterministic,
      toolsContext: {
        auditId: SAMPLE_INSPECTION_RUN.id,
        compareAuditId: parsed.data.compareAuditId ?? null,
        userId: identity.userId,
        guestTokenHash: identity.guestTokenHash,
        snapshot: buildSampleAskSnapshot(),
      },
    });

    emitProductionMetric("ai.enquiry.duration_ms", Date.now() - startedAt, {
      mode: result.generationMode,
      sample: "true",
    });

    return NextResponse.json(
      {
        ok: true,
        isSample: true,
        enquiry: null,
        result,
      },
      { status: 200 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: "Database credentials unavailable for audit enquiry.",
        nextAction: "Verify Supabase configuration and retry.",
      },
      { status: 503 }
    );
  }

  const store = createSupabaseAuditStore(admin);
  const auth = await authorizeAuditAccess(store, parsed.data.auditId, identity);
  if (!auth.ok) {
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return NextResponse.json(
      { error: notice.code, happened: notice.happened, nextAction: notice.nextAction },
      { status: auth.status }
    );
  }

  if (parsed.data.compareAuditId) {
    const compareAuth = await authorizeAuditAccess(
      store,
      parsed.data.compareAuditId,
      identity
    );
    if (!compareAuth.ok) {
      return NextResponse.json(
        {
          error: LEDGER_ERRORS.NOT_FOUND.code,
          happened: "Comparison baseline audit not found under your permissions.",
          nextAction: "Select a baseline audit you own.",
        },
        { status: compareAuth.status }
      );
    }
  }

  if (auth.audit.org_id) {
    if (!hasOrgPermission(auth.orgRole, "runAudits")) {
      return NextResponse.json(
        {
          error: "FORBIDDEN",
          happened:
            "Client viewers are read-only and cannot trigger new AI audit enquiries.",
          nextAction: "View saved enquiries or request analyst access.",
        },
        { status: 403 }
      );
    }
    const orgUsage = await getOrgQuotaUsage(admin, auth.audit.org_id);
    if (orgUsage && orgUsage.monthlyAiEnquiriesUsed >= orgUsage.monthlyAiEnquiryLimit) {
      return NextResponse.json(
        {
          error: "ORG_QUOTA_EXCEEDED",
          happened: `Monthly organization AI enquiry quota (${orgUsage.monthlyAiEnquiryLimit}) reached.`,
          nextAction: "Increase the organization AI enquiry limit in /team.",
        },
        { status: 429 }
      );
    }
  }

  const rlsClient = user ? await createSupabaseServerClient() : null;

  try {
    const result = await withServerSpan(
      "ai.ask.enquiry",
      {
        audit_id: auth.audit.id,
        authenticated: String(Boolean(user)),
      },
      async () =>
        askYourAudit({
          question: parsed.data.question,
          preferDeterministic: parsed.data.preferDeterministic,
          toolsContext: {
            auditId: auth.audit.id,
            compareAuditId: parsed.data.compareAuditId ?? null,
            userId: identity.userId,
            guestTokenHash: identity.guestTokenHash,
            rlsClient,
            adminClient: admin,
          },
          quotaStore: createSupabaseAskQuotaStore(admin),
        })
    );

    let persisted = null;
    if (!result.blockedReason) {
      const dbWriteClient = user && rlsClient ? rlsClient : admin;
      persisted = await insertAuditEnquiry({
        client: dbWriteClient,
        userId: identity.userId,
        guestTokenHash: identity.guestTokenHash,
        orgId: auth.audit.org_id ?? null,
        result,
        sourceChannel: "web",
        isSaved: Boolean(parsed.data.save),
      });
    }

    emitProductionMetric("ai.enquiry.count", 1, {
      mode: result.generationMode,
      missingData: String(result.isMissingData),
      blocked: String(Boolean(result.blockedReason)),
    });
    emitProductionMetric("ai.enquiry.duration_ms", Date.now() - startedAt, {
      mode: result.generationMode,
    });
    logOperationalEvent("info", "ai.ask.completed", {
      auditId: auth.audit.id,
      generationMode: result.generationMode,
      toolCount: result.toolCalls.length,
      latencyMs: Date.now() - startedAt,
    });

    return NextResponse.json(
      {
        ok: true,
        isSample: false,
        enquiry: persisted,
        result,
      },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof AskToolAccessError) {
      return NextResponse.json(
        {
          error: err.code,
          happened: err.message,
          nextAction: "Verify you own the selected audit snapshot.",
        },
        { status: err.status }
      );
    }
    return NextResponse.json(
      {
        error: "ENQUIRY_FAILED",
        happened:
          err instanceof Error ? err.message : "Failed to complete audit enquiry.",
        nextAction: "Retry your enquiry.",
      },
      { status: 500 }
    );
  }
}
