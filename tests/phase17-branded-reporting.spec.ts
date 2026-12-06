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

test.describe("Phase 17 — Branded Reporting Studio, Client Portal, Mobile & Cache Isolation E2E", () => {
  test("configures agency brand kit with AA contrast gate, approves report link, verifies no-store headers, mobile portal, comments, acks, 3D fallback & Axe WCAG 2.2 AA", async ({
    browser,
  }) => {
    test.skip(!supabaseUrl || !supabaseSecret, "Supabase test env missing");
    test.setTimeout(150_000);

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const stamp = crypto.randomBytes(4).toString("hex");
    const ownerEmail = `p17-e2e-owner-${stamp}@example.com`;
    let ownerId: string | null = null;
    let orgId: string | null = null;

    const ownerCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const portalCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });

    try {
      const ownerCreate = await admin.auth.admin.createUser({
        email: ownerEmail,
        email_confirm: true,
        user_metadata: { full_name: "Branded Studio Owner" },
      });
      ownerId = ownerCreate.data.user!.id;

      const { data: org } = await admin
        .from("organizations")
        .insert({
          name: `Meridian Studio ${stamp}`,
          slug: `meridian-${stamp}`,
          owner_user_id: ownerId,
          plan_tier: "free",
        })
        .select("id")
        .single();
      orgId = org!.id;

      await admin.from("organization_members").insert({
        org_id: orgId,
        user_id: ownerId,
        role: "owner",
        invited_by: ownerId,
      });

      const { data: proj } = await admin
        .from("projects")
        .insert({
          user_id: ownerId,
          org_id: orgId,
          name: `Client Harbor ${stamp}`,
          origin: `https://harbor-${stamp}.example.com`,
          normalized_host: `harbor-${stamp}.example.com`,
        })
        .select("id")
        .single();

      const { data: audit } = await admin
        .from("audits")
        .insert({
          user_id: ownerId,
          project_id: proj!.id,
          org_id: orgId,
          target_url: `https://harbor-${stamp}.example.com/`,
          status: "done",
          progress: 100,
          scoring_version: "v1.4",
          overall_score: 82,
        })
        .select("id")
        .single();

      await Promise.all([
        admin.from("scores").insert({
          audit_id: audit!.id,
          user_id: ownerId,
          category: "seo",
          weight: 25,
          status: "measured",
          score: 82,
          critical_count: 1,
          high_count: 0,
          medium_count: 0,
          low_count: 0,
        }),
        admin.from("findings").insert({
          audit_id: audit!.id,
          user_id: ownerId,
          rule_id: "SEO-002",
          category: "seo",
          severity: "critical",
          confidence: "high",
          effort: "quick",
          measurement_status: "measured",
          is_scored: true,
          page_url: `https://harbor-${stamp}.example.com/`,
          selector: "head",
          snippet: "<head></head>",
          evidence: "Missing meta description on landing template.",
          why_it_matters: "Search snippets become unpredictable.",
          how_to_fix: "Add unique 140-character meta description.",
          status: "open",
        }),
      ]);

      const { data: linkData } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email: ownerEmail,
      });

      const ownerPage = await ownerCtx.newPage();
      await ownerPage.goto(
        `/auth/callback?token_hash=${encodeURIComponent(
          linkData.properties!.hashed_token
        )}&type=magiclink&next=${encodeURIComponent(`/reports?auditId=${audit!.id}`)}`,
        { waitUntil: "domcontentloaded" }
      );

      // 1. Open Branded Studio & Approvals tab
      await ownerPage.getByRole("tab", { name: /Branded Studio & Approvals/i }).click();

      // Verify low-contrast warning & 1-click compliant shade suggestion
      await ownerPage.getByLabel(/Agency Name/i).fill(`Meridian Studio ${stamp}`);
      await ownerPage.getByLabel(/Accent Colour/i).fill("#E8D85A");
      await expect(ownerPage.getByText(/:1 FAIL/)).toBeVisible();
      await ownerPage.getByRole("button", { name: /Use AA-compliant shade/i }).click();
      await expect(ownerPage.getByText(/:1 PASS/)).toBeVisible();

      // Method & Limitations lock check
      const lockedCheckbox = ownerPage
        .locator('input[type="checkbox"][disabled]')
        .first();
      await expect(lockedCheckbox).toBeDisabled();
      await expect(lockedCheckbox).toBeChecked();

      // Save brand kit
      await ownerPage.getByRole("button", { name: "Save Brand Kit" }).click();
      await expect(
        ownerPage.getByText("Agency brand kit and section template saved.")
      ).toBeVisible({ timeout: 25_000 });

      // Queue & approve scheduled branded report -> verify share link appears!
      await ownerPage.getByRole("button", { name: "Queue Branded Approval" }).click();
      const approveBtn = ownerPage.getByRole("button", {
        name: /Approve & Issue Link/i,
      });
      await expect(approveBtn).toBeVisible({ timeout: 30_000 });
      await approveBtn.click();

      const shareAnchor = ownerPage.locator('a[href*="/r/"]').first();
      await expect(shareAnchor).toBeVisible({ timeout: 30_000 });
      const shareHref = await shareAnchor.getAttribute("href");
      expect(shareHref).toMatch(/\/r\/[A-Za-z0-9_-]+/);

      // 2. Open Client Portal as anonymous stakeholder (with reducedMotion: "reduce" -> Static SVG fallback!)
      const portalPage = await portalCtx.newPage();
      const portalRes = await portalPage.goto(shareHref!, {
        waitUntil: "domcontentloaded",
      });
      expect(portalRes?.headers()["cache-control"]).toContain("no-store");
      expect(portalRes?.headers()["cache-control"]).toContain("private");
      expect(portalRes?.headers()["cdn-cache-control"]).toContain("no-store");
      expect(portalRes?.headers()["x-robots-tag"]).toContain("noindex");

      await expect(
        portalPage.getByText(`Meridian Studio ${stamp}`, { exact: false }).first()
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        portalPage.getByText("SCOPE, METHOD & MEASUREMENT LIMITATIONS (LOCKED)")
      ).toBeVisible();
      // Reduced motion defaults to crisp static SVG Site Core cover
      await expect(
        portalPage.locator('svg[role="img"][aria-label*="Static archival Site Core"]')
      ).toBeVisible();

      // Post read-only Client Review Comment + Action Acknowledgement
      await portalPage.getByLabel(/Your Name \/ Role/i).fill("Elena Vance (Lead)");
      await portalPage
        .getByLabel(/Add Review Note/i)
        .fill("Reviewed SEO-002 finding; releasing fix Friday.");
      await portalPage.getByRole("button", { name: "Post Review Comment" }).click();
      await expect(
        portalPage.getByText("Reviewed SEO-002 finding; releasing fix Friday.")
      ).toBeVisible({ timeout: 25_000 });

      await portalPage.getByRole("button", { name: "Acknowledge Action" }).click();
      await expect(portalPage.getByText("✓ Elena Vance (Lead)").first()).toBeVisible({
        timeout: 25_000,
      });

      // Reload & confirm comment and acknowledgement persist cleanly
      await portalPage.reload({ waitUntil: "domcontentloaded" });
      await expect(
        portalPage.getByText("Reviewed SEO-002 finding; releasing fix Friday.")
      ).toBeVisible({ timeout: 25_000 });

      // WCAG 2.2 AA & 360px Mobile Portal layout check (0px overflow!)
      const portalAxe = await new AxeBuilder({ page: portalPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(portalAxe.violations).toEqual([]);

      await portalPage.setViewportSize({ width: 360, height: 800 });
      const mobileOverflow = await portalPage.evaluate(
        () =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(mobileOverflow).toBeLessThanOrEqual(0);

      // Verify API response cache isolation headers & custom domain host isolation -> must fail 404 on mismatch!
      const tokenOnly = shareHref!.split("/r/")[1]!;
      const validApiRes = await portalPage.request.get(
        `/api/r/${encodeURIComponent(tokenOnly)}/interactions`
      );
      expect(validApiRes.status()).toBe(200);
      expect(validApiRes.headers()["cache-control"]).toContain("no-store");
      expect(validApiRes.headers()["cache-control"]).toContain("private");
      expect(validApiRes.headers()["cdn-cache-control"]).toContain("no-store");
      expect(validApiRes.headers()["vary"]).toContain("Host");

      const wrongDomainStatus = await portalPage.request.get(
        `/api/r/${encodeURIComponent(tokenOnly)}/interactions`,
        {
          headers: { "x-webinspect-custom-domain": "other-agency.example.com" },
        }
      );
      expect(wrongDomainStatus.status()).toBe(404);
    } finally {
      await ownerCtx.close().catch(() => {});
      await portalCtx.close().catch(() => {});
      if (orgId) await admin.from("organizations").delete().eq("id", orgId);
      if (ownerId) await admin.auth.admin.deleteUser(ownerId).catch(() => {});
    }
  });
});
