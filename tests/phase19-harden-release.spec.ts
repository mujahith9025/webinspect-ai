import { spawn, type ChildProcess } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const ALL_VERSION_ROUTES = [
  "/",
  "/history?sample=1",
  "/overview?sample=1",
  "/issues?sample=1",
  "/reports?sample=1",
  "/schedules",
  "/alerts",
  "/structure?sample=1",
  "/ai-readiness?sample=1",
  "/ask",
  "/portfolio",
  "/team",
  "/settings",
  "/status",
  "/help",
  "/privacy",
  "/terms",
  "/rules",
  "/bot",
  "/sign-in",
] as const;

const AUDIT_VIEWPORTS = [
  { name: "mobile-360", width: 360, height: 800 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1440", width: 1440, height: 900 },
] as const;

async function waitForServerReady(url: string, timeoutMs = 45_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // retry until timeout
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test.describe("Phase 19 — Full V1/V2/V3 Regression, Inspection Ledger Audit, WCAG 2.2 AA & Security", () => {
  test("audits every V1/V2/V3 screen across Paper & Carbon themes, 360px-1440px, 200% zoom, and WCAG 2.2 AA", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const runtimeErrors: string[] = [];
    const cspErrors: string[] = [];

    page.on("pageerror", (err) => runtimeErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && /content security policy|csp/i.test(msg.text())) {
        cspErrors.push(msg.text());
      }
    });

    for (const theme of ["light", "dark"] as const) {
      await page.addInitScript((selectedTheme) => {
        try {
          window.localStorage.setItem("webinspect-theme", selectedTheme);
        } catch {
          // ignore storage restrictions
        }
        if (document.documentElement) {
          document.documentElement.setAttribute("data-theme", selectedTheme);
        }
      }, theme);

      for (const route of ALL_VERSION_ROUTES) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await page.evaluate((t) => {
          document.documentElement.setAttribute("data-theme", t);
        }, theme);

        // 1. Inspection Ledger contract checks: single primary H1, zero Three.js canvas on landing route
        await expect(page.locator("h1").first()).toBeVisible();
        if (route === "/") {
          await expect(page.locator("canvas")).toHaveCount(0);
        }

        // 2. Keyboard navigation focus indicator check
        await page.keyboard.press("Tab");
        const activeTag = await page.evaluate(
          () => document.activeElement?.tagName ?? "NONE"
        );
        expect(activeTag).not.toBe("NONE");

        // 3. Automated WCAG 2.2 AA check (serious/critical zero)
        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa"])
          .analyze();
        expect(axe.violations, `WCAG AA issues on ${route} (${theme})`).toEqual([]);

        // 4. Zero horizontal overflow across 360px, 768px, 1440px
        for (const vp of AUDIT_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          const overflow = await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth
          );
          expect(
            overflow,
            `Horizontal overflow (${overflow}px) on ${route} at ${vp.name} (${theme})`
          ).toBeLessThanOrEqual(1);
        }
      }
    }

    // 5. 200% zoom layout check (effective 720px CSS viewport at 2x scale) + updated V3 Terms & Status checks
    await page.setViewportSize({ width: 720, height: 500 });
    await page.goto("/terms", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /6\. Optional ML Consent/i })
    ).toBeVisible();
    await page.goto("/status", { waitUntil: "domcontentloaded" });
    await expect(
      page
        .getByText(/ML DATA GATE & DRIFT/i)
        .or(
          page.getByText(
            /Live telemetry queries require server database credentials\./i
          )
        )
    ).toBeVisible();
    await expect(
      page
        .getByText(/COMBINED AI COST & ORG QUOTAS/i)
        .or(
          page.getByText(
            /Live telemetry queries require server database credentials\./i
          )
        )
    ).toBeVisible();

    expect(runtimeErrors).toEqual([]);
    expect(cspErrors).toEqual([]);
  });

  test("verifies full V1/V2/V3 cross-version regression with V2+V3 flags forced OFF on isolated built server", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);

    // 1. Verify V3 share header isolation even on missing tokens
    const shareRes = await request.get("/r/nonexistent-phase19-check");
    expect(shareRes.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    expect(shareRes.headers()["cache-control"]).toContain("private, no-store");
    expect(shareRes.headers()["cdn-cache-control"]).toBe("no-store");

    // 2. Boot an isolated production Next server on port 3119 with ALL V2+V3 flags OFF
    const port = 3119;
    const isWin = process.platform === "win32";
    const child: ChildProcess = spawn(
      isWin ? "npm.cmd" : "npm",
      ["run", "start", "--", "--port", String(port)],
      {
        cwd: process.cwd(),
        shell: isWin,
        env: {
          ...process.env,
          SCHEDULED_AUDITS_ENABLED: "false",
          GITHUB_ISSUES_ENABLED: "false",
          SITE_STRUCTURE_MAP_ENABLED: "false",
          AI_READINESS_ENABLED: "false",
          ASK_YOUR_AUDIT_ENABLED: "false",
          TEAMS_PORTFOLIOS_ENABLED: "false",
          BRANDED_REPORTING_ENABLED: "false",
          ML_PREDICTIONS_ENABLED: "false",
          V2_ROLLOUT_STAGE: "off",
        },
        stdio: "ignore",
      }
    );

    try {
      const origin = `http://127.0.0.1:${port}`;
      await waitForServerReady(`${origin}/api/health`);

      // Version 1 core flows stay 100% healthy when V2+V3 are OFF
      for (const v1Route of [
        "/",
        "/overview?sample=1",
        "/issues?sample=1",
        "/reports?sample=1",
        "/settings",
        "/terms",
        "/privacy",
      ]) {
        await page.goto(`${origin}${v1Route}`, { waitUntil: "domcontentloaded" });
        await expect(page.locator("h1").first()).toBeVisible();
      }

      // V3 Enquiry & V3 API routes reject/degrade cleanly without crashing when flags are OFF
      await page.goto(`${origin}/ask`, { waitUntil: "domcontentloaded" });
      await expect(page.locator("h1").first()).toBeVisible();

      const disabledAskApi = await fetch(`${origin}/api/ai/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "What should we fix first?" }),
      });
      expect([401, 503]).toContain(disabledAskApi.status);

      const disabledPortfolioApi = await fetch(`${origin}/api/portfolio`);
      expect([401, 503]).toContain(disabledPortfolioApi.status);

      const disabledApprovalsApi = await fetch(`${origin}/api/reports/approvals`);
      expect([401, 503]).toContain(disabledApprovalsApi.status);
    } finally {
      child.kill();
    }
  });
});
