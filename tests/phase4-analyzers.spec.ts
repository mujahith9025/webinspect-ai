import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { LIGHTHOUSE_ENGINE_VERSION, SCORING_VERSION } from "../src/analyzers/contracts";
import { createInitialCheckpoint } from "../src/features/crawler/discovery";
import { createSupabaseAuditStore } from "../src/features/crawler/jobs";
import { runCrawlToCompletion } from "../src/features/crawler/runner";
import {
  GUEST_COOKIE_NAME,
  hashGuestTokenId,
  signGuestTokenCookie,
} from "../src/features/guest/quota";

function readLocalEnvIfPresent(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  const result: Record<string, string> = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      result[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  }
  return result;
}

async function startPhase4FixtureServer(): Promise<{
  baseUrl: string;
  port: number;
  close: () => Promise<void>;
}> {
  let port = 0;
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const origin = `http://127.0.0.1:${port}`;

    if (reqUrl.pathname === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`);
      return;
    }

    if (reqUrl.pathname === "/sitemap.xml") {
      res.writeHead(200, { "content-type": "application/xml; charset=utf-8" });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url></urlset>`
      );
      return;
    }

    if (reqUrl.pathname === "/broken-404") {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Missing");
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />
          <title>Tiny Title</title>
        </head>
        <body style="background:#FAF9F6;color:#161615;">
          <h1>Phase 4 Visual &amp; Rule Defect Fixture</h1>
          <p>Lorem ipsum placeholder text for defect detection alongside missing canonical and unlabeled controls.</p>
          <form>
            <input type="text" placeholder="No label input" />
            <button type="submit" style="width:20px;height:20px;padding:0;outline:none;"><svg width="10" height="10"></svg></button>
          </form>
          <a href="/broken-404">Broken Link</a>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

test.describe("Phase 4 Rule Library, Six Live Ledger Lines & Evidence UI", () => {
  test("serves /rules plain-language Rule Library with filters, search, WCAG 2.2 AA & 0 overflow", async ({
    page,
  }) => {
    await page.goto("/rules");
    await expect(
      page.getByRole("heading", { level: 1, name: "Inspection Rule Library" })
    ).toBeVisible();
    await expect(page.getByText(/52 REGISTERED RULES/i)).toBeVisible();

    await page.getByRole("button", { name: "Passive Security" }).click();
    await expect(page.getByText(/SEC-001/)).toBeVisible();
    await expect(page.getByText(/UNSCORED INFORMATIONAL/i).first()).toBeVisible();

    await page.getByRole("button", { name: "All Rules" }).click();
    await page.getByLabel("Filter by rule ID, category, or keyword").fill("LNK-011");
    await expect(
      page.getByText(/Bot-blocked external link marked unverified/i)
    ).toBeVisible();

    await page.getByLabel("Filter by rule ID, category, or keyword").fill("");

    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow, `Overflow on /rules at ${width}px`).toBe(false);
    }
  });

  test("populates all six analyzer ledger lines + highlighted snippet & screenshot evidence box on /audit/[auditId]", async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const localEnv = readLocalEnvIfPresent();
    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? localEnv.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SECRET_KEY ?? localEnv.SUPABASE_SECRET_KEY;
    const guestSecret = process.env.GUEST_TOKEN_SECRET ?? localEnv.GUEST_TOKEN_SECRET;

    test.skip(
      !supabaseUrl || !serviceKey || !guestSecret,
      "Requires Supabase secret credentials for live analyzer & screenshot UI verification."
    );

    const fixture = await startPhase4FixtureServer();
    const admin = createClient(supabaseUrl!, serviceKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const tokenId = crypto.randomBytes(24).toString("base64url");
    const tokenHash = hashGuestTokenId(tokenId);
    let projectId: string | null = null;
    let uploadedPaths: string[] = [];

    try {
      const { data: project, error: projErr } = await admin
        .from("projects")
        .insert({
          name: "phase4-analyzer-e2e",
          origin: fixture.baseUrl,
          normalized_host: "127.0.0.1",
          is_guest: true,
          guest_token_hash: tokenHash,
        })
        .select("id")
        .single();
      expect(projErr).toBeNull();
      projectId = project!.id as string;

      const { data: audit, error: auditErr } = await admin
        .from("audits")
        .insert({
          project_id: projectId,
          target_url: `${fixture.baseUrl}/`,
          status: "queued",
          progress: 0,
          scoring_version: SCORING_VERSION,
          lighthouse_version: LIGHTHOUSE_ENGINE_VERSION,
          is_guest: true,
          guest_token_hash: tokenHash,
          max_pages: 10,
          max_depth: 5,
        })
        .select("*")
        .single();
      expect(auditErr).toBeNull();
      const auditId = audit!.id as string;

      const store = createSupabaseAuditStore(admin, {
        enableRealtimeBroadcast: false,
      });
      await store.ensureJobForAudit(
        audit as Parameters<typeof store.ensureJobForAudit>[0],
        createInitialCheckpoint(`${fixture.baseUrl}/`, fixture.baseUrl)
      );

      const final = await runCrawlToCompletion({
        store,
        auditId,
        workerId: "phase4-e2e-runner",
        batchSize: 5,
        collectRenderedTelemetry: true,
        runAnalyzers: true,
        guardOptions: {
          allowLoopbackForTestOnly: true,
          allowedTestPorts: [fixture.port],
        },
        limits: { maxPages: 10, maxDepth: 5, perHostDelayMs: 50 },
      });

      expect(final.completed).toBe(true);

      const persistedPages = await store.listPages(auditId);
      uploadedPaths = persistedPages
        .map((p) => p.screenshot_path)
        .filter((p): p is string => Boolean(p));

      const context = await browser.newContext();
      const baseURL =
        process.env.PLAYWRIGHT_BASE_URL ??
        `http://127.0.0.1:${Number(process.env.PORT ?? 3100)}`;
      await context.addCookies([
        {
          name: GUEST_COOKIE_NAME,
          value: signGuestTokenCookie(tokenId, guestSecret!),
          domain: new URL(baseURL).hostname,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      const page = await context.newPage();
      await page.goto(`/audit/${auditId}`);

      await expect(page.getByText(/SIX ANALYZER LEDGER LINES/i)).toBeVisible();
      await expect(page.getByText(/SEO & Indexability/i).first()).toBeVisible();
      await expect(page.getByText(/Performance & Vitals/i).first()).toBeVisible();
      await expect(page.getByText(/NOT MEASURED · PSI UNAVAILABLE/i)).toBeVisible();
      await expect(
        page.getByText(/Basic Security Hygiene \(Passive Header Checks\)/i)
      ).toBeVisible();

      // Expand Accessibility findings and select A11Y-004 with <mark> snippet highlight & bounding-box screenshot
      const a11yLine = page
        .locator("div.p-4")
        .filter({ hasText: "03Accessibility (WCAG 2.2 AA)" })
        .first();
      const a11yInspectBtn = a11yLine.getByRole("button", { name: /Inspect \(/ });
      if ((await a11yInspectBtn.count()) > 0) {
        await a11yInspectBtn.click();
      }
      await page
        .locator("div")
        .filter({ hasText: "A11Y-004" })
        .getByRole("button", { name: "Show Proof" })
        .first()
        .click();

      // Verify snippet <mark> element highlight & captured screenshot render cleanly
      await expect(page.locator("pre code mark").first()).toBeVisible();
      const screenshotImg = page.locator('img[alt*="Captured page screenshot"]');
      await expect(screenshotImg).toBeVisible();
      const loadedWidth = await screenshotImg.evaluate(
        (el: HTMLImageElement) => el.naturalWidth
      );
      expect(loadedWidth).toBeGreaterThan(0);

      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations).toEqual([]);

      await context.close();
    } finally {
      if (uploadedPaths.length > 0) {
        await admin.storage.from("audit-screenshots").remove(uploadedPaths);
      }
      if (projectId) {
        await admin.from("projects").delete().eq("id", projectId);
      }
      await fixture.close();
    }
  });
});
