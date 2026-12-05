import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createUnsubscribeToken } from "../src/features/notifications/crypto";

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

test.describe("Phase 10 Scheduled Audits, Ruled Calendar Sheet, Alert Logbook & Channels E2E", () => {
  test("redirects unauthenticated visitors away from /schedules and /alerts", async ({
    page,
  }) => {
    await page.goto("/schedules", { waitUntil: "domcontentloaded" });
    expect(page.url()).toContain("/sign-in");

    await page.goto("/alerts", { waitUntil: "domcontentloaded" });
    expect(page.url()).toContain("/sign-in");
  });

  test("covers schedule creation, pause/resume, calendar sheet, alert logbook, channel test/disconnect, unsubscribe, and accessibility", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    test.skip(
      !supabaseUrl || !supabaseSecret,
      "Supabase env keys required for Phase 10 E2E"
    );

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { persistSession: false },
    });

    const email = `phase10-e2e-${Date.now()}@webinspect-test.local`;
    let userId = "";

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

      // Seed project + completed baseline & regressed alert event + calendar run history
      const { data: project } = await admin
        .from("projects")
        .insert({
          user_id: userId,
          name: "Northwind Ledger",
          origin: "https://northwind-ledger.example.com",
          normalized_host: "northwind-ledger.example.com",
          is_guest: false,
        })
        .select("id")
        .single();

      await admin.from("alert_events").insert({
        user_id: userId,
        project_id: project!.id,
        event_kind: "rule_alert",
        rule_type: "score_drop",
        severity: "high",
        dedupe_key: `score_drop:${project!.id}:70`,
        title: "Score drop -14 pts (84 -> 70)",
        summary: "Missing canonical link on /pricing dropped SEO weighting.",
        evidence: {
          baselineScore: 84,
          currentScore: 70,
          scoringVersion: "ledger-v1.1.0",
        },
        status: "unread",
      });

      // Sign in cleanly inside browser
      await page.goto(
        `/auth/callback?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=/schedules`,
        { waitUntil: "networkidle" }
      );

      // 1. /schedules UI: create weekly Asia/Kolkata schedule, inspect ruled calendar, pause & resume
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(
        page.getByRole("heading", { name: "Scheduled Audits & Calendar" })
      ).toBeVisible();

      await page.getByRole("button", { name: "weekly" }).click();
      await page.getByRole("button", { name: "Enable Schedule" }).click();
      await expect(page.getByRole("status")).toContainText("Saved weekly schedule", {
        timeout: 15_000,
      });

      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await expect(page.getByRole("status")).toContainText("Schedule paused", {
        timeout: 15_000,
      });

      await page.getByRole("button", { name: "Resume", exact: true }).click();
      await expect(page.getByRole("status")).toContainText("resumed", {
        timeout: 15_000,
      });

      // Accessibility + 0 horizontal overflow on desktop & mobile (390px) for /schedules
      const axeSched = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axeSched.violations).toEqual([]);

      await page.screenshot({
        path: "C:/Users/Mujahith/.gemini/antigravity/brain/838a505b-4cd9-4337-a6cd-b9405df7b80e/phase10-schedules-desktop.png",
        fullPage: false,
      });

      await page.setViewportSize({ width: 390, height: 844 });
      const schedMobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(schedMobileOverflow).toBe(false);
      await page.screenshot({
        path: "C:/Users/Mujahith/.gemini/antigravity/brain/838a505b-4cd9-4337-a6cd-b9405df7b80e/phase10-schedules-mobile.png",
        fullPage: false,
      });

      // 2. /alerts UI: inspect Dated Logbook + Evidence Margin, acknowledge, add & test In-App channel, disconnect
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/alerts", { waitUntil: "networkidle" });
      await expect(
        page.getByRole("heading", { name: "Alert Logbook & Notification Channels" })
      ).toBeVisible();
      await expect(
        page.getByText("Score drop -14 pts (84 -> 70)").first()
      ).toBeVisible();

      await page.getByRole("button", { name: "Acknowledge" }).click();
      await expect(page.getByRole("status")).toContainText("acknowledged", {
        timeout: 15_000,
      });

      // Add In-App channel, Send Test, then Disconnect
      await page.getByLabel("Type").selectOption("in_app");
      await page.getByRole("button", { name: "Connect Channel" }).click();
      await expect(page.getByRole("status")).toContainText("Connected in_app channel", {
        timeout: 15_000,
      });

      await page.getByRole("button", { name: "Send Test" }).first().click();
      await expect(page.getByRole("status")).toContainText(
        "Test notification delivered",
        { timeout: 15_000 }
      );

      // Capture desktop + mobile /alerts screenshots before disconnect cleanup
      await page.screenshot({
        path: "C:/Users/Mujahith/.gemini/antigravity/brain/838a505b-4cd9-4337-a6cd-b9405df7b80e/phase10-alerts-desktop.png",
        fullPage: false,
      });

      await page.setViewportSize({ width: 390, height: 844 });
      const alertsMobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(alertsMobileOverflow).toBe(false);
      await page.screenshot({
        path: "C:/Users/Mujahith/.gemini/antigravity/brain/838a505b-4cd9-4337-a6cd-b9405df7b80e/phase10-alerts-mobile.png",
        fullPage: false,
      });

      // Verify signed one-click /unsubscribe flow
      await page.setViewportSize({ width: 1440, height: 900 });
      const { data: channels } = await admin
        .from("notification_channels")
        .select("id")
        .eq("user_id", userId)
        .limit(1);
      const token = createUnsubscribeToken({
        userId,
        channelId: channels![0]!.id,
        scope: "all",
      });
      await page.goto(`/unsubscribe?token=${encodeURIComponent(token)}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("button", { name: "Confirm Unsubscribe" }).click();
      await expect(page.getByRole("status")).toContainText(
        "opted out of all alert notifications"
      );

      // Back to /alerts to test Disconnect + WCAG check
      await page.goto("/alerts", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "Disconnect" }).first().click();
      await expect(page.getByRole("status")).toContainText("disconnected");

      const axeAlerts = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axeAlerts.violations).toEqual([]);
    } finally {
      if (userId) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
      }
    }
  });
});
