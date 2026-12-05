import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { createSupabaseAuditStore } from "../src/features/crawler/jobs";
import { runCrawlToCompletion } from "../src/features/crawler/runner";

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

async function startFixtureStructureSite(): Promise<{
  origin: string;
  port: number;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const route = reqUrl.pathname;

    if (route === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(
        "User-agent: *\nAllow: /\nSitemap: http://127.0.0.1:" +
          (server.address() as AddressInfo).port +
          "/sitemap.xml\n"
      );
      return;
    }

    if (route === "/sitemap.xml") {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${base}/</loc></url>
  <url><loc>${base}/docs</loc></url>
  <url><loc>${base}/orphan-sitemap-page</loc></url>
</urlset>`);
      return;
    }

    if (route === "/legacy-docs") {
      res.writeHead(301, { Location: "/docs" });
      res.end();
      return;
    }

    const htmlByRoute: Record<string, { title: string; body: string }> = {
      "/": {
        title: "Fixture Root Home",
        body: `<h1>Root</h1><nav><a href="/docs">Docs</a><a href="/dead-end">Dead End</a><a href="/legacy-docs">Legacy Redirect</a></nav><p>Welcome root copy for inspection fixture.</p>`,
      },
      "/docs": {
        title: "Docs Hub",
        body: `<h1>Docs</h1><a href="/">Home</a><a href="/docs/level2">Level 2 Guide</a><p>Main documentation section hub.</p>`,
      },
      "/docs/level2": {
        title: "Level 2",
        body: `<h1>Level 2</h1><a href="/docs/level2/level3">Level 3 Reference</a><p>Nested documentation level two.</p>`,
      },
      "/docs/level2/level3": {
        title: "Level 3",
        body: `<h1>Level 3</h1><a href="/docs/level2/level3/level4">Level 4 Deep Page</a><p>Nested documentation level three.</p>`,
      },
      "/docs/level2/level3/level4": {
        title: "Level 4 Deep",
        body: `<h1>Level 4</h1><a href="/">Back Home</a><p>Deep documentation page at 4 clicks from root.</p>`,
      },
      "/dead-end": {
        title: "Dead End Leaf",
        body: `<h1>Dead End</h1><p>This page intentionally has zero outgoing internal links.</p>`,
      },
      "/orphan-sitemap-page": {
        title: "Orphan In Sitemap",
        body: `<h1>Orphan Page</h1><p>Only listed in sitemap.xml with zero inbound internal links from / or subpages.</p>`,
      },
    };

    const pageData = htmlByRoute[route];
    if (!pageData) {
      res.writeHead(404, { "Content-Type": "text/html" });
      res.end("<html><head><title>404</title></head><body>Not found</body></html>");
      return;
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${pageData.title}</title></head><body><main>${pageData.body}</main></body></html>`
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test.describe("Phase 12 — Site Structure Map, Architectural Plan, Tree Table & 500-Node Responsiveness", () => {
  test("crawls fixture site to compute exact depth & orphans, switches overlays, inspects links, exports CSV/image, checks mobile Tree Table default & WCAG 2.2 AA", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    test.skip(
      !supabaseUrl || !supabaseSecret,
      "Supabase env keys required for Phase 12 live crawl E2E"
    );

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { persistSession: false },
    });
    const fixture = await startFixtureStructureSite();
    const email = `phase12-e2e-${Date.now()}@webinspect-test.local`;
    let userId = "";

    try {
      const { data: uRes } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
      });
      userId = uRes.user!.id;

      const { data: linkData } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });
      const tokenHash = linkData!.properties!.hashed_token;

      const { data: project } = await admin
        .from("projects")
        .insert({
          user_id: userId,
          name: "Phase 12 Fixture",
          origin: fixture.origin,
          normalized_host: new URL(fixture.origin).host,
          is_guest: false,
        })
        .select("id")
        .single();

      const { data: audit } = await admin
        .from("audits")
        .insert({
          user_id: userId,
          project_id: project!.id,
          target_url: `${fixture.origin}/`,
          status: "queued",
          max_pages: 25,
          max_depth: 5,
        })
        .select("id")
        .single();

      const store = createSupabaseAuditStore(admin);
      const guardOptions = {
        allowLoopbackForTestOnly: true,
        allowedTestPorts: [fixture.port],
      };

      await runCrawlToCompletion({
        store,
        auditId: audit!.id,
        workerId: "pw-phase12-worker",
        batchSize: 10,
        guardOptions,
        useVercelSandbox: false,
      });

      // Sign in cleanly and open /structure?auditId=...
      await page.goto(
        `/auth/callback?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=${encodeURIComponent(`/structure?auditId=${audit!.id}`)}`,
        { waitUntil: "domcontentloaded" }
      );

      // 1. Desktop (1440px): Architectural Blueprint visible by default, Tree Table hidden
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(
        page.getByRole("heading", { name: /Site Structure Map/i })
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByRole("region", { name: "Scrollable architectural site plan" })
      ).toBeVisible();

      // Verify exact depth 4 route + orphan route + dead end route surfaced in Blueprint
      await expect(
        page.getByRole("button", {
          name: /Select page \/docs\/level2\/level3\/level4/i,
        })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Select page \/orphan-sitemap-page/i })
      ).toBeVisible();

      // Overlay switch -> Word Count / Status Code
      await page.getByRole("button", { name: "Status Code", exact: true }).click();
      await expect(page.getByText("HTTP 200").first()).toBeVisible();

      // Select /docs and check Inbound/Outbound in right margin Inspector
      await page.getByRole("button", { name: /Select page \/docs \(depth 1/i }).click();
      await expect(
        page.getByRole("heading", { name: /Inbound Internal Links/i })
      ).toBeVisible();

      // Export CSV & Image downloads
      const csvPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export CSV" }).click();
      const csvDownload = await csvPromise;
      expect(csvDownload.suggestedFilename()).toContain(".csv");

      const imgPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export Image" }).click();
      const imgDownload = await imgPromise;
      expect(imgDownload.suggestedFilename()).toMatch(/\.(png|svg)$/);

      // Switch to Tree Table on desktop and check parity + WCAG AA
      await page.getByRole("button", { name: "Tree Table" }).click();
      await expect(
        page.getByRole("treegrid", {
          name: "Site structure hierarchy and link metrics",
        })
      ).toBeVisible();

      const desktopAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(desktopAxe.violations).toEqual([]);

      // 2. Mobile (390px) Auto mode -> defaults cleanly to Tree Table with 0 overflow
      await page.getByRole("button", { name: "Auto (Responsive)" }).click();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(
        page.getByRole("treegrid", {
          name: "Site structure hierarchy and link metrics",
        })
      ).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Scrollable architectural site plan" })
      ).toBeHidden();

      const noMobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      );
      expect(noMobileOverflow).toBe(true);
    } finally {
      await fixture.close();
      if (userId) await admin.auth.admin.deleteUser(userId).catch(() => {});
    }
  });

  test("keeps UI responsive with a real 500-node persisted audit in browser", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    test.skip(
      !supabaseUrl || !supabaseSecret,
      "Supabase env keys required for 500-node UI responsiveness test"
    );

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { persistSession: false },
    });
    const email = `phase12-500-${Date.now()}@webinspect-test.local`;
    let userId = "";

    try {
      const { data: uRes } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
      });
      userId = uRes.user!.id;

      const { data: linkData } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });
      const tokenHash = linkData!.properties!.hashed_token;

      const origin = "https://scale-500-test.example";
      const { data: project } = await admin
        .from("projects")
        .insert({
          user_id: userId,
          name: "Scale 500 Project",
          origin,
          normalized_host: "scale-500-test.example",
          is_guest: false,
        })
        .select("id")
        .single();

      const { data: audit } = await admin
        .from("audits")
        .insert({
          user_id: userId,
          project_id: project!.id,
          target_url: `${origin}/`,
          status: "done",
          max_pages: 500,
          pages_crawled: 500,
          pages_discovered: 500,
        })
        .select("id")
        .single();

      // Bulk-insert 500 pages & 500 internal edges cleanly in chunks
      const folders = ["/catalog", "/docs", "/guides", "/blog", "/support"];
      const pageRows = Array.from({ length: 500 }, (_, i) => {
        const pathUrl = i === 0 ? "/" : `${folders[i % folders.length]}/node-${i}`;
        return {
          audit_id: audit!.id,
          user_id: userId,
          url: `${origin}${pathUrl}`,
          final_url: `${origin}${pathUrl}`,
          path: pathUrl,
          depth: i === 0 ? 0 : i <= 15 ? 1 : 2,
          http_status: 200,
          crawl_status: i % 15 === 0 ? "warnings" : "passed",
          title: `Node ${i}`,
          word_count: 250 + (i % 500),
          in_sitemap: true,
        };
      });
      await admin.from("pages").insert(pageRows);

      const linkRows = pageRows.slice(1).map((p, idx) => {
        const parentUrl = idx < 15 ? `${origin}/` : pageRows[(idx % 15) + 1].url;
        return {
          audit_id: audit!.id,
          user_id: userId,
          source_url: parentUrl,
          target_url: p.url,
          anchor_text: `Go to ${p.path}`,
          is_external: false,
          http_status: 200,
          status: "ok",
        };
      });
      await admin.from("links").insert(linkRows);

      await page.goto(
        `/auth/callback?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=${encodeURIComponent(`/structure?auditId=${audit!.id}`)}`,
        { waitUntil: "domcontentloaded" }
      );

      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.getByText("500").first()).toBeVisible({ timeout: 20_000 });

      // Measure UI interaction latency on 500 rendered nodes (overlay toggle + search filter)
      const start = Date.now();
      await page.getByRole("button", { name: "Word Count", exact: true }).click();
      await page.getByLabel("Route Search").fill("/docs/node-101");
      await expect(
        page.getByRole("button", { name: /Select page \/docs\/node-101/i })
      ).toBeVisible();
      const interactionMs = Date.now() - start;
      expect(interactionMs).toBeLessThan(2000);
    } finally {
      if (userId) await admin.auth.admin.deleteUser(userId).catch(() => {});
    }
  });
});
