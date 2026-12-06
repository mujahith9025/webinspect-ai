import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  ACTIVE_ORG_COOKIE_NAME,
  CreateOrganizationSchema,
  getActiveOrgCookieOptions,
  signActiveOrgCookie,
  verifyActiveOrgCookie,
} from "@/features/orgs/schemas";
import { createOrganization, listUserOrganizations } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET() {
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

  const [organizations, cookieStore] = await Promise.all([
    listUserOrganizations(supabase, user.id),
    cookies(),
  ]);

  const rawCookie = cookieStore.get(ACTIVE_ORG_COOKIE_NAME)?.value;
  const cookieOrg = verifyActiveOrgCookie(rawCookie);
  const activeOrgId =
    cookieOrg &&
    cookieOrg !== "personal" &&
    organizations.some((m) => m.org.id === cookieOrg)
      ? cookieOrg
      : (organizations[0]?.org.id ?? null);

  return NextResponse.json({
    ok: true,
    activeOrgId,
    organizations,
  });
}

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

  const raw = await request.json().catch(() => null);
  const parsed = CreateOrganizationSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_ORG_INPUT",
        happened: parsed.error.issues[0]?.message ?? "Invalid organization name.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    const org = await createOrganization(admin, {
      ownerUserId: user.id,
      name: parsed.data.name,
    });
    const res = NextResponse.json({ ok: true, organization: org }, { status: 201 });
    res.cookies.set(
      ACTIVE_ORG_COOKIE_NAME,
      signActiveOrgCookie(org.id),
      getActiveOrgCookieOptions()
    );
    return res;
  } catch (err) {
    return NextResponse.json(
      {
        error: "ORG_CREATE_FAILED",
        happened: err instanceof Error ? err.message : "Failed to create organization.",
      },
      { status: 500 }
    );
  }
}
