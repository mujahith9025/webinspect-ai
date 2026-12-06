import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { ACTIVE_ORG_COOKIE_NAME, verifyActiveOrgCookie } from "@/features/orgs/schemas";
import { getPortfolioRegister, listUserOrganizations } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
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

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const requestedOrg = request.nextUrl.searchParams.get("orgId");
  const [orgs, cookieStore] = await Promise.all([
    listUserOrganizations(supabase, user.id),
    cookies(),
  ]);

  const cookieOrg = verifyActiveOrgCookie(
    cookieStore.get(ACTIVE_ORG_COOKIE_NAME)?.value
  );
  const orgId =
    requestedOrg && z.string().uuid().safeParse(requestedOrg).success
      ? requestedOrg
      : cookieOrg &&
          cookieOrg !== "personal" &&
          orgs.some((o) => o.org.id === cookieOrg)
        ? cookieOrg
        : (orgs[0]?.org.id ?? null);

  if (!orgId) {
    return NextResponse.json({ ok: true, orgId: null, role: null, rows: [] });
  }

  const portfolio = await getPortfolioRegister(supabase, {
    orgId,
    userId: user.id,
  });

  if (!portfolio.role) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    orgId,
    role: portfolio.role,
    rows: portfolio.rows,
  });
}
