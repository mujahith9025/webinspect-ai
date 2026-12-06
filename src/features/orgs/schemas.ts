import crypto from "node:crypto";
import { z } from "zod";

export const ORG_ROLES = ["owner", "admin", "analyst", "client_viewer"] as const;

export type OrgRole = (typeof ORG_ROLES)[number];

export const ORG_PLAN_TIERS = ["free", "team", "agency"] as const;
export type OrgPlanTier = (typeof ORG_PLAN_TIERS)[number];

export const DEFAULT_FREE_ORG_QUOTAS = {
  planTier: "free" as OrgPlanTier,
  maxMembers: 5,
  maxWebsites: 10,
  monthlyAuditLimit: 40,
  monthlyAiEnquiryLimit: 100,
} as const;

export interface RolePermissionSet {
  readOrg: boolean;
  readAssignedFoldersOnly: boolean;
  runAudits: boolean;
  editFindings: boolean;
  manageTasks: boolean;
  commentFindings: boolean;
  manageFolders: boolean;
  manageMembers: boolean;
  assignFolders: boolean;
  manageQuotas: boolean;
  exportOrg: boolean;
  transferOwnership: boolean;
  deleteOrg: boolean;
}

export const ROLE_PERMISSIONS: Record<OrgRole, RolePermissionSet> = {
  owner: {
    readOrg: true,
    readAssignedFoldersOnly: false,
    runAudits: true,
    editFindings: true,
    manageTasks: true,
    commentFindings: true,
    manageFolders: true,
    manageMembers: true,
    assignFolders: true,
    manageQuotas: true,
    exportOrg: true,
    transferOwnership: true,
    deleteOrg: true,
  },
  admin: {
    readOrg: true,
    readAssignedFoldersOnly: false,
    runAudits: true,
    editFindings: true,
    manageTasks: true,
    commentFindings: true,
    manageFolders: true,
    manageMembers: true,
    assignFolders: true,
    manageQuotas: true,
    exportOrg: true,
    transferOwnership: false,
    deleteOrg: false,
  },
  analyst: {
    readOrg: true,
    readAssignedFoldersOnly: false,
    runAudits: true,
    editFindings: true,
    manageTasks: true,
    commentFindings: true,
    manageFolders: true,
    manageMembers: false,
    assignFolders: false,
    manageQuotas: false,
    exportOrg: false,
    transferOwnership: false,
    deleteOrg: false,
  },
  client_viewer: {
    readOrg: true,
    readAssignedFoldersOnly: true,
    runAudits: false,
    editFindings: false,
    manageTasks: false,
    commentFindings: false,
    manageFolders: false,
    manageMembers: false,
    assignFolders: false,
    manageQuotas: false,
    exportOrg: false,
    transferOwnership: false,
    deleteOrg: false,
  },
};

export function hasOrgPermission(
  role: OrgRole | null | undefined,
  permission: keyof RolePermissionSet
): boolean {
  if (!role) return false;
  return Boolean(ROLE_PERMISSIONS[role]?.[permission]);
}

export const ACTIVE_ORG_COOKIE_NAME = "wi_active_org" as const;

function resolveOrgCookieSecret(explicitSecret?: string): string | null {
  const candidate =
    explicitSecret?.trim() ||
    process.env.GUEST_TOKEN_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    "";
  if (candidate.length >= 16) return candidate;
  if (process.env.NODE_ENV !== "production") {
    return "dev-active-org-cookie-secret-key-local-only";
  }
  return null;
}

export function signActiveOrgCookie(
  orgIdOrPersonal: string,
  explicitSecret?: string
): string {
  const secret = resolveOrgCookieSecret(explicitSecret);
  if (!secret) {
    throw new Error("Server signing secret unavailable for active org cookie.");
  }
  const clean = orgIdOrPersonal.trim();
  const sig = crypto.createHmac("sha256", secret).update(`org:${clean}`).digest("hex");
  return `${clean}.${sig}`;
}

export function verifyActiveOrgCookie(
  rawCookie: string | undefined,
  explicitSecret?: string
): string | null {
  if (!rawCookie) return null;
  const dot = rawCookie.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = rawCookie.slice(0, dot);
  const sig = rawCookie.slice(dot + 1);
  if (payload !== "personal" && !z.string().uuid().safeParse(payload).success) {
    return null;
  }
  const secret = resolveOrgCookieSecret(explicitSecret);
  if (!secret) return null;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`org:${payload}`)
    .digest("hex");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return payload;
}

export function getActiveOrgCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 30,
  };
}

export function slugifyOrgOrFolder(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug.length >= 2 ? slug : `ws-${crypto.randomBytes(3).toString("hex")}`;
}

export function buildOrgArtifactStoragePath(params: {
  orgId: string | null;
  folderId?: string | null;
  userId: string;
  auditId: string;
  filename: string;
}): string {
  const safeFile = params.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (params.orgId) {
    return `org/${params.orgId}/${params.folderId || "root"}/${params.auditId}/${safeFile}`;
  }
  return `${params.userId}/${params.auditId}/${safeFile}`;
}

export const CreateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120),
});

export const InviteMemberSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["admin", "analyst", "client_viewer"]),
});

export const CreateClientFolderSchema = z.object({
  name: z.string().trim().min(1).max(120),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
  contactName: z.string().trim().max(120).optional().nullable(),
});

export const AssignFolderViewerSchema = z.object({
  folderId: z.string().uuid(),
  userId: z.string().uuid(),
  assign: z.boolean().default(true),
});

export const MigrateProjectSchema = z.object({
  projectId: z.string().uuid(),
  folderId: z.string().uuid().optional().nullable(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
});

export const CreateTaskSchema = z.object({
  orgId: z.string().uuid(),
  folderId: z.string().uuid().optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  auditId: z.string().uuid().optional().nullable(),
  findingId: z.string().uuid().optional().nullable(),
  ruleId: z.string().trim().max(80).optional().nullable(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional().nullable(),
  assigneeUserId: z.string().uuid().optional().nullable(),
  dueAt: z.string().datetime().optional().nullable(),
});

export const UpdateTaskSchema = z.object({
  status: z.enum(["open", "in_progress", "done"]).optional(),
  assigneeUserId: z.string().uuid().nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
});

export const UpdateOrgSettingsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  monthlyAuditLimit: z.number().int().min(1).max(10000).optional(),
  monthlyAiEnquiryLimit: z.number().int().min(1).max(50000).optional(),
  maxMembers: z.number().int().min(1).max(500).optional(),
  maxWebsites: z.number().int().min(1).max(5000).optional(),
});
