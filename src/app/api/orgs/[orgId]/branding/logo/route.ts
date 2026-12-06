import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { getUserOrgRole } from "@/features/orgs/store";
import { getOrgBranding } from "@/features/reports/branding";
import { resolveActiveShareByToken } from "@/features/reports/shares";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  Vary: "Cookie, Authorization, Host",
  "X-Content-Type-Options": "nosniff",
} as const;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ orgId: string }> }
) {
  const { orgId } = await context.params;
  if (!z.string().uuid().safeParse(orgId).success) {
    return new NextResponse("Not found", { status: 404, headers: PRIVATE_NO_STORE });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return new NextResponse("Unavailable", { status: 503, headers: PRIVATE_NO_STORE });
  }

  const shareToken = request.nextUrl.searchParams.get("shareToken");
  let authorized = false;

  if (shareToken) {
    const shareRes = await resolveActiveShareByToken({
      admin,
      rawToken: shareToken,
      skipAccessBump: true,
    });
    if (shareRes.ok && shareRes.share.orgId === orgId) {
      authorized = true;
    }
  } else {
    const user = await getAuthenticatedUser();
    if (user) {
      const role = await getUserOrgRole(admin, orgId, user.id);
      if (role) authorized = true;
    }
  }

  if (!authorized) {
    return new NextResponse("Forbidden", { status: 403, headers: PRIVATE_NO_STORE });
  }

  const branding = await getOrgBranding(admin, orgId);
  if (!branding.logoStoragePath) {
    return new NextResponse("No logo", { status: 404, headers: PRIVATE_NO_STORE });
  }

  const { data, error } = await admin.storage
    .from("audit-reports")
    .download(branding.logoStoragePath);

  if (error || !data) {
    return new NextResponse("Logo unavailable", {
      status: 404,
      headers: PRIVATE_NO_STORE,
    });
  }

  const isSvg = branding.logoStoragePath.toLowerCase().endsWith(".svg");
  const bytes = Buffer.from(await data.arrayBuffer());

  return new NextResponse(bytes, {
    status: 200,
    headers: {
      ...PRIVATE_NO_STORE,
      "Content-Type": isSvg ? "image/svg+xml; charset=utf-8" : "image/png",
      "Content-Security-Policy":
        "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
