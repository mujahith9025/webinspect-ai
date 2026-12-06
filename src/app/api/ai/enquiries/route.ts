import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { listAuditEnquiries } from "@/features/ai/ask-store";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { isAskYourAuditEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const AuditQuerySchema = z.object({
  auditId: z.string().trim().min(1).max(120),
});

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!(await isAskYourAuditEnabled({ userId: user?.id, email: user?.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const parsed = AuditQuerySchema.safeParse({
    auditId: request.nextUrl.searchParams.get("auditId") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_AUDIT_ID", happened: "Missing auditId query parameter." },
      { status: 400 }
    );
  }

  if (parsed.data.auditId === SAMPLE_INSPECTION_RUN.id) {
    return NextResponse.json({ ok: true, enquiries: [] }, { status: 200 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );
  const identity = {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };

  const auth = await authorizeAuditAccess(
    createSupabaseAuditStore(admin),
    parsed.data.auditId,
    identity
  );
  if (!auth.ok) {
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return NextResponse.json(
      { error: notice.code, happened: notice.happened },
      { status: auth.status }
    );
  }

  const rlsClient = user ? await createSupabaseServerClient() : null;
  const enquiries = await listAuditEnquiries({
    client: user && rlsClient ? rlsClient : admin,
    auditId: auth.audit.id,
    userId: identity.userId,
    guestTokenHash: identity.guestTokenHash,
    orgId: auth.audit.org_id ?? null,
  });

  return NextResponse.json({ ok: true, enquiries }, { status: 200 });
}

export async function DELETE(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!(await isAskYourAuditEnabled({ userId: user?.id, email: user?.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const parsed = AuditQuerySchema.safeParse({
    auditId: request.nextUrl.searchParams.get("auditId") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_AUDIT_ID", happened: "Missing auditId query parameter." },
      { status: 400 }
    );
  }

  if (parsed.data.auditId === SAMPLE_INSPECTION_RUN.id) {
    return NextResponse.json({ ok: true, deleted: 0 }, { status: 200 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );
  const identity = {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };

  const auth = await authorizeAuditAccess(
    createSupabaseAuditStore(admin),
    parsed.data.auditId,
    identity
  );
  if (!auth.ok) {
    return NextResponse.json({ error: auth.code }, { status: auth.status });
  }

  const rlsClient = user ? await createSupabaseServerClient() : null;
  const client = user && rlsClient ? rlsClient : admin;

  let query = client.from("audit_enquiries").delete().eq("audit_id", auth.audit.id);

  if (identity.userId) {
    query = query.eq("user_id", identity.userId);
  } else if (identity.guestTokenHash) {
    query = query.eq("guest_token_hash", identity.guestTokenHash);
  }

  const onlyUnsaved = request.nextUrl.searchParams.get("onlyUnsaved") === "true";
  if (onlyUnsaved) {
    query = query.eq("is_saved", false);
  }

  const { error } = await query;
  if (error) {
    return NextResponse.json(
      { error: "DELETE_FAILED", happened: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
