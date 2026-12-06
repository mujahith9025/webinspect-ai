import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { hasOrgPermission, UpdateOrgSettingsSchema } from "@/features/orgs/schemas";
import {
  deleteOrganization,
  getOrgQuotaUsage,
  getUserOrgRole,
  recordOrgActivity,
} from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(
  _request: NextRequest,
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

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const role = await getUserOrgRole(supabase, orgId, user.id);
  if (!role) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const [
    orgRes,
    membersRes,
    invitesRes,
    foldersRes,
    folderMembersRes,
    projectsRes,
    activityRes,
    usage,
  ] = await Promise.all([
    supabase.from("organizations").select("*").eq("id", orgId).single(),
    supabase
      .from("organization_members")
      .select("id, org_id, user_id, role, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: true }),
    hasOrgPermission(role, "manageMembers")
      ? supabase
          .from("organization_invitations")
          .select("id, email, role, expires_at, accepted_at, revoked_at, created_at")
          .eq("org_id", orgId)
          .order("created_at", { ascending: false })
          .limit(30)
      : Promise.resolve({ data: [] }),
    supabase
      .from("client_folders")
      .select("*")
      .eq("org_id", orgId)
      .order("name", { ascending: true }),
    supabase
      .from("client_folder_members")
      .select("folder_id, user_id")
      .eq("org_id", orgId),
    supabase
      .from("projects")
      .select("id, name, origin, folder_id, tags, last_audited_at")
      .eq("org_id", orgId),
    supabase
      .from("organization_activity_logs")
      .select("*")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(40),
    getOrgQuotaUsage(supabase, orgId),
  ]);

  const memberIds = (membersRes.data ?? []).map((m) => m.user_id as string);
  const { data: profiles } =
    memberIds.length > 0
      ? await supabase
          .from("profiles")
          .select("id, email, full_name")
          .in("id", memberIds)
      : { data: [] };

  const profileMap = new Map(
    (profiles ?? []).map((p) => [
      p.id as string,
      {
        email: (p.email as string | null) ?? null,
        fullName: (p.full_name as string | null) ?? null,
      },
    ])
  );

  const foldersByUser = new Map<string, string[]>();
  for (const row of folderMembersRes.data ?? []) {
    const uid = row.user_id as string;
    const arr = foldersByUser.get(uid) ?? [];
    arr.push(row.folder_id as string);
    foldersByUser.set(uid, arr);
  }

  return NextResponse.json({
    ok: true,
    role,
    organization: orgRes.data,
    usage,
    members: (membersRes.data ?? []).map((m) => {
      const uid = m.user_id as string;
      const prof = profileMap.get(uid);
      return {
        id: m.id,
        orgId: m.org_id,
        userId: uid,
        email: prof?.email ?? null,
        fullName: prof?.fullName ?? null,
        role: m.role,
        createdAt: m.created_at,
        assignedFolderIds: foldersByUser.get(uid) ?? [],
      };
    }),
    invitations: invitesRes.data ?? [],
    folders: foldersRes.data ?? [],
    websites: projectsRes.data ?? [],
    activityLogs: activityRes.data ?? [],
  });
}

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
  if (!z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_ORG_ID" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = UpdateOrgSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_SETTINGS" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const role = await getUserOrgRole(supabase, orgId, user.id);
  if (!hasOrgPermission(role, "manageQuotas")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.name) patch.name = parsed.data.name;
  if (parsed.data.monthlyAuditLimit !== undefined) {
    patch.monthly_audit_limit = parsed.data.monthlyAuditLimit;
  }
  if (parsed.data.monthlyAiEnquiryLimit !== undefined) {
    patch.monthly_ai_enquiry_limit = parsed.data.monthlyAiEnquiryLimit;
  }
  if (parsed.data.maxMembers !== undefined) {
    patch.max_members = parsed.data.maxMembers;
  }
  if (parsed.data.maxWebsites !== undefined) {
    patch.max_websites = parsed.data.maxWebsites;
  }

  const { data: updated, error } = await supabase
    .from("organizations")
    .update(patch)
    .eq("id", orgId)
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
    action: "org.updated",
    targetLabel: updated.name as string,
  });

  return NextResponse.json({ ok: true, organization: updated });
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
  const confirmName =
    typeof body?.confirmName === "string" ? body.confirmName.trim() : "";

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    await deleteOrganization(admin, {
      orgId,
      actorUserId: user.id,
      confirmName,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Delete failed.";
    const status = msg.startsWith("FORBIDDEN")
      ? 403
      : msg.startsWith("NOT_FOUND")
        ? 404
        : 400;
    return NextResponse.json({ error: "DELETE_FAILED", happened: msg }, { status });
  }
}
