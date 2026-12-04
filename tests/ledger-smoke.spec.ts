import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("WebInspect AI — Phase 0 Inspection Ledger", () => {
  test("renders Inspection Ledger shell with zero runtime errors and honest not-measured states", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];

    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });

    await page.goto("/");

    await expect(page).toHaveTitle(/WebInspect AI/);
    await expect(
      page.getByRole("heading", { level: 1, name: "WebInspect AI" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Inspect a Website URL" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Weighted Six-Layer Health Core",
      })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Crawled Route Matrix" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Evidence & Contract Ledger",
      })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Live Environment & Service Checks",
      })
    ).toBeVisible();

    await expect(page.getByText("Not measured").first()).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("health API reports real runtime metadata without mock passes", async ({
    request,
  }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);

    const payload = (await response.json()) as {
      service: string;
      phase: string;
      runtime: string;
      checkedAt: string;
      readiness: Array<{ id: string; state: string; detail: string }>;
    };

    expect(payload.service).toBe("webinspect-ai");
    expect(payload.phase).toBe("phase-0-foundation");
    expect(payload.runtime).toBe("nodejs");
    expect(Number.isNaN(Date.parse(payload.checkedAt))).toBe(false);
    expect(payload.readiness.length).toBeGreaterThanOrEqual(4);
    for (const item of payload.readiness) {
      expect(["configured", "not_measured"]).toContain(item.state);
    }
  });

  test("validates URL intake deterministically", async ({ page }) => {
    await page.goto("/");

    const input = page.getByLabel("Target URL (http / https)");
    const submit = page.getByRole("button", { name: "Validate Target" });

    await input.fill("not a url");
    await submit.click();
    await expect(
      page.getByText(/Enter a valid public domain name|Malformed URL/)
    ).toBeVisible();

    await input.fill("https://example.com");
    await submit.click();
    await expect(page.getByText("TARGET: https://example.com/")).toBeVisible();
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

  test("passes WCAG 2.2 AA axe-core checks in both Paper and Carbon themes", async ({
    page,
  }) => {
    await page.goto("/");

    const lightResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(lightResults.violations).toEqual([]);

    await page
      .getByRole("button", { name: /switch surface theme/i })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const darkResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(darkResults.violations).toEqual([]);
  });

  test("has zero horizontal overflow at 360px mobile and 1440px desktop", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/");

    const mobileOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(mobileOverflow).toBe(false);

    await page.setViewportSize({ width: 1440, height: 900 });
    const desktopOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(desktopOverflow).toBe(false);
  });
});
