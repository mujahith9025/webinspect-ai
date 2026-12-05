import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { ActionDraft } from "@/features/ai/ask-schemas";
import { getAuthenticatedUser } from "@/features/auth/session";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { isAskYourAuditEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PatchEnquirySchema = z.object({
  isSaved: z.boolean().optional(),
  confirmDraftId: z.string().trim().min(1).max(80).optional(),
});

async function resolveOwnedEnquiry(enquiryId: string) {
  const admin = createSupabaseAdminClient();
  if (!admin) return { ok: false as const, status: 503, error: "SERVICE_UNAVAILABLE" };

  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  if (!user && !verifiedGuest) {
    return { ok: false as const, status: 401, error: LEDGER_ERRORS.AUTH_REQUIRED.code };
  }

  const rlsClient = user ? await createSupabaseServerClient() : null;
  const client = user && rlsClient ? rlsClient : admin;

  let query = client.from("audit_enquiries").select("*").eq("id", enquiryId);
  if (user) query = query.eq("user_id", user.id);
  else if (verifiedGuest) {
    query = query.eq("guest_token_hash", verifiedGuest.tokenHash);
  }

  const { data, error } = await query.maybeSingle();
  if (error || !data) {
    return { ok: false as const, status: 404, error: LEDGER_ERRORS.NOT_FOUND.code };
  }

  return {
    ok: true as const,
    client,
    row: data,
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ enquiryId: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!(await isAskYourAuditEnabled({ userId: user?.id, email: user?.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const { enquiryId } = await context.params;
  if (!z.string().uuid().safeParse(enquiryId).success) {
    return NextResponse.json({ error: "INVALID_ENQUIRY_ID" }, { status: 400 });
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = PatchEnquirySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_PATCH" }, { status: 400 });
  }

  const owned = await resolveOwnedEnquiry(enquiryId);
  if (!owned.ok) {
    return NextResponse.json({ error: owned.error }, { status: owned.status });
  }

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (typeof parsed.data.isSaved === "boolean") {
    updates.is_saved = parsed.data.isSaved;
  }

  if (parsed.data.confirmDraftId) {
    const drafts = Array.isArray(owned.row.action_drafts)
      ? (owned.row.action_drafts as ActionDraft[])
      : [];
    const nowIso = new Date().toISOString();
    updates.action_drafts = drafts.map((d) =>
      d.id === parsed.data.confirmDraftId
        ? { ...d, confirmed: true, confirmedAt: nowIso }
        : d
    );
  }

  let updateQuery = owned.client
    .from("audit_enquiries")
    .update(updates)
    .eq("id", enquiryId);

  if (owned.userId) updateQuery = updateQuery.eq("user_id", owned.userId);
  else if (owned.guestTokenHash) {
    updateQuery = updateQuery.eq("guest_token_hash", owned.guestTokenHash);
  }

  const { data: updated, error } = await updateQuery.select("*").single();
  if (error || !updated) {
    return NextResponse.json(
      { error: "SAVE_FAILED", happened: error?.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, enquiry: updated }, { status: 200 });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ enquiryId: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!(await isAskYourAuditEnabled({ userId: user?.id, email: user?.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const { enquiryId } = await context.params;
  if (!z.string().uuid().safeParse(enquiryId).success) {
    return NextResponse.json({ error: "INVALID_ENQUIRY_ID" }, { status: 400 });
  }

  const owned = await resolveOwnedEnquiry(enquiryId);
  if (!owned.ok) {
    return NextResponse.json({ error: owned.error }, { status: owned.status });
  }

  let delQuery = owned.client.from("audit_enquiries").delete().eq("id", enquiryId);
  if (owned.userId) delQuery = delQuery.eq("user_id", owned.userId);
  else if (owned.guestTokenHash) {
    delQuery = delQuery.eq("guest_token_hash", owned.guestTokenHash);
  }

  const { error } = await delQuery;
  if (error) {
    return NextResponse.json(
      { error: "DELETE_FAILED", happened: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
