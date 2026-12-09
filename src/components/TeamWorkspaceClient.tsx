"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import {
  hasOrgPermission,
  ORG_ROLES,
  ROLE_PERMISSIONS,
  type OrgRole,
} from "@/features/orgs/schemas";
import type {
  OrganizationMembershipSummary,
  OrgMemberDetail,
  OrgUsageSummary,
} from "@/features/orgs/store";

export interface TeamInvitationRow {
  id: string;
  email: string;
  role: OrgRole;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface TeamFolderRow {
  id: string;
  name: string;
  slug: string;
  tags: string[] | null;
  contact_name: string | null;
}

export interface TeamWebsiteRow {
  id: string;
  name: string;
  origin: string;
  folder_id: string | null;
  tags: string[] | null;
  last_audited_at: string | null;
}

export interface TeamTaskRow {
  id: string;
  org_id: string;
  folder_id: string | null;
  project_id: string | null;
  rule_id: string | null;
  title: string;
  description: string | null;
  status: "open" | "in_progress" | "done";
  assignee_user_id: string | null;
  due_at: string | null;
  created_at: string;
}

export interface TeamActivityRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  target_label: string;
  created_at: string;
}

export interface PersonalProjectOption {
  id: string;
  name: string;
  origin: string;
}

function formatIsoDate(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + "Z";
}

function UsageMeter({
  label,
  used,
  limit,
}: {
  label: string;
  used: number;
  limit: number;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const nearLimit = used >= limit;

  return (
    <div className="p-4 border-b sm:border-b-0 sm:border-r last:border-r-0 space-y-2">
      <div className="flex items-center justify-between font-mono-ledger text-xs">
        <span className="uppercase tracking-wider text-[var(--ink-muted)]">
          {label}
        </span>
        <span
          className={`tabular-nums font-semibold ${nearLimit ? "text-[var(--signal)]" : ""}`}
        >
          {used} / {limit}
        </span>
      </div>
      <div className="h-2 w-full border bg-[var(--paper-elevated)]">
        <div
          className={`h-full ${nearLimit ? "bg-[var(--signal)]" : "bg-[var(--ink)]"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function TeamWorkspaceClient({
  currentUserId,
  currentUserEmail,
  organizations: initialOrgs,
  activeOrgId: initialActiveOrgId,
  initialInviteToken,
  personalProjects: initialPersonalProjects,
  featureEnabled,
}: {
  currentUserId: string;
  currentUserEmail: string;
  organizations: OrganizationMembershipSummary[];
  activeOrgId: string | null;
  initialInviteToken: string;
  personalProjects: PersonalProjectOption[];
  featureEnabled: boolean;
}) {
  const router = useRouter();
  const { viewMode } = useWorkspaceView();
  const [organizations, setOrganizations] =
    useState<OrganizationMembershipSummary[]>(initialOrgs);
  const [showQuotaEditor, setShowQuotaEditor] = useState(false);
  const [showGovernanceSection, setShowGovernanceSection] = useState(false);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(initialActiveOrgId);
  const [personalProjects, setPersonalProjects] = useState<PersonalProjectOption[]>(
    initialPersonalProjects
  );

  const [role, setRole] = useState<OrgRole | null>(null);
  const [orgName, setOrgName] = useState<string>("");
  const [usage, setUsage] = useState<OrgUsageSummary | null>(null);
  const [members, setMembers] = useState<OrgMemberDetail[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitationRow[]>([]);
  const [folders, setFolders] = useState<TeamFolderRow[]>([]);
  const [websites, setWebsites] = useState<TeamWebsiteRow[]>([]);
  const [tasks, setTasks] = useState<TeamTaskRow[]>([]);
  const [activityLogs, setActivityLogs] = useState<TeamActivityRow[]>([]);
  const [loadingOrg, setLoadingOrg] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Create org + accept invite
  const [newOrgName, setNewOrgName] = useState("");
  const [inviteTokenInput, setInviteTokenInput] = useState(initialInviteToken);

  // Invite member form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "analyst" | "client_viewer">(
    "analyst"
  );
  const [lastIssuedInviteUrl, setLastIssuedInviteUrl] = useState<string | null>(null);

  // Create folder + quick website
  const [folderName, setFolderName] = useState("");
  const [folderContact, setFolderContact] = useState("");
  const [folderTags, setFolderTags] = useState("");
  const [siteName, setSiteName] = useState("");
  const [siteOrigin, setSiteOrigin] = useState("");
  const [siteFolderId, setSiteFolderId] = useState("");

  // Migrate personal project
  const [migrateProjectId, setMigrateProjectId] = useState(
    initialPersonalProjects[0]?.id ?? ""
  );
  const [migrateFolderId, setMigrateFolderId] = useState("");
  const [migrateTags, setMigrateTags] = useState("");

  // Task form
  const [taskTitle, setTaskTitle] = useState("");
  const [taskFolderId, setTaskFolderId] = useState("");
  const [taskProjectId, setTaskProjectId] = useState("");
  const [taskAssigneeId, setTaskAssigneeId] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");

  // Quota settings & lifecycle
  const [quotaAudits, setQuotaAudits] = useState("40");
  const [quotaAi, setQuotaAi] = useState("100");
  const [transferTargetId, setTransferTargetId] = useState("");
  const [deleteConfirmName, setDeleteConfirmName] = useState("");

  async function applyOrgDetails(orgId: string) {
    const [orgRes, taskRes] = await Promise.all([
      fetch(`/api/orgs/${orgId}`),
      fetch(`/api/tasks?orgId=${encodeURIComponent(orgId)}`),
    ]);
    const orgData = await orgRes.json().catch(() => null);
    const taskData = await taskRes.json().catch(() => null);
    return { orgRes, orgData, taskRes, taskData };
  }

  function hydrateOrgState(
    orgRes: Response,
    orgData: Record<string, unknown> | null,
    taskRes: Response,
    taskData: Record<string, unknown> | null
  ) {
    if (!orgRes.ok || !orgData?.ok) {
      setFeedback({
        ok: false,
        text:
          typeof orgData?.happened === "string"
            ? orgData.happened
            : "Unable to load organization workspace.",
      });
      return;
    }

    const orgRecord = orgData.organization as { name?: string } | undefined;
    const usageRecord = (orgData.usage as OrgUsageSummary | undefined) ?? null;
    setRole(orgData.role as OrgRole);
    setOrgName(orgRecord?.name ?? "");
    setUsage(usageRecord);
    if (usageRecord) {
      setQuotaAudits(String(usageRecord.monthlyAuditLimit));
      setQuotaAi(String(usageRecord.monthlyAiEnquiryLimit));
    }
    setMembers((orgData.members as OrgMemberDetail[]) ?? []);
    setInvitations((orgData.invitations as TeamInvitationRow[]) ?? []);
    setFolders((orgData.folders as TeamFolderRow[]) ?? []);
    setWebsites((orgData.websites as TeamWebsiteRow[]) ?? []);
    setActivityLogs((orgData.activityLogs as TeamActivityRow[]) ?? []);
    setTasks(
      taskRes.ok && Array.isArray(taskData?.tasks)
        ? (taskData.tasks as TeamTaskRow[])
        : []
    );
  }

  async function loadOrgDetails(orgId: string) {
    setLoadingOrg(true);
    try {
      const { orgRes, orgData, taskRes, taskData } = await applyOrgDetails(orgId);
      hydrateOrgState(orgRes, orgData, taskRes, taskData);
    } finally {
      setLoadingOrg(false);
    }
  }

  useEffect(() => {
    if (!featureEnabled || !activeOrgId) return;
    let cancelled = false;
    void Promise.all([
      fetch(`/api/orgs/${activeOrgId}`),
      fetch(`/api/tasks?orgId=${encodeURIComponent(activeOrgId)}`),
    ])
      .then(async ([orgRes, taskRes]) => {
        const [orgData, taskData] = await Promise.all([
          orgRes.json().catch(() => null),
          taskRes.json().catch(() => null),
        ]);
        if (cancelled) return;
        hydrateOrgState(orgRes, orgData, taskRes, taskData);
      })
      .catch(() => {
        if (!cancelled) {
          setFeedback({ ok: false, text: "Unable to load organization workspace." });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [featureEnabled, activeOrgId]);

  async function refreshOrgList(preferredOrgId?: string | null) {
    const res = await fetch("/api/orgs");
    const data = await res.json().catch(() => null);
    if (res.ok && data?.organizations) {
      setOrganizations(data.organizations);
      if (preferredOrgId !== undefined) {
        setActiveOrgId(preferredOrgId);
      }
    }
  }

  async function handleSwitchOrg(nextOrgId: string) {
    setFeedback(null);
    await fetch("/api/orgs/switch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgId: nextOrgId }),
    });
    if (nextOrgId === "personal") {
      setActiveOrgId(null);
      setRole(null);
      router.refresh();
      return;
    }
    setActiveOrgId(nextOrgId);
    await loadOrgDetails(nextOrgId);
    router.refresh();
  }

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/orgs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: newOrgName }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({
        ok: false,
        text: data?.happened ?? "Failed to create organization.",
      });
      return;
    }
    setNewOrgName("");
    const createdId = data.organization?.id as string;
    await refreshOrgList(createdId);
    setFeedback({
      ok: true,
      text: `Created organization "${data.organization?.name}".`,
    });
    router.refresh();
  }

  async function handleAcceptInvite(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/invitations/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: inviteTokenInput.trim() }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({
        ok: false,
        text: data?.happened ?? "Invalid or expired invitation.",
      });
      return;
    }
    setInviteTokenInput("");
    await refreshOrgList(data.orgId);
    setFeedback({
      ok: true,
      text: `Joined organization with role "${data.role}".`,
    });
    router.refresh();
  }

  async function handleInviteMember(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId) return;
    setFeedback(null);
    setLastIssuedInviteUrl(null);
    const res = await fetch(`/api/orgs/${activeOrgId}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Failed to issue invitation." });
      return;
    }
    setInviteEmail("");
    const token = data.invitation?.inviteToken as string | undefined;
    if (token && typeof window !== "undefined") {
      setLastIssuedInviteUrl(
        `${window.location.origin}/team?invite=${encodeURIComponent(token)}`
      );
    }
    await loadOrgDetails(activeOrgId);
    setFeedback({
      ok: true,
      text: "Invitation created. Share the single-use link below.",
    });
  }

  async function handleChangeMemberRole(
    userId: string,
    nextRole: "admin" | "analyst" | "client_viewer"
  ) {
    if (!activeOrgId) return;
    setFeedback(null);
    const res = await fetch(`/api/orgs/${activeOrgId}/members`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, role: nextRole }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Failed to update role." });
      return;
    }
    await loadOrgDetails(activeOrgId);
    setFeedback({ ok: true, text: "Member role updated." });
  }

  async function handleRemoveMember(userId: string) {
    if (!activeOrgId) return;
    setFeedback(null);
    const res = await fetch(`/api/orgs/${activeOrgId}/members`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Failed to remove member." });
      return;
    }
    await loadOrgDetails(activeOrgId);
    setFeedback({ ok: true, text: "Member removed and folder grants revoked." });
  }

  async function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId) return;
    setFeedback(null);
    const tags = folderTags
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await fetch(`/api/orgs/${activeOrgId}/folders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: folderName,
        contactName: folderContact || null,
        tags,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({
        ok: false,
        text: data?.happened ?? "Failed to create client folder.",
      });
      return;
    }
    setFolderName("");
    setFolderContact("");
    setFolderTags("");
    await loadOrgDetails(activeOrgId);
    setFeedback({ ok: true, text: `Client folder "${data.folder?.name}" created.` });
  }

  async function handleToggleFolderAssignment(
    folderId: string,
    userId: string,
    assign: boolean
  ) {
    if (!activeOrgId) return;
    setFeedback(null);
    const res = await fetch(`/api/orgs/${activeOrgId}/folders`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ folderId, userId, assign }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({
        ok: false,
        text: data?.happened ?? "Failed to update folder access.",
      });
      return;
    }
    await loadOrgDetails(activeOrgId);
  }

  async function handleAddWebsite(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId) return;
    setFeedback(null);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: siteName,
        origin: siteOrigin,
        orgId: activeOrgId,
        folderId: siteFolderId || null,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({
        ok: false,
        text: data?.happened ?? "Failed to add website to folder.",
      });
      return;
    }
    setSiteName("");
    setSiteOrigin("");
    await loadOrgDetails(activeOrgId);
    setFeedback({ ok: true, text: "Website added to organization portfolio." });
  }

  async function handleMigrateProject(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId || !migrateProjectId) return;
    setFeedback(null);
    const tags = migrateTags
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await fetch(`/api/orgs/${activeOrgId}/migrate-project`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: migrateProjectId,
        folderId: migrateFolderId || null,
        tags,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Migration failed." });
      return;
    }
    const remaining = personalProjects.filter((p) => p.id !== migrateProjectId);
    setPersonalProjects(remaining);
    setMigrateProjectId(remaining[0]?.id ?? "");
    setMigrateTags("");
    await loadOrgDetails(activeOrgId);
    setFeedback({
      ok: true,
      text: `Migrated website and ${data.migratedAudits ?? 0} audit(s) safely into organization.`,
    });
  }

  async function handleCreateTask(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId) return;
    setFeedback(null);
    const dueIso = taskDueDate
      ? new Date(`${taskDueDate}T17:00:00Z`).toISOString()
      : null;
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orgId: activeOrgId,
        folderId: taskFolderId || null,
        projectId: taskProjectId || null,
        assigneeUserId: taskAssigneeId || null,
        dueAt: dueIso,
        title: taskTitle,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Failed to create task." });
      return;
    }
    setTaskTitle("");
    setTaskDueDate("");
    await loadOrgDetails(activeOrgId);
    setFeedback({ ok: true, text: "Task assigned." });
  }

  async function handleUpdateTaskStatus(
    taskId: string,
    status: "open" | "in_progress" | "done"
  ) {
    if (!activeOrgId) return;
    const res = await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      await loadOrgDetails(activeOrgId);
    }
  }

  async function handleUpdateQuotas(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId) return;
    setFeedback(null);
    const res = await fetch(`/api/orgs/${activeOrgId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        monthlyAuditLimit: Number.parseInt(quotaAudits, 10),
        monthlyAiEnquiryLimit: Number.parseInt(quotaAi, 10),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Quota update failed." });
      return;
    }
    await loadOrgDetails(activeOrgId);
    setFeedback({ ok: true, text: "Organization quotas updated (Free plan, $0/mo)." });
  }

  async function handleTransferOwnership(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId || !transferTargetId) return;
    setFeedback(null);
    const res = await fetch(`/api/orgs/${activeOrgId}/transfer-ownership`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ newOwnerUserId: transferTargetId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Ownership transfer failed." });
      return;
    }
    await Promise.all([refreshOrgList(activeOrgId), loadOrgDetails(activeOrgId)]);
    setFeedback({ ok: true, text: "Organization ownership transferred cleanly." });
  }

  async function handleDeleteOrganization(e: FormEvent) {
    e.preventDefault();
    if (!activeOrgId) return;
    setFeedback(null);
    const res = await fetch(`/api/orgs/${activeOrgId}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmName: deleteConfirmName }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setFeedback({ ok: false, text: data?.happened ?? "Organization delete failed." });
      return;
    }
    setDeleteConfirmName("");
    await refreshOrgList(null);
    setRole(null);
    setMembers([]);
    setFolders([]);
    setWebsites([]);
    setTasks([]);
    setActivityLogs([]);
    setUsage(null);
    setFeedback({ ok: true, text: "Organization permanently deleted." });
    router.refresh();
  }

  if (!featureEnabled) {
    return (
      <section className="border p-6 bg-[var(--paper)]">
        <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
          FEATURE GATED
        </p>
        <p className="mt-2 text-sm">
          Teams &amp; Client Portfolios are disabled in this environment.
        </p>
      </section>
    );
  }

  const canManageMembers = hasOrgPermission(role, "manageMembers");
  const canManageFolders = hasOrgPermission(role, "manageFolders");
  const canAssignFolders = hasOrgPermission(role, "assignFolders");
  const canManageTasks = hasOrgPermission(role, "manageTasks");
  const canManageQuotas = hasOrgPermission(role, "manageQuotas");
  const canExportOrg = hasOrgPermission(role, "exportOrg");
  const canTransferOwnership = hasOrgPermission(role, "transferOwnership");
  const canDeleteOrg = hasOrgPermission(role, "deleteOrg");

  const viewerMembers = members.filter((m) => m.role === "client_viewer");
  const nonOwnerMembers = members.filter((m) => m.userId !== currentUserId);

  return (
    <div className="space-y-8">
      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          className={`border px-4 py-3 font-mono-ledger text-xs ${
            feedback.ok
              ? "border-[var(--ink)] bg-[var(--paper-elevated)]"
              : "border-[var(--signal)] text-[var(--signal)]"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Workspace Selector + Create Org + Accept Invitation */}
      <section className="grid gap-4 lg:grid-cols-3 border bg-[var(--paper)] p-4">
        <div className="space-y-2">
          <label
            htmlFor="team-org-select"
            className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]"
          >
            Active Organization
          </label>
          <select
            id="team-org-select"
            value={activeOrgId ?? "personal"}
            onChange={(e) => handleSwitchOrg(e.target.value)}
            className="min-h-[40px] w-full border bg-[var(--paper)] px-3 font-mono-ledger text-xs"
          >
            <option value="personal">Personal Workspace ({currentUserEmail})</option>
            {organizations.map((m) => (
              <option key={m.org.id} value={m.org.id}>
                {m.org.name} — {m.role}
              </option>
            ))}
          </select>
          <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
            {viewMode === "simple" ? (
              "Switch workspaces anytime. "
            ) : (
              <>
                Stored in signed HttpOnly cookie <code>wi_active_org</code>.{" "}
              </>
            )}
            <Link href="/portfolio" className="underline text-[var(--ink)]">
              Open Portfolio Register →
            </Link>
          </p>
        </div>

        <form onSubmit={handleCreateOrg} className="space-y-2">
          <label
            htmlFor="create-org-name"
            className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]"
          >
            New Organization ($0 Free Plan)
          </label>
          <div className="flex gap-2">
            <input
              id="create-org-name"
              required
              minLength={2}
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Acme Digital Agency"
              className="min-h-[40px] flex-1 border bg-[var(--paper)] px-3 text-xs"
            />
            <button
              type="submit"
              className="ledger-btn min-h-[40px] border bg-[var(--ink)] text-[var(--paper)] px-3 font-mono-ledger text-xs uppercase"
            >
              Create
            </button>
          </div>
        </form>

        <form onSubmit={handleAcceptInvite} className="space-y-2">
          <label
            htmlFor="accept-invite-token"
            className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]"
          >
            Accept Invitation Token
          </label>
          <div className="flex gap-2">
            <input
              id="accept-invite-token"
              required
              value={inviteTokenInput}
              onChange={(e) => setInviteTokenInput(e.target.value)}
              placeholder="Paste single-use invite token"
              className="min-h-[40px] flex-1 border bg-[var(--paper)] px-3 font-mono-ledger text-xs"
            />
            <button
              type="submit"
              className="ledger-btn min-h-[40px] border bg-[var(--paper)] px-3 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
            >
              Join
            </button>
          </div>
        </form>
      </section>

      {activeOrgId && (
        <>
          {loadingOrg && (
            <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
              Refreshing organization state…
            </p>
          )}

          {/* Free Plan Quotas & Usage */}
          {usage && (
            <section className="border bg-[var(--paper)]">
              <div className="border-b px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-[var(--paper-elevated)]">
                <div>
                  <p className="font-mono-ledger text-xs uppercase tracking-widest">
                    FREE PLAN QUOTAS &amp; USAGE — {orgName}
                  </p>
                  <p className="text-xs text-[var(--ink-muted)]">
                    No billing integration enabled; quotas enforced per organization in
                    Postgres.
                  </p>
                </div>
                <span className="border px-2.5 py-1 font-mono-ledger text-[11px] uppercase">
                  $0 / MONTH · ROLE: {role}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
                <UsageMeter
                  label="Members"
                  used={usage.membersUsed}
                  limit={usage.maxMembers}
                />
                <UsageMeter
                  label="Websites"
                  used={usage.websitesUsed}
                  limit={usage.maxWebsites}
                />
                <UsageMeter
                  label="Monthly Audits"
                  used={usage.monthlyAuditsUsed}
                  limit={usage.monthlyAuditLimit}
                />
                <UsageMeter
                  label="AI Enquiries / Mo"
                  used={usage.monthlyAiEnquiriesUsed}
                  limit={usage.monthlyAiEnquiryLimit}
                />
              </div>
              {canManageQuotas &&
                (viewMode === "developer" || showQuotaEditor ? (
                  <form
                    onSubmit={handleUpdateQuotas}
                    className="border-t p-4 flex flex-wrap items-end gap-3"
                  >
                    <div>
                      <label
                        htmlFor="quota-audits"
                        className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                      >
                        Monthly Audits Cap
                      </label>
                      <input
                        id="quota-audits"
                        type="number"
                        min={1}
                        max={10000}
                        value={quotaAudits}
                        onChange={(e) => setQuotaAudits(e.target.value)}
                        className="min-h-[38px] w-32 border bg-[var(--paper)] px-2 font-mono-ledger text-xs"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="quota-ai"
                        className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                      >
                        Monthly AI Cap
                      </label>
                      <input
                        id="quota-ai"
                        type="number"
                        min={1}
                        max={50000}
                        value={quotaAi}
                        onChange={(e) => setQuotaAi(e.target.value)}
                        className="min-h-[38px] w-32 border bg-[var(--paper)] px-2 font-mono-ledger text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      className="ledger-btn min-h-[38px] border bg-[var(--paper)] px-3 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)] cursor-pointer"
                    >
                      Save Quotas
                    </button>
                    {viewMode === "simple" && (
                      <button
                        type="button"
                        onClick={() => setShowQuotaEditor(false)}
                        className="min-h-[38px] px-2 font-mono-ledger text-xs underline text-[var(--ink-muted)] cursor-pointer"
                      >
                        Hide
                      </button>
                    )}
                  </form>
                ) : (
                  <div className="border-t px-4 py-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowQuotaEditor(true)}
                      className="font-mono-ledger text-xs underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      Adjust monthly limits ▾
                    </button>
                  </div>
                ))}
            </section>
          )}

          {/* Client Folders + Websites + Safe Personal Migration */}
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="border bg-[var(--paper)] p-5 space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-base font-semibold">
                  Client Folders &amp; Viewer Access
                </h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  Client viewers only see folders explicitly assigned to them.
                </p>
              </div>

              {canManageFolders && (
                <form onSubmit={handleCreateFolder} className="space-y-2 border-b pb-4">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      required
                      value={folderName}
                      onChange={(e) => setFolderName(e.target.value)}
                      placeholder="Client folder (e.g. Northwind Retail)"
                      className="min-h-[38px] border bg-[var(--paper)] px-3 text-xs"
                    />
                    <input
                      value={folderContact}
                      onChange={(e) => setFolderContact(e.target.value)}
                      placeholder="Client contact (optional)"
                      className="min-h-[38px] border bg-[var(--paper)] px-3 text-xs"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={folderTags}
                      onChange={(e) => setFolderTags(e.target.value)}
                      placeholder="Tags comma-separated (e.g. ecommerce, retainer)"
                      className="min-h-[38px] flex-1 border bg-[var(--paper)] px-3 text-xs"
                    />
                    <button
                      type="submit"
                      className="ledger-btn min-h-[38px] border bg-[var(--ink)] text-[var(--paper)] px-3 font-mono-ledger text-xs uppercase"
                    >
                      Add Folder
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y">
                {folders.length === 0 ? (
                  <p className="py-3 text-xs text-[var(--ink-muted)]">
                    No client folders yet.
                  </p>
                ) : (
                  folders.map((folder) => {
                    const siteCount = websites.filter(
                      (w) => w.folder_id === folder.id
                    ).length;
                    return (
                      <div key={folder.id} className="py-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium">{folder.name}</p>
                            <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                              {siteCount} site(s) ·{" "}
                              {(folder.tags ?? []).join(", ") || "untagged"}
                            </p>
                          </div>
                        </div>

                        {canAssignFolders && viewerMembers.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {viewerMembers.map((vm) => {
                              const assigned = vm.assignedFolderIds.includes(folder.id);
                              return (
                                <button
                                  key={vm.userId}
                                  type="button"
                                  onClick={() =>
                                    handleToggleFolderAssignment(
                                      folder.id,
                                      vm.userId,
                                      !assigned
                                    )
                                  }
                                  className={`min-h-[32px] border px-2 font-mono-ledger text-[11px] ${
                                    assigned
                                      ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)]"
                                      : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
                                  }`}
                                >
                                  {assigned ? "✓ " : "+ "}
                                  {vm.email ?? vm.fullName ?? vm.userId.slice(0, 8)}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="border bg-[var(--paper)] p-5 space-y-5">
              <div className="border-b pb-3">
                <h2 className="text-base font-semibold">
                  Websites &amp; Safe Personal Project Migration
                </h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  Add client sites or transfer personal projects with full audit history
                  safely.
                </p>
              </div>

              {canManageFolders && (
                <form onSubmit={handleAddWebsite} className="space-y-2 border-b pb-4">
                  <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                    Add Website to Client Folder
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      required
                      value={siteName}
                      onChange={(e) => setSiteName(e.target.value)}
                      placeholder="Site display name"
                      className="min-h-[38px] border bg-[var(--paper)] px-3 text-xs"
                    />
                    <input
                      required
                      type="url"
                      value={siteOrigin}
                      onChange={(e) => setSiteOrigin(e.target.value)}
                      placeholder="https://client-example.com"
                      className="min-h-[38px] border bg-[var(--paper)] px-3 font-mono-ledger text-xs"
                    />
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={siteFolderId}
                      onChange={(e) => setSiteFolderId(e.target.value)}
                      className="min-h-[38px] flex-1 border bg-[var(--paper)] px-2 text-xs"
                    >
                      <option value="">Default Organization Folder</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="ledger-btn min-h-[38px] border bg-[var(--paper)] px-3 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
                    >
                      Add Website
                    </button>
                  </div>
                </form>
              )}

              {canManageFolders && (
                <form onSubmit={handleMigrateProject} className="space-y-2">
                  <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                    Migrate Personal Project Into {orgName}
                  </p>
                  {personalProjects.length === 0 ? (
                    <p className="text-xs text-[var(--ink-muted)]">
                      No unmigrated personal projects under your account.
                    </p>
                  ) : (
                    <>
                      <select
                        value={migrateProjectId}
                        onChange={(e) => setMigrateProjectId(e.target.value)}
                        className="min-h-[38px] w-full border bg-[var(--paper)] px-2 text-xs"
                      >
                        {personalProjects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.origin})
                          </option>
                        ))}
                      </select>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <select
                          value={migrateFolderId}
                          onChange={(e) => setMigrateFolderId(e.target.value)}
                          className="min-h-[38px] border bg-[var(--paper)] px-2 text-xs"
                        >
                          <option value="">Auto-assign Client Folder</option>
                          {folders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                        <input
                          value={migrateTags}
                          onChange={(e) => setMigrateTags(e.target.value)}
                          placeholder="Migration tags (optional)"
                          className="min-h-[38px] border bg-[var(--paper)] px-3 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        className="ledger-btn min-h-[38px] border bg-[var(--ink)] text-[var(--paper)] px-3 font-mono-ledger text-xs uppercase"
                      >
                        Migrate Personal Project
                      </button>
                    </>
                  )}
                </form>
              )}
            </div>
          </section>

          {/* Members & Invitations */}
          <section className="border bg-[var(--paper)] p-5 space-y-4">
            <div className="border-b pb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">
                  Team Members &amp; Invitations
                </h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  Roles: Owner, Admin, Analyst, and folder-scoped Client Viewer.
                </p>
              </div>
            </div>

            {canManageMembers && (
              <form
                onSubmit={handleInviteMember}
                className="flex flex-wrap items-end gap-3 border-b pb-4"
              >
                <div className="flex-1 min-w-[200px]">
                  <label
                    htmlFor="invite-email"
                    className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                  >
                    Invite Email
                  </label>
                  <input
                    id="invite-email"
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@agency.com"
                    className="min-h-[38px] w-full border bg-[var(--paper)] px-3 text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="invite-role"
                    className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                  >
                    Role
                  </label>
                  <select
                    id="invite-role"
                    value={inviteRole}
                    onChange={(e) =>
                      setInviteRole(
                        e.target.value as "admin" | "analyst" | "client_viewer"
                      )
                    }
                    className="min-h-[38px] border bg-[var(--paper)] px-3 font-mono-ledger text-xs"
                  >
                    <option value="analyst">Analyst</option>
                    <option value="admin">Admin</option>
                    <option value="client_viewer">Client Viewer</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="ledger-btn min-h-[38px] border bg-[var(--ink)] text-[var(--paper)] px-4 font-mono-ledger text-xs uppercase"
                >
                  Create Invite Link
                </button>
              </form>
            )}

            {lastIssuedInviteUrl && (
              <div className="border bg-[var(--paper-elevated)] p-3 font-mono-ledger text-xs break-all">
                Single-use invite link: {lastIssuedInviteUrl}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                    <th className="py-2 pr-3">Member</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Assigned Folders</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id} className="border-b last:border-b-0">
                      <td className="py-2.5 pr-3">
                        <p className="font-medium">
                          {m.fullName ?? m.email ?? m.userId}
                        </p>
                        {m.email && (
                          <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                            {m.email}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-ledger">
                        {canManageMembers && m.role !== "owner" ? (
                          <select
                            aria-label={`Role for ${m.email ?? m.userId}`}
                            value={m.role}
                            onChange={(e) =>
                              handleChangeMemberRole(
                                m.userId,
                                e.target.value as "admin" | "analyst" | "client_viewer"
                              )
                            }
                            className="border bg-[var(--paper)] px-2 py-1 text-xs"
                          >
                            <option value="admin">admin</option>
                            <option value="analyst">analyst</option>
                            <option value="client_viewer">client_viewer</option>
                          </select>
                        ) : (
                          <span>{m.role}</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                        {m.role === "client_viewer"
                          ? m.assignedFolderIds.length > 0
                            ? `${m.assignedFolderIds.length} folder(s)`
                            : "None (0 access)"
                          : "All org folders"}
                      </td>
                      <td className="py-2.5 text-right">
                        {canManageMembers && m.role !== "owner" && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(m.userId)}
                            className="border px-2 py-1 font-mono-ledger text-[11px] text-[var(--signal)] hover:bg-[var(--paper-elevated)]"
                          >
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {invitations.length > 0 && (
              <div className="pt-2 border-t space-y-1">
                <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                  Recent Invitations ({invitations.length})
                </p>
                <div className="space-y-1 font-mono-ledger text-[11px]">
                  {invitations.slice(0, 6).map((inv) => (
                    <div key={inv.id} className="flex flex-wrap justify-between gap-2">
                      <span>
                        {inv.email} · {inv.role}
                      </span>
                      <span className="text-[var(--ink-muted)]">
                        {inv.accepted_at
                          ? `Accepted ${formatIsoDate(inv.accepted_at)}`
                          : inv.revoked_at
                            ? "Revoked"
                            : `Expires ${formatIsoDate(inv.expires_at)}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Tasks + Activity Log */}
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="border bg-[var(--paper)] p-5 space-y-4">
              <div className="border-b pb-3">
                <h2 className="text-base font-semibold">
                  Client Tasks &amp; Due Dates
                </h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  Track remediation assignments per client folder or website.
                </p>
              </div>

              {canManageTasks && (
                <form onSubmit={handleCreateTask} className="space-y-2 border-b pb-4">
                  <input
                    required
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="Task title (e.g. Fix canonical tags on /blog)"
                    className="min-h-[38px] w-full border bg-[var(--paper)] px-3 text-xs"
                  />
                  <div className="grid gap-2 sm:grid-cols-3">
                    <select
                      value={taskFolderId}
                      onChange={(e) => setTaskFolderId(e.target.value)}
                      className="min-h-[38px] border bg-[var(--paper)] px-2 text-xs"
                    >
                      <option value="">Folder (optional)</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={taskAssigneeId}
                      onChange={(e) => setTaskAssigneeId(e.target.value)}
                      className="min-h-[38px] border bg-[var(--paper)] px-2 text-xs"
                    >
                      <option value="">Unassigned</option>
                      {members.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.email ?? m.fullName ?? m.userId.slice(0, 8)}
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={taskDueDate}
                      onChange={(e) => setTaskDueDate(e.target.value)}
                      aria-label="Task due date"
                      className="min-h-[38px] border bg-[var(--paper)] px-2 font-mono-ledger text-xs"
                    />
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={taskProjectId}
                      onChange={(e) => setTaskProjectId(e.target.value)}
                      className="min-h-[38px] flex-1 border bg-[var(--paper)] px-2 text-xs"
                    >
                      <option value="">Website (optional)</option>
                      {websites.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="ledger-btn min-h-[38px] border bg-[var(--ink)] text-[var(--paper)] px-3 font-mono-ledger text-xs uppercase"
                    >
                      Assign Task
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y">
                {tasks.length === 0 ? (
                  <p className="py-3 text-xs text-[var(--ink-muted)]">
                    No client tasks logged.
                  </p>
                ) : (
                  tasks.map((task) => (
                    <div
                      key={task.id}
                      className="py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p
                          className={`font-medium ${
                            task.status === "done"
                              ? "line-through text-[var(--ink-muted)]"
                              : ""
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                          {task.due_at
                            ? `Due ${task.due_at.slice(0, 10)}`
                            : "No due date"}{" "}
                          · {task.status}
                        </p>
                      </div>
                      {canManageTasks && (
                        <select
                          aria-label={`Status for ${task.title}`}
                          value={task.status}
                          onChange={(e) =>
                            handleUpdateTaskStatus(
                              task.id,
                              e.target.value as "open" | "in_progress" | "done"
                            )
                          }
                          className="border bg-[var(--paper)] px-2 py-1 font-mono-ledger text-[11px]"
                        >
                          <option value="open">open</option>
                          <option value="in_progress">in_progress</option>
                          <option value="done">done</option>
                        </select>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Activity Log & Org Governance (Collapsed by default in Simple View) */}
            <div className="space-y-4">
              {viewMode === "simple" && (
                <div className="border bg-[var(--paper-elevated)] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold">
                      Activity Log &amp; Organization Governance
                    </h2>
                    <p className="text-xs text-[var(--ink-muted)]">
                      View audit trail ({activityLogs.length} entries), role
                      permissions, archive export, ownership transfer, or delete
                      organization.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-expanded={showGovernanceSection}
                    onClick={() => setShowGovernanceSection((prev) => !prev)}
                    className="min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-3 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)] cursor-pointer"
                  >
                    {showGovernanceSection
                      ? "Hide activity & settings ▴"
                      : "Activity log & org settings ▾"}
                  </button>
                </div>
              )}

              {(viewMode === "developer" || showGovernanceSection) && (
                <>
                  <div className="border bg-[var(--paper)] p-5 space-y-4">
                    <div className="border-b pb-3">
                      <h2 className="text-base font-semibold">
                        Organization Activity Log
                      </h2>
                      <p className="text-xs text-[var(--ink-muted)]">
                        Audit trail of memberships, migrations, folder grants, and
                        tasks.
                      </p>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y font-mono-ledger text-[11px]">
                      {activityLogs.length === 0 ? (
                        <p className="py-3 text-[var(--ink-muted)]">
                          No activity recorded yet.
                        </p>
                      ) : (
                        activityLogs.map((log) => (
                          <div key={log.id} className="py-2 flex justify-between gap-3">
                            <span>
                              <strong>{log.action}</strong> — {log.target_label}
                            </span>
                            <span className="text-[var(--ink-muted)] shrink-0">
                              {formatIsoDate(log.created_at)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="border bg-[var(--paper)] p-5 space-y-6">
                    <div className="border-b pb-3">
                      <h2 className="text-base font-semibold">
                        Role Permission Matrix &amp; Organization Lifecycle
                      </h2>
                      <p className="text-xs text-[var(--ink-muted)]">
                        Enforced at database Row Level Security, Storage bucket policy,
                        API route, and Ask Your Audit tool layers.
                      </p>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left font-mono-ledger text-[11px]">
                        <thead>
                          <tr className="border-b text-[var(--ink-muted)] uppercase">
                            <th className="py-2 pr-3">Role</th>
                            <th className="py-2 pr-3">Folders Visible</th>
                            <th className="py-2 pr-3">Run Audits / Edit Findings</th>
                            <th className="py-2 pr-3">Tasks &amp; Comments</th>
                            <th className="py-2 pr-3">Members &amp; Quotas</th>
                            <th className="py-2">Transfer / Delete Org</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ORG_ROLES.map((r) => {
                            const p = ROLE_PERMISSIONS[r];
                            return (
                              <tr key={r} className="border-b last:border-b-0">
                                <td className="py-2 pr-3 font-semibold">{r}</td>
                                <td className="py-2 pr-3">
                                  {p.readAssignedFoldersOnly
                                    ? "Assigned only"
                                    : "All org folders"}
                                </td>
                                <td className="py-2 pr-3">
                                  {p.runAudits ? "Yes" : "No (Read-only)"}
                                </td>
                                <td className="py-2 pr-3">
                                  {p.manageTasks ? "Yes" : "No"}
                                </td>
                                <td className="py-2 pr-3">
                                  {p.manageMembers ? "Yes" : "No"}
                                </td>
                                <td className="py-2">
                                  {p.deleteOrg ? "Owner only" : "No"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {(canExportOrg || canTransferOwnership || canDeleteOrg) && (
                      <div className="grid gap-4 lg:grid-cols-3 border-t pt-4">
                        {canExportOrg && (
                          <div className="space-y-2">
                            <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                              Export Organization Archive
                            </p>
                            <a
                              href={`/api/orgs/${activeOrgId}/export`}
                              download
                              className="ledger-btn inline-flex min-h-[38px] items-center border bg-[var(--paper)] px-3 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
                            >
                              Download JSON Archive
                            </a>
                          </div>
                        )}

                        {canTransferOwnership && (
                          <form
                            onSubmit={handleTransferOwnership}
                            className="space-y-2"
                          >
                            <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                              Transfer Ownership
                            </p>
                            <div className="flex gap-2">
                              <select
                                value={transferTargetId}
                                onChange={(e) => setTransferTargetId(e.target.value)}
                                className="min-h-[38px] flex-1 border bg-[var(--paper)] px-2 text-xs"
                              >
                                <option value="">Select member…</option>
                                {nonOwnerMembers.map((m) => (
                                  <option key={m.userId} value={m.userId}>
                                    {m.email ?? m.fullName ?? m.userId}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="submit"
                                disabled={!transferTargetId}
                                className="ledger-btn min-h-[38px] border bg-[var(--paper)] px-3 font-mono-ledger text-xs uppercase disabled:opacity-40"
                              >
                                Transfer
                              </button>
                            </div>
                          </form>
                        )}

                        {canDeleteOrg && (
                          <form
                            onSubmit={handleDeleteOrganization}
                            className="space-y-2"
                          >
                            <p className="font-mono-ledger text-[11px] uppercase text-[var(--signal)]">
                              Delete Organization
                            </p>
                            <div className="flex gap-2">
                              <input
                                value={deleteConfirmName}
                                onChange={(e) => setDeleteConfirmName(e.target.value)}
                                placeholder={`Type "${orgName}" to confirm`}
                                className="min-h-[38px] flex-1 border bg-[var(--paper)] px-2 text-xs"
                              />
                              <button
                                type="submit"
                                disabled={deleteConfirmName.trim() !== orgName}
                                className="ledger-btn min-h-[38px] border border-[var(--signal)] text-[var(--signal)] px-3 font-mono-ledger text-xs uppercase disabled:opacity-40"
                              >
                                Delete
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
