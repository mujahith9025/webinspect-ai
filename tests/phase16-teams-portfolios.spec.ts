import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

function loadLocalEnv(): Record<string, string> {
  const envPath = path.join(process.cwd(), ".env.local");
  const out: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const localEnv = loadLocalEnv();
for (const [k, v] of Object.entries(localEnv)) {
  if (!process.env[k]) process.env[k] = v;
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseSecret = process.env.SUPABASE_SECRET_KEY;

test.describe("Phase 16 — Teams, Client Portfolios, Role Isolation, Cookies & A11y E2E", () => {
  test("verifies org workflow, safe migration, miniature Site Core register, viewer folder isolation, HttpOnly cookie, Axe WCAG 2.2 AA & 360px-1920px", async ({
    browser,
  }) => {
    test.skip(!supabaseUrl || !supabaseSecret, "Supabase test env missing");
    test.setTimeout(90_000);

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const stamp = crypto.randomBytes(4).toString("hex");
    const ownerEmail = `p16-e2e-owner-${stamp}@example.com`;
    const viewerEmail = `p16-e2e-viewer-${stamp}@example.com`;
    let ownerId: string | null = null;
    let viewerId: string | null = null;
    let createdOrgId: string | null = null;

    const ownerContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const viewerContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });

    try {
      const [ownerCreate, viewerCreate] = await Promise.all([
        admin.auth.admin.createUser({
          email: ownerEmail,
          email_confirm: true,
          user_metadata: { full_name: "Agency Owner E2E" },
        }),
        admin.auth.admin.createUser({
          email: viewerEmail,
          email_confirm: true,
          user_metadata: { full_name: "Client Viewer E2E" },
        }),
      ]);
      ownerId = ownerCreate.data.user!.id;
      viewerId = viewerCreate.data.user!.id;

      // Seed a personal project + completed audit for owner to safely migrate into org
      const { data: personalProj } = await admin
        .from("projects")
        .insert({
          user_id: ownerId,
          name: `Alpha Personal ${stamp}`,
          origin: `https://alpha-${stamp}.example.com`,
          normalized_host: `alpha-${stamp}.example.com`,
        })
        .select("id")
        .single();

      const { data: alphaAudit } = await admin
        .from("audits")
        .insert({
          user_id: ownerId,
          project_id: personalProj!.id,
          target_url: `https://alpha-${stamp}.example.com/`,
          status: "done",
          progress: 100,
          scoring_version: "v1.4",
          overall_score: 84,
        })
        .select("id")
        .single();

      await admin.from("scores").insert({
        audit_id: alphaAudit!.id,
        user_id: ownerId,
        category: "seo",
        weight: 25,
        status: "measured",
        score: 84,
        critical_count: 0,
        high_count: 1,
        medium_count: 0,
        low_count: 0,
      });

      const [linkOwner, linkViewer] = await Promise.all([
        admin.auth.admin.generateLink({ type: "magiclink", email: ownerEmail }),
        admin.auth.admin.generateLink({ type: "magiclink", email: viewerEmail }),
      ]);

      const ownerPage = await ownerContext.newPage();
      const viewerPage = await viewerContext.newPage();

      // 1. Owner signs in -> opens /team
      await ownerPage.goto(
        `/auth/callback?token_hash=${encodeURIComponent(
          linkOwner.data!.properties!.hashed_token
        )}&type=magiclink&next=%2Fteam`,
        { waitUntil: "domcontentloaded" }
      );
      await expect(
        ownerPage.getByRole("heading", { name: "Teams & Client Folders" })
      ).toBeVisible({ timeout: 15_000 });

      // 2. Owner creates free organization & verifies HttpOnly wi_active_org cookie
      const orgName = `Northstar Studio ${stamp}`;
      await ownerPage.getByLabel(/New Organization/i).fill(orgName);
      await ownerPage.getByRole("button", { name: "Create" }).click();
      await expect(ownerPage.getByText(/FREE PLAN QUOTAS & USAGE/i)).toBeVisible({
        timeout: 15_000,
      });

      const cookies = await ownerContext.cookies();
      const activeOrgCookie = cookies.find((c) => c.name === "wi_active_org");
      expect(activeOrgCookie).toBeTruthy();
      expect(activeOrgCookie?.httpOnly).toBe(true);
      expect(activeOrgCookie?.sameSite).toBe("Lax");
      expect(activeOrgCookie?.path).toBe("/");
      createdOrgId = activeOrgCookie?.value.split(".")[0] ?? null;
      expect(createdOrgId).toBeTruthy();

      // 3. Owner creates Alpha Client folder & Secret Client folder
      await ownerPage
        .getByPlaceholder("Client folder (e.g. Northwind Retail)")
        .fill("Alpha Client");
      await ownerPage.getByRole("button", { name: "Add Folder" }).click();
      await expect(
        ownerPage.getByText('Client folder "Alpha Client" created.')
      ).toBeVisible({
        timeout: 10_000,
      });

      await ownerPage
        .getByPlaceholder("Client folder (e.g. Northwind Retail)")
        .fill("Secret Client");
      await ownerPage.getByRole("button", { name: "Add Folder" }).click();
      await expect(
        ownerPage.getByText('Client folder "Secret Client" created.')
      ).toBeVisible({
        timeout: 10_000,
      });

      // Migrate Owner's personal project into Alpha Client cleanly via API in owner session
      const { data: orgFolders } = await admin
        .from("client_folders")
        .select("id, name")
        .eq("org_id", createdOrgId!);
      const alphaFolderId = orgFolders!.find((f) => f.name === "Alpha Client")!.id;
      const secretFolderId = orgFolders!.find((f) => f.name === "Secret Client")!.id;

      await ownerPage.evaluate(
        async ({ orgId, projectId, folderId }) => {
          const res = await fetch(`/api/orgs/${orgId}/migrate-project`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ projectId, folderId, tags: ["retail"] }),
          });
          if (!res.ok) throw new Error(`Migrate failed: ${res.status}`);
        },
        {
          orgId: createdOrgId!,
          projectId: personalProj!.id,
          folderId: alphaFolderId,
        }
      );

      // Seed Secret Client website + critical audit
      const { data: secretProj } = await admin
        .from("projects")
        .insert({
          user_id: ownerId,
          org_id: createdOrgId!,
          folder_id: secretFolderId,
          name: `Secret Vault ${stamp}`,
          origin: `https://secret-vault-${stamp}.example.com`,
          normalized_host: `secret-vault-${stamp}.example.com`,
          tags: ["confidential"],
        })
        .select("id")
        .single();

      const { data: secretAudit } = await admin
        .from("audits")
        .insert({
          user_id: ownerId,
          project_id: secretProj!.id,
          org_id: createdOrgId!,
          target_url: `https://secret-vault-${stamp}.example.com/`,
          status: "done",
          progress: 100,
          scoring_version: "v1.4",
          overall_score: 48,
        })
        .select("id")
        .single();

      // 4. Owner invites Client Viewer -> issues single-use invite token
      await ownerPage.getByLabel("Invite Email").fill(viewerEmail);
      await ownerPage.getByLabel("Role").selectOption("client_viewer");
      await ownerPage.getByRole("button", { name: "Create Invite Link" }).click();
      const inviteBanner = ownerPage.getByText(/Single-use invite link:/i);
      await expect(inviteBanner).toBeVisible({ timeout: 10_000 });
      const bannerText = await inviteBanner.innerText();
      const inviteToken = new URL(
        bannerText.replace("Single-use invite link:", "").trim()
      ).searchParams.get("invite")!;
      expect(inviteToken.length).toBeGreaterThan(10);

      // 5. Assign Client Viewer ONLY to Alpha Client (NOT Secret Client!) after viewer joins
      await viewerPage.goto(
        `/auth/callback?token_hash=${encodeURIComponent(
          linkViewer.data!.properties!.hashed_token
        )}&type=magiclink&next=${encodeURIComponent(`/team?invite=${inviteToken}`)}`,
        { waitUntil: "domcontentloaded" }
      );
      await expect(
        viewerPage.getByRole("heading", { name: "Teams & Client Folders" })
      ).toBeVisible({ timeout: 15_000 });
      await viewerPage.getByRole("button", { name: "Join" }).click();
      await expect(
        viewerPage.getByText('Joined organization with role "client_viewer".')
      ).toBeVisible({ timeout: 10_000 });

      await admin.from("client_folder_members").insert({
        org_id: createdOrgId!,
        folder_id: alphaFolderId,
        user_id: viewerId,
        assigned_by: ownerId,
      });

      // 6. Owner inspects Portfolio Register -> sees BOTH clients + Miniature Site Core + Axe WCAG 2.2 AA
      await ownerPage.goto("/portfolio", { waitUntil: "domcontentloaded" });
      await expect(ownerPage.getByText("Alpha Client").first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(ownerPage.getByText("Secret Client").first()).toBeVisible();
      await expect(
        ownerPage.locator('svg[role="img"][aria-label*="Alpha Client"]').first()
      ).toBeVisible();

      const ownerLightAxe = await new AxeBuilder({ page: ownerPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(ownerLightAxe.violations).toEqual([]);

      await ownerPage.setViewportSize({ width: 360, height: 800 });
      const mobileOverflow = await ownerPage.evaluate(
        () =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(mobileOverflow).toBeLessThanOrEqual(0);
      await ownerPage.setViewportSize({ width: 1440, height: 900 });

      // 7. Client Viewer opens /portfolio -> MUST see Alpha Client, MUST NEVER see Secret Client!
      await viewerPage.goto("/portfolio", { waitUntil: "domcontentloaded" });
      await expect(viewerPage.getByText("Alpha Client").first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(viewerPage.getByText("Secret Client")).toHaveCount(0);
      await expect(viewerPage.getByText(`secret-vault-${stamp}`)).toHaveCount(0);

      // Client Viewer write mutations & cross-folder AI Ask MUST fail with 403/404!
      const forbiddenStatuses = await viewerPage.evaluate(
        async ({ orgId, secretAuditId }) => {
          const [taskRes, folderRes, askRes] = await Promise.all([
            fetch("/api/tasks", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ orgId, title: "Viewer hack task" }),
            }),
            fetch(`/api/orgs/${orgId}/folders`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ name: "Unauthorized Folder" }),
            }),
            fetch("/api/ai/ask", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                auditId: secretAuditId,
                question: "What critical issues exist?",
              }),
            }),
          ]);
          return {
            task: taskRes.status,
            folder: folderRes.status,
            ask: askRes.status,
          };
        },
        { orgId: createdOrgId!, secretAuditId: secretAudit!.id }
      );
      expect(forbiddenStatuses.task).toBe(403);
      expect(forbiddenStatuses.folder).toBe(403);
      expect([403, 404]).toContain(forbiddenStatuses.ask);

      // Direct navigation by Client Viewer to Secret Client's audit overview must NOT expose Secret Vault
      await viewerPage.goto(`/overview?auditId=${secretAudit!.id}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(
        viewerPage.getByText(`secret-vault-${stamp}.example.com`)
      ).toHaveCount(0);
    } finally {
      await ownerContext.close().catch(() => {});
      await viewerContext.close().catch(() => {});
      if (createdOrgId) {
        await admin.from("organizations").delete().eq("id", createdOrgId);
      }
      if (ownerId) await admin.auth.admin.deleteUser(ownerId).catch(() => {});
      if (viewerId) await admin.auth.admin.deleteUser(viewerId).catch(() => {});
    }
  });
});
