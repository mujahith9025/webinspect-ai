import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Phase 1 Inspection Ledger Design System", () => {
  test("renders landing screen with intake, 3D/SVG wireframe sitemap, SAMPLE report, and health readiness", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(page).toHaveTitle(/WebInspect AI/);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Inspect every page. Prove every fix.",
      })
    ).toBeVisible();
    await expect(
      page.getByText("SAMPLE REPORT — ILLUSTRATIVE FIXTURE (NOT A LIVE CRAWL)")
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Live Environment & Service Checks" })
    ).toBeVisible();
  });

  test("serves /api/health with phase-1-design-system readiness and no false pass", async ({
    request,
  }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);

    const payload = await response.json();
    expect(payload.service).toBe("webinspect-ai");
    expect(payload.phase).toBe("phase-1-design-system");
    expect(Array.isArray(payload.readiness)).toBe(true);
    expect(payload.readiness.length).toBeGreaterThanOrEqual(4);

    for (const item of payload.readiness) {
      expect(["configured", "not_measured"]).toContain(item.state);
    }
  });

  test("validates URL intake deterministically with plain-language next actions", async ({
    page,
  }) => {
    await page.goto("/");

    const input = page.getByLabel("Target URL (http / https)");
    const submit = page.getByRole("button", { name: "Validate Target" });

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

    await input.fill("https://example.com");
    await submit.click();
    await expect(page.getByText("TARGET: https://example.com/")).toBeVisible();
  });

  test("supports all tabs, 500-square Page Field, Site Core SVG keyboard navigation, and overlays on /design", async ({
    page,
  }) => {
    await page.goto("/design");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "The Inspection Ledger — Tokens, Components & States",
      })
    ).toBeVisible();

    // Tab 02: Core Components + Drawer + Toast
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

    // Tab 03: Site Core & Page Field up to 500 squares + keyboard arrow check
    await page.getByRole("tab", { name: "03 Site Core & Page Field" }).click();
    await expect(
      page.locator("svg[aria-label*='Site Core vertical six-layer health sample']")
    ).toBeVisible();
    const firstLayer = page.getByRole("button", {
      name: /SEO & Indexability, weight 25 percent/i,
    });
    await firstLayer.focus();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByText(/02 \/\/ Performance & Vitals \(25%\)/i)
    ).toBeVisible();

    await page.getByRole("button", { name: "500 pages" }).click();
    const cells = page.locator("button.page-field-cell");
    await expect(cells).toHaveCount(500);

    // Tab 04: States & Error Microcopy
    await page.getByRole("tab", { name: "04 States & Error Microcopy" }).click();
    await expect(page.getByText("EMPTY STATE")).toBeVisible();
  });

  test("serves all 12 Phase 1 screens and returns 404 ledger sheet for unknown routes", async ({
    page,
  }) => {
    const routes: { path: string; heading: RegExp }[] = [
      { path: "/", heading: /Inspect every page\. Prove every fix\./ },
      { path: "/audit", heading: /Inspection Queue & Crawl Stream/ },
      { path: "/overview", heading: /https:\/\/northwind-press\.example/ },
      { path: "/issues", heading: /Findings & Selector Evidence/ },
      { path: "/issues/A11Y-004", heading: /A11Y-004:/ },
      { path: "/pages/checkout", heading: /^\/checkout$/ },
      { path: "/compare", heading: /Run 003 vs\. Run 004/ },
      { path: "/reports", heading: /Print Cover, Markdown & JSON/ },
      { path: "/projects", heading: /Inspected Projects/ },
      { path: "/settings", heading: /Ledger Preferences & Integration Status/ },
      { path: "/sign-in", heading: /Sign in to save inspection history/ },
      { path: "/design", heading: /The Inspection Ledger — Tokens, Components & States/ },
    ];

    for (const route of routes) {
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

  test("supports keyboard navigation and Paper/Carbon theme toggle", async ({
    page,
  }) => {
    await page.goto("/");

    const toggle = page.getByRole("button", {
      name: /switch surface theme/i,
    });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await page.keyboard.press("Space");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("passes WCAG 2.2 AA axe-core checks on / and /design in both Paper and Carbon themes", async ({
    page,
  }) => {
    for (const route of ["/", "/design"]) {
      await page.goto(route);

      const lightResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(lightResults.violations, `Light mode violations on ${route}`).toEqual([]);

      await page
        .getByRole("button", { name: /switch surface theme/i })
        .click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await page.waitForTimeout(300);

      const darkResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(darkResults.violations, `Dark mode violations on ${route}`).toEqual([]);

      await page
        .getByRole("button", { name: /switch surface theme/i })
        .click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await page.waitForTimeout(300);
    }
  });

  test("has zero horizontal overflow at 390px, 768px, and 1440px across key routes", async ({
    page,
  }) => {
    const widths = [390, 768, 1440];
    const routes = ["/", "/design", "/overview", "/issues", "/reports"];

    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      for (const route of routes) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth
        );
        expect(overflow, `Horizontal overflow at ${width}px on ${route}`).toBe(
          false
        );
      }
    }
  });
});
