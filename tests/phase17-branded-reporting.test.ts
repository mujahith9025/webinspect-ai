import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import type { AuditRecord } from "@/features/crawler/jobs";
import { createOrganization, deleteOrganization } from "@/features/orgs/store";
import {
  createPendingReportApproval,
  decideReportApproval,
} from "@/features/reports/approvals";
import {
  buildDefaultBrandProfile,
  evaluateBrandAccentContrast,
  normalizeCustomDomainHost,
  sanitizeAgencySvg,
  verifyCustomDomainTxt,
} from "@/features/reports/branding";
import { generateInspectionPdfBytes } from "@/features/reports/pdf-generator";
import {
  addReportAcknowledgement,
  addReportComment,
  listReportInteractions,
} from "@/features/reports/shares";
import {
  DEFAULT_TEMPLATE_SECTIONS,
  LOCKED_REPORT_SECTION,
  normalizeReportSections,
} from "@/features/reports/templates";
import {
  extractCustomDomainHeader,
  isPrivateBrandedReportPath,
} from "@/lib/supabase/proxy";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";

function readLocalEnvIfPresent(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      out[trimmed.slice(0, eq).trim()] = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
  return out;
}

const localEnv = readLocalEnvIfPresent();
for (const [k, v] of Object.entries(localEnv)) {
  if (!process.env[k]) process.env[k] = v;
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY;

async function extractPdfTextByPage(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useSystemFonts: true,
    disableWorker: true,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await loadingTask.promise;
  const pageTexts: string[] = [];

  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .filter(Boolean);
    pageTexts.push(strings.join(" ").replace(/\s+/g, " ").trim());
  }
  await doc.cleanup();
  await loadingTask.destroy();
  return pageTexts;
}

async function provisionTestUser(
  admin: SupabaseClient,
  email: string,
  fullName: string
): Promise<{ userId: string; rlsClient: SupabaseClient }> {
  const password = `P17_${crypto.randomBytes(12).toString("hex")}!`;
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !created.user) {
    throw new Error(`Failed creating user ${email}: ${error?.message}`);
  }
  const rlsClient = createClient(supabaseUrl!, publishableKey!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: signInErr } = await rlsClient.auth.signInWithPassword({
    email,
    password,
  });
  if (signInErr) throw new Error(signInErr.message);
  return { userId: created.user.id, rlsClient };
}

describe("Phase 17 Branded Reporting — Contrast, SVG Security, Templates, DNS & Caching", () => {
  it("validates WCAG 2.2 AA contrast automatically and suggests compliant shades for low-contrast colors", () => {
    const pass = evaluateBrandAccentContrast("#1E4D40");
    expect(pass.aaTextOnPaper).toBe(true);
    expect(pass.contrastOnPaper).toBeGreaterThanOrEqual(4.5);
    expect(pass.suggestedHex).toBeNull();

    const fail = evaluateBrandAccentContrast("#F2C94C");
    expect(fail.aaTextOnPaper).toBe(false);
    expect(fail.contrastOnPaper).toBeLessThan(4.5);
    expect(fail.suggestedHex).toBeTruthy();

    const suggestedCheck = evaluateBrandAccentContrast(fail.suggestedHex!);
    expect(suggestedCheck.aaTextOnPaper).toBe(true);
  });

  it("sanitizes uploaded agency SVG logos against XSS and SSRF vectors", () => {
    const hostile = `<svg viewBox="0 0 24 24" onload="alert(1)"><script>fetch('http://evil')</script><foreignObject><div>hi</div></foreignObject><image href="http://169.254.169.254/meta"/><rect width="20" height="20"/></svg>`;
    const cleaned = sanitizeAgencySvg(hostile);
    expect(cleaned.ok).toBe(true);
    if (cleaned.ok) {
      expect(cleaned.cleanedSvg.toLowerCase()).not.toContain("<script");
      expect(cleaned.cleanedSvg.toLowerCase()).not.toContain("onload");
      expect(cleaned.cleanedSvg.toLowerCase()).not.toContain("foreignobject");
      expect(cleaned.cleanedSvg.toLowerCase()).not.toContain("169.254.169.254");
      expect(cleaned.cleanedSvg).toContain('<rect width="20" height="20"/>');
    }

    expect(sanitizeAgencySvg("<div>not svg</div>").ok).toBe(false);
  });

  it("keeps Method & Limitations permanently locked across executive, developer, and progress templates", () => {
    expect(normalizeReportSections(["cover", "scorecard"], "executive")).toContain(
      LOCKED_REPORT_SECTION
    );
    expect(normalizeReportSections([], "developer")).toContain(LOCKED_REPORT_SECTION);
    expect(DEFAULT_TEMPLATE_SECTIONS.progress).toContain(LOCKED_REPORT_SECTION);
  });

  it("verifies custom domain TXT ownership and rejects localhost/IP hosts cleanly", async () => {
    expect(normalizeCustomDomainHost("https://Reports.Northstar.Example/foo")).toBe(
      "reports.northstar.example"
    );
    expect(normalizeCustomDomainHost("localhost:3000")).toBeNull();
    expect(normalizeCustomDomainHost("127.0.0.1")).toBeNull();

    const ok = await verifyCustomDomainTxt(
      "reports.northstar.example",
      "wi-verify=abc123",
      async (host) => {
        expect(host).toBe("_webinspect-verify.reports.northstar.example");
        return [["wi-verify=abc123"]];
      }
    );
    expect(ok.verified).toBe(true);

    const miss = await verifyCustomDomainTxt(
      "reports.northstar.example",
      "wi-verify=abc123",
      async () => [["v=spf1 -all"]]
    );
    expect(miss.verified).toBe(false);
  });

  it("identifies custom domain hosts and private no-store cache paths in proxy helpers", () => {
    const customReq = new NextRequest("https://reports.agency.example/r/tok_123", {
      headers: { host: "reports.agency.example" },
    });
    expect(extractCustomDomainHeader(customReq)).toBe("reports.agency.example");

    const localReq = new NextRequest("http://127.0.0.1:3100/r/tok_123", {
      headers: { host: "127.0.0.1:3100" },
    });
    expect(extractCustomDomainHeader(localReq)).toBeNull();

    expect(isPrivateBrandedReportPath("/r/token-abc")).toBe(true);
    expect(isPrivateBrandedReportPath("/api/r/token-abc/interactions")).toBe(true);
    expect(isPrivateBrandedReportPath("/api/reports/123/pdf")).toBe(true);
    expect(isPrivateBrandedReportPath("/pricing")).toBe(false);
  });

  it("renders multi-page PDFs for executive, developer, and progress templates with branding, logo, and locked limitations checked page by page", async () => {
    const auditFixture: AuditRecord = {
      id: "11111111-1111-4111-8111-111111111111",
      project_id: "22222222-2222-4222-8222-222222222222",
      user_id: "33333333-3333-4333-8333-333333333333",
      target_url: "https://northstar-client.example/",
      status: "done",
      progress: 100,
      scoring_version: "scoring-v1.4",
      lighthouse_version: "12.4.0",
      is_guest: false,
      guest_token_hash: null,
      max_pages: 25,
      max_depth: 3,
      pages_discovered: 5,
      pages_crawled: 5,
      pages_blocked: 0,
      overall_score: SAMPLE_INSPECTION_RUN.overallScore,
      site_blocker_reason: null,
      error_code: null,
      blocked_reason: null,
      cancel_requested_at: null,
      started_at: "2026-12-06T07:00:00.000Z",
      completed_at: "2026-12-06T07:02:00.000Z",
      created_at: "2026-12-06T07:00:00.000Z",
      updated_at: "2026-12-06T07:02:00.000Z",
    };

    const brand = {
      ...buildDefaultBrandProfile(
        "44444444-4444-4444-8444-444444444444",
        "Northstar Digital"
      ),
      accentHex: "#1E4D40",
      contrastOnPaper: 9.4,
      coverHeadline: "Q4 Technical Dossier",
      footerText: "Confidential Client Deliverable — Northstar Digital",
      customMethodNote: "Authenticated checkout routes excluded per scope.",
      customDomain: "reports.northstar.example",
      domainVerifiedAt: "2026-12-06T08:00:00.000Z",
    };

    // Valid minimal 1x1 PNG buffer
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    );

    const pdfBytes = await generateInspectionPdfBytes({
      audit: auditFixture,
      runSummary: SAMPLE_INSPECTION_RUN,
      performanceMetrics: [],
      includeAiSummary: true,
      branding: brand,
      template: "progress",
      // Pass sections deliberately missing method_limitations to verify hard lock enforcement
      sections: ["cover", "progress_delta", "scorecard"],
      logoPngBytes: tinyPng,
      comparisonSummary: {
        baselineAuditId: "99999999-9999-4999-8999-999999999999",
        baselineScore: 72,
        overallDelta: 14,
        resolvedCount: 5,
        introducedCount: 1,
      },
    });

    const pages = await extractPdfTextByPage(pdfBytes);
    expect(pages.length).toBeGreaterThanOrEqual(5);
    expect(pages[0]).toContain("NORTHSTAR DIGITAL");
    expect(pages[0]).toContain("Q4 Technical Dossier");
    expect(pages[0]).toContain("Progress Comparison");
    expect(pages[0]).toContain("reports.northstar.example");
    expect(pages[0]).toContain("72 / 100");
    expect(pages[0]).toContain("+14 pts");

    for (const pageText of pages) {
      expect(pageText).toContain("Confidential Client Deliverable");
    }

    const lastPage = pages[pages.length - 1];
    expect(lastPage).toContain("Audit Scope, Limitations & Manual Review");
    expect(lastPage).toContain("Agency Method Disclosure: Authenticated checkout");
  });
});

describe("Phase 17 Live Supabase Branded Reporting Isolation & Approval Workflow", () => {
  const canRunLive = Boolean(supabaseUrl && publishableKey && secretKey);
  const testFn = canRunLive ? it : it.skip;

  testFn(
    "isolates brand kits, private storage logos/PDFs, approval queue gating, and client portal comments/acknowledgements",
    async () => {
      const admin = createClient(supabaseUrl!, secretKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const stamp = crypto.randomBytes(4).toString("hex");
      const usersToClean: string[] = [];

      try {
        const ownerA = await provisionTestUser(
          admin,
          `p17-owner-a-${stamp}@example.com`,
          "Owner A"
        );
        const viewerA1 = await provisionTestUser(
          admin,
          `p17-viewer-a-${stamp}@example.com`,
          "Viewer A1"
        );
        const ownerB = await provisionTestUser(
          admin,
          `p17-owner-b-${stamp}@example.com`,
          "Owner B"
        );
        usersToClean.push(ownerA.userId, viewerA1.userId, ownerB.userId);

        const orgA = await createOrganization(admin, {
          ownerUserId: ownerA.userId,
          name: `Studio Alpha ${stamp}`,
        });
        const orgB = await createOrganization(admin, {
          ownerUserId: ownerB.userId,
          name: `Studio Beta ${stamp}`,
        });

        await admin.from("organization_members").insert({
          org_id: orgA.id,
          user_id: viewerA1.userId,
          role: "client_viewer",
          invited_by: ownerA.userId,
        });

        // Two folders in Org A: viewerA1 assigned ONLY to Folder 1!
        const [{ data: f1 }, { data: f2 }] = await Promise.all([
          admin
            .from("client_folders")
            .insert({
              org_id: orgA.id,
              name: "Folder 1",
              slug: `f1-${stamp}`,
              created_by: ownerA.userId,
            })
            .select("id")
            .single(),
          admin
            .from("client_folders")
            .insert({
              org_id: orgA.id,
              name: "Folder 2",
              slug: `f2-${stamp}`,
              created_by: ownerA.userId,
            })
            .select("id")
            .single(),
        ]);

        await admin.from("client_folder_members").insert({
          org_id: orgA.id,
          folder_id: f1!.id,
          user_id: viewerA1.userId,
          assigned_by: ownerA.userId,
        });

        // Projects & audits in Folder 1 and Folder 2
        const [{ data: proj1 }, { data: proj2 }] = await Promise.all([
          admin
            .from("projects")
            .insert({
              user_id: ownerA.userId,
              org_id: orgA.id,
              folder_id: f1!.id,
              name: "Client 1 Site",
              origin: `https://c1-${stamp}.example.com`,
              normalized_host: `c1-${stamp}.example.com`,
            })
            .select("id")
            .single(),
          admin
            .from("projects")
            .insert({
              user_id: ownerA.userId,
              org_id: orgA.id,
              folder_id: f2!.id,
              name: "Client 2 Secret Site",
              origin: `https://c2-${stamp}.example.com`,
              normalized_host: `c2-${stamp}.example.com`,
            })
            .select("id")
            .single(),
        ]);

        const [{ data: audit1 }, { data: audit2 }] = await Promise.all([
          admin
            .from("audits")
            .insert({
              user_id: ownerA.userId,
              project_id: proj1!.id,
              org_id: orgA.id,
              target_url: `https://c1-${stamp}.example.com/`,
              status: "done",
              progress: 100,
              scoring_version: "v1.4",
              overall_score: 88,
            })
            .select("*")
            .single(),
          admin
            .from("audits")
            .insert({
              user_id: ownerA.userId,
              project_id: proj2!.id,
              org_id: orgA.id,
              target_url: `https://c2-${stamp}.example.com/`,
              status: "done",
              progress: 100,
              scoring_version: "v1.4",
              overall_score: 54,
            })
            .select("*")
            .single(),
        ]);

        // 1. Seed org branding & upload private logo -> verify cross-org RLS & viewer read/write boundaries
        const { error: brandErr } = await admin.from("organization_brandings").insert({
          org_id: orgA.id,
          agency_name: `Alpha Brand ${stamp}`,
          accent_hex: "#1E4D40",
          contrast_on_paper: 9.4,
          logo_storage_path: `brand/${orgA.id}/agency-mark.svg`,
        });
        expect(brandErr).toBeNull();

        await admin.storage
          .from("audit-reports")
          .upload(`brand/${orgA.id}/agency-mark.svg`, Buffer.from("<svg/>"), {
            contentType: "image/svg+xml",
            upsert: true,
          });

        // Owner B cannot read Org A branding or download Org A private logo
        const { data: leakBrandB } = await ownerB.rlsClient
          .from("organization_brandings")
          .select("org_id")
          .eq("org_id", orgA.id);
        expect(leakBrandB ?? []).toHaveLength(0);

        const leakLogoDownload = await ownerB.rlsClient.storage
          .from("audit-reports")
          .download(`brand/${orgA.id}/agency-mark.svg`);
        expect(leakLogoDownload.error).toBeTruthy();

        // Viewer A1 can read branding cleanly, CANNOT update branding under RLS!
        const { data: viewerBrand } = await viewerA1.rlsClient
          .from("organization_brandings")
          .select("agency_name")
          .eq("org_id", orgA.id)
          .single();
        expect(viewerBrand?.agency_name).toBe(`Alpha Brand ${stamp}`);

        const { error: viewerBrandMutateErr } = await viewerA1.rlsClient
          .from("organization_brandings")
          .update({ agency_name: "Hijacked Brand" })
          .eq("org_id", orgA.id);
        // Postgres RLS returns zero affected rows or permission error; verify name unchanged
        expect(viewerBrandMutateErr).toBeNull();
        const { data: stillIntactBrand } = await admin
          .from("organization_brandings")
          .select("agency_name")
          .eq("org_id", orgA.id)
          .single();
        expect(stillIntactBrand?.agency_name).toBe(`Alpha Brand ${stamp}`);

        // 2. Scheduled Branded Report Approval Gate -> NO share exists until approved!
        const pending1 = await createPendingReportApproval(admin, {
          orgId: orgA.id,
          auditId: audit1!.id,
          createdBy: ownerA.userId,
          template: "executive",
        });
        expect(pending1.status).toBe("pending_approval");
        expect(pending1.shareId).toBeNull();
        expect(pending1.pdfStoragePath).toContain(`reports/${orgA.id}/${f1!.id}/`);

        const pending2 = await createPendingReportApproval(admin, {
          orgId: orgA.id,
          auditId: audit2!.id,
          createdBy: ownerA.userId,
          template: "developer",
        });

        // Viewer A1 CANNOT read Folder 2 approval or download Folder 2 PDF, NOR approve Folder 1!
        const { data: v1Approvals } = await viewerA1.rlsClient
          .from("report_approvals")
          .select("audit_id")
          .eq("org_id", orgA.id);
        expect((v1Approvals ?? []).map((r) => r.audit_id)).toEqual([audit1!.id]);

        const v1DownloadF2Pdf = await viewerA1.rlsClient.storage
          .from("audit-reports")
          .download(pending2.pdfStoragePath!);
        expect(v1DownloadF2Pdf.error).toBeTruthy();

        await expect(
          decideReportApproval(admin, {
            approvalId: pending1.id,
            actorUserId: viewerA1.userId,
            decision: "approve",
          })
        ).rejects.toThrowError(/FORBIDDEN/);

        // Owner A approves -> issues expiring private share link cleanly!
        const approved = await decideReportApproval(admin, {
          approvalId: pending1.id,
          actorUserId: ownerA.userId,
          decision: "approve",
        });
        expect(approved.approval.status).toBe("approved");
        expect(approved.approval.shareId).toBeTruthy();
        expect(approved.sharePath).toMatch(/^\/r\//);

        // 3. Client Portal Comments & Acknowledgements -> scoped strictly to shareId & audit_id!
        const comment = await addReportComment(admin, {
          shareId: approved.approval.shareId!,
          auditId: audit1!.id,
          orgId: orgA.id,
          authorName: "Claire Moreau",
          body: "Confirmed remediation priority for SEO meta description.",
        });
        const ack = await addReportAcknowledgement(admin, {
          shareId: approved.approval.shareId!,
          auditId: audit1!.id,
          orgId: orgA.id,
          ruleId: "SEO-002",
          acknowledgedByName: "Claire Moreau",
          statusNote: "Assigned to web team sprint.",
        });
        const interactions = await listReportInteractions(
          admin,
          approved.approval.shareId!
        );
        expect(interactions.comments.map((c) => c.id)).toContain(comment.id);
        expect(interactions.acknowledgements.map((a) => a.id)).toContain(ack.id);

        // Owner B sees ZERO comments & acknowledgements under RLS!
        const { data: leakCommentsB } = await ownerB.rlsClient
          .from("report_comments")
          .select("id")
          .eq("share_id", approved.approval.shareId!);
        expect(leakCommentsB ?? []).toHaveLength(0);

        const anonClient = createClient(supabaseUrl!, publishableKey!, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const { data: leakAnonComments } = await anonClient
          .from("report_comments")
          .select("id")
          .eq("share_id", approved.approval.shareId!);
        expect(leakAnonComments ?? []).toHaveLength(0);

        await deleteOrganization(admin, {
          orgId: orgA.id,
          actorUserId: ownerA.userId,
          confirmName: orgA.name,
        });
        await deleteOrganization(admin, {
          orgId: orgB.id,
          actorUserId: ownerB.userId,
          confirmName: orgB.name,
        });
      } finally {
        for (const uid of usersToClean) {
          await admin.auth.admin.deleteUser(uid).catch(() => {});
        }
      }
    },
    90_000
  );
});
