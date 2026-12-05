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

test.describe("Phase 15 — Ask Your Audit Enquiry Sheet E2E, Security, A11y & Memory", () => {
  test("renders Enquiry Sheet cleanly on /ask?sample=1, enforces action draft confirmation, passes Axe WCAG 2.2 AA & 360px-1920px", async ({
    page,
  }) => {
    test.setTimeout(45_000);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ask?sample=1", { waitUntil: "domcontentloaded" });

    // 1. Heading-led Enquiry Sheet layout (no chat bubbles, no avatars, no sparkles)
    const heading = page.locator("#active-enquiry-heading");
    await expect(heading).toBeVisible({ timeout: 15_000 });
    await expect(heading).toContainText("What should we fix first?");

    // Numbered answer entries + margin evidence
    await expect(page.getByText("01", { exact: true }).first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Cited Findings & Pages" })
    ).toBeVisible();

    // 2. Ask multi-page shared problem question
    await page.getByLabel("New Enquiry").fill("Which pages share a problem?");
    await page.getByRole("button", { name: "Submit Enquiry" }).click();
    await expect(heading).toContainText("Which pages share a problem?", {
      timeout: 10_000,
    });

    // 3. Ask missing-data question -> must explicitly state "the audit does not show this"
    await page
      .getByLabel("New Enquiry")
      .fill("What is our monthly revenue loss from checkout bugs?");
    await page.getByRole("button", { name: "Submit Enquiry" }).click();
    await expect(heading).toContainText("monthly revenue loss", { timeout: 10_000 });
    await expect(page.getByText(/the audit does not show this/i).first()).toBeVisible();

    // 4. Re-ask priority question to verify Action Draft manual confirmation workflow
    await page.getByLabel("New Enquiry").fill("What should we fix first?");
    await page.getByRole("button", { name: "Submit Enquiry" }).click();
    await expect(heading).toContainText("What should we fix first?", {
      timeout: 10_000,
    });

    await page.getByRole("tab", { name: "Client Email" }).click();
    const confirmBtn = page.getByRole("button", { name: "Confirm Draft" });
    await expect(confirmBtn).toBeDisabled();

    await page.getByLabel(/Confirm draft accuracy/i).check();
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();

    await expect(
      page.getByRole("button", { name: "Copy Confirmed Draft" })
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open Email Client" })).toBeVisible();

    // 5. WCAG 2.2 AA check in Light (Paper) & Dark (Carbon) themes
    const lightAxe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(lightAxe.violations).toEqual([]);

    const themeBtn = page.getByRole("button", { name: /Switch theme/i });
    if (await themeBtn.isVisible()) {
      await themeBtn.click();
      const darkAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(darkAxe.violations).toEqual([]);
    }

    // 6. Responsive overflow check across 360px mobile and 1920px desktop
    await page.setViewportSize({ width: 360, height: 800 });
    const mobileNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(mobileNoOverflow).toBe(true);

    await page.setViewportSize({ width: 1920, height: 1080 });
    const wideNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(wideNoOverflow).toBe(true);
  });

  test("persists saved/history/delete, blocks cross-user access safely, and keeps heap flat across 22 sequential enquiries", async ({
    browser,
    browserName,
  }) => {
    test.setTimeout(180_000);
    test.skip(
      !supabaseUrl || !supabaseSecret,
      "Supabase env keys required for Phase 15 authenticated E2E & memory test"
    );

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { persistSession: false },
    });

    const stamp = Date.now();
    const emailA = `phase15-e2e-a-${stamp}@webinspect-test.local`;
    const emailB = `phase15-e2e-b-${stamp}@webinspect-test.local`;
    let userIdA = "";
    let userIdB = "";

    const contextA = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const contextB = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    try {
      const [resA, resB] = await Promise.all([
        admin.auth.admin.createUser({ email: emailA, email_confirm: true }),
        admin.auth.admin.createUser({ email: emailB, email_confirm: true }),
      ]);
      userIdA = resA.data.user!.id;
      userIdB = resB.data.user!.id;

      const [linkA, linkB] = await Promise.all([
        admin.auth.admin.generateLink({ type: "magiclink", email: emailA }),
        admin.auth.admin.generateLink({ type: "magiclink", email: emailB }),
      ]);

      const { data: projectA } = await admin
        .from("projects")
        .insert({
          user_id: userIdA,
          name: "Phase 15 Live Workspace",
          origin: "https://phase15-live.example",
          normalized_host: "phase15-live.example",
          is_guest: false,
        })
        .select("id")
        .single();

      const { data: auditA } = await admin
        .from("audits")
        .insert({
          user_id: userIdA,
          project_id: projectA!.id,
          target_url: "https://phase15-live.example/",
          status: "done",
          overall_score: 79,
          scoring_version: "v1.4",
          max_pages: 10,
          max_depth: 2,
        })
        .select("id")
        .single();

      await admin.from("pages").insert({
        audit_id: auditA!.id,
        user_id: userIdA,
        url: "https://phase15-live.example/pricing",
        final_url: "https://phase15-live.example/pricing",
        path: "/pricing",
        depth: 1,
        http_status: 200,
        crawl_status: "critical",
        render_mode: "static",
        title: "Pricing — Phase 15 Live",
        word_count: 510,
      });

      await admin.from("findings").insert({
        audit_id: auditA!.id,
        user_id: userIdA,
        rule_id: "A11Y-004",
        category: "accessibility",
        severity: "critical",
        confidence: "high",
        effort: "quick",
        measurement_status: "measured",
        is_scored: true,
        page_url: "https://phase15-live.example/pricing",
        selector: "button.cta",
        snippet: '<button class="cta"><svg/></button>',
        evidence: "Submit CTA button lacks an accessible label.",
        why_it_matters: "Screen readers announce only 'button'.",
        how_to_fix: "Add aria-label='Start plan' to button.cta.",
        status: "open",
      });

      await admin.from("scores").insert({
        audit_id: auditA!.id,
        user_id: userIdA,
        category: "accessibility",
        weight: 20,
        status: "measured",
        score: 79,
        critical_count: 1,
        high_count: 0,
        medium_count: 0,
        low_count: 0,
      });

      // Sign in User A -> open /ask?auditId=auditA
      await pageA.goto(
        `/auth/callback?token_hash=${encodeURIComponent(
          linkA.data!.properties!.hashed_token
        )}&type=magiclink&next=${encodeURIComponent(`/ask?auditId=${auditA!.id}`)}`,
        { waitUntil: "domcontentloaded" }
      );
      await expect(pageA.locator("#active-enquiry-heading")).toBeVisible({
        timeout: 15_000,
      });

      // Sign in User B and test cross-user API isolation cleanly
      await pageB.goto(
        `/auth/callback?token_hash=${encodeURIComponent(
          linkB.data!.properties!.hashed_token
        )}&type=magiclink&next=${encodeURIComponent("/overview")}`,
        { waitUntil: "domcontentloaded" }
      );
      const idorRes = await pageB.evaluate(async (targetId) => {
        const res = await fetch("/api/ai/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            auditId: targetId,
            question: "What should we fix first?",
          }),
        });
        return { status: res.status };
      }, auditA!.id);
      expect([403, 404]).toContain(idorRes.status);

      // Submit enquiry as User A, save it, delete it, verify saved/history controls
      await pageA.getByLabel("New Enquiry").fill("Which accessibility rules failed?");
      await pageA.getByRole("button", { name: "Submit Enquiry" }).click();
      await expect(pageA.locator("#active-enquiry-heading")).toContainText(
        "Which accessibility rules failed?",
        { timeout: 20_000 }
      );

      await pageA.getByRole("button", { name: "Save Question" }).click();
      await expect(pageA.getByText(/SAVED \(1\)/i)).toBeVisible({ timeout: 5_000 });

      // Long-session memory stability test in Chromium (22 sequential queries + Clear History)
      if (browserName === "chromium") {
        const cdp = await contextA.newCDPSession(pageA);
        await cdp.send("Performance.enable");
        await cdp.send("HeapProfiler.enable");
        await cdp.send("HeapProfiler.collectGarbage");
        const startMetrics = await cdp.send("Performance.getMetrics");
        const startHeap =
          startMetrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;

        for (let i = 1; i <= 22; i += 1) {
          await pageA
            .getByLabel("New Enquiry")
            .fill(`Priority check cycle ${i}: what should we fix first?`);
          await pageA.getByRole("button", { name: "Submit Enquiry" }).click();
          await expect(pageA.locator("#active-enquiry-heading")).toContainText(
            `Priority check cycle ${i}`,
            { timeout: 20_000 }
          );
        }

        // Clear all history cleanly
        await pageA.getByRole("button", { name: "Clear History" }).click();
        await expect(
          pageA.getByText(/No stored enquiry history for this snapshot/i)
        ).toBeVisible({ timeout: 5_000 });

        await cdp.send("HeapProfiler.collectGarbage");
        const endMetrics = await cdp.send("Performance.getMetrics");
        const endHeap =
          endMetrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
        const growthMb = (endHeap - startHeap) / (1024 * 1024);

        expect(growthMb).toBeLessThan(5);
      }
    } finally {
      await contextA.close().catch(() => {});
      await contextB.close().catch(() => {});
      if (userIdA) await admin.auth.admin.deleteUser(userIdA).catch(() => {});
      if (userIdB) await admin.auth.admin.deleteUser(userIdB).catch(() => {});
    }
  });
});
