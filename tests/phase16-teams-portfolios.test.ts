import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  AskToolAccessError,
  executeGetComparisons,
  executeGetFindings,
  executeGetPages,
  executeGetScores,
} from "@/features/ai/ask-tools";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import {
  buildOrgArtifactStoragePath,
  DEFAULT_FREE_ORG_QUOTAS,
  hasOrgPermission,
  ROLE_PERMISSIONS,
  signActiveOrgCookie,
  verifyActiveOrgCookie,
} from "@/features/orgs/schemas";
import {
  acceptOrgInvitationByToken,
  createOrganization,
  createOrgInvitation,
  deleteOrganization,
  exportOrganizationArchive,
  getOrgQuotaUsage,
  getPortfolioRegister,
  migratePersonalProjectToOrg,
  removeOrgMember,
  transferOrgOwnership,
} from "@/features/orgs/store";
import { validateTenantStoragePath } from "@/features/storage/signed-urls";

function readLocalEnvIfPresent(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      out[trimmed.slice(0, eq).trim()] = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
  return out;
}

const localEnv = readLocalEnvIfPresent();
for (const [k, v] of Object.entries(localEnv)) {
  if (!process.env[k]) process.env[k] = v;
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY;

async function provisionTestUser(
  admin: SupabaseClient,
  email: string,
  fullName: string
): Promise<{ userId: string; rlsClient: SupabaseClient }> {
  const password = `P16_${crypto.randomBytes(12).toString("hex")}!`;
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !created.user) {
    throw new Error(`Failed creating test user ${email}: ${error?.message}`);
  }

  const rlsClient = createClient(supabaseUrl!, publishableKey!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: signInErr } = await rlsClient.auth.signInWithPassword({
    email,
    password,
  });
  if (signInErr) {
    throw new Error(`Failed signing in test user ${email}: ${signInErr.message}`);
  }
  return { userId: created.user.id, rlsClient };
}

describe("Phase 16 Teams & Client Portfolios — Security Primitives", () => {
  it("enforces exact role permission matrix for owner, admin, analyst, and client_viewer", () => {
    expect(hasOrgPermission("owner", "deleteOrg")).toBe(true);
    expect(hasOrgPermission("owner", "transferOwnership")).toBe(true);

    expect(hasOrgPermission("admin", "manageMembers")).toBe(true);
    expect(hasOrgPermission("admin", "assignFolders")).toBe(true);
    expect(hasOrgPermission("admin", "manageQuotas")).toBe(true);
    expect(hasOrgPermission("admin", "exportOrg")).toBe(true);
    expect(hasOrgPermission("admin", "deleteOrg")).toBe(false);
    expect(hasOrgPermission("admin", "transferOwnership")).toBe(false);

    expect(hasOrgPermission("analyst", "runAudits")).toBe(true);
    expect(hasOrgPermission("analyst", "editFindings")).toBe(true);
    expect(hasOrgPermission("analyst", "manageTasks")).toBe(true);
    expect(hasOrgPermission("analyst", "manageFolders")).toBe(true);
    expect(hasOrgPermission("analyst", "manageMembers")).toBe(false);
    expect(hasOrgPermission("analyst", "manageQuotas")).toBe(false);
    expect(hasOrgPermission("analyst", "exportOrg")).toBe(false);

    expect(ROLE_PERMISSIONS.client_viewer.readOrg).toBe(true);
    expect(ROLE_PERMISSIONS.client_viewer.readAssignedFoldersOnly).toBe(true);
    expect(hasOrgPermission("client_viewer", "runAudits")).toBe(false);
    expect(hasOrgPermission("client_viewer", "editFindings")).toBe(false);
    expect(hasOrgPermission("client_viewer", "manageTasks")).toBe(false);
    expect(hasOrgPermission("client_viewer", "commentFindings")).toBe(false);
    expect(hasOrgPermission("client_viewer", "manageMembers")).toBe(false);
    expect(hasOrgPermission("client_viewer", "exportOrg")).toBe(false);
  });

  it("signs and verifies active org HttpOnly cookie tokens cleanly", () => {
    const secret = "phase16-org-cookie-secret-key-min-32";
    const orgId = "11111111-1111-4111-8111-111111111111";

    const signedOrg = signActiveOrgCookie(orgId, secret);
    expect(verifyActiveOrgCookie(signedOrg, secret)).toBe(orgId);

    const signedPersonal = signActiveOrgCookie("personal", secret);
    expect(verifyActiveOrgCookie(signedPersonal, secret)).toBe("personal");

    // Reject tampered signatures & invalid secrets
    expect(verifyActiveOrgCookie(`${signedOrg}x`, secret)).toBeNull();
    expect(
      verifyActiveOrgCookie(signedOrg, "wrong-secret-key-min-32-chars")
    ).toBeNull();
    expect(verifyActiveOrgCookie("not-a-uuid.deadbeef", secret)).toBeNull();
  });

  it("validates personal & org multi-tenant storage prefixes and blocks traversal", () => {
    const uid = "22222222-2222-4222-8222-222222222222";
    const orgId = "33333333-3333-4333-8333-333333333333";
    const folderId = "44444444-4444-4444-8444-444444444444";
    const auditId = "55555555-5555-4555-8555-555555555555";

    const orgPath = buildOrgArtifactStoragePath({
      orgId,
      folderId,
      userId: uid,
      auditId,
      filename: "client-report.pdf",
    });
    expect(orgPath).toBe(`org/${orgId}/${folderId}/${auditId}/client-report.pdf`);

    const validOrg = validateTenantStoragePath(uid, orgPath);
    expect(validOrg.ok).toBe(true);
    if (validOrg.ok && validOrg.parsed.kind === "org") {
      expect(validOrg.parsed.orgId).toBe(orgId);
      expect(validOrg.parsed.folderId).toBe(folderId);
    }

    const rootOrg = validateTenantStoragePath(
      uid,
      `org/${orgId}/root/${auditId}/home.webp`
    );
    expect(rootOrg.ok).toBe(true);
    if (rootOrg.ok && rootOrg.parsed.kind === "org") {
      expect(rootOrg.parsed.folderId).toBeNull();
    }

    expect(validateTenantStoragePath(uid, `${uid}/a1/home.webp`).ok).toBe(true);
    expect(validateTenantStoragePath(uid, "other-uid/a1/home.webp").ok).toBe(false);
    expect(validateTenantStoragePath(uid, `org/${orgId}/../secret.pdf`).ok).toBe(false);
    expect(validateTenantStoragePath(uid, `org/not-uuid/${folderId}/a1/r.pdf`).ok).toBe(
      false
    );
  });

  it("configures $0 free-plan organization default quotas without any paid tier assumptions", () => {
    expect(DEFAULT_FREE_ORG_QUOTAS.planTier).toBe("free");
    expect(DEFAULT_FREE_ORG_QUOTAS.maxMembers).toBe(5);
    expect(DEFAULT_FREE_ORG_QUOTAS.maxWebsites).toBe(10);
    expect(DEFAULT_FREE_ORG_QUOTAS.monthlyAuditLimit).toBe(40);
    expect(DEFAULT_FREE_ORG_QUOTAS.monthlyAiEnquiryLimit).toBe(100);
  });
});

describe("Phase 16 Live Supabase Role & Tenant Isolation Matrix", () => {
  const canRunLive = Boolean(supabaseUrl && publishableKey && secretKey);
  const testFn = canRunLive ? it : it.skip;

  testFn(
    "enforces role, folder, API, storage, migration, AI tool, quota, and lifecycle isolation end-to-end",
    async () => {
      const admin = createClient(supabaseUrl!, secretKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const stamp = crypto.randomBytes(4).toString("hex");
      const createdUsers: string[] = [];

      try {
        const ownerA = await provisionTestUser(
          admin,
          `p16-ownera-${stamp}@example.com`,
          "Owner A"
        );
        const adminA = await provisionTestUser(
          admin,
          `p16-admina-${stamp}@example.com`,
          "Admin A"
        );
        const analystA = await provisionTestUser(
          admin,
          `p16-analysta-${stamp}@example.com`,
          "Analyst A"
        );
        const assignedViewerA = await provisionTestUser(
          admin,
          `p16-view1-${stamp}@example.com`,
          "Viewer One"
        );
        const unassignedViewerA = await provisionTestUser(
          admin,
          `p16-view2-${stamp}@example.com`,
          "Viewer Two"
        );
        const ownerB = await provisionTestUser(
          admin,
          `p16-ownerb-${stamp}@example.com`,
          "Owner B"
        );
        createdUsers.push(
          ownerA.userId,
          adminA.userId,
          analystA.userId,
          assignedViewerA.userId,
          unassignedViewerA.userId,
          ownerB.userId
        );

        // 1. Create Org A (ownerA) and Org B (ownerB)
        const orgA = await createOrganization(admin, {
          ownerUserId: ownerA.userId,
          name: `Agency Alpha ${stamp}`,
        });
        const orgB = await createOrganization(admin, {
          ownerUserId: ownerB.userId,
          name: `Agency Beta ${stamp}`,
        });

        // 2. Issue & accept invitations for adminA, analystA, assignedViewerA, unassignedViewerA
        const invAdmin = await createOrgInvitation(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
          email: `p16-admina-${stamp}@example.com`,
          role: "admin",
        });
        const invAnalyst = await createOrgInvitation(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
          email: `p16-analysta-${stamp}@example.com`,
          role: "analyst",
        });
        const invViewer1 = await createOrgInvitation(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
          email: `p16-view1-${stamp}@example.com`,
          role: "client_viewer",
        });
        const invViewer2 = await createOrgInvitation(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
          email: `p16-view2-${stamp}@example.com`,
          role: "client_viewer",
        });

        await acceptOrgInvitationByToken(admin, {
          token: invAdmin.inviteToken,
          actorUserId: adminA.userId,
          actorEmail: `p16-admina-${stamp}@example.com`,
        });
        await acceptOrgInvitationByToken(admin, {
          token: invAnalyst.inviteToken,
          actorUserId: analystA.userId,
          actorEmail: `p16-analysta-${stamp}@example.com`,
        });
        await acceptOrgInvitationByToken(admin, {
          token: invViewer1.inviteToken,
          actorUserId: assignedViewerA.userId,
          actorEmail: `p16-view1-${stamp}@example.com`,
        });
        await acceptOrgInvitationByToken(admin, {
          token: invViewer2.inviteToken,
          actorUserId: unassignedViewerA.userId,
          actorEmail: `p16-view2-${stamp}@example.com`,
        });

        // Free plan default maxMembers = 5 -> 6th invite must throw QUOTA_EXCEEDED!
        await expect(
          createOrgInvitation(admin, {
            orgId: orgA.id,
            actorUserId: ownerA.userId,
            email: `p16-sixth-${stamp}@example.com`,
            role: "analyst",
          })
        ).rejects.toThrowError(/QUOTA_EXCEEDED/);

        // Analyst cannot invite members
        await expect(
          createOrgInvitation(admin, {
            orgId: orgA.id,
            actorUserId: analystA.userId,
            email: `p16-illegal-${stamp}@example.com`,
            role: "analyst",
          })
        ).rejects.toThrowError(/FORBIDDEN/);

        // 3. Create Folder 1 & Folder 2 in Org A; assign ONLY Folder 1 to assignedViewerA and Folder 2 to unassignedViewerA
        const { data: folder1 } = await admin
          .from("client_folders")
          .insert({
            org_id: orgA.id,
            name: "Client Folder One",
            slug: `client-one-${stamp}`,
            tags: ["ecommerce", "retainer"],
            created_by: ownerA.userId,
          })
          .select("*")
          .single();

        const { data: folder2 } = await admin
          .from("client_folders")
          .insert({
            org_id: orgA.id,
            name: "Client Folder Two",
            slug: `client-two-${stamp}`,
            tags: ["saas"],
            created_by: ownerA.userId,
          })
          .select("*")
          .single();

        await admin.from("client_folder_members").insert([
          {
            org_id: orgA.id,
            folder_id: folder1!.id,
            user_id: assignedViewerA.userId,
            assigned_by: ownerA.userId,
          },
          {
            org_id: orgA.id,
            folder_id: folder2!.id,
            user_id: unassignedViewerA.userId,
            assigned_by: ownerA.userId,
          },
        ]);

        // 4. Create personal project for ownerA (plus unmigrated second personal project to verify isolation)
        const { data: toMigrateProj } = await admin
          .from("projects")
          .insert({
            user_id: ownerA.userId,
            name: "Client One Legacy Site",
            origin: `https://client1-${stamp}.example.com`,
            normalized_host: `client1-${stamp}.example.com`,
          })
          .select("*")
          .single();

        const { data: stayPersonalProj } = await admin
          .from("projects")
          .insert({
            user_id: ownerA.userId,
            name: "Owner Personal Secret",
            origin: `https://personal-${stamp}.example.com`,
            normalized_host: `personal-${stamp}.example.com`,
          })
          .select("*")
          .single();

        const { data: legacyAudit, error: legacyAuditErr } = await admin
          .from("audits")
          .insert({
            user_id: ownerA.userId,
            project_id: toMigrateProj!.id,
            target_url: `https://client1-${stamp}.example.com/`,
            status: "done",
            progress: 100,
            scoring_version: "v1.4",
            overall_score: 74,
          })
          .select("*")
          .single();
        expect(legacyAuditErr).toBeNull();

        // 5. Migrate toMigrateProj into Org A / Folder 1 safely!
        // Analyst/non-owner cannot migrate another user's personal project
        await expect(
          migratePersonalProjectToOrg(admin, {
            orgId: orgA.id,
            actorUserId: analystA.userId,
            projectId: toMigrateProj!.id,
            folderId: folder1!.id,
          })
        ).rejects.toThrowError(/FORBIDDEN/);

        const migrated = await migratePersonalProjectToOrg(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
          projectId: toMigrateProj!.id,
          folderId: folder1!.id,
          tags: ["migrated"],
        });
        expect(migrated.migratedAuditIds).toContain(legacyAudit!.id);

        // 6. Seed Audit 1A (previous) & Audit 1B (latest) in Folder 1, Audit 2 in Folder 2, and Audit P in Personal
        const { data: audit1B, error: audit1BErr } = await admin
          .from("audits")
          .insert({
            user_id: ownerA.userId,
            project_id: toMigrateProj!.id,
            org_id: orgA.id,
            target_url: `https://client1-${stamp}.example.com/`,
            status: "done",
            progress: 100,
            scoring_version: "v1.4",
            overall_score: 86,
          })
          .select("*")
          .single();
        expect(audit1BErr).toBeNull();

        const { data: site2Proj, error: site2Err } = await admin
          .from("projects")
          .insert({
            user_id: ownerA.userId,
            org_id: orgA.id,
            folder_id: folder2!.id,
            name: "Client Two Flagship",
            origin: `https://client2-${stamp}.example.com`,
            normalized_host: `client2-${stamp}.example.com`,
            tags: ["confidential"],
          })
          .select("*")
          .single();
        expect(site2Err).toBeNull();

        const { data: audit2, error: audit2Err } = await admin
          .from("audits")
          .insert({
            user_id: ownerA.userId,
            project_id: site2Proj!.id,
            org_id: orgA.id,
            target_url: `https://client2-${stamp}.example.com/`,
            status: "done",
            progress: 100,
            scoring_version: "v1.4",
            overall_score: 52,
          })
          .select("*")
          .single();
        expect(audit2Err).toBeNull();

        const { data: personalAudit, error: pAuditErr } = await admin
          .from("audits")
          .insert({
            user_id: ownerA.userId,
            project_id: stayPersonalProj!.id,
            target_url: `https://personal-${stamp}.example.com/`,
            status: "done",
            progress: 100,
            scoring_version: "v1.4",
            overall_score: 91,
          })
          .select("*")
          .single();
        expect(pAuditErr).toBeNull();

        // Seed child pages, findings (note BEFORE INSERT trigger auto-sets org_id!), scores, tasks, comments, enquiries, reports
        const [page1Res, page2Res] = await Promise.all([
          admin
            .from("pages")
            .insert({
              audit_id: audit1B!.id,
              user_id: ownerA.userId,
              url: `https://client1-${stamp}.example.com/`,
              final_url: `https://client1-${stamp}.example.com/`,
              path: "/",
              depth: 0,
              http_status: 200,
              crawl_status: "warnings",
              render_mode: "static",
              title: "Client 1 Home",
              word_count: 420,
            })
            .select("id, org_id")
            .single(),
          admin
            .from("pages")
            .insert({
              audit_id: audit2!.id,
              user_id: ownerA.userId,
              url: `https://client2-${stamp}.example.com/secret`,
              final_url: `https://client2-${stamp}.example.com/secret`,
              path: "/secret",
              depth: 0,
              http_status: 200,
              crawl_status: "critical",
              render_mode: "static",
              title: "Client 2 Confidential Pricing",
              word_count: 350,
            })
            .select("id, org_id")
            .single(),
        ]);
        expect(page1Res.error).toBeNull();
        expect(page2Res.error).toBeNull();
        expect(page1Res.data?.org_id).toBe(orgA.id);
        expect(page2Res.data?.org_id).toBe(orgA.id);

        const [f1Res, f2Res] = await Promise.all([
          admin
            .from("findings")
            .insert({
              audit_id: audit1B!.id,
              page_id: page1Res.data!.id,
              user_id: ownerA.userId,
              rule_id: "SEO-002",
              category: "seo",
              severity: "high",
              confidence: "high",
              effort: "quick",
              measurement_status: "measured",
              is_scored: true,
              page_url: `https://client1-${stamp}.example.com/`,
              selector: "head",
              snippet: "<head><title>Client 1</title></head>",
              evidence: "Client 1 page is missing a meta description.",
              why_it_matters: "Search snippets fall back to random page copy.",
              how_to_fix: "Add a unique 140-character meta description.",
              status: "open",
            })
            .select("id, org_id")
            .single(),
          admin
            .from("findings")
            .insert({
              audit_id: audit2!.id,
              page_id: page2Res.data!.id,
              user_id: ownerA.userId,
              rule_id: "A11Y-001",
              category: "accessibility",
              severity: "critical",
              confidence: "high",
              effort: "quick",
              measurement_status: "measured",
              is_scored: true,
              page_url: `https://client2-${stamp}.example.com/secret`,
              selector: "button.secret",
              snippet: '<button class="secret"></button>',
              evidence: "Client 2 Secret Critical Finding without label.",
              why_it_matters: "Screen readers announce an empty button.",
              how_to_fix: "Add aria-label to secret CTA.",
              status: "open",
            })
            .select("id, org_id")
            .single(),
        ]);
        expect(f1Res.error).toBeNull();
        expect(f2Res.error).toBeNull();
        expect(f1Res.data?.org_id).toBe(orgA.id);

        const seedChildRes = await Promise.all([
          admin.from("scores").insert([
            {
              audit_id: legacyAudit!.id,
              user_id: ownerA.userId,
              category: "seo",
              score: 70,
              weight: 25,
              status: "measured",
              critical_count: 0,
              high_count: 1,
              medium_count: 0,
              low_count: 0,
            },
            {
              audit_id: audit1B!.id,
              user_id: ownerA.userId,
              category: "seo",
              score: 86,
              weight: 25,
              status: "measured",
              critical_count: 0,
              high_count: 1,
              medium_count: 0,
              low_count: 0,
            },
            {
              audit_id: audit2!.id,
              user_id: ownerA.userId,
              category: "seo",
              score: 52,
              weight: 25,
              status: "measured",
              critical_count: 1,
              high_count: 0,
              medium_count: 0,
              low_count: 0,
            },
          ]),
          admin.from("project_tasks").insert([
            {
              org_id: orgA.id,
              folder_id: folder1!.id,
              project_id: toMigrateProj!.id,
              audit_id: audit1B!.id,
              title: "Folder 1 Remediation Task",
              created_by: ownerA.userId,
            },
            {
              org_id: orgA.id,
              folder_id: folder2!.id,
              project_id: site2Proj!.id,
              audit_id: audit2!.id,
              title: "Folder 2 Secret Task",
              created_by: ownerA.userId,
            },
          ]),
          admin.from("finding_comments").insert([
            {
              finding_id: f1Res.data!.id,
              audit_id: audit1B!.id,
              user_id: ownerA.userId,
              body: "Folder 1 note",
            },
            {
              finding_id: f2Res.data!.id,
              audit_id: audit2!.id,
              user_id: ownerA.userId,
              body: "Folder 2 private note",
            },
          ]),
          admin.from("audit_enquiries").insert([
            {
              audit_id: audit1B!.id,
              user_id: ownerA.userId,
              question: "Folder 1 enquiry?",
              answer_entries: [],
              citations: [],
              action_drafts: [],
              tool_calls: [],
            },
            {
              audit_id: audit2!.id,
              user_id: ownerA.userId,
              question: "Folder 2 secret enquiry?",
              answer_entries: [],
              citations: [],
              action_drafts: [],
              tool_calls: [],
            },
          ]),
        ]);
        for (const r of seedChildRes) {
          expect(r.error).toBeNull();
        }

        // 7. TEST PERMISSION MATRIX ACROSS TABLES & PORTFOLIO REGISTER
        // Analyst sees BOTH Folder 1 and Folder 2
        const analystRegister = await getPortfolioRegister(analystA.rlsClient, {
          orgId: orgA.id,
          userId: analystA.userId,
        });
        expect(analystRegister.rows.map((r) => r.folderId).sort()).toEqual(
          [folder1!.id, folder2!.id].sort()
        );

        // Assigned Viewer 1 sees ONLY Folder 1 (NEVER Folder 2!)
        const viewer1Register = await getPortfolioRegister(assignedViewerA.rlsClient, {
          orgId: orgA.id,
          userId: assignedViewerA.userId,
        });
        expect(viewer1Register.rows.map((r) => r.folderId)).toEqual([folder1!.id]);
        expect(viewer1Register.rows[0]?.aggregateScore).toBe(86);
        expect(viewer1Register.rows[0]?.scoreDelta).toBe(12);

        // Unassigned Viewer 2 sees ONLY Folder 2 (NEVER Folder 1!)
        const viewer2Register = await getPortfolioRegister(
          unassignedViewerA.rlsClient,
          {
            orgId: orgA.id,
            userId: unassignedViewerA.userId,
          }
        );
        expect(viewer2Register.rows.map((r) => r.folderId)).toEqual([folder2!.id]);

        // Owner B (outsider) sees ZERO rows across every Org A table under RLS!
        for (const tbl of [
          "organizations",
          "organization_members",
          "organization_invitations",
          "client_folders",
          "client_folder_members",
          "projects",
          "audits",
          "project_tasks",
          "organization_activity_logs",
          "audit_enquiries",
        ] as const) {
          const idCol = tbl === "organizations" ? "id" : "org_id";
          const { data: leak } = await ownerB.rlsClient
            .from(tbl)
            .select("id")
            .eq(idCol, orgA.id);
          expect(leak ?? [], `Leak in table ${tbl} for Owner B`).toHaveLength(0);
        }

        // Assigned Viewer 1 RLS checks on Folder 1 vs Folder 2 vs Personal
        const { data: v1Projects } = await assignedViewerA.rlsClient
          .from("projects")
          .select("id")
          .in("id", [toMigrateProj!.id, site2Proj!.id, stayPersonalProj!.id]);
        expect((v1Projects ?? []).map((p) => p.id)).toEqual([toMigrateProj!.id]);

        const { data: v1Audits } = await assignedViewerA.rlsClient
          .from("audits")
          .select("id")
          .in("id", [audit1B!.id, audit2!.id, personalAudit!.id]);
        expect((v1Audits ?? []).map((a) => a.id)).toEqual([audit1B!.id]);

        const { data: v1Findings } = await assignedViewerA.rlsClient
          .from("findings")
          .select("id")
          .in("id", [f1Res.data!.id, f2Res.data!.id]);
        expect((v1Findings ?? []).map((f) => f.id)).toEqual([f1Res.data!.id]);

        const { data: v1Tasks } = await assignedViewerA.rlsClient
          .from("project_tasks")
          .select("title")
          .eq("org_id", orgA.id);
        expect((v1Tasks ?? []).map((t) => t.title)).toEqual([
          "Folder 1 Remediation Task",
        ]);

        const { data: v1Comments } = await assignedViewerA.rlsClient
          .from("finding_comments")
          .select("body")
          .in("finding_id", [f1Res.data!.id, f2Res.data!.id]);
        expect((v1Comments ?? []).map((c) => c.body)).toEqual(["Folder 1 note"]);

        const { data: v1Enquiries } = await assignedViewerA.rlsClient
          .from("audit_enquiries")
          .select("question")
          .eq("org_id", orgA.id);
        expect((v1Enquiries ?? []).map((e) => e.question)).toEqual([
          "Folder 1 enquiry?",
        ]);

        // Assigned Viewer 1 CANNOT insert findings, comments, tasks, or client_folders under RLS!
        const { error: viewerTaskInsertErr } = await assignedViewerA.rlsClient
          .from("project_tasks")
          .insert({
            org_id: orgA.id,
            folder_id: folder1!.id,
            title: "Illegal viewer task",
            created_by: assignedViewerA.userId,
          });
        expect(viewerTaskInsertErr).toBeTruthy();

        const { error: viewerCommentInsertErr } = await assignedViewerA.rlsClient
          .from("finding_comments")
          .insert({
            finding_id: f1Res.data!.id,
            audit_id: audit1B!.id,
            user_id: assignedViewerA.userId,
            body: "Illegal viewer comment",
          });
        expect(viewerCommentInsertErr).toBeTruthy();

        // 8. TEST authorizeAuditAccess READ vs REQUIRE_WRITE MATRIX
        const store = createSupabaseAuditStore(admin);
        const viewerReadF1 = await authorizeAuditAccess(
          store,
          audit1B!.id,
          { userId: assignedViewerA.userId, guestTokenHash: null },
          { requireWrite: false }
        );
        expect(viewerReadF1.ok).toBe(true);

        const viewerWriteF1 = await authorizeAuditAccess(
          store,
          audit1B!.id,
          { userId: assignedViewerA.userId, guestTokenHash: null },
          { requireWrite: true }
        );
        expect(viewerWriteF1.ok).toBe(false);
        if (!viewerWriteF1.ok) {
          expect(viewerWriteF1.status).toBe(403);
        }

        const viewerReadF2 = await authorizeAuditAccess(
          store,
          audit2!.id,
          { userId: assignedViewerA.userId, guestTokenHash: null },
          { requireWrite: false }
        );
        expect(viewerReadF2.ok).toBe(false);

        const analystWriteF2 = await authorizeAuditAccess(
          store,
          audit2!.id,
          { userId: analystA.userId, guestTokenHash: null },
          { requireWrite: true }
        );
        expect(analystWriteF2.ok).toBe(true);

        // 9. TEST ALL 4 ASK YOUR AUDIT AI TOOLS UNDER REAL RLS CLIENTS!
        const okAiFindings = await executeGetFindings({
          auditId: audit1B!.id,
          userId: assignedViewerA.userId,
          guestTokenHash: null,
          rlsClient: assignedViewerA.rlsClient,
        });
        expect(okAiFindings.findings.length).toBeGreaterThan(0);

        const okAiPages = await executeGetPages({
          auditId: audit1B!.id,
          userId: assignedViewerA.userId,
          guestTokenHash: null,
          rlsClient: assignedViewerA.rlsClient,
        });
        expect(okAiPages.pages.length).toBeGreaterThan(0);

        const okAiScores = await executeGetScores({
          auditId: audit1B!.id,
          userId: assignedViewerA.userId,
          guestTokenHash: null,
          rlsClient: assignedViewerA.rlsClient,
        });
        expect(okAiScores.overallScore).toBe(86);

        const okAiCompare = await executeGetComparisons({
          auditId: audit1B!.id,
          compareAuditId: legacyAudit!.id,
          userId: assignedViewerA.userId,
          guestTokenHash: null,
          rlsClient: assignedViewerA.rlsClient,
        });
        expect(okAiCompare.hasComparison).toBe(true);
        expect(okAiCompare.overallDelta).toBe(12);

        // Assigned Viewer 1 calling ANY AI tool against Folder 2 Audit 2 MUST THROW AskToolAccessError!
        await expect(
          executeGetFindings({
            auditId: audit2!.id,
            userId: assignedViewerA.userId,
            guestTokenHash: null,
            rlsClient: assignedViewerA.rlsClient,
          })
        ).rejects.toThrowError(AskToolAccessError);
        await expect(
          executeGetPages({
            auditId: audit2!.id,
            userId: assignedViewerA.userId,
            guestTokenHash: null,
            rlsClient: assignedViewerA.rlsClient,
          })
        ).rejects.toThrowError(AskToolAccessError);
        await expect(
          executeGetScores({
            auditId: audit2!.id,
            userId: assignedViewerA.userId,
            guestTokenHash: null,
            rlsClient: assignedViewerA.rlsClient,
          })
        ).rejects.toThrowError(AskToolAccessError);
        await expect(
          executeGetComparisons({
            auditId: audit1B!.id,
            compareAuditId: audit2!.id,
            userId: assignedViewerA.userId,
            guestTokenHash: null,
            rlsClient: assignedViewerA.rlsClient,
          })
        ).rejects.toThrowError(AskToolAccessError);

        // Outsider Owner B MUST fail all AI tools against Org A
        await expect(
          executeGetFindings({
            auditId: audit1B!.id,
            userId: ownerB.userId,
            guestTokenHash: null,
            rlsClient: ownerB.rlsClient,
          })
        ).rejects.toThrowError(AskToolAccessError);

        // 10. TEST STORAGE OBJECT HELPER POLICY (upload & read isolation)
        // Folder 1 path accessible to assignedViewerA (read only), DENIED to unassignedViewerA
        const folder1StoragePath = `org/${orgA.id}/${folder1!.id}/${audit1B!.id}/report.pdf`;
        const folder2StoragePath = `org/${orgA.id}/${folder2!.id}/${audit2!.id}/report.pdf`;
        const { error: uploadSeedErr } = await admin.storage
          .from("audit-reports")
          .upload(folder1StoragePath, Buffer.from("folder1-pdf"), {
            contentType: "application/pdf",
            upsert: true,
          });
        expect(uploadSeedErr).toBeNull();
        await admin.storage
          .from("audit-reports")
          .upload(folder2StoragePath, Buffer.from("folder2-pdf"), {
            contentType: "application/pdf",
            upsert: true,
          });

        // Signed download attempt via RLS user client
        const okDownload = await assignedViewerA.rlsClient.storage
          .from("audit-reports")
          .download(folder1StoragePath);
        expect(okDownload.error).toBeNull();

        const forbiddenDownload = await assignedViewerA.rlsClient.storage
          .from("audit-reports")
          .download(folder2StoragePath);
        expect(forbiddenDownload.error).toBeTruthy();

        const forbiddenUpload = await assignedViewerA.rlsClient.storage
          .from("audit-reports")
          .upload(
            `org/${orgA.id}/${folder1!.id}/${audit1B!.id}/viewer-hack.pdf`,
            Buffer.from("x"),
            { contentType: "application/pdf" }
          );
        expect(forbiddenUpload.error).toBeTruthy();

        // 11. REMOVE MEMBER -> immediate revocation!
        await removeOrgMember(admin, {
          orgId: orgA.id,
          actorUserId: adminA.userId,
          targetUserId: analystA.userId,
        });
        const removedRegister = await getPortfolioRegister(analystA.rlsClient, {
          orgId: orgA.id,
          userId: analystA.userId,
        });
        expect(removedRegister.role).toBeNull();
        expect(removedRegister.rows).toHaveLength(0);

        // 12. USAGE + EXPORT + OWNERSHIP TRANSFER + CONFIRMED DELETE ORG
        const usage = await getOrgQuotaUsage(admin, orgA.id);
        expect(usage?.membersUsed).toBe(4);
        expect(usage?.websitesUsed).toBe(2);

        const archive = await exportOrganizationArchive(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
        });
        expect(archive.organization).toBeTruthy();
        expect(archive.clientFolders.length).toBe(2);
        expect(archive.websites.length).toBe(2);

        await transferOrgOwnership(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
          newOwnerUserId: adminA.userId,
        });

        // Former ownerA is now admin -> deleteOrganization must fail FORBIDDEN!
        await expect(
          deleteOrganization(admin, {
            orgId: orgA.id,
            actorUserId: ownerA.userId,
            confirmName: orgA.name,
          })
        ).rejects.toThrowError(/FORBIDDEN/);

        // Wrong confirmName must fail
        await expect(
          deleteOrganization(admin, {
            orgId: orgA.id,
            actorUserId: adminA.userId,
            confirmName: "wrong org name",
          })
        ).rejects.toThrowError(/CONFIRMATION_MISMATCH/);

        // New owner adminA deletes Org A & ownerB deletes Org B
        await deleteOrganization(admin, {
          orgId: orgA.id,
          actorUserId: adminA.userId,
          confirmName: orgA.name,
        });
        await deleteOrganization(admin, {
          orgId: orgB.id,
          actorUserId: ownerB.userId,
          confirmName: orgB.name,
        });

        await admin.storage
          .from("audit-reports")
          .remove([folder1StoragePath, folder2StoragePath])
          .catch(() => {});
      } finally {
        for (const uid of createdUsers) {
          await admin.auth.admin.deleteUser(uid).catch(() => {});
        }
      }
    },
    90_000
  );
});
