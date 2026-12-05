import crypto from "node:crypto";
import { cookies } from "next/headers";
import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { LIGHTHOUSE_ENGINE_VERSION, SCORING_VERSION } from "@/analyzers/contracts";
import { getAuthenticatedUser } from "@/features/auth/session";
import { createInitialCheckpoint } from "@/features/crawler/discovery";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import { runCrawlStep } from "@/features/crawler/runner";
import {
  createGuestCookieOptions,
  GUEST_AUDIT_LIMIT,
  GUEST_COOKIE_NAME,
  GUEST_PAGE_LIMIT,
  hashGuestTokenId,
  signGuestTokenCookie,
  verifyGuestTokenCookie,
} from "@/features/guest/quota";
import { normalizeProjectOrigin } from "@/features/projects/schemas";
import { getGuestTokenSecret } from "@/lib/env";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import {
  checkAndRecordIpRateLimit,
  extractClientIp,
  hashClientIp,
  verifyRouteBotProtection,
} from "@/lib/security/abuse-guard";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const GuestAuditInputSchema = z.object({
  url: z.string().trim().min(1),
});

export async function GET() {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(GUEST_COOKIE_NAME)?.value;
  const verified = verifyGuestTokenCookie(rawCookie);

  if (!verified) {
    return NextResponse.json({
      limit: GUEST_AUDIT_LIMIT,
      maxPages: GUEST_PAGE_LIMIT,
      used: 0,
      remaining: GUEST_AUDIT_LIMIT,
      audit: null,
    });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({
      limit: GUEST_AUDIT_LIMIT,
      maxPages: GUEST_PAGE_LIMIT,
      used: 0,
      remaining: GUEST_AUDIT_LIMIT,
      audit: null,
      persistenceReady: false,
    });
  }

  const { data: audits } = await admin
    .from("audits")
    .select(
      "id, project_id, target_url, status, progress, scoring_version, lighthouse_version, max_pages, is_guest, created_at"
    )
    .eq("guest_token_hash", verified.tokenHash)
    .order("created_at", { ascending: false })
    .limit(1);

  const usedCount = audits?.length ?? 0;
  return NextResponse.json({
    limit: GUEST_AUDIT_LIMIT,
    maxPages: GUEST_PAGE_LIMIT,
    used: usedCount,
    remaining: Math.max(0, GUEST_AUDIT_LIMIT - usedCount),
    audit: audits?.[0] ?? null,
    persistenceReady: true,
  });
}

export async function POST(request: NextRequest) {
  const botCheck = await verifyRouteBotProtection();
  if (!botCheck.allowed) {
    return NextResponse.json(
      {
        error: "BOT_DETECTED",
        happened:
          botCheck.reason ?? "Automated request rejected on guest audit intake.",
        nextAction:
          "Run inspection interactively in a standard browser session or sign in.",
      },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_JSON",
        happened: "Request payload was not valid JSON.",
        nextAction: "Submit { url: 'https://example.com' } and retry.",
      },
      { status: 400 }
    );
  }

  const parsedBody = GuestAuditInputSchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.URL_REQUIRED.code,
        happened: LEDGER_ERRORS.URL_REQUIRED.happened,
        nextAction: LEDGER_ERRORS.URL_REQUIRED.nextAction,
      },
      { status: 400 }
    );
  }

  const normalized = normalizeProjectOrigin(parsedBody.data.url);
  if (!normalized.ok) {
    return NextResponse.json(
      {
        error: normalized.code,
        happened: normalized.happened,
        nextAction: normalized.nextAction,
      },
      { status: 400 }
    );
  }

  const secret = getGuestTokenSecret();
  const admin = createSupabaseAdminClient();
  if (!secret || !admin) {
    return NextResponse.json(
      {
        error: "GUEST_PERSISTENCE_UNAVAILABLE",
        happened:
          "Server database credentials (SUPABASE_SECRET_KEY / GUEST_TOKEN_SECRET) are not configured yet.",
        nextAction:
          "Sign in for RLS-backed project tracking, or configure SUPABASE_SECRET_KEY for guest persistence.",
      },
      { status: 503 }
    );
  }

  const user = await getAuthenticatedUser();
  if (user) {
    return NextResponse.json(
      {
        error: "USE_MEMBER_AUDIT",
        happened: "Signed-in sessions track audits directly inside Projects.",
        nextAction: "Open /projects to add the site and inspect runs.",
      },
      { status: 400 }
    );
  }

  const ipHash = hashClientIp(extractClientIp(request), secret);
  const ipRate = await checkAndRecordIpRateLimit({
    admin,
    ipHash,
    eventType: "guest_audit_started",
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      {
        error: "IP_RATE_LIMITED",
        happened: `Hourly guest intake cap (${ipRate.limit} runs/hour per address) reached.`,
        nextAction: "Wait before launching another guest run or sign in on /sign-in.",
      },
      { status: 429 }
    );
  }

  const cookieStore = await cookies();
  const existing = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value,
    secret
  );

  if (existing) {
    const { count } = await admin
      .from("audits")
      .select("id", { count: "exact", head: true })
      .eq("guest_token_hash", existing.tokenHash);

    if ((count ?? 0) >= GUEST_AUDIT_LIMIT) {
      return NextResponse.json(
        {
          error: "GUEST_QUOTA_REACHED",
          happened: `Guest sessions are limited to ${GUEST_AUDIT_LIMIT} audit (${GUEST_PAGE_LIMIT} pages max).`,
          nextAction:
            "Sign in on /sign-in to claim this guest audit into your account and run additional inspections.",
        },
        { status: 429 }
      );
    }
  }

  const tokenId = existing?.tokenId ?? crypto.randomBytes(24).toString("base64url");
  const tokenHash = existing?.tokenHash ?? hashGuestTokenId(tokenId);

  const { data: projectRow, error: projErr } = await admin
    .from("projects")
    .insert({
      name: normalized.defaultName,
      origin: normalized.origin,
      normalized_host: normalized.normalizedHost,
      is_guest: true,
      guest_token_hash: tokenHash,
    })
    .select("id, name, origin")
    .single();

  if (projErr || !projectRow) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: projErr?.message ?? LEDGER_ERRORS.SAVE_FAILED.happened,
        nextAction: LEDGER_ERRORS.SAVE_FAILED.nextAction,
      },
      { status: 500 }
    );
  }

  const { data: auditRow, error: auditErr } = await admin
    .from("audits")
    .insert({
      project_id: projectRow.id,
      target_url: normalized.origin,
      status: "queued",
      progress: 0,
      scoring_version: SCORING_VERSION,
      lighthouse_version: LIGHTHOUSE_ENGINE_VERSION,
      is_guest: true,
      guest_token_hash: tokenHash,
      max_pages: GUEST_PAGE_LIMIT,
    })
    .select(
      "id, project_id, target_url, status, progress, scoring_version, lighthouse_version, max_pages, is_guest, created_at"
    )
    .single();

  if (auditErr || !auditRow) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: auditErr?.message ?? LEDGER_ERRORS.SAVE_FAILED.happened,
        nextAction: LEDGER_ERRORS.SAVE_FAILED.nextAction,
      },
      { status: 500 }
    );
  }

  await admin.from("usage_events").insert({
    guest_token_hash: tokenHash,
    event_type: "guest_audit_started",
    audit_id: auditRow.id,
    ip_hash: ipHash,
    metadata: {
      maxPages: GUEST_PAGE_LIMIT,
      targetUrl: normalized.origin,
    },
  });

  const store = createSupabaseAuditStore(admin);
  await store.ensureJobForAudit(
    {
      ...(auditRow as Parameters<typeof store.ensureJobForAudit>[0]),
      user_id: null,
      guest_token_hash: tokenHash,
      max_depth: 5,
      pages_discovered: 0,
      pages_crawled: 0,
      pages_blocked: 0,
      overall_score: null,
      error_code: null,
      blocked_reason: null,
      cancel_requested_at: null,
      started_at: null,
      completed_at: null,
      updated_at: auditRow.created_at,
    },
    createInitialCheckpoint(normalized.origin, normalized.origin)
  );

  await store.appendLog({
    audit_id: auditRow.id,
    user_id: null,
    guest_token_hash: tokenHash,
    level: "info",
    stage: "queued",
    message: `Guest inspection queued for ${normalized.origin} (${GUEST_PAGE_LIMIT}-page / depth-5 cap).`,
    url: normalized.origin,
  });

  emitProductionMetric("audit.queued", 1, { actor: "guest" });
  logOperationalEvent("info", "audit.queued", {
    auditId: auditRow.id,
    actor: "guest",
    targetOrigin: normalized.origin,
    maxPages: GUEST_PAGE_LIMIT,
  });

  const shouldKickOff =
    parsedBody.data.url.length > 0 && request.nextUrl.searchParams.get("defer") !== "1";

  if (shouldKickOff) {
    after(async () => {
      await withServerSpan(
        "audit.kickoff.guest",
        { audit_id: auditRow.id, target_origin: normalized.origin },
        async () => {
          try {
            await runCrawlStep({
              store: createSupabaseAuditStore(admin),
              auditId: auditRow.id,
              workerId: `guest-init-${crypto.randomUUID().slice(0, 8)}`,
              batchSize: 3,
              collectRenderedTelemetry: true,
              runAnalyzers: true,
              limits: {
                maxPages: GUEST_PAGE_LIMIT,
                maxDepth: 5,
              },
            });
          } catch {
            // Subsequent client /step requests or stale lease recovery will resume cleanly.
          }
        }
      );
    });
  }

  const isSecure = request.nextUrl.protocol === "https:";
  const signedCookieValue = signGuestTokenCookie(tokenId, secret);
  const response = NextResponse.json(
    {
      audit: auditRow,
      project: projectRow,
      guestQuota: { used: 1, limit: GUEST_AUDIT_LIMIT, maxPages: GUEST_PAGE_LIMIT },
    },
    { status: 201 }
  );

  response.cookies.set({
    ...createGuestCookieOptions(isSecure),
    value: signedCookieValue,
  });

  return response;
}
