import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  ACTIVE_ORG_COOKIE_NAME,
  getActiveOrgCookieOptions,
  signActiveOrgCookie,
} from "@/features/orgs/schemas";
import { getUserOrgRole } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const SwitchWorkspaceSchema = z.object({
  orgId: z.string().trim().min(1),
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
  const parsed = SwitchWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_WORKSPACE" }, { status: 400 });
  }

  const target = parsed.data.orgId;
  if (target !== "personal") {
    if (!z.string().uuid().safeParse(target).success) {
      return NextResponse.json({ error: "INVALID_ORG_ID" }, { status: 400 });
    }
    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
    }
    const role = await getUserOrgRole(supabase, target, user.id);
    if (!role) {
      return NextResponse.json(
        { error: "FORBIDDEN", happened: "You do not belong to that organization." },
        { status: 403 }
      );
    }
  }

  const res = NextResponse.json({ ok: true, activeOrgId: target }, { status: 200 });
  res.cookies.set(
    ACTIVE_ORG_COOKIE_NAME,
    signActiveOrgCookie(target),
    getActiveOrgCookieOptions()
  );
  return res;
}
