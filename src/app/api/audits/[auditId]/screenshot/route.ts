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

/**
 * Authorized private proxy returning an audit screenshot image only if the caller
 * owns the audit (owner session or matching guest cookie) and the path belongs
 * to a page/finding inside that audit.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ auditId: string }> }
) {
  const { auditId } = await context.params;
  if (!z.string().uuid().safeParse(auditId).success) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const objectPath = request.nextUrl.searchParams.get("path")?.trim() ?? "";
  if (
    !objectPath ||
    objectPath.includes("..") ||
    objectPath.startsWith("/") ||
    !objectPath.includes(`/${auditId}/`)
  ) {
    return NextResponse.json({ error: "INVALID_SCREENSHOT_PATH" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "STORAGE_UNAVAILABLE" }, { status: 503 });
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
    return NextResponse.json({ error: auth.code }, { status: auth.status });
  }

  const { data: matchingPage } = await admin
    .from("pages")
    .select("id")
    .eq("audit_id", auditId)
    .eq("screenshot_path", objectPath)
    .maybeSingle();

  if (!matchingPage) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const { data, error } = await admin.storage
    .from("audit-screenshots")
    .download(objectPath);

  if (error || !data) {
    return NextResponse.json({ error: "SCREENSHOT_NOT_FOUND" }, { status: 404 });
  }

  const arrayBuffer = await data.arrayBuffer();
  return new NextResponse(arrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Cache-Control": "private, max-age=120",
    },
  });
}
