import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Phase 2 Inspection Ledger, Auth, Routing & RLS Boundaries", () => {
  test("renders minimal landing shell with 5 core destinations, collapsible tools, Sign in header link, and security headers", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    const headers = response?.headers() ?? {};
    expect(headers["x-request-id"]).toBeTruthy();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");

    await expect(page).toHaveTitle(/WebInspect AI/);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Inspect every page. Prove every fix.",
      })
    ).toBeVisible();
    const primaryNav = page.getByRole("navigation", {
      name: "Primary ledger navigation",
    });
    await expect(primaryNav).toBeVisible();
    await expect(primaryNav.getByRole("link")).toHaveCount(5);
    await expect(page.getByRole("button", { name: /Insights & Tools/i })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Team & Automation/i })
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("serves /api/health with phase-2-foundation-data readiness and request ID", async ({
    request,
  }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    expect(response.headers()["x-request-id"]).toBeTruthy();

    const payload = await response.json();
    expect(payload.service).toBe("webinspect-ai");
    expect(payload.phase).toBe("phase-2-foundation-data");
    expect(Array.isArray(payload.readiness)).toBe(true);
    expect(payload.readiness.length).toBeGreaterThanOrEqual(5);

    for (const item of payload.readiness) {
      expect(["configured", "not_measured"]).toContain(item.state);
    }
  });

  test("enforces proxy route protection on private screens and APIs when unauthenticated", async ({
    page,
    request,
  }) => {
    for (const protectedPath of ["/projects", "/settings", "/compare", "/reports"]) {
      await page.goto(protectedPath);
      await expect(page).toHaveURL(
        new RegExp(`/sign-in\\?next=${encodeURIComponent(protectedPath)}`)
      );
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: /Sign in to save inspection history/i,
        })
      ).toBeVisible();
    }

    const projApi = await request.get("/api/projects");
    expect(projApi.status()).toBe(401);

    const accountApi = await request.delete("/api/account");
    expect(accountApi.status()).toBe(401);

    const storageApi = await request.post("/api/storage/signed-url", {
      data: {
        bucket: "audit-reports",
        path: "fake/audit/report.json",
      },
    });
    expect(storageApi.status()).toBe(401);
  });

  test("validates URL intake deterministically, rejects SSRF hosts, and starts check in 1 click", async ({
    page,
  }) => {
    await page.goto("/");

    const input = page.getByLabel("Website address (https://...)");
    const submit = page.getByRole("button", { name: "Check Website" });

    await input.fill("not a url");
    await submit.click();
    await expect(
      page.getByText("The URL syntax could not be parsed as a public domain.")
    ).toBeVisible();

    await input.fill("http://127.0.0.1:3000");
    await submit.click();
    await expect(
      page.getByText(/local, private, or reserved network host/i)
    ).toBeVisible();

    let requestedUrl: string | null = null;
    await page.route("**/api/audits**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as { url?: string };
        requestedUrl = body?.url ?? null;
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            audit: { id: "00000000-0000-4000-8000-000000000001" },
          }),
        });
        return;
      }
      await route.continue();
    });

    await input.fill("https://example.com");
    await submit.click();
    await expect(page).toHaveURL(/\/audit\/00000000-0000-4000-8000-000000000001/);
    expect(requestedUrl).toBe("https://example.com/");
  });

  test("exposes guest quota status (10-page cap) and quiet email/Google sign-in UI", async ({
    page,
    request,
  }) => {
    const guestStatus = await request.get("/api/audits/guest");
    expect(guestStatus.status()).toBe(200);
    const guestJson = await guestStatus.json();
    expect(guestJson.limit).toBe(1);
    expect(guestJson.maxPages).toBe(10);

    await page.goto("/sign-in");
    await expect(
      page.getByRole("button", { name: "Send Magic Sign-In Link" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Continue with Google" })
    ).toBeVisible();

    await page.getByLabel("Email Address").fill("not-an-email");
    await page.getByRole("button", { name: "Send Magic Sign-In Link" }).click();
    await expect(
      page.getByText("Enter a valid email address (for example, auditor@example.com).")
    ).toBeVisible();
  });

  test("supports all tabs, 500-square Page Field, Site Core SVG keyboard nav, and overlays on /design", async ({
    page,
  }) => {
    await page.goto("/design");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "The Inspection Ledger — Tokens, Components & States",
      })
    ).toBeVisible();

    await page.getByRole("tab", { name: "02 Core Components" }).click();
    await page.getByRole("button", { name: "Primary Signal CTA" }).click();
    await expect(
      page.getByText("Sample toast notification: finding saved to ledger.")
    ).toBeVisible();

    await page.getByRole("button", { name: "Open Detail Drawer" }).click();
    const drawer = page.getByRole("dialog", {
      name: /A11Y-004 — Drawer Specimen/i,
    });
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    await page.getByRole("tab", { name: "03 Site Core & Page Field" }).click();
    await expect(
      page.locator("svg[aria-label*='Site Core vertical six-layer health sample']")
    ).toBeVisible();
    const firstLayer = page.getByRole("button", {
      name: /SEO & Indexability, weight 25 percent/i,
    });
    await firstLayer.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByText(/02 \/\/ Performance & Vitals \(25%\)/i)).toBeVisible();

    await page.getByRole("button", { name: "500 pages" }).click();
    await expect(page.locator("button.page-field-cell")).toHaveCount(500);
  });

  test("serves all public ledger screens and returns 404 ledger sheet for unknown routes", async ({
    page,
  }) => {
    const publicRoutes: { path: string; heading: RegExp }[] = [
      { path: "/", heading: /Inspect every page\. Prove every fix\./ },
      { path: "/audit", heading: /Inspection Queue & Crawl Stream/ },
      { path: "/overview", heading: /https:\/\/northwind-press\.example/ },
      { path: "/issues", heading: /Findings & Selector Evidence/ },
      { path: "/issues/A11Y-004", heading: /A11Y-004:/ },
      { path: "/pages/checkout", heading: /^\/checkout$/ },
      { path: "/sign-in", heading: /Sign in to save inspection history/ },
      {
        path: "/design",
        heading: /The Inspection Ledger — Tokens, Components & States/,
      },
    ];

    for (const route of publicRoutes) {
      const response = await page.goto(route.path);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole("heading", { level: 1, name: route.heading })
      ).toBeVisible();
    }

    const notFoundResp = await page.goto("/missing-ledger-sheet-404");
    expect(notFoundResp?.status()).toBe(404);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "No ledger sheet exists at this address.",
      })
    ).toBeVisible();
  });

  test("passes WCAG 2.2 AA axe-core checks on /, /design, and /sign-in in Paper and Carbon themes", async ({
    page,
  }) => {
    for (const route of ["/", "/design", "/sign-in"]) {
      await page.goto(route);

      const lightResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(lightResults.violations, `Light mode violations on ${route}`).toEqual([]);

      await page.getByRole("button", { name: /switch surface theme/i }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await page.waitForTimeout(300);

      const darkResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(darkResults.violations, `Dark mode violations on ${route}`).toEqual([]);

      await page.getByRole("button", { name: /switch surface theme/i }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await page.waitForTimeout(300);
    }
  });

  test("has zero horizontal overflow at 390px, 768px, and 1440px across key routes", async ({
    page,
  }) => {
    const widths = [390, 768, 1440];
    const routes = ["/", "/design", "/overview", "/issues", "/sign-in"];

    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      for (const route of routes) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth > document.documentElement.clientWidth
        );
        expect(overflow, `Horizontal overflow at ${width}px on ${route}`).toBe(false);
      }
    }
  });
});
