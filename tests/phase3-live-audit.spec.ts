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
import { runCrawlStep } from "../src/features/crawler/runner";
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

async function startFixtureSite(): Promise<{
  baseUrl: string;
  port: number;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end(
        [
          "User-agent: *",
          "Disallow: /private",
          "Crawl-delay: 0.2",
          `Sitemap: http://127.0.0.1:${(server.address() as AddressInfo).port}/sitemap.xml`,
        ].join("\n")
      );
      return;
    }

    if (reqUrl.pathname === "/sitemap.xml") {
      const p = (server.address() as AddressInfo).port;
      res.writeHead(200, { "content-type": "application/xml; charset=utf-8" });
      res.end(
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          `  <url><loc>http://127.0.0.1:${p}/</loc></url>`,
          `  <url><loc>http://127.0.0.1:${p}/legacy</loc></url>`,
          `  <url><loc>http://127.0.0.1:${p}/spa</loc></url>`,
          `  <url><loc>http://127.0.0.1:${p}/private/secret</loc></url>`,
          "</urlset>",
        ].join("\n")
      );
      return;
    }

    if (reqUrl.pathname === "/legacy") {
      res.writeHead(302, { location: "/guide" });
      res.end("Redirecting");
      return;
    }

    if (reqUrl.pathname === "/guide") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "x-robots-tag": "index, follow",
      });
      res.end(`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <title>Crawl Guide Target</title>
            <meta name="description" content="Static crawlable guide page after 302 redirect." />
          </head>
          <body>
            <h1>Guide Documentation</h1>
            <p>Static content returned reliably without requiring client JavaScript hydration and containing plenty of visible words for analysis checks.</p>
            <img src="/logo.png" alt="Guide mark" width="120" height="40" />
            <a href="/?utm_source=test&fbclid=xyz">Home Clean</a>
          </body>
        </html>`);
      return;
    }

    if (reqUrl.pathname === "/spa") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <title>JS Hydrated App</title>
            <meta name="viewport" content="width=device-width, initial-scale=1" />
          </head>
          <body>
            <div id="root"></div>
            <noscript>Please enable JavaScript to view this app.</noscript>
            <script>
              const root = document.getElementById("root");
              root.innerHTML = "<h1>Hydrated JS View</h1><p>This client-rendered application content was populated after JavaScript execution with real semantic copy.</p><a href='/'>Return Seed</a>";
              fetch("http://169.254.169.254/latest/meta-data/").catch(() => {});
            </script>
          </body>
        </html>`);
      return;
    }

    if (reqUrl.pathname === "/private/secret") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><body><h1>Secret Must Never Crawl</h1></body></html>");
      return;
    }

    if (reqUrl.pathname === "/logo.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end("PNG");
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>Local Fixture Seed</title>
          <meta name="description" content="Fixture home page linking valid pages, redirects, traps, and disallowed paths." />
          <link rel="canonical" href="/" />
        </head>
        <body>
          <h1>Fixture Home</h1>
          <p>Primary landing page containing sufficient descriptive text so static extraction succeeds immediately without unnecessary headless browser fallback.</p>
          <a href="/legacy">Redirecting Guide</a>
          <a href="/spa">JS SPA Page</a>
          <a href="/private/secret">Disallowed Route</a>
          <a href="/calendar/2031/08/19">Calendar Loop</a>
          <a href="/catalog?sort=asc&filter=blue&view=grid&page=25">Filter Loop</a>
          <img src="/logo.png" alt="Logo" width="80" height="80" />
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    port: address.port,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

test.describe("Phase 3 URL Guard, Job Pipeline & Live Realtime UI", () => {
  test("blocks SSRF hosts, credentials, and disallowed ports on HTTP intake and shows clear reason on /audit", async ({
    page,
    request,
  }) => {
    const blockedPayloads = [
      "http://127.0.0.1:8080",
      "http://169.254.169.254/latest/meta-data/",
      "https://user:pass@example.com",
      "https://example.com:8443/admin",
    ];

    for (const target of blockedPayloads) {
      const apiResp = await request.post("/api/audits/guest", {
        data: { url: target },
      });
      expect(apiResp.status()).toBe(400);
      const payload = await apiResp.json();
      expect(payload.happened).toBeTruthy();
    }

    await page.goto("/audit");
    expect(await page.locator("progress, [role='progressbar']").count()).toBe(0);

    const urlField = page.getByLabel("Target Public URL");
    await urlField.fill("http://169.254.169.254/latest/meta-data/");
    await page.getByRole("button", { name: "Start Live Audit" }).click();
    await expect(
      page.getByText(/local, private, or reserved network host/i)
    ).toBeVisible();
  });

  test("executes local fixture crawl with kill-mid-run resume (no duplicates) and renders live PageField + mono log on /audit/[auditId]", async ({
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
      "Requires Supabase secret credentials for live database & Realtime E2E verification."
    );

    const fixture = await startFixtureSite();
    const admin = createClient(supabaseUrl!, serviceKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const tokenId = crypto.randomBytes(24).toString("base64url");
    const tokenHash = hashGuestTokenId(tokenId);
    let projectId: string | null = null;

    try {
      const { data: project, error: projErr } = await admin
        .from("projects")
        .insert({
          name: "phase3-e2e-fixture",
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
        enableRealtimeBroadcast: true,
      });
      await store.ensureJobForAudit(
        audit as Parameters<typeof store.ensureJobForAudit>[0],
        createInitialCheckpoint(`${fixture.baseUrl}/`, fixture.baseUrl)
      );

      const guardOptions = {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [fixture.port],
      };

      // Step 1: Process first 2 URLs, then simulate crashed worker via expired lease
      const step1 = await runCrawlStep({
        store,
        auditId,
        workerId: "e2e-worker-1",
        batchSize: 2,
        guardOptions,
        limits: { maxPages: 10, maxDepth: 5, perHostDelayMs: 50 },
      });
      expect(step1.pagesCrawled).toBeGreaterThanOrEqual(2);
      expect(step1.completed).toBe(false);

      await admin
        .from("audit_jobs")
        .update({
          lease_owner: "crashed-worker",
          lease_until: "2020-01-01T00:00:00.000Z",
          next_retry_at: null,
        })
        .eq("audit_id", auditId);

      const reclaimed = await store.reclaimStaleJobs(new Date().toISOString());
      expect(reclaimed.reclaimedToQueued).toBeGreaterThanOrEqual(1);

      // Open /audit/[auditId] MID-RUN before Worker 2 finishes to verify live Supabase Realtime updates
      const context = await browser.newContext();
      const baseURL =
        process.env.PLAYWRIGHT_BASE_URL ??
        `http://127.0.0.1:${Number(process.env.PORT ?? 3100)}`;
      const cookieDomain = new URL(baseURL).hostname;

      await context.addCookies([
        {
          name: GUEST_COOKIE_NAME,
          value: signGuestTokenCookie(tokenId, guestSecret!),
          domain: cookieDomain,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      const page = await context.newPage();
      // Hold browser auto-step noop so Worker 2 drives completion via allowLoopbackForTestOnly while UI listens on Realtime
      await page.route("**/api/audits/*/step", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ completed: false }),
        })
      );
      await page.goto(`/audit/${auditId}`);

      await expect(
        page.getByRole("heading", { level: 1, name: `${fixture.baseUrl}/` })
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Cancel Audit" })).toBeVisible();
      await expect(page.getByText(/REALTIME CONNECTED/i)).toBeVisible({
        timeout: 15_000,
      });

      // Step 2: Second worker resumes cleanly in background while browser listens via Supabase Realtime
      let safety = 0;
      let latest = step1;
      while (!latest.completed && safety < 10) {
        latest = await runCrawlStep({
          store,
          auditId,
          workerId: "e2e-worker-2",
          batchSize: 5,
          guardOptions,
          limits: { maxPages: 10, maxDepth: 5, perHostDelayMs: 50 },
        });
        safety += 1;
      }
      expect(latest.completed).toBe(true);
      expect(latest.status).toBe("done");

      // Verify exact DB persistence without duplicate URLs and verify JS fallback + robots exclusion
      const { data: persistedPages } = await admin
        .from("pages")
        .select("url, path, render_mode, http_status, title")
        .eq("audit_id", auditId);

      const urls = (persistedPages ?? []).map((p) => p.url as string);
      expect(new Set(urls).size).toBe(urls.length);
      expect(urls.some((u) => u.includes("/private/secret"))).toBe(false);
      expect(urls.some((u) => u.includes("/calendar/2031"))).toBe(false);
      expect(urls.some((u) => u.includes("page=25"))).toBe(false);

      const spaRow = (persistedPages ?? []).find((p) =>
        String(p.path).startsWith("/spa")
      );
      expect(spaRow?.render_mode).toBe("browser");

      const guideRow = (persistedPages ?? []).find(
        (p) => String(p.path) === "/guide" || String(p.path) === "/legacy"
      );
      expect(guideRow?.title).toBe("Crawl Guide Target");

      // Confirm live browser UI transitioned to STAGE: done via Supabase Realtime without reload
      await expect(
        page.getByText(/STAGE: done · \d+ CRAWLED · \d+ DISCOVERED/i)
      ).toBeVisible({ timeout: 15_000 });
      // Confirm NO fake progress bars exist
      expect(await page.locator("progress, [role='progressbar']").count()).toBe(0);

      // Click /spa square in PageField and confirm browser render mode evidence appears
      await page.locator("button.page-field-cell[title*='/spa']").first().click();
      await expect(page.getByText(/ROUTE EVIDENCE: \/spa/i)).toBeVisible();
      await expect(page.getByText(/RENDER MODE:\s*browser/i)).toBeVisible();

      // Confirm monospace activity log displays recovery/extraction events
      await expect(page.getByText(/MONO ACTIVITY LOG/i)).toBeVisible();
      await expect(
        page.getByText(/Reclaimed|Cleared expired worker lease/i).first()
      ).toBeVisible();

      await expect(page.getByRole("link", { name: "New Inspection" })).toBeVisible();

      // Accessibility & mobile overflow checks
      const axeResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axeResults.violations).toEqual([]);

      await page.setViewportSize({ width: 390, height: 844 });
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);

      await context.close();
    } finally {
      if (projectId) {
        await admin.from("projects").delete().eq("id", projectId);
      }
      await fixture.close();
    }
  });
});
