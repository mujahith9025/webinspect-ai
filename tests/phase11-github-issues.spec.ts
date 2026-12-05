import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { computeGitHubWebhookSignature } from "../src/features/github/webhooks";
import { encryptChannelSecret } from "../src/features/notifications/crypto";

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

test.describe("Phase 11 GitHub Issues Work Order, Margin Badges, Webhook Sync & Disconnect E2E", () => {
  test("blocks unauthenticated calls to GitHub integration APIs cleanly", async ({
    request,
  }) => {
    const statusRes = await request.get("/api/integrations/github");
    expect(statusRes.status()).toBe(401);

    const exportRes = await request.post("/api/github/issues", {
      data: {
        action: "preview",
        auditId: "00000000-0000-4000-8000-000000000000",
        findingIds: ["00000000-0000-4000-8000-000000000001"],
      },
    });
    expect(exportRes.status()).toBe(401);
  });

  test("renders Work Order Drawer preview + public repo warning, mono margin issue # badge, rejects forged webhook, syncs closed issue to awaiting_verification, disconnects wiping tokens, and passes WCAG AA + mobile overflow checks", async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    test.skip(
      !supabaseUrl || !supabaseSecret,
      "Supabase env keys required for Phase 11 E2E"
    );

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { persistSession: false },
    });

    const email = `phase11-e2e-${Date.now()}@webinspect-test.local`;
    let userId = "";
    const webhookSecret = `phase11-e2e-whsec-${Date.now()}`;

    try {
      const { data: userRes, error: createErr } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
      });
      expect(createErr).toBeNull();
      userId = userRes.user!.id;

      const { data: linkData } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });
      const tokenHash = linkData!.properties!.hashed_token;

      // Seed project + audit + 2 findings + user's encrypted integration & public repo mapping + 1 linked issue
      const { data: project } = await admin
        .from("projects")
        .insert({
          user_id: userId,
          name: "Phase 11 Playwright Demo",
          origin: "https://phase11-e2e.example.com",
          normalized_host: "phase11-e2e.example.com",
          is_guest: false,
        })
        .select("id")
        .single();

      const { data: audit } = await admin
        .from("audits")
        .insert({
          user_id: userId,
          project_id: project!.id,
          target_url: "https://phase11-e2e.example.com",
          status: "done",
          overall_score: 79,
        })
        .select("id")
        .single();

      const { data: findings } = await admin
        .from("findings")
        .insert([
          {
            audit_id: audit!.id,
            user_id: userId,
            rule_id: "SEO-001",
            category: "seo",
            severity: "critical",
            confidence: "high",
            effort: "quick",
            page_url: "https://phase11-e2e.example.com/pricing",
            selector: "head",
            snippet: "<head><title>Pricing</title> <!-- @leakeduser --></head>",
            evidence: "Missing canonical tag; contact @owner in crawled markup.",
            why_it_matters: "Dilutes search authority.",
            how_to_fix: "Emit canonical link tag.",
            status: "open",
          },
          {
            audit_id: audit!.id,
            user_id: userId,
            rule_id: "A11Y-002",
            category: "accessibility",
            severity: "high",
            confidence: "high",
            effort: "quick",
            page_url: "https://phase11-e2e.example.com/",
            selector: "img.banner",
            snippet: "<img src='/banner.jpg'>",
            evidence: "Banner image missing alt attribute.",
            why_it_matters: "Screen readers skip hero context.",
            how_to_fix: "Provide concise descriptive alt text.",
            status: "open",
          },
        ])
        .select("*");

      const a11yFinding = findings!.find((f) => f.rule_id === "A11Y-002")!;

      const { data: integration } = await admin
        .from("integrations")
        .insert({
          user_id: userId,
          provider: "github",
          account_login: "northwind-maintainer",
          auth_mode: "app",
          scopes: ["issues:write", "metadata:read"],
          encrypted_access_token: encryptChannelSecret("ghu_dummy_encrypted_token_e2e"),
          webhook_secret_encrypted: encryptChannelSecret(webhookSecret),
          status: "connected",
        })
        .select("id")
        .single();

      const { data: repoLink } = await admin
        .from("repo_links")
        .insert({
          user_id: userId,
          project_id: project!.id,
          integration_id: integration!.id,
          repo_owner: "northwind",
          repo_name: "public-handbook",
          full_name: "northwind/public-handbook",
          is_private: false,
        })
        .select("id")
        .single();

      await admin.from("issue_links").insert({
        user_id: userId,
        project_id: project!.id,
        repo_link_id: repoLink!.id,
        finding_id: a11yFinding.id,
        rule_id: "A11Y-002",
        fingerprint: `e2e-fp-${project!.id}-A11Y-002`,
        github_issue_number: 42,
        github_issue_id: 9042,
        github_issue_url: "https://github.com/northwind/public-handbook/issues/42",
        issue_title: "[HIGH] [A11Y-002] Missing alt text",
        issue_state: "open",
        sync_status: "linked",
      });

      // 1. Test real /api/webhooks/github endpoint: forged signature rejected 401; valid closed -> awaiting_verification
      const closedBody = JSON.stringify({
        action: "closed",
        issue: {
          number: 42,
          state: "closed",
          html_url: "https://github.com/northwind/public-handbook/issues/42",
        },
        repository: {
          full_name: "northwind/public-handbook",
          private: false,
        },
      });

      const forgedRes = await request.post("/api/webhooks/github", {
        data: closedBody,
        headers: {
          "Content-Type": "application/json",
          "X-GitHub-Event": "issues",
          "X-GitHub-Delivery": `e2e-forged-${Date.now()}`,
          "X-Hub-Signature-256": `sha256=${"0".repeat(64)}`,
        },
      });
      expect(forgedRes.status()).toBe(401);

      const signedRes = await request.post("/api/webhooks/github", {
        data: closedBody,
        headers: {
          "Content-Type": "application/json",
          "X-GitHub-Event": "issues",
          "X-GitHub-Delivery": `e2e-valid-${Date.now()}`,
          "X-Hub-Signature-256": computeGitHubWebhookSignature(
            closedBody,
            webhookSecret
          ),
        },
      });
      expect(signedRes.status()).toBe(200);
      const signedJson = (await signedRes.json()) as {
        processingStatus: string;
        updatedFindingCount: number;
      };
      expect(signedJson.processingStatus).toBe("processed");
      expect(signedJson.updatedFindingCount).toBe(1);

      // 2. Sign in inside browser and open /issues?auditId=...
      await page.goto(
        `/auth/callback?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=${encodeURIComponent(`/issues?auditId=${audit!.id}`)}`,
        { waitUntil: "domcontentloaded" }
      );

      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.getByText("#42", { exact: true }).first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page.locator("table span", { hasText: "awaiting verification" }).first()
      ).toBeVisible();

      // Select SEO-001 row explicitly then open Work Order Drawer (right margin "GitHub Issue →")
      await page.locator("tbody tr", { hasText: "SEO-001" }).first().click();
      await page.getByRole("button", { name: "GitHub Issue →" }).click();
      await expect(
        page.getByRole("dialog", { name: "GitHub Issue Work Order Drawer" })
      ).toBeVisible();

      // Public repository privacy warning & escaped preview visible in split panes
      await expect(
        page.getByText("PRIVACY WARNING // PUBLIC REPOSITORY")
      ).toBeVisible();
      await expect(page.getByText("northwind/public-handbook").first()).toBeVisible();
      await expect(page.getByText("[CRITICAL] [SEO-001]").first()).toBeVisible();
      await expect(
        page.getByText("` @owner `".replace(/\s+/g, "")).or(page.getByText("`@owner`"))
      ).toBeVisible();

      // Export button disabled until public-repo confirmation checkbox is checked
      const exportBtn = page.getByRole("button", { name: /Confirm & Export/i });
      await expect(exportBtn).toBeDisabled();
      await page
        .getByLabel(
          /Confirm publishing this inspection evidence to northwind\/public-handbook/i
        )
        .check();
      await expect(exportBtn).toBeEnabled();

      // Run WCAG AA check while Work Order drawer is open
      const drawerAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(drawerAxe.violations).toEqual([]);

      await page
        .getByRole("button", { name: "Close GitHub work order drawer" })
        .click();

      // Check Finding Detail page margin badge too
      await page.goto(`/issues/A11Y-002?auditId=${audit!.id}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(page.getByRole("link", { name: "GITHUB #42" })).toBeVisible({
        timeout: 15_000,
      });

      // Check mobile viewport overflow (390px)
      await page.setViewportSize({ width: 390, height: 844 });
      const detailOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      );
      expect(detailOverflow).toBe(true);

      // 3. Open /settings, verify GitHub panel, click Disconnect & Wipe Tokens -> confirm DB token null
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/settings", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("CONNECTED: @northwind-maintainer")).toBeVisible({
        timeout: 15_000,
      });

      const settingsAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(settingsAxe.violations).toEqual([]);

      await page.getByRole("button", { name: /Disconnect & Wipe Tokens/i }).click();
      await expect(page.getByRole("status")).toContainText(
        "wiped all stored encrypted tokens",
        {
          timeout: 15_000,
        }
      );

      const { data: postDisconnect } = await admin
        .from("integrations")
        .select("encrypted_access_token, status")
        .eq("id", integration!.id)
        .single();
      expect(postDisconnect?.encrypted_access_token).toBeNull();
      expect(postDisconnect?.status).toBe("revoked");
    } finally {
      if (userId) await admin.auth.admin.deleteUser(userId).catch(() => {});
    }
  });
});
