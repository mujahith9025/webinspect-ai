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

test.describe("Phase 18 — ML Data Gate, Consent Opt-In/Purge & Dashed/Hatched UI E2E", () => {
  test("blocks unauthenticated /api/ml/consent and renders honest NOT ENOUGH DATA dashed/hatched indicators cleanly across /overview, /history, /issues without changing scores", async ({
    page,
  }) => {
    const anonRes = await page.request.get("/api/ml/consent");
    expect(anonRes.status()).toBe(401);

    for (const route of [
      "/overview?sample=1",
      "/history?sample=1",
      "/issues?sample=1",
    ]) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.getByText(/NOT ENOUGH DATA · OFF/).first()).toBeVisible();
      await expect(
        page
          .getByText("Rule-based findings & Site Core health scores remain untouched.")
          .first()
      ).toBeVisible();

      const axeRes = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axeRes.violations).toEqual([]);
    }

    await page.setViewportSize({ width: 360, height: 800 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("signed-in user can view Data Gate on /settings, opt in, backfill anonymized vectors, opt out with purge, and pass WCAG 2.2 AA + 360px layout", async ({
    browser,
  }) => {
    test.skip(!supabaseUrl || !supabaseSecret, "Supabase test env missing");
    test.setTimeout(120_000);

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const stamp = crypto.randomBytes(4).toString("hex");
    const email = `p18-e2e-${stamp}@example.com`;
    let userId: string | null = null;
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });

    try {
      const created = await admin.auth.admin.createUser({
        email,
        password: `P18-${stamp}!Aa9`,
        email_confirm: true,
      });
      userId = created.data.user!.id;

      const { data: proj } = await admin
        .from("projects")
        .insert({
          user_id: userId,
          name: `P18 Test ${stamp}`,
          origin: `https://ml-test-${stamp}.org`,
          normalized_host: `ml-test-${stamp}.org`,
        })
        .select("id")
        .single();

      await admin.from("audits").insert({
        user_id: userId,
        project_id: proj!.id,
        target_url: `https://ml-test-${stamp}.org/`,
        status: "done",
        progress: 100,
        is_guest: false,
        scoring_version: "v1.4",
        overall_score: 81,
        pages_crawled: 1,
      });

      const { data: linkData } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });

      const page = await ctx.newPage();
      await page.goto(
        `/auth/callback?token_hash=${encodeURIComponent(
          linkData.properties!.hashed_token
        )}&type=magiclink&next=${encodeURIComponent("/settings")}`,
        { waitUntil: "domcontentloaded" }
      );

      await expect(page.getByText("DATA GATE: NOT ENOUGH DATA")).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("ML FLAG: OFF (LOCKED)")).toBeVisible();
      await expect(page.getByText("OPTED OUT (DEFAULT)")).toBeVisible();

      await page
        .getByRole("button", { name: "Opt In to Anonymized Collection" })
        .click();
      await expect(page.getByText("OPTED IN (ANONYMIZED)")).toBeVisible({
        timeout: 20_000,
      });

      await page.getByRole("button", { name: "Snapshot My Completed Audits" }).click();
      await expect(
        page.getByText(/Scanned 1 completed audit\(s\); wrote/i)
      ).toBeVisible({ timeout: 20_000 });

      await page.getByRole("button", { name: "Opt Out & Purge My Data" }).click();
      await expect(page.getByText(/Opted out cleanly\. Deleted/i)).toBeVisible({
        timeout: 20_000,
      });

      const settingsAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(settingsAxe.violations).toEqual([]);

      await page.setViewportSize({ width: 360, height: 800 });
      const mobileOverflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(mobileOverflow).toBeLessThanOrEqual(0);
    } finally {
      await ctx.close().catch(() => {});
      if (userId) await admin.auth.admin.deleteUser(userId).catch(() => {});
    }
  });
});
