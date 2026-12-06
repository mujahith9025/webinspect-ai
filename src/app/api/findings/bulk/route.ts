import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { dispatchMlCollectionJob } from "@/features/ml/collection";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const BulkStatusSchema = z.object({
  auditId: z.string().uuid(),
  findingIds: z.array(z.string().uuid()).min(1).max(200),
  status: z.enum(["open", "fixed", "ignored"]),
  statusReason: z.string().trim().max(500).optional().nullable(),
});

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = BulkStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_BULK_REQUEST",
        happened: "Select at least one finding and a valid resolution status.",
        nextAction: "Retry with valid finding selections.",
      },
      { status: 400 }
    );
  }

  const reason = parsed.data.statusReason?.trim() || null;
  if (parsed.data.status === "ignored" && !reason) {
    return NextResponse.json(
      {
        error: "REASON_REQUIRED",
        happened: "Bulk ignoring findings requires a shared reason.",
        nextAction: "Enter a brief reason and try again.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: "Database credentials are unavailable.",
        nextAction: "Check server environment and retry.",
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
  const auth = await authorizeAuditAccess(
    store,
    parsed.data.auditId,
    {
      userId: user?.id ?? null,
      guestTokenHash: verifiedGuest?.tokenHash ?? null,
    },
    { requireWrite: true }
  );

  if (!auth.ok) {
    if (auth.code === "FORBIDDEN") {
      return NextResponse.json(
        {
          error: "FORBIDDEN",
          happened: "Client viewers cannot bulk-modify findings.",
          nextAction: "Request an analyst, admin, or owner role.",
        },
        { status: 403 }
      );
    }
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return NextResponse.json(
      { error: notice.code, happened: notice.happened, nextAction: notice.nextAction },
      { status: auth.status }
    );
  }

  const { data: updated, error } = await admin
    .from("findings")
    .update({
      status: parsed.data.status,
      status_reason: reason,
      status_updated_at: new Date().toISOString(),
    })
    .eq("audit_id", parsed.data.auditId)
    .in("id", parsed.data.findingIds)
    .select("*");

  if (error) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: error.message,
        nextAction: "Retry the bulk status update.",
      },
      { status: 500 }
    );
  }

  try {
    for (const row of (updated ?? []).slice(0, 20)) {
      if (row.id) {
        await dispatchMlCollectionJob(admin, {
          kind: "finding_feedback",
          findingId: String(row.id),
        });
      }
    }
  } catch {
    // Non-fatal ML collection hook
  }

  return NextResponse.json({
    updatedCount: updated?.length ?? 0,
    findings: updated ?? [],
  });
}
