import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { runCrawlToCompletion } from "../src/features/crawler/runner";
import { createSupabaseAuditStore } from "../src/features/crawler/jobs";
import { GUEST_COOKIE_NAME, signGuestTokenCookie } from "../src/features/guest/quota";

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
const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? localEnv.NEXT_PUBLIC_SUPABASE_URL;
const supabaseSecret = process.env.SUPABASE_SECRET_KEY ?? localEnv.SUPABASE_SECRET_KEY;
const guestSecret =
  process.env.GUEST_TOKEN_SECRET ?? localEnv.GUEST_TOKEN_SECRET ?? supabaseSecret;

async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const reqPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (reqPath === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
      return;
    }
    if (reqPath === "/about") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Encoding": "identity",
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="description" content="About WebInspect fixture page."><title>About Fixture — WebInspect</title></head><body><main><h1>About Fixture</h1><p>This secondary page checks multi-page grouping across identical rules.</p><a href="/">Home</a></main></body></html>`
      );
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Encoding": "identity",
    });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="description" content="Home fixture page for Phase 5 verification."><title>Home Fixture — WebInspect</title><script src="/sync.js"></script></head><body><main><h1>Phase 5 Fixture Home</h1><p>Measuring SiteCore, ruled CWV scales, calculation ledger, and Fix First tasks.</p><a href="/about">About</a></main></body></html>`
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test.describe("Phase 5 — SiteCore, CWV Ruled Scales, Calculation Ledger & Partial PSI Flow", () => {
  test.skip(
    !supabaseUrl || !supabaseSecret || !guestSecret,
    "Supabase server credentials required for Phase 5 E2E verification."
  );

  test("renders live SiteCore, Ruled CWV Scales (Lab vs CrUX Field), Calculation Ledger & Fix First on /audit/[auditId] cleanly across viewports", async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const store = createSupabaseAuditStore(admin);
    const fixture = await startFixtureServer();

    const tokenId = randomUUID();
    const tokenHash = createHash("sha256").update(tokenId).digest("hex");
    let projectId: string | null = null;

    try {
      const { data: project, error: projErr } = await admin
        .from("projects")
        .insert({
          name: "phase5-performance-e2e",
          origin: fixture.baseUrl,
          normalized_host: "127.0.0.1",
          is_guest: true,
          guest_token_hash: tokenHash,
        })
        .select("id")
        .single();
      expect(projErr).toBeNull();
      projectId = project!.id;

      const auditId = randomUUID();
      const { error: auditErr } = await admin.from("audits").insert({
        id: auditId,
        project_id: projectId,
        target_url: `${fixture.baseUrl}/`,
        status: "queued",
        progress: 0,
        is_guest: true,
        guest_token_hash: tokenHash,
        max_pages: 5,
        max_depth: 2,
      });
      expect(auditErr).toBeNull();

      // Inject deterministic Lighthouse PSI payload for mobile + desktop on localhost fixture
      const mockPsiFetch = (async (input: RequestInfo | URL) => {
        const urlStr = String(input);
        const isDesktop = urlStr.includes("strategy=desktop");
        return new Response(
          JSON.stringify({
            lighthouseResult: {
              lighthouseVersion: "12.4.0",
              categories: { performance: { score: isDesktop ? 0.94 : 0.78 } },
              audits: {
                "largest-contentful-paint": { numericValue: isDesktop ? 1450 : 2850 },
                "cumulative-layout-shift": { numericValue: isDesktop ? 0.02 : 0.09 },
                "total-blocking-time": { numericValue: isDesktop ? 75 : 260 },
                "first-contentful-paint": { numericValue: isDesktop ? 850 : 1550 },
                "speed-index": { numericValue: isDesktop ? 1650 : 3200 },
                "render-blocking-resources": {
                  details: {
                    items: [{ url: `${fixture.baseUrl}/sync.js`, wastedMs: 240 }],
                  },
                },
              },
            },
            ...(isDesktop
              ? {
                  loadingExperience: {
                    overall_category: "FAST",
                    metrics: {
                      LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1620 },
                      INTERACTION_TO_NEXT_PAINT: { percentile: 110 },
                      CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 4 },
                    },
                  },
                }
              : {}),
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }) as unknown as typeof fetch;

      const final = await runCrawlToCompletion({
        store,
        auditId,
        workerId: "pw-phase5-worker",
        batchSize: 5,
        guardOptions: {
          allowLoopbackForTestOnly: true,
          allowedTestPorts: [fixture.port],
        },
        limits: { maxPages: 5, maxDepth: 2, perHostDelayMs: 20 },
        performanceOptions: {
          allowLocalForTest: true,
          bypassCache: true,
          retryDelayMs: 0,
          fetchFn: mockPsiFetch,
        },
      });

      expect(final.status).toBe("done");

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
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/audit/${auditId}`);

      await expect(page.getByText(/Site Core \/\/ /i)).toBeVisible();
      await expect(page.getByText(/LIGHTHOUSE v12\.4\.0/i)).toBeVisible();
      await expect(page.getByText(/LAB DATA \(SIMULATED MOBILE RUN\)/i)).toBeVisible();
      await expect(
        page.getByText(/Real-user CrUX field telemetry unavailable/i)
      ).toBeVisible();

      // Switch to Desktop -> CrUX field data should appear cleanly without mixing with Lab
      await page.getByRole("button", { name: "desktop", exact: true }).click();
      await expect(page.getByText(/LAB DATA \(SIMULATED DESKTOP RUN\)/i)).toBeVisible();
      await expect(
        page.getByText(/INP · Interaction to Next Paint p75 \(CrUX Field\)/i)
      ).toBeVisible();

      // Readable calculation ledger & numbered Fix First list
      await expect(page.getByText(/HOW THIS SCORE WAS CALCULATED/i)).toBeVisible();
      await expect(
        page.getByText(/FIX FIRST \/\/ PRIORITY ACTION LEDGER/i)
      ).toBeVisible();
      // Never invent synthetic "+12 points" gains
      await expect(page.locator("text=/\\+\\d+\\s*points?/i")).toHaveCount(0);

      // Verify zero horizontal overflow across Desktop (1440), Tablet (768), and Mobile (390)
      for (const vp of [
        { width: 1440, height: 900 },
        { width: 768, height: 900 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(vp);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth > document.documentElement.clientWidth
        );
        expect(overflow, `Overflow at ${vp.width}px`).toBe(false);
      }

      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations).toEqual([]);

      await context.close();
    } finally {
      if (projectId) {
        await admin.from("projects").delete().eq("id", projectId);
      }
      await fixture.close();
    }
  });
});
