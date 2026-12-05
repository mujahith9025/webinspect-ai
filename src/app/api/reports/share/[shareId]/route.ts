import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ shareId: string }> }
) {
  const { shareId } = await context.params;
  if (!z.string().uuid().safeParse(shareId).success) {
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
        error: "SAVE_FAILED",
        happened: "Database credentials unavailable.",
        nextAction: "Check server Supabase configuration.",
      },
      { status: 503 }
    );
  }

  const { data: shareRow, error: lookupError } = await admin
    .from("report_shares")
    .select("id, audit_id, revoked_at")
    .eq("id", shareId)
    .maybeSingle();

  if (lookupError || !shareRow) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: LEDGER_ERRORS.NOT_FOUND.happened,
        nextAction: LEDGER_ERRORS.NOT_FOUND.nextAction,
      },
      { status: 404 }
    );
  }

  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  const auth = await authorizeAuditAccess(
    createSupabaseAuditStore(admin),
    shareRow.audit_id as string,
    {
      userId: user?.id ?? null,
      guestTokenHash: verifiedGuest?.tokenHash ?? null,
    }
  );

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

  const revokedAt = (shareRow.revoked_at as string | null) ?? new Date().toISOString();
  const { error: updateError } = await admin
    .from("report_shares")
    .update({ revoked_at: revokedAt })
    .eq("id", shareId);

  if (updateError) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: updateError.message,
        nextAction: "Retry revoking this share link.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      shareId,
      revokedAt,
    },
    { status: 200 }
  );
}
