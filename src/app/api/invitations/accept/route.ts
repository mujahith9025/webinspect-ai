import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  ACTIVE_ORG_COOKIE_NAME,
  getActiveOrgCookieOptions,
  signActiveOrgCookie,
} from "@/features/orgs/schemas";
import { acceptOrgInvitationByToken } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const AcceptInviteSchema = z.object({
  token: z.string().trim().min(12).max(128),
});

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }
  if (!(await isTeamsPortfoliosEnabled({ userId: user.id, email: user.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const parsed = AcceptInviteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_TOKEN" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    const joined = await acceptOrgInvitationByToken(admin, {
      token: parsed.data.token,
      actorUserId: user.id,
      actorEmail: user.email,
    });

    const res = NextResponse.json({ ok: true, ...joined }, { status: 200 });
    res.cookies.set(
      ACTIVE_ORG_COOKIE_NAME,
      signActiveOrgCookie(joined.orgId),
      getActiveOrgCookieOptions()
    );
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to accept invitation.";
    const status = msg.startsWith("EMAIL_MISMATCH")
      ? 403
      : msg.startsWith("NOT_FOUND")
        ? 404
        : msg.startsWith("QUOTA_EXCEEDED")
          ? 429
          : 400;
    return NextResponse.json({ error: "ACCEPT_FAILED", happened: msg }, { status });
  }
}
