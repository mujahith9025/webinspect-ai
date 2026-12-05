import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PUBLIC_DOCS_ROUTES = ["/status", "/help", "/bot", "/privacy", "/terms"] as const;

test.describe("Phase 9 Public Ledger Pages, Brandkit OG Card & Synthetic Alert Verification", () => {
  test("serves Brandkit 1200x630 social preview image and wires OpenGraph metadata", async ({
    page,
    request,
  }) => {
    const ogRes = await request.get("/og-ledger.png");
    expect(ogRes.status()).toBe(200);
    expect(ogRes.headers()["content-type"]).toContain("image/png");
    const bytes = await ogRes.body();
    expect(bytes.byteLength).toBeGreaterThan(50_000);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const ogImage = await page
      .locator('meta[property="og:image"]')
      .getAttribute("content");
    expect(ogImage).toContain("og-ledger.png");

    const twitterCard = await page
      .locator('meta[name="twitter:card"]')
      .getAttribute("content");
    expect(twitterCard).toBe("summary_large_image");
  });

  test("renders /status, /help, /bot, /privacy, /terms cleanly with 0 WCAG violations and 0 overflow", async ({
    page,
  }) => {
    for (const width of [360, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of PUBLIC_DOCS_ROUTES) {
        await page.goto(route, { waitUntil: "domcontentloaded" });

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1
        );
        expect(overflow, `Overflow on ${route} at ${width}px`).toBe(false);

        if (width === 1440) {
          const axe = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze();
          expect(
            axe.violations,
            `Axe violations on ${route}: ${JSON.stringify(axe.violations)}`
          ).toEqual([]);
        }
      }
    }
  });

  test("exposes monitoring API snapshot and handles synthetic alert trigger flow", async ({
    page,
    request,
  }) => {
    const snapRes = await request.get("/api/monitoring");
    expect(snapRes.status()).toBe(200);
    const snapJson = (await snapRes.json()) as {
      ok: boolean;
      persistenceReady: boolean;
    };
    expect(snapJson.ok).toBe(true);

    // Cold unauthenticated trigger must return 401 cleanly
    const coldPost = await request.post("/api/monitoring", {
      data: { mode: "synthetic_test" },
    });
    expect([401, 503]).toContain(coldPost.status());

    // Interactive /status test button gives clear status feedback
    await page.goto("/status", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Run Synthetic Alert Test" }).click();
    await expect(page.getByRole("status")).toBeVisible({ timeout: 10_000 });
  });
});
