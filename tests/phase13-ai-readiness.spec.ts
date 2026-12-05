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

async function startAiReadinessFixtureSite(): Promise<{
  origin: string;
  port: number;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const route = reqUrl.pathname;

    if (route === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`# Fixture robots.txt
User-agent: OAI-SearchBot
Allow: /
Disallow: /blocked-snippet

User-agent: GPTBot
Disallow: /

User-agent: Perplexity-User
Disallow: /

User-agent: *
Allow: /
`);
      return;
    }

    if (route === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
      res.end(`# AI Fixture Portal
> Documentation hub used for WebInspect AI search readiness testing.

## Guides
- [Home Guide](/): Overview documentation.
`);
      return;
    }

    if (route === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>AI Fixture Documentation Overview</title>
    <meta name="author" content="Engineering Docs Team" />
    <meta property="article:published_time" content="2026-11-20" />
    <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"TechArticle","headline":"AI Fixture Documentation Overview","author":{"@type":"Person","name":"Engineering Docs Team"}}
    </script>
  </head>
  <body>
    <main>
      <h1>AI Fixture Documentation Overview</h1>
      <p>Comprehensive architectural reference authored by the Engineering Docs Team covering deployment and API workflows cleanly in initial HTML.</p>
      <a href="/blocked-snippet">Snippet Restricted Notice</a>
    </main>
  </body>
</html>`);
      return;
    }

    if (route === "/blocked-snippet") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "nosnippet",
      });
      res.end(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Snippet Blocked Notice</title>
    <meta name="robots" content="nosnippet" />
  </head>
  <body>
    <main>
      <h1>Snippet Blocked Notice</h1>
      <p>This page uses nosnippet via both meta robots and X-Robots-Tag headers.</p>
    </main>
  </body>
</html>`);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/html" });
    res.end("<html><body>Not found</body></html>");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test.describe("Phase 13 — AI Search Readiness Access Matrix, Raw vs Rendered Diff & Draft Generator E2E", () => {
  test("renders ruled access matrix, experimental /llms.txt badge, raw vs rendered margin diff, and draft robots.txt workbench on sample mode cleanly", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/ai-readiness?sample=1", { waitUntil: "domcontentloaded" });

    await expect(
      page.getByRole("heading", { name: /AI Crawler Access, Rendering/i })
    ).toBeVisible({ timeout: 15_000 });

    // Standalone disclaimer separating from SiteCore score
    await expect(
      page.getByText(/does not modify your SiteCore health score/i)
    ).toBeVisible();

    // Ruled access matrix renders OpenAI / Anthropic / Perplexity with mark & word
    await expect(page.getByText("OpenAI", { exact: true })).toBeVisible();
    await expect(page.getByText("Allowed").first()).toBeVisible();
    await expect(page.getByText("Blocked").first()).toBeVisible();
    await expect(page.getByText("Ignores robots.txt").first()).toBeVisible();

    // Test path evaluation dynamically changes matrix output (/checkout is disallowed for OAI-SearchBot)
    await page.getByLabel("Evaluate Route Path").fill("/checkout");
    await expect(page.getByText("Disallow: /checkout").first()).toBeVisible();

    // Select JS-dependent route (/catalog/field-manuals) in side-by-side Raw vs Rendered diff
    await page
      .getByLabel("Inspect Page Route")
      .selectOption("https://northwind-press.example/catalog/field-manuals");
    await expect(page.getByText("+ JS ONLY").first()).toBeVisible();

    // Experimental badge visible cleanly
    await expect(page.getByText("EXPERIMENTAL · NO PENALTY")).toBeVisible();

    // Toggle Draft generator checkbox & download draft robots.txt
    const trainingCheckbox = page.getByLabel(/Allow Model Training bots/i);
    await trainingCheckbox.check();
    await expect(
      page.getByRole("region", { name: "Generated draft robots.txt output" })
    ).toContainText("User-agent: GPTBot\nAllow: /");

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download robots.draft.txt" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("robots.draft.txt");

    // WCAG 2.2 AA check
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Mobile overflow check (390px)
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOk = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(mobileOk).toBe(true);
  });

  test("crawls live fixture site to persist robots.txt, /llms.txt probe, and page controls into /ai-readiness", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    test.skip(
      !supabaseUrl || !supabaseSecret,
      "Supabase env keys required for Phase 13 live crawl E2E"
    );

    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { persistSession: false },
    });
    const fixture = await startAiReadinessFixtureSite();
    const email = `phase13-e2e-${Date.now()}@webinspect-test.local`;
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
          name: "Phase 13 Live Site",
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
          max_pages: 10,
          max_depth: 3,
        })
        .select("id")
        .single();

      const store = createSupabaseAuditStore(admin);
      await runCrawlToCompletion({
        store,
        auditId: audit!.id,
        workerId: "pw-phase13-worker",
        batchSize: 10,
        guardOptions: {
          allowLoopbackForTestOnly: true,
          allowedTestPorts: [fixture.port],
        },
        useVercelSandbox: false,
      });

      await page.goto(
        `/auth/callback?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=${encodeURIComponent(`/ai-readiness?auditId=${audit!.id}`)}`,
        { waitUntil: "domcontentloaded" }
      );

      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(
        page.getByRole("heading", { name: /AI Crawler Access, Rendering/i })
      ).toBeVisible({ timeout: 15_000 });

      // Live /llms.txt probe found!
      await expect(page.getByText(/Found \/llms\.txt \(1 link/i).first()).toBeVisible();

      // Test /blocked-snippet route in access matrix & page selector
      await page.getByLabel("Evaluate Route Path").fill("/blocked-snippet");
      await expect(page.getByText("Disallow: /blocked-snippet").first()).toBeVisible();

      await page
        .getByLabel("Inspect Page Route")
        .selectOption(`${fixture.origin}/blocked-snippet`);
      await expect(
        page.getByText(/blocked from snippets and ai overviews/i)
      ).toBeVisible();
    } finally {
      await fixture.close();
      if (userId) await admin.auth.admin.deleteUser(userId).catch(() => {});
    }
  });
});
