import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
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
const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? localEnv.NEXT_PUBLIC_SUPABASE_URL;
const supabaseSecret = process.env.SUPABASE_SECRET_KEY ?? localEnv.SUPABASE_SECRET_KEY;

async function startPhase7FixtureServer() {
  const server = http.createServer((req, res) => {
    const reqPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (reqPath === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
      return;
    }
    if (reqPath === "/product-photo.jpg") {
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end(
        Buffer.from(
          "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
          "base64"
        )
      );
      return;
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home — Phase 7 Ledger Fixture</title></head><body><main><h1>Phase 7 Reporting Fixture</h1><p>Primary verification page missing a meta description and carrying an un-described image so AI explanations, draft warnings, and PDF reports have real persisted findings.</p><img src="/product-photo.jpg" width="320" height="240" /></main></body></html>`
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

async function readPdfPages(buffer: Buffer): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableWorker: true,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await loadingTask.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((item) => ("str" in item ? item.str : ""))
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
    );
  }
  await doc.cleanup();
  await loadingTask.destroy();
  return pages;
}

test.describe("Phase 7 Grounded AI, PDF Reporting & Revocable Private Shares", () => {
  test.skip(
    !supabaseUrl || !supabaseSecret,
    "Supabase server credentials required for Phase 7 live E2E reporting checks."
  );

  test("verifies grounded margin AI explanations, draft-review warnings, B&W PDF download, noindex share & revocation", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const admin = createClient(supabaseUrl!, supabaseSecret!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const store = createSupabaseAuditStore(admin);
    const fixture = await startPhase7FixtureServer();

    const testEmail = `phase7-${randomUUID().slice(0, 8)}@example.com`;
    const testPassword = `Ledger!${randomUUID().slice(0, 10)}`;
    let userId: string | null = null;
    let projectId: string | null = null;
    const auditId = randomUUID();

    try {
      const { data: userRes, error: userErr } = await admin.auth.admin.createUser({
        email: testEmail,
        password: testPassword,
        email_confirm: true,
      });
      expect(userErr).toBeNull();
      userId = userRes.user!.id;

      const { data: project, error: projErr } = await admin
        .from("projects")
        .insert({
          user_id: userId,
          name: "phase7-e2e-project",
          origin: fixture.baseUrl,
          normalized_host: "127.0.0.1",
          is_guest: false,
        })
        .select("id")
        .single();
      expect(projErr).toBeNull();
      projectId = project!.id;

      await admin.from("audits").insert({
        id: auditId,
        project_id: projectId,
        user_id: userId,
        target_url: `${fixture.baseUrl}/`,
        status: "queued",
        progress: 0,
        scoring_version: "ledger-v1.1.0",
        lighthouse_version: "12.4.0",
        is_guest: false,
        max_pages: 5,
        max_depth: 2,
      });

      const crawlRes = await runCrawlToCompletion({
        store,
        auditId,
        workerId: "pw-phase7-worker",
        batchSize: 5,
        guardOptions: {
          allowLoopbackForTestOnly: true,
          allowedTestPorts: [fixture.port],
        },
        limits: { maxPages: 5, maxDepth: 2, perHostDelayMs: 10 },
      });
      expect(crawlRes.status).toBe("done");

      const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email: testEmail,
      });
      expect(linkErr).toBeNull();
      const hashedToken = linkData.properties?.hashed_token;
      expect(hashedToken).toBeTruthy();

      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        acceptDownloads: true,
      });
      const page = await ctx.newPage();

      // 1. Authenticate via magic link callback (matches repo auth flow)
      await page.goto(
        `/auth/callback?token_hash=${encodeURIComponent(
          hashedToken!
        )}&type=magiclink&next=${encodeURIComponent("/overview")}`
      );
      await expect(page).toHaveURL(/\/overview/);

      // 2. Check Grounded AI Margin Note + Evidence References + Feedback + Alt-Text Fix Draft
      await page.goto(`/issues/SEO-004?auditId=${auditId}`);
      const aiPanel = page.getByLabel("AI explanation margin note").first();
      await expect(aiPanel).toBeVisible();
      await expect(aiPanel).toContainText("AI explanation");

      await aiPanel.getByRole("button", { name: "Explain Finding" }).click();
      await expect(aiPanel.getByText("EVIDENCE REFERENCES")).toBeVisible({
        timeout: 15_000,
      });
      await expect(aiPanel).toContainText("[SEO-004");
      await expect(aiPanel).toContainText("Uncertainty:");

      await aiPanel.getByRole("button", { name: "Helpful", exact: true }).click();
      await expect(aiPanel.getByRole("button", { name: "Helpful ✓" })).toBeVisible({
        timeout: 10_000,
      });

      // Reload & confirm cache + feedback persistence
      await page.reload();
      await page
        .getByLabel("AI explanation margin note")
        .first()
        .getByRole("button", { name: "Explain Finding" })
        .click();
      await expect(
        page
          .getByLabel("AI explanation margin note")
          .first()
          .getByRole("button", { name: "Helpful ✓" })
      ).toBeVisible({ timeout: 10_000 });

      // Generate Fix Draft (alt_text) -> must show draft - review + GUESS NOTICE
      await aiPanel
        .getByLabel("Select fix draft type")
        .selectOption("alt_text");
      await aiPanel.getByRole("button", { name: "Draft Fix" }).click();
      await expect(aiPanel).toContainText("draft - review");
      await expect(aiPanel).toContainText("GUESS NOTICE:");

      // 3. Reports Workspace: Executive Summary + Real B&W PDF Download + Page-by-Page Check
      await page.goto(`/reports?auditId=${auditId}`);
      await expect(
        page.getByRole("heading", { name: /PDF Dossier, Executive Briefing/i })
      ).toBeVisible();

      await page.getByRole("button", { name: "Generate Executive Summary" }).click();
      await expect(page.getByText("MEASURED STRENGTHS")).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByText("TOP MEASURED RISKS")).toBeVisible();

      const downloadPromise = page.waitForEvent("download");
      await page.getByRole("link", { name: /Download B&W PDF Report/i }).click();
      const download = await downloadPromise;
      const pdfFilePath = await download.path();
      expect(pdfFilePath).toBeTruthy();

      const pdfPages = await readPdfPages(fs.readFileSync(pdfFilePath!));
      expect(pdfPages.length).toBeGreaterThanOrEqual(5);
      expect(pdfPages[0]).toContain("OVERALL SITE CORE");
      expect(pdfPages[1]).toContain("Weighted Category Scores & Method");
      expect(pdfPages[2]).toContain("Fix First Priority Queue");
      expect(pdfPages[pdfPages.length - 1]).toContain(
        "Audit Scope, Limitations & Manual Review"
      );

      // 4. Create Expiring Share Link -> Verify Anonymous Access + noindex -> Revoke -> Confirm Immediate Block
      await page.getByRole("button", { name: "Create Share Link" }).click();
      const shareAnchor = page.locator('a[href*="/r/"]').first();
      await expect(shareAnchor).toBeVisible({ timeout: 10_000 });
      const shareUrl = await shareAnchor.getAttribute("href");
      expect(shareUrl).toMatch(/\/r\/[A-Za-z0-9_-]+/);

      // Check WCAG & visual screenshot on Reports page before switching context
      const reportsAxe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(reportsAxe.violations).toEqual([]);
      await page.screenshot({
        path: "C:/Users/Mujahith/.gemini/antigravity/brain/838a505b-4cd9-4337-a6cd-b9405df7b80e/phase7-reports-1440.png",
        fullPage: false,
      });

      const anonCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const anonPage = await anonCtx.newPage();
      const res = await anonPage.goto(shareUrl!);
      expect(res?.headers()["x-robots-tag"]).toContain("noindex");
      const robotsContent = await anonPage
        .locator('meta[name="robots"]')
        .first()
        .getAttribute("content");
      expect(robotsContent).toContain("noindex");
      await expect(anonPage.getByText("PRIVATE SHARED DOSSIER")).toBeVisible();
      await expect(
        anonPage.getByRole("heading", { level: 1, name: `${fixture.baseUrl}/` })
      ).toBeVisible();
      await anonPage.screenshot({
        path: "C:/Users/Mujahith/.gemini/antigravity/brain/838a505b-4cd9-4337-a6cd-b9405df7b80e/phase7-share-1440.png",
        fullPage: false,
      });

      const shareAxe = await new AxeBuilder({ page: anonPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(shareAxe.violations).toEqual([]);

      // Mobile viewport zero overflow check
      await anonPage.setViewportSize({ width: 390, height: 844 });
      const overflow = await anonPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(overflow).toBe(false);

      // Revoke the share link as owner and verify anonymous URL stops working immediately
      const revokeResponse = page.waitForResponse(
        (r) =>
          r.url().includes("/api/reports/share/") &&
          r.request().method() === "DELETE"
      );
      await page.getByRole("button", { name: "Revoke Link" }).first().click();
      const revokeRes = await revokeResponse;
      expect(revokeRes.status()).toBe(200);
      await expect(
        page.getByText("Share link revoked — further access is blocked immediately.")
      ).toBeVisible({ timeout: 10_000 });

      await anonPage.reload();
      await expect(
        anonPage.getByRole("heading", { name: "Share link revoked" })
      ).toBeVisible();
      await expect(anonPage.getByText("PRIVATE SHARED DOSSIER")).toHaveCount(0);

      await anonCtx.close();
      await ctx.close();
    } finally {
      await fixture.close();
      await admin.from("report_shares").delete().eq("audit_id", auditId);
      await admin.from("ai_explanations").delete().eq("audit_id", auditId);
      await admin.from("reports").delete().eq("audit_id", auditId);
      if (projectId) {
        await admin.from("projects").delete().eq("id", projectId);
      }
      if (userId) {
        await admin.auth.admin.deleteUser(userId);
      }
    }
  });
});
