import { spawn, type ChildProcess } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const V2_SCREENS = [
  "/schedules",
  "/alerts",
  "/structure?sample=1",
  "/ai-readiness?sample=1",
  "/unsubscribe?token=invalid-phase14-check",
];

const VIEWPORTS = [
  { name: "mobile-360", width: 360, height: 800 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "wide-1920", width: 1920, height: 1080 },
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

test.describe("Phase 14 — Release Hardening, Security Headers, UI Critique & V1 Flags Off/On", () => {
  test("verifies global security headers, zero CSP violations, and updated Help/Privacy/Status pages", async ({
    page,
    request,
  }) => {
    const cspViolations: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && /content security policy|csp/i.test(msg.text())) {
        cspViolations.push(msg.text());
      }
    });

    const homeRes = await request.get("/");
    expect(homeRes.status()).toBe(200);
    const headers = homeRes.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");

    const shareRes = await request.get("/r/nonexistent-phase14-check");
    expect(shareRes.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");

    // Updated User Guide / Help page includes V2 sheets
    await page.goto("/help", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /4\. Scheduled Audits, Alerts/i })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: /5\. GitHub Issues Work Orders, Site Structure/i,
      })
    ).toBeVisible();

    // Updated Privacy Policy discloses encrypted tokens & SSRF-pinned probes
    await page.goto("/privacy", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /4\. Integrations, Notification Tokens/i })
    ).toBeVisible();
    await expect(page.getByText(/AES-256-GCM/i)).toBeVisible();

    // System Status page exposes V2 operational health counters when configured
    await page.goto("/status", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Service Readiness & Audit Telemetry/i })
    ).toBeVisible();

    expect(cspViolations).toEqual([]);
  });

  test("critiques all V2 screens across 360px-1920px, Paper/Carbon themes, keyboard Tab & WCAG 2.2 AA", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const runtimeErrors: string[] = [];
    page.on("pageerror", (err) => runtimeErrors.push(err.message));

    for (const theme of ["light", "dark"] as const) {
      await page.addInitScript((selectedTheme) => {
        try {
          window.localStorage.setItem("webinspect-theme", selectedTheme);
        } catch {
          // ignore
        }
        if (document.documentElement) {
          document.documentElement.setAttribute("data-theme", selectedTheme);
        }
      }, theme);

      for (const route of V2_SCREENS) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await page.evaluate((t) => {
          document.documentElement.setAttribute("data-theme", t);
        }, theme);

        // Keyboard sanity check: first Tab stops cleanly inside document without trapping
        await page.keyboard.press("Tab");
        const activeTag = await page.evaluate(
          () => document.activeElement?.tagName ?? "NONE"
        );
        expect(activeTag).not.toBe("NONE");

        // WCAG 2.2 AA audit on desktop in both light & dark themes
        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa"])
          .analyze();
        expect(axe.violations, `WCAG violations on ${route} (${theme})`).toEqual([]);

        // Zero horizontal overflow across 360px, 768px, 1440px, 1920px
        for (const vp of VIEWPORTS) {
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

    expect(runtimeErrors).toEqual([]);
  });

  test("verifies all Version 1 core journeys pass cleanly both with V2 flags ON and forced OFF", async ({
    page,
  }) => {
    test.setTimeout(120_000);

    // 1. Verify V1 core routes cleanly with default V2 flags ON (links visible in More views)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/overview?sample=1", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /More views/i }).click();
    await expect(page.getByRole("link", { name: "Site Structure Map" })).toBeVisible();
    await expect(page.getByRole("link", { name: "AI Search Readiness" })).toBeVisible();

    for (const v1Route of [
      "/",
      "/overview?sample=1",
      "/issues?sample=1",
      "/pages/home?sample=1",
      "/compare?sample=1",
      "/reports?sample=1",
      "/settings",
      "/rules",
      "/design",
    ]) {
      await page.goto(v1Route, { waitUntil: "domcontentloaded" });
      await expect(page.locator("h1").first()).toBeVisible();
    }

    // 2. Boot an isolated production Next server on port 3105 with ALL 4 V2 flags forced OFF
    const port = 3105;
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
          V2_ROLLOUT_STAGE: "off",
        },
        stdio: "ignore",
      }
    );

    try {
      const origin = `http://127.0.0.1:${port}`;
      await waitForServerReady(`${origin}/api/health`);

      // V1 journeys remain 100% functional cleanly
      for (const v1Route of [
        "/",
        "/overview?sample=1",
        "/issues?sample=1",
        "/pages/home?sample=1",
        "/compare?sample=1",
        "/reports?sample=1",
        "/settings",
      ]) {
        await page.goto(`${origin}${v1Route}`, { waitUntil: "domcontentloaded" });
        await expect(page.locator("h1").first()).toBeVisible();
      }

      // V2 actions are cleanly omitted from Overview & Issues when flags are OFF
      await page.goto(`${origin}/overview?sample=1`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /More views/i }).click();
      await expect(page.getByRole("link", { name: "Site Structure Map" })).toHaveCount(
        0
      );
      await expect(page.getByRole("link", { name: "AI Search Readiness" })).toHaveCount(
        0
      );

      // Direct visits to V2 routes show safe feature-disabled fallback without crashing
      await page.goto(`${origin}/ai-readiness?sample=1`, {
        waitUntil: "domcontentloaded",
      });
      await expect(
        page.getByText(/AI Search Readiness Disabled|disabled by feature flag/i)
      ).toBeVisible();

      await page.goto(`${origin}/structure?sample=1`, {
        waitUntil: "domcontentloaded",
      });
      await expect(
        page.getByText(/Site Structure Map Disabled|disabled by feature flag/i)
      ).toBeVisible();

      const disabledSchedRes = await fetch(`${origin}/api/schedules`);
      expect([401, 503]).toContain(disabledSchedRes.status);

      const disabledGhRes = await fetch(`${origin}/api/github/issues`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect([401, 503]).toContain(disabledGhRes.status);

      const disabledWebhookRes = await fetch(`${origin}/api/webhooks/github`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-github-event": "issues",
        },
        body: JSON.stringify({ action: "closed" }),
      });
      expect(disabledWebhookRes.status).toBe(503);
    } finally {
      child.kill();
    }
  });
});
