import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const VIEWPORT_WIDTHS = [360, 768, 1280, 1920] as const;
const PUBLIC_ROUTES = [
  "/",
  "/overview",
  "/issues",
  "/rules",
  "/history",
  "/sign-in",
] as const;

test.describe("Phase 8 Cross-Browser Responsive, Accessibility, Zoom 200%, Reduced Motion & Perf Budgets", () => {
  test("renders zero horizontal overflow across widths 360px..1920px and 200% zoom", async ({
    page,
  }) => {
    for (const width of VIEWPORT_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of PUBLIC_ROUTES) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1
        );
        expect(overflow, `Horizontal overflow on ${route} at ${width}px`).toBe(false);
      }
    }

    // 200% zoom equivalent (1280px desktop scaled 200% = 640 CSS px viewport)
    await page.setViewportSize({ width: 640, height: 400 });
    for (const route of ["/", "/overview", "/issues", "/rules"] as const) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(overflow, `Overflow at 200% zoom on ${route}`).toBe(false);

      // Verify skip-to-content link receives first keyboard focus cleanly
      await page.keyboard.press("Tab");
      const focusedHref = await page.evaluate(() =>
        document.activeElement?.getAttribute("href")
      );
      expect(focusedHref).toBe("#ledger-main");
    }
  });

  test("honors prefers-reduced-motion and ensures 3D visual does not render or delay initial / LCP", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });

    // Record Web Vitals cleanly on initial load
    await page.addInitScript(() => {
      (window as unknown as { __lcpMs?: number; __cls?: number }).__lcpMs = 0;
      (window as unknown as { __cls?: number }).__cls = 0;
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) {
          (window as unknown as { __lcpMs?: number }).__lcpMs = last.startTime;
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });

      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & {
            value?: number;
            hadRecentInput?: boolean;
          };
          if (!shift.hadRecentInput && shift.value) {
            (window as unknown as { __cls?: number }).__cls =
              ((window as unknown as { __cls?: number }).__cls ?? 0) + shift.value;
          }
        }
      }).observe({ type: "layout-shift", buffered: true });
    });

    await page.goto("/", { waitUntil: "load" });
    await page.waitForTimeout(300);

    // 3D WebGL canvas must NOT mount on initial paint or under reduced-motion
    await expect(page.locator("canvas")).toHaveCount(0);
    await expect(page.getByText(/SITE TOPOLOGY \/\/ STATIC FALLBACK/i)).toBeVisible();

    const vitals = await page.evaluate(() => ({
      lcpMs: (window as unknown as { __lcpMs?: number }).__lcpMs ?? 0,
      cls: (window as unknown as { __cls?: number }).__cls ?? 0,
    }));
    expect(vitals.lcpMs).toBeLessThanOrEqual(3000);
    expect(vitals.cls).toBeLessThanOrEqual(0.05);

    expect(errors).toEqual([]);
  });

  test("passes WCAG 2.2 AA accessibility & semantic landmarks across key screens", async ({
    page,
    browserName,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const route of ["/", "/overview", "/issues", "/rules", "/history"] as const) {
      await page.goto(route, { waitUntil: "load" });
      await expect(page.locator("main#ledger-main:visible").first()).toBeVisible();
      await expect(page.locator("h1:visible").first()).toBeVisible();

      const axe = await new AxeBuilder({ page })
        .setLegacyMode(browserName === "firefox")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations, `Axe violations on ${route}`).toEqual([]);
    }
  });
});
