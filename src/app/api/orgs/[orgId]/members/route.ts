import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { hasOrgPermission } from "@/features/orgs/schemas";
import {
  getUserOrgRole,
  recordOrgActivity,
  removeOrgMember,
} from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PatchMemberSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["admin", "analyst", "client_viewer"]),
});

const DeleteMemberSchema = z.object({
  userId: z.string().uuid(),
});

export async function PATCH(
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
  const body = await request.json().catch(() => null);
  const parsed = PatchMemberSchema.safeParse(body);
  if (!parsed.success || !z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_MEMBER_INPUT" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const actorRole = await getUserOrgRole(supabase, orgId, user.id);
  if (!hasOrgPermission(actorRole, "manageMembers")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const targetRole = await getUserOrgRole(supabase, orgId, parsed.data.userId);
  if (targetRole === "owner") {
    return NextResponse.json(
      {
        error: "FORBIDDEN",
        happened: "Use transfer ownership before changing owner role.",
      },
      { status: 400 }
    );
  }

  const { data: updated, error } = await supabase
    .from("organization_members")
    .update({ role: parsed.data.role })
    .eq("org_id", orgId)
    .eq("user_id", parsed.data.userId)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "UPDATE_FAILED", happened: error?.message },
      { status: 500 }
    );
  }

  await recordOrgActivity(supabase, {
    orgId,
    actorUserId: user.id,
    action: "member.role_updated",
    targetLabel: `${parsed.data.userId} -> ${parsed.data.role}`,
  });

  return NextResponse.json({ ok: true, member: updated });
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
  const body = await request.json().catch(() => null);
  const parsed = DeleteMemberSchema.safeParse(body);
  if (!parsed.success || !z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_MEMBER_INPUT" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    await removeOrgMember(admin, {
      orgId,
      actorUserId: user.id,
      targetUserId: parsed.data.userId,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to remove member.";
    const status = msg.startsWith("FORBIDDEN")
      ? 403
      : msg.startsWith("NOT_FOUND")
        ? 404
        : 400;
    return NextResponse.json({ error: "REMOVE_FAILED", happened: msg }, { status });
  }
}
