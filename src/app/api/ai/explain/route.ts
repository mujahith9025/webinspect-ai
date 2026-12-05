import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  generateGroundedExecutiveSummary,
  generateGroundedFindingExplanation,
  generateGroundedFixDraft,
} from "@/features/ai/explainer";
import { FixDraftKindSchema } from "@/features/ai/schemas";
import {
  buildGroundedExecutiveInput,
  buildGroundedFindingInputFromRow,
  createSupabaseAiCacheStore,
} from "@/features/ai/store";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { authorizeFindingAccess } from "@/features/workspace/finding-auth";
import { hydrateWorkspaceFromAudit } from "@/features/workspace/loader";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import { verifyRouteBotProtection } from "@/lib/security/abuse-guard";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ExplainRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("finding"),
    findingId: z.string().uuid(),
  }),
  z.object({
    mode: z.literal("fix_draft"),
    findingId: z.string().uuid(),
    kind: FixDraftKindSchema,
  }),
  z.object({
    mode: z.literal("executive_summary"),
    auditId: z.string().uuid(),
  }),
]);

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const botCheck = await verifyRouteBotProtection();
  if (!botCheck.allowed) {
    return NextResponse.json(
      {
        error: "BOT_DETECTED",
        happened:
          botCheck.reason ?? "Automated request rejected on AI explanation endpoint.",
        nextAction: "Trigger explanations from the interactive workspace UI.",
      },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = ExplainRequestSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_AI_REQUEST",
        happened:
          "Specify a valid mode (finding, fix_draft, executive_summary) and target ID.",
        nextAction: "Check the selected finding or audit and try again.",
      },
      { status: 400 }
    );
  }

  if (parsed.data.mode === "finding" || parsed.data.mode === "fix_draft") {
    const auth = await authorizeFindingAccess(parsed.data.findingId);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error, happened: auth.happened, nextAction: auth.nextAction },
        { status: auth.status }
      );
    }

    let pageTitle: string | null = null;
    if (auth.finding.page_id) {
      const { data: pageRow } = await auth.admin
        .from("pages")
        .select("title")
        .eq("id", auth.finding.page_id)
        .maybeSingle();
      pageTitle = (pageRow?.title as string | null) ?? null;
    }

    const cacheStore = createSupabaseAiCacheStore(auth.admin);
    const findingInput = buildGroundedFindingInputFromRow(auth.finding, pageTitle);

    const requestData = parsed.data;
    const result = await withServerSpan(
      "ai.explain.finding",
      {
        mode: requestData.mode,
        finding_id: requestData.findingId,
      },
      async () =>
        requestData.mode === "finding"
          ? await generateGroundedFindingExplanation({
              input: findingInput,
              userId: auth.userId,
              guestTokenHash: auth.guestTokenHash,
              cacheStore,
            })
          : await generateGroundedFixDraft({
              input: findingInput,
              kind: requestData.kind,
              userId: auth.userId,
              guestTokenHash: auth.guestTokenHash,
              cacheStore,
            })
    );

    emitProductionMetric("ai.explanation.latency_ms", Date.now() - startedAt, {
      mode: parsed.data.mode,
      generationMode: result.generationMode,
      cached: String(result.cached),
    });
    logOperationalEvent("info", "ai.explain.completed", {
      mode: parsed.data.mode,
      generationMode: result.generationMode,
      cached: result.cached,
      latencyMs: Date.now() - startedAt,
    });

    return NextResponse.json({ ok: true, result }, { status: 200 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened:
          "Database credentials are unavailable for generating executive summary.",
        nextAction: "Verify Supabase configuration and retry.",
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
  const identity = {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };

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

  const workspace = await hydrateWorkspaceFromAudit(store, auth.audit, {
    isAuthenticated: Boolean(user),
    userEmail: user?.email ?? null,
  });

  const executiveInput = buildGroundedExecutiveInput({
    audit: auth.audit,
    runSummary: workspace.runSummary,
  });

  const cacheStore = createSupabaseAiCacheStore(admin);
  const result = await withServerSpan(
    "ai.explain.executive_summary",
    {
      audit_id: auth.audit.id,
    },
    async () =>
      generateGroundedExecutiveSummary({
        input: executiveInput,
        userId: identity.userId,
        guestTokenHash: identity.guestTokenHash,
        cacheStore,
      })
  );

  emitProductionMetric("ai.explanation.latency_ms", Date.now() - startedAt, {
    mode: "executive_summary",
    generationMode: result.generationMode,
    cached: String(result.cached),
  });
  logOperationalEvent("info", "ai.explain.completed", {
    mode: "executive_summary",
    auditId: auth.audit.id,
    generationMode: result.generationMode,
    cached: result.cached,
    latencyMs: Date.now() - startedAt,
  });

  return NextResponse.json({ ok: true, result }, { status: 200 });
}
