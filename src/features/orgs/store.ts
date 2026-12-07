import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_FREE_ORG_QUOTAS,
  hasOrgPermission,
  type OrgPlanTier,
  type OrgRole,
  slugifyOrgOrFolder,
} from "./schemas";

export interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  owner_user_id: string;
  plan_tier: OrgPlanTier;
  monthly_audit_limit: number;
  monthly_ai_enquiry_limit: number;
  max_members: number;
  max_websites: number;
  created_at: string;
  updated_at: string;
}

export interface OrganizationMembershipSummary {
  org: OrganizationRow;
  role: OrgRole;
  memberCount: number;
  websiteCount: number;
}

export interface OrgMemberDetail {
  id: string;
  orgId: string;
  userId: string;
  email: string | null;
  fullName: string | null;
  role: OrgRole;
  createdAt: string;
  assignedFolderIds: string[];
}

export interface OrgUsageSummary {
  membersUsed: number;
  maxMembers: number;
  websitesUsed: number;
  maxWebsites: number;
  monthlyAuditsUsed: number;
  monthlyAuditLimit: number;
  monthlyAiEnquiriesUsed: number;
  monthlyAiEnquiryLimit: number;
  monthWindowStart: string;
}

export interface PortfolioWebsiteItem {
  projectId: string;
  name: string;
  origin: string;
  tags: string[];
  latestAuditId: string | null;
  latestScore: number | null;
  previousScore: number | null;
  delta: number | null;
  criticalCount: number;
  highCount: number;
  lastAuditedAt: string | null;
  nextScheduledAuditAt: string | null;
  openTaskCount: number;
}

export interface PortfolioLayerBar {
  category: "seo" | "performance" | "accessibility" | "links" | "images" | "content";
  score: number | null;
  status: "measured" | "not_measured";
}

export interface PortfolioClientRow {
  folderId: string;
  folderName: string;
  folderSlug: string;
  contactName: string | null;
  tags: string[];
  assignedMembers: Array<{ userId: string; label: string }>;
  websiteCount: number;
  aggregateScore: number | null;
  scoreDelta: number | null;
  criticalCount: number;
  nextScheduledAuditAt: string | null;
  openTaskCount: number;
  layers: PortfolioLayerBar[];
  websites: PortfolioWebsiteItem[];
}

export async function recordOrgActivity(
  client: SupabaseClient,
  params: {
    orgId: string;
    actorUserId: string | null;
    action: string;
    targetLabel: string;
    folderId?: string | null;
    projectId?: string | null;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  await client.from("organization_activity_logs").insert({
    org_id: params.orgId,
    actor_user_id: params.actorUserId,
    folder_id: params.folderId ?? null,
    project_id: params.projectId ?? null,
    action: params.action,
    target_label: params.targetLabel.slice(0, 240),
    metadata: params.metadata ?? {},
  });
}

export async function getUserOrgRole(
  client: SupabaseClient,
  orgId: string,
  userId: string
): Promise<OrgRole | null> {
  const { data } = await client
    .from("organization_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();

  const role = data?.role as OrgRole | undefined;
  return role ?? null;
}

export async function canUserAccessFolder(
  client: SupabaseClient,
  orgId: string,
  userId: string,
  folderId: string | null
): Promise<{ allowed: boolean; role: OrgRole | null }> {
  const role = await getUserOrgRole(client, orgId, userId);
  if (!role) return { allowed: false, role: null };
  if (role !== "client_viewer") return { allowed: true, role };
  if (!folderId) return { allowed: false, role };

  const { data } = await client
    .from("client_folder_members")
    .select("id")
    .eq("org_id", orgId)
    .eq("folder_id", folderId)
    .eq("user_id", userId)
    .maybeSingle();

  return { allowed: Boolean(data), role };
}

export async function listUserOrganizations(
  client: SupabaseClient,
  userId: string
): Promise<OrganizationMembershipSummary[]> {
  const { data: memberships, error } = await client
    .from("organization_members")
    .select("org_id, role")
    .eq("user_id", userId);

  if (error || !memberships || memberships.length === 0) {
    return [];
  }

  const orgIds = memberships.map((m) => m.org_id as string);
  const roleByOrg = new Map(
    memberships.map((m) => [m.org_id as string, m.role as OrgRole])
  );

  const [{ data: orgs }, { data: allMembers }, { data: allProjects }] =
    await Promise.all([
      client
        .from("organizations")
        .select("*")
        .in("id", orgIds)
        .order("created_at", { ascending: false }),
      client.from("organization_members").select("org_id").in("org_id", orgIds),
      client.from("projects").select("org_id").in("org_id", orgIds),
    ]);

  const memberCountByOrg = new Map<string, number>();
  for (const row of allMembers ?? []) {
    const id = row.org_id as string;
    memberCountByOrg.set(id, (memberCountByOrg.get(id) ?? 0) + 1);
  }

  const projectCountByOrg = new Map<string, number>();
  for (const row of allProjects ?? []) {
    const id = row.org_id as string;
    projectCountByOrg.set(id, (projectCountByOrg.get(id) ?? 0) + 1);
  }

  return ((orgs ?? []) as OrganizationRow[]).map((org) => ({
    org,
    role: roleByOrg.get(org.id) ?? "client_viewer",
    memberCount: memberCountByOrg.get(org.id) ?? 1,
    websiteCount: projectCountByOrg.get(org.id) ?? 0,
  }));
}

export async function createOrganization(
  admin: SupabaseClient,
  params: { ownerUserId: string; name: string }
): Promise<OrganizationRow> {
  const baseSlug = slugifyOrgOrFolder(params.name);
  const slug = `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`;

  const { data: org, error } = await admin
    .from("organizations")
    .insert({
      name: params.name.trim(),
      slug,
      owner_user_id: params.ownerUserId,
      plan_tier: DEFAULT_FREE_ORG_QUOTAS.planTier,
      max_members: DEFAULT_FREE_ORG_QUOTAS.maxMembers,
      max_websites: DEFAULT_FREE_ORG_QUOTAS.maxWebsites,
      monthly_audit_limit: DEFAULT_FREE_ORG_QUOTAS.monthlyAuditLimit,
      monthly_ai_enquiry_limit: DEFAULT_FREE_ORG_QUOTAS.monthlyAiEnquiryLimit,
    })
    .select("*")
    .single();

  if (error || !org) {
    throw new Error(error?.message ?? "Failed to create organization.");
  }

  const { error: memErr } = await admin.from("organization_members").insert({
    org_id: org.id,
    user_id: params.ownerUserId,
    role: "owner",
    invited_by: params.ownerUserId,
  });
  if (memErr) {
    await admin.from("organizations").delete().eq("id", org.id);
    throw new Error(memErr.message);
  }

  await recordOrgActivity(admin, {
    orgId: org.id as string,
    actorUserId: params.ownerUserId,
    action: "org.created",
    targetLabel: org.name as string,
  });

  return org as OrganizationRow;
}

export async function getOrgQuotaUsage(
  client: SupabaseClient,
  orgId: string
): Promise<OrgUsageSummary | null> {
  const { data: org } = await client
    .from("organizations")
    .select("*")
    .eq("id", orgId)
    .maybeSingle();

  if (!org) return null;

  const now = new Date();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0)
  ).toISOString();

  const [membersRes, projectsRes, auditsRes, enquiriesRes] = await Promise.all([
    client
      .from("organization_members")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId),
    client
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId),
    client
      .from("audits")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gte("created_at", monthStart),
    client
      .from("audit_enquiries")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gte("created_at", monthStart),
  ]);

  return {
    membersUsed: membersRes.count ?? 0,
    maxMembers: org.max_members as number,
    websitesUsed: projectsRes.count ?? 0,
    maxWebsites: org.max_websites as number,
    monthlyAuditsUsed: auditsRes.count ?? 0,
    monthlyAuditLimit: org.monthly_audit_limit as number,
    monthlyAiEnquiriesUsed: enquiriesRes.count ?? 0,
    monthlyAiEnquiryLimit: org.monthly_ai_enquiry_limit as number,
    monthWindowStart: monthStart,
  };
}

export async function createOrgInvitation(
  admin: SupabaseClient,
  params: {
    orgId: string;
    actorUserId: string;
    email: string;
    role: Exclude<OrgRole, "owner">;
  }
): Promise<{
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  inviteToken: string;
}> {
  const actorRole = await getUserOrgRole(admin, params.orgId, params.actorUserId);
  if (!hasOrgPermission(actorRole, "manageMembers")) {
    throw new Error("FORBIDDEN: Only owners and admins can invite team members.");
  }

  const usage = await getOrgQuotaUsage(admin, params.orgId);
  if (usage && usage.membersUsed >= usage.maxMembers) {
    throw new Error(
      `QUOTA_EXCEEDED: Organization member limit (${usage.maxMembers}) reached.`
    );
  }

  const normalizedEmail = params.email.trim().toLowerCase();
  const rawToken = crypto.randomBytes(24).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: row, error } = await admin
    .from("organization_invitations")
    .insert({
      org_id: params.orgId,
      email: normalizedEmail,
      role: params.role,
      token_hash: tokenHash,
      invited_by: params.actorUserId,
      expires_at: expiresAt,
    })
    .select("id, email, role, expires_at")
    .single();

  if (error || !row) {
    throw new Error(error?.message ?? "Failed to create invitation.");
  }

  await recordOrgActivity(admin, {
    orgId: params.orgId,
    actorUserId: params.actorUserId,
    action: "member.invited",
    targetLabel: `${normalizedEmail} (${params.role})`,
  });

  return {
    id: row.id as string,
    email: row.email as string,
    role: row.role as string,
    expiresAt: row.expires_at as string,
    inviteToken: rawToken,
  };
}

export async function acceptOrgInvitationByToken(
  admin: SupabaseClient,
  params: {
    token: string;
    actorUserId: string;
    actorEmail: string | null;
  }
): Promise<{ orgId: string; role: OrgRole }> {
  const tokenHash = crypto
    .createHash("sha256")
    .update(params.token.trim())
    .digest("hex");

  const { data: invite } = await admin
    .from("organization_invitations")
    .select("*")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (!invite) {
    throw new Error("NOT_FOUND: Invitation link is invalid.");
  }
  if (invite.revoked_at || invite.accepted_at) {
    throw new Error("INVITE_UNAVAILABLE: Invitation has already been used or revoked.");
  }
  if (new Date(invite.expires_at as string).getTime() < Date.now()) {
    throw new Error("INVITE_EXPIRED: Invitation link has expired.");
  }
  if (
    !params.actorEmail ||
    params.actorEmail.trim().toLowerCase() !== (invite.email as string).toLowerCase()
  ) {
    throw new Error(
      "EMAIL_MISMATCH: Sign in with the exact email address named on the invitation."
    );
  }

  const orgId = invite.org_id as string;
  const usage = await getOrgQuotaUsage(admin, orgId);
  if (usage && usage.membersUsed >= usage.maxMembers) {
    throw new Error(
      `QUOTA_EXCEEDED: Organization member limit (${usage.maxMembers}) reached.`
    );
  }

  const role = invite.role as OrgRole;
  const { error: memErr } = await admin.from("organization_members").upsert(
    {
      org_id: orgId,
      user_id: params.actorUserId,
      role,
      invited_by: invite.invited_by as string,
    },
    { onConflict: "org_id,user_id" }
  );
  if (memErr) throw new Error(memErr.message);

  await admin
    .from("organization_invitations")
    .update({
      accepted_at: new Date().toISOString(),
      accepted_by: params.actorUserId,
    })
    .eq("id", invite.id);

  await recordOrgActivity(admin, {
    orgId,
    actorUserId: params.actorUserId,
    action: "member.joined",
    targetLabel: `${params.actorEmail} (${role})`,
  });

  return { orgId, role };
}

export async function removeOrgMember(
  admin: SupabaseClient,
  params: { orgId: string; actorUserId: string; targetUserId: string }
): Promise<void> {
  const actorRole = await getUserOrgRole(admin, params.orgId, params.actorUserId);
  if (!hasOrgPermission(actorRole, "manageMembers")) {
    throw new Error("FORBIDDEN: Only owners or admins can remove members.");
  }

  const targetRole = await getUserOrgRole(admin, params.orgId, params.targetUserId);
  if (!targetRole) {
    throw new Error("NOT_FOUND: Member does not belong to this organization.");
  }
  if (targetRole === "owner") {
    throw new Error(
      "CANNOT_REMOVE_OWNER: Transfer ownership before removing the organization owner."
    );
  }
  if (
    actorRole === "admin" &&
    targetRole === "admin" &&
    params.actorUserId !== params.targetUserId
  ) {
    // Admins can manage analysts/viewers or leave; owners control admins
    throw new Error("FORBIDDEN: Only the organization owner can remove another admin.");
  }

  await admin
    .from("client_folder_members")
    .delete()
    .eq("org_id", params.orgId)
    .eq("user_id", params.targetUserId);

  const { error } = await admin
    .from("organization_members")
    .delete()
    .eq("org_id", params.orgId)
    .eq("user_id", params.targetUserId);

  if (error) throw new Error(error.message);

  await recordOrgActivity(admin, {
    orgId: params.orgId,
    actorUserId: params.actorUserId,
    action: "member.removed",
    targetLabel: params.targetUserId,
  });
}

export async function transferOrgOwnership(
  admin: SupabaseClient,
  params: { orgId: string; actorUserId: string; newOwnerUserId: string }
): Promise<void> {
  const actorRole = await getUserOrgRole(admin, params.orgId, params.actorUserId);
  if (!hasOrgPermission(actorRole, "transferOwnership")) {
    throw new Error(
      "FORBIDDEN: Only the current organization owner can transfer ownership."
    );
  }

  if (params.actorUserId === params.newOwnerUserId) {
    throw new Error("INVALID_TARGET: Select a different organization member.");
  }

  const targetRole = await getUserOrgRole(admin, params.orgId, params.newOwnerUserId);
  if (!targetRole) {
    throw new Error("NOT_FOUND: Target user must already belong to the organization.");
  }

  const { error: orgErr } = await admin
    .from("organizations")
    .update({ owner_user_id: params.newOwnerUserId })
    .eq("id", params.orgId);
  if (orgErr) throw new Error(orgErr.message);

  await Promise.all([
    admin
      .from("organization_members")
      .update({ role: "owner" })
      .eq("org_id", params.orgId)
      .eq("user_id", params.newOwnerUserId),
    admin
      .from("organization_members")
      .update({ role: "admin" })
      .eq("org_id", params.orgId)
      .eq("user_id", params.actorUserId),
  ]);

  await recordOrgActivity(admin, {
    orgId: params.orgId,
    actorUserId: params.actorUserId,
    action: "ownership.transferred",
    targetLabel: `New owner: ${params.newOwnerUserId}`,
  });
}

/**
 * Safely migrates a personal project (where `org_id IS NULL` and `user_id === actorUserId`)
 * and all linked audits/findings/schedules/alerts/comments/enquiries into the target org & folder.
 */
export async function migratePersonalProjectToOrg(
  admin: SupabaseClient,
  params: {
    orgId: string;
    actorUserId: string;
    projectId: string;
    folderId?: string | null;
    tags?: string[];
  }
): Promise<{ migratedAuditIds: string[]; targetFolderId: string | null }> {
  const actorRole = await getUserOrgRole(admin, params.orgId, params.actorUserId);
  if (!hasOrgPermission(actorRole, "manageFolders")) {
    throw new Error(
      "FORBIDDEN: Owner, admin, or analyst membership required to migrate projects."
    );
  }

  const { data: project } = await admin
    .from("projects")
    .select("id, user_id, org_id, name, origin, tags")
    .eq("id", params.projectId)
    .maybeSingle();

  if (!project) {
    throw new Error("NOT_FOUND: Project not found.");
  }
  if (project.org_id !== null) {
    throw new Error("ALREADY_IN_ORG: Project already belongs to an organization.");
  }
  if (project.user_id !== params.actorUserId) {
    throw new Error("FORBIDDEN: You can only migrate personal projects that you own.");
  }

  const usage = await getOrgQuotaUsage(admin, params.orgId);
  if (usage && usage.websitesUsed >= usage.maxWebsites) {
    throw new Error(
      `QUOTA_EXCEEDED: Organization website quota (${usage.maxWebsites}) reached.`
    );
  }

  const { data: duplicateOrigin } = await admin
    .from("projects")
    .select("id")
    .eq("org_id", params.orgId)
    .eq("origin", project.origin as string)
    .maybeSingle();

  if (duplicateOrigin) {
    throw new Error(`DUPLICATE_ORIGIN: Organization already tracks ${project.origin}.`);
  }

  const resolvedFolderId = params.folderId ?? null;
  if (resolvedFolderId) {
    const { data: folder } = await admin
      .from("client_folders")
      .select("id")
      .eq("id", resolvedFolderId)
      .eq("org_id", params.orgId)
      .maybeSingle();
    if (!folder) {
      throw new Error(
        "INVALID_FOLDER: Target client folder does not exist in this organization."
      );
    }
  }

  const mergedTags = Array.from(
    new Set([...((project.tags as string[] | null) ?? []), ...(params.tags ?? [])])
  ).slice(0, 12);

  const { error: projErr } = await admin
    .from("projects")
    .update({
      org_id: params.orgId,
      folder_id: resolvedFolderId,
      tags: mergedTags,
    })
    .eq("id", project.id)
    .eq("user_id", params.actorUserId)
    .is("org_id", null);

  if (projErr) {
    throw new Error(projErr.message);
  }

  const { data: projectAudits } = await admin
    .from("audits")
    .select("id")
    .eq("project_id", project.id);

  const auditIds = (projectAudits ?? []).map((a) => a.id as string);

  // Update project-scoped tables cleanly
  const projectScopedTables = [
    "audits",
    "schedules",
    "schedule_runs",
    "alert_rules",
    "alert_events",
    "repo_links",
    "issue_links",
  ] as const;

  await Promise.all(
    projectScopedTables.map((tbl) =>
      admin.from(tbl).update({ org_id: params.orgId }).eq("project_id", project.id)
    )
  );

  // Update audit-scoped child tables cleanly in batches
  if (auditIds.length > 0) {
    const auditScopedTables = [
      "pages",
      "links",
      "images",
      "findings",
      "scores",
      "performance_metrics",
      "finding_comments",
      "ai_explanations",
      "reports",
      "report_shares",
      "audit_enquiries",
      "usage_events",
    ] as const;

    await Promise.all(
      auditScopedTables.map((tbl) =>
        admin.from(tbl).update({ org_id: params.orgId }).in("audit_id", auditIds)
      )
    );
  }

  await recordOrgActivity(admin, {
    orgId: params.orgId,
    actorUserId: params.actorUserId,
    folderId: resolvedFolderId,
    projectId: project.id as string,
    action: "project.migrated",
    targetLabel: `${project.name} (${project.origin})`,
    metadata: { migratedAuditCount: auditIds.length },
  });

  return { migratedAuditIds: auditIds, targetFolderId: resolvedFolderId };
}

export async function getPortfolioRegister(
  client: SupabaseClient,
  params: { orgId: string; userId: string }
): Promise<{
  role: OrgRole | null;
  rows: PortfolioClientRow[];
}> {
  const role = await getUserOrgRole(client, params.orgId, params.userId);
  if (!role) return { role: null, rows: [] };

  let foldersQuery = client
    .from("client_folders")
    .select("*")
    .eq("org_id", params.orgId)
    .order("name", { ascending: true });

  if (role === "client_viewer") {
    const { data: assignments } = await client
      .from("client_folder_members")
      .select("folder_id")
      .eq("org_id", params.orgId)
      .eq("user_id", params.userId);
    const allowedIds = (assignments ?? []).map((a) => a.folder_id as string);
    if (allowedIds.length === 0) {
      return { role, rows: [] };
    }
    foldersQuery = foldersQuery.in("id", allowedIds);
  }

  const [
    { data: folders },
    { data: projects },
    { data: folderMembers },
    { data: tasks },
  ] = await Promise.all([
    foldersQuery,
    client
      .from("projects")
      .select("id, name, origin, folder_id, tags, last_audited_at")
      .eq("org_id", params.orgId),
    client
      .from("client_folder_members")
      .select("folder_id, user_id")
      .eq("org_id", params.orgId),
    client
      .from("project_tasks")
      .select("id, folder_id, project_id, status")
      .eq("org_id", params.orgId)
      .neq("status", "done"),
  ]);

  const folderList = (folders ?? []) as Array<{
    id: string;
    name: string;
    slug: string;
    tags: string[] | null;
    contact_name: string | null;
  }>;

  if (folderList.length === 0) {
    return { role, rows: [] };
  }

  const memberUserIds = Array.from(
    new Set((folderMembers ?? []).map((m) => m.user_id as string))
  );
  const { data: profiles } =
    memberUserIds.length > 0
      ? await client
          .from("profiles")
          .select("id, email, full_name")
          .in("id", memberUserIds)
      : { data: [] };
  const profileLabel = new Map(
    (profiles ?? []).map((p) => [
      p.id as string,
      (p.full_name as string | null) || (p.email as string | null) || "Member",
    ])
  );

  const projectIds = (projects ?? []).map((p) => p.id as string);

  /** Split large IN lists into <=100-item chunks to avoid PostgREST URI caps on large portfolios. */
  const chunkArray = <T>(items: T[], size = 100): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(items.slice(i, i + size));
    }
    return out;
  };

  const projectChunks = chunkArray(projectIds, 100);
  const perChunkAuditLimit = Math.min(4000, Math.max(400, projectIds.length * 4));

  const [auditChunkResults, scheduleChunkResults] =
    projectChunks.length > 0
      ? await Promise.all([
          Promise.all(
            projectChunks.map((chunk) =>
              client
                .from("audits")
                .select("id, project_id, overall_score, status, created_at")
                .eq("org_id", params.orgId)
                .in("project_id", chunk)
                .eq("status", "done")
                .order("created_at", { ascending: false })
                .limit(perChunkAuditLimit)
            )
          ),
          Promise.all(
            projectChunks.map((chunk) =>
              client
                .from("schedules")
                .select("project_id, next_run_at, is_active")
                .eq("org_id", params.orgId)
                .in("project_id", chunk)
                .eq("is_active", true)
            )
          ),
        ])
      : [[], []];

  const auditRows = auditChunkResults
    .flatMap((res) => res.data ?? [])
    .sort((a, b) =>
      String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
    );
  const scheduleRows = scheduleChunkResults.flatMap((res) => res.data ?? []);

  const auditsByProject = new Map<
    string,
    Array<{ id: string; overall_score: number | null; created_at: string }>
  >();
  for (const a of auditRows) {
    const pid = a.project_id as string;
    const arr = auditsByProject.get(pid) ?? [];
    if (arr.length < 2) {
      arr.push({
        id: a.id as string,
        overall_score: (a.overall_score as number | null) ?? null,
        created_at: a.created_at as string,
      });
      auditsByProject.set(pid, arr);
    }
  }

  const latestAuditIds = Array.from(auditsByProject.values())
    .map((arr) => arr[0]?.id)
    .filter((id): id is string => Boolean(id));

  const auditChunks = chunkArray(latestAuditIds, 100);
  const [scoreChunkResults, findingChunkResults] =
    auditChunks.length > 0
      ? await Promise.all([
          Promise.all(
            auditChunks.map((chunk) =>
              client
                .from("scores")
                .select("audit_id, category, score, status, critical_count, high_count")
                .in("audit_id", chunk)
            )
          ),
          Promise.all(
            auditChunks.map((chunk) =>
              client
                .from("findings")
                .select("audit_id, severity, status")
                .in("audit_id", chunk)
                .eq("status", "open")
                .in("severity", ["critical", "high"])
            )
          ),
        ])
      : [[], []];

  const scoresByAudit = new Map<
    string,
    Array<{ category: string; score: number | null; status: string }>
  >();
  for (const res of scoreChunkResults) {
    for (const s of res.data ?? []) {
      const aid = s.audit_id as string;
      const arr = scoresByAudit.get(aid) ?? [];
      arr.push({
        category: s.category as string,
        score: (s.score as number | null) ?? null,
        status: s.status as string,
      });
      scoresByAudit.set(aid, arr);
    }
  }

  const countsByAudit = new Map<string, { critical: number; high: number }>();
  for (const res of findingChunkResults) {
    for (const f of res.data ?? []) {
      const aid = f.audit_id as string;
      const cur = countsByAudit.get(aid) ?? { critical: 0, high: 0 };
      if (f.severity === "critical") cur.critical += 1;
      else if (f.severity === "high") cur.high += 1;
      countsByAudit.set(aid, cur);
    }
  }

  const nextScheduleByProject = new Map<string, string>();
  for (const sch of scheduleRows) {
    if (sch.next_run_at) {
      const pid = sch.project_id as string;
      const cur = nextScheduleByProject.get(pid);
      const nextVal = sch.next_run_at as string;
      if (!cur || nextVal < cur) {
        nextScheduleByProject.set(pid, nextVal);
      }
    }
  }

  // Pre-index projects, folder members, and open tasks cleanly in O(N) instead of nested scans.
  const projectToFolder = new Map<string, string>();
  const projectsByFolder = new Map<string, typeof projects>();
  for (const proj of projects ?? []) {
    const pid = proj.id as string;
    const fid = (proj.folder_id as string | null) ?? "__unassigned__";
    if (proj.folder_id) {
      projectToFolder.set(pid, proj.folder_id as string);
    }
    const bucket = projectsByFolder.get(fid) ?? [];
    bucket.push(proj);
    projectsByFolder.set(fid, bucket);
  }

  const membersByFolder = new Map<string, Array<{ userId: string; label: string }>>();
  for (const fm of folderMembers ?? []) {
    const fid = fm.folder_id as string;
    const uid = fm.user_id as string;
    const bucket = membersByFolder.get(fid) ?? [];
    bucket.push({ userId: uid, label: profileLabel.get(uid) ?? "Member" });
    membersByFolder.set(fid, bucket);
  }

  const openTaskCountByProject = new Map<string, number>();
  const openTaskIdsByFolder = new Map<string, Set<string>>();
  for (let idx = 0; idx < (tasks ?? []).length; idx += 1) {
    const task = tasks![idx];
    const tid = (task.id as string | undefined) ?? `t-${idx}`;
    const pid = (task.project_id as string | null) ?? null;
    const directFid = (task.folder_id as string | null) ?? null;
    if (pid) {
      openTaskCountByProject.set(pid, (openTaskCountByProject.get(pid) ?? 0) + 1);
      const inferredFid = projectToFolder.get(pid);
      if (inferredFid) {
        const set = openTaskIdsByFolder.get(inferredFid) ?? new Set<string>();
        set.add(tid);
        openTaskIdsByFolder.set(inferredFid, set);
      }
    }
    if (directFid) {
      const set = openTaskIdsByFolder.get(directFid) ?? new Set<string>();
      set.add(tid);
      openTaskIdsByFolder.set(directFid, set);
    }
  }

  const CATEGORIES: PortfolioLayerBar["category"][] = [
    "seo",
    "performance",
    "accessibility",
    "links",
    "images",
    "content",
  ];

  const rows: PortfolioClientRow[] = folderList.map((folder) => {
    const folderProjects = projectsByFolder.get(folder.id) ?? [];
    const websites: PortfolioWebsiteItem[] = folderProjects.map((p) => {
      const pid = p.id as string;
      const runs = auditsByProject.get(pid) ?? [];
      const latest = runs[0] ?? null;
      const previous = runs[1] ?? null;
      const latestScore = latest?.overall_score ?? null;
      const previousScore = previous?.overall_score ?? null;
      const delta =
        latestScore !== null && previousScore !== null
          ? latestScore - previousScore
          : null;
      const fCounts = latest
        ? (countsByAudit.get(latest.id) ?? { critical: 0, high: 0 })
        : { critical: 0, high: 0 };
      const openTasks = openTaskCountByProject.get(pid) ?? 0;

      return {
        projectId: pid,
        name: p.name as string,
        origin: p.origin as string,
        tags: (p.tags as string[] | null) ?? [],
        latestAuditId: latest?.id ?? null,
        latestScore,
        previousScore,
        delta,
        criticalCount: fCounts.critical,
        highCount: fCounts.high,
        lastAuditedAt:
          (p.last_audited_at as string | null) ?? latest?.created_at ?? null,
        nextScheduledAuditAt: nextScheduleByProject.get(pid) ?? null,
        openTaskCount: openTasks,
      };
    });

    const scoredSites = websites.filter((w) => w.latestScore !== null);
    const aggregateScore =
      scoredSites.length > 0
        ? Math.round(
            scoredSites.reduce((sum, w) => sum + (w.latestScore ?? 0), 0) /
              scoredSites.length
          )
        : null;

    const deltaSites = websites.filter((w) => w.delta !== null);
    const scoreDelta =
      deltaSites.length > 0
        ? Math.round(
            deltaSites.reduce((sum, w) => sum + (w.delta ?? 0), 0) / deltaSites.length
          )
        : null;

    const layers: PortfolioLayerBar[] = CATEGORIES.map((cat) => {
      const vals = websites
        .map((w) => w.latestAuditId)
        .filter((aid): aid is string => Boolean(aid))
        .flatMap((aid) =>
          (scoresByAudit.get(aid) ?? []).filter(
            (s) => s.category === cat && s.status === "measured" && s.score !== null
          )
        )
        .map((s) => s.score as number);
      if (vals.length === 0) {
        return { category: cat, score: null, status: "not_measured" };
      }
      return {
        category: cat,
        score: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
        status: "measured",
      };
    });

    let nextScheduledAuditAt: string | null = null;
    for (const w of websites) {
      if (
        w.nextScheduledAuditAt &&
        (!nextScheduledAuditAt || w.nextScheduledAuditAt < nextScheduledAuditAt)
      ) {
        nextScheduledAuditAt = w.nextScheduledAuditAt;
      }
    }

    const openTaskCount = openTaskIdsByFolder.get(folder.id)?.size ?? 0;

    const assignedMembers = membersByFolder.get(folder.id) ?? [];

    return {
      folderId: folder.id,
      folderName: folder.name,
      folderSlug: folder.slug,
      contactName: folder.contact_name,
      tags: Array.from(
        new Set([...(folder.tags ?? []), ...websites.flatMap((w) => w.tags)])
      ),
      assignedMembers,
      websiteCount: websites.length,
      aggregateScore,
      scoreDelta,
      criticalCount: websites.reduce((sum, w) => sum + w.criticalCount, 0),
      nextScheduledAuditAt,
      openTaskCount,
      layers,
      websites,
    };
  });

  return { role, rows };
}

export async function exportOrganizationArchive(
  admin: SupabaseClient,
  params: { orgId: string; actorUserId: string }
) {
  const actorRole = await getUserOrgRole(admin, params.orgId, params.actorUserId);
  if (!hasOrgPermission(actorRole, "exportOrg")) {
    throw new Error(
      "FORBIDDEN: Only organization owners and admins can export org archives."
    );
  }

  const [orgRes, membersRes, foldersRes, projectsRes, auditsRes, tasksRes, logsRes] =
    await Promise.all([
      admin.from("organizations").select("*").eq("id", params.orgId).single(),
      admin
        .from("organization_members")
        .select("user_id, role, created_at")
        .eq("org_id", params.orgId),
      admin.from("client_folders").select("*").eq("org_id", params.orgId),
      admin.from("projects").select("*").eq("org_id", params.orgId),
      admin
        .from("audits")
        .select(
          "id, project_id, target_url, status, overall_score, scoring_version, created_at, completed_at"
        )
        .eq("org_id", params.orgId)
        .order("created_at", { ascending: false })
        .limit(500),
      admin.from("project_tasks").select("*").eq("org_id", params.orgId),
      admin
        .from("organization_activity_logs")
        .select("*")
        .eq("org_id", params.orgId)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

  await recordOrgActivity(admin, {
    orgId: params.orgId,
    actorUserId: params.actorUserId,
    action: "org.exported",
    targetLabel: (orgRes.data?.name as string) ?? params.orgId,
  });

  return {
    exportedAt: new Date().toISOString(),
    schemaVersion: "webinspect-org-archive-v1",
    organization: orgRes.data,
    members: membersRes.data ?? [],
    clientFolders: foldersRes.data ?? [],
    websites: projectsRes.data ?? [],
    audits: auditsRes.data ?? [],
    tasks: tasksRes.data ?? [],
    activityLogs: logsRes.data ?? [],
  };
}

export async function deleteOrganization(
  admin: SupabaseClient,
  params: { orgId: string; actorUserId: string; confirmName: string }
): Promise<void> {
  const actorRole = await getUserOrgRole(admin, params.orgId, params.actorUserId);
  if (!hasOrgPermission(actorRole, "deleteOrg")) {
    throw new Error(
      "FORBIDDEN: Only the organization owner can delete the organization."
    );
  }

  const { data: org } = await admin
    .from("organizations")
    .select("id, name")
    .eq("id", params.orgId)
    .maybeSingle();

  if (!org) throw new Error("NOT_FOUND: Organization not found.");
  if ((org.name as string).trim() !== params.confirmName.trim()) {
    throw new Error("CONFIRMATION_MISMATCH: Typed organization name did not match.");
  }

  const { error } = await admin.from("organizations").delete().eq("id", params.orgId);
  if (error) throw new Error(error.message);
}
