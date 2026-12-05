import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { sanitizeUntrustedCrawledText } from "@/features/ai/guardrails";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const FeedbackSchema = z.object({
  explanationId: z.string().uuid(),
  helpful: z.boolean(),
  note: z.string().trim().max(400).optional().nullable(),
});

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = FeedbackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_FEEDBACK_INPUT",
        happened: "Provide a valid explanation ID and helpful boolean.",
        nextAction: "Select Helpful or Not helpful and retry.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: "Database credentials unavailable to record AI feedback.",
        nextAction: "Check server configuration and retry.",
      },
      { status: 503 }
    );
  }

  const { data: row, error: fetchError } = await admin
    .from("ai_explanations")
    .select("id, audit_id")
    .eq("id", parsed.data.explanationId)
    .maybeSingle();

  if (fetchError || !row) {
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
    row.audit_id as string,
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

  const cleanNote = parsed.data.note
    ? sanitizeUntrustedCrawledText(parsed.data.note, 400)
    : null;

  const { error: updateError } = await admin
    .from("ai_explanations")
    .update({
      feedback_helpful: parsed.data.helpful,
      feedback_note: cleanNote,
      feedback_at: new Date().toISOString(),
    })
    .eq("id", parsed.data.explanationId);

  if (updateError) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: updateError.message,
        nextAction: "Retry submitting feedback.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      explanationId: parsed.data.explanationId,
      helpful: parsed.data.helpful,
    },
    { status: 200 }
  );
}
