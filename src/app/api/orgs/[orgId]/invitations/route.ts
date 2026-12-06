import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { hasOrgPermission, InviteMemberSchema } from "@/features/orgs/schemas";
import { createOrgInvitation, getUserOrgRole } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orgId: string }> }
) {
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

  const { orgId } = await context.params;
  if (!z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_ORG_ID" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = InviteMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INVITE", happened: parsed.error.issues[0]?.message },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    const invite = await createOrgInvitation(admin, {
      orgId,
      actorUserId: user.id,
      email: parsed.data.email,
      role: parsed.data.role,
    });
    return NextResponse.json({ ok: true, invitation: invite }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to invite member.";
    const status = msg.startsWith("FORBIDDEN")
      ? 403
      : msg.startsWith("QUOTA_EXCEEDED")
        ? 429
        : 400;
    return NextResponse.json({ error: "INVITE_FAILED", happened: msg }, { status });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ orgId: string }> }
) {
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

  const { orgId } = await context.params;
  const inviteId = request.nextUrl.searchParams.get("inviteId") ?? "";
  if (
    !z.string().uuid().safeParse(orgId).success ||
    !z.string().uuid().safeParse(inviteId).success
  ) {
    return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const role = await getUserOrgRole(supabase, orgId, user.id);
  if (!hasOrgPermission(role, "manageMembers")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { error } = await supabase
    .from("organization_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", inviteId)
    .eq("org_id", orgId);

  if (error) {
    return NextResponse.json(
      { error: "REVOKE_FAILED", happened: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
