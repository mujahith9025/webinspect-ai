import { describe, expect, it } from "vitest";
import { buildDeterministicExecutiveSummary } from "@/features/ai/explainer";
import type { AuditRecord } from "@/features/crawler/jobs";
import { generateInspectionPdfBytes } from "@/features/reports/pdf-generator";
import {
  computeShareStatus,
  createReportShareLink,
  generateShareToken,
  hashShareToken,
  resolveActiveShareByToken,
} from "@/features/reports/shares";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";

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

describe("Phase 7 PDF Report (page-by-page) & Private Revocable Shares", () => {
  const auditFixture: AuditRecord = {
    id: "11111111-1111-4111-8111-111111111111",
    project_id: "22222222-2222-4222-8222-222222222222",
    user_id: "33333333-3333-4333-8333-333333333333",
    target_url: "https://example-ledger.dev",
    status: "done",
    progress: 100,
    scoring_version: "scoring-v1.0.0",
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
    started_at: "2026-12-05T07:00:00.000Z",
    completed_at: "2026-12-05T07:02:00.000Z",
    created_at: "2026-12-05T07:00:00.000Z",
    updated_at: "2026-12-05T07:02:00.000Z",
  };

  it("renders multi-page B&W Inspection Ledger PDF and verifies every section page by page", async () => {
    const execSummary = buildDeterministicExecutiveSummary({
      auditId: auditFixture.id,
      targetUrl: auditFixture.target_url,
      overallScore: SAMPLE_INSPECTION_RUN.overallScore,
      scoringVersion: auditFixture.scoring_version,
      lighthouseVersion: auditFixture.lighthouse_version,
      pagesCrawled: auditFixture.pages_crawled,
      maxPages: auditFixture.max_pages,
      categoryScores: SAMPLE_INSPECTION_RUN.categories.map((c) => ({
        category: c.category,
        label: c.label,
        score: c.score,
        status: c.status,
        criticalCount: c.findingCounts.critical,
        highCount: c.findingCounts.high,
      })),
      topTasks: [
        {
          rank: 1,
          ruleId: SAMPLE_INSPECTION_RUN.findings[0]?.ruleId ?? "SEO-01",
          title: "Resolve missing canonical or title metadata",
          severity: "critical",
          effort: "quick",
          affectedCount: 2,
        },
      ],
    });

    // Inject Unicode dashes/arrows/non-ASCII symbols to verify WinAnsi sanitization does not throw
    const sanitizedRun = {
      ...SAMPLE_INSPECTION_RUN,
      findings: SAMPLE_INSPECTION_RUN.findings.map((f, idx) =>
        idx === 0
          ? {
              ...f,
              evidence: `${f.evidence} — check redirect → canonical`,
            }
          : f
      ),
    };

    const bytes = await generateInspectionPdfBytes({
      audit: auditFixture,
      runSummary: sanitizedRun,
      performanceMetrics: [
        {
          id: "pm-1",
          audit_id: auditFixture.id,
          page_id: null,
          user_id: auditFixture.user_id,
          guest_token_hash: null,
          target_url: "https://northwind-press.example/",
          strategy: "mobile",
          status: "measured",
          not_measured_reason: null,
          lighthouse_version: "12.4.0",
          performance_score: 91,
          lab_lcp_ms: 2150,
          lab_cls: 0.04,
          lab_tbt_ms: 110,
          lab_fcp_ms: 1200,
          lab_speed_index_ms: 1900,
          field_lcp_ms: null,
          field_inp_ms: null,
          field_cls: null,
          field_available: false,
          field_overall_category: null,
          resources: {
            totalScriptBytes: 420000,
            heavyScripts: [],
            renderBlockingItems: [],
            unusedJavascriptBytes: 0,
            unusedCssBytes: 0,
            fontDisplayIssues: [],
            uncompressedResources: [],
            weakCacheResources: [],
          },
          source: "psi",
          fetched_at: "2026-12-05T07:01:30.000Z",
          created_at: "2026-12-05T07:01:30.000Z",
        },
      ],
      executiveSummary: execSummary,
      includeAiSummary: true,
      generatedAtIso: "2026-12-05T07:05:00.000Z",
    });

    const pageTexts = await extractPdfTextByPage(bytes);
    expect(pageTexts.length).toBeGreaterThanOrEqual(5);

    // Page 1: Cover + Executive Summary + Score Box
    expect(pageTexts[0]).toContain("INSPECTION LEDGER");
    expect(pageTexts[0]).toContain("OVERALL SITE CORE SCORE");
    expect(pageTexts[0]).toContain("Executive Summary");
    expect(pageTexts[0]).toContain("Page 1 of");

    // Page 2: Scores, Scoring Formula, CWV Lab vs Field
    expect(pageTexts[1]).toContain("Weighted Category Scores & Method");
    expect(pageTexts[1]).toContain("Category Score = max(0, 100");
    expect(pageTexts[1]).toContain("Overall Health Weights: Technical SEO 25%");
    expect(pageTexts[1]).toContain("Lab vs Field Telemetry");

    // Page 3: Fix First Priority Queue
    expect(pageTexts[2]).toContain("Fix First Priority Queue");

    // Page 4+: Findings with complete evidence
    const findingsBlob = pageTexts.slice(3, pageTexts.length - 1).join(" ");
    expect(findingsBlob).toContain("Findings with Evidence Ledger");
    expect(findingsBlob).toContain("Evidence:");
    expect(findingsBlob).toContain("How to fix:");

    // Last page: Scope & Limitations
    const lastPage = pageTexts[pageTexts.length - 1];
    expect(lastPage).toContain("Audit Scope, Limitations & Manual Review");
    expect(lastPage).toContain("Automated Accessibility Scope");
    expect(lastPage).toContain("draft - review");
    expect(lastPage).toContain(`Page ${pageTexts.length} of ${pageTexts.length}`);
  });

  it("hashes share tokens cleanly and rejects expired or revoked share links immediately", async () => {
    const raw = generateShareToken();
    const hashed = hashShareToken(raw);
    expect(hashed).not.toBe(raw);
    expect(hashed).toMatch(/^[a-f0-9]{64}$/);

    // Stateful in-memory Supabase mock for report_shares
    const storedRows: Array<Record<string, unknown>> = [];
    const mockAdmin = {
      from(table: string) {
        expect(table).toBe("report_shares");
        let eqField: string | null = null;
        let eqValue: unknown = null;

        const api = {
          insert(payload: Record<string, unknown>) {
            const row = {
              id: "share-row-1",
              revoked_at: null,
              last_accessed_at: null,
              access_count: 0,
              created_at: new Date().toISOString(),
              ...payload,
            };
            storedRows.push(row);
            return {
              select() {
                return {
                  async single() {
                    return { data: row, error: null };
                  },
                };
              },
            };
          },
          select() {
            return {
              eq(col: string, val: unknown) {
                eqField = col;
                eqValue = val;
                return {
                  async maybeSingle() {
                    const hit =
                      storedRows.find((r) => r[eqField!] === eqValue) ?? null;
                    return { data: hit, error: null };
                  },
                };
              },
            };
          },
          update(patch: Record<string, unknown>) {
            return {
              async eq(col: string, val: unknown) {
                for (const r of storedRows) {
                  if (r[col] === val) Object.assign(r, patch);
                }
                return { error: null };
              },
            };
          },
        };
        return api;
      },
    } as unknown as Parameters<typeof createReportShareLink>[0]["admin"];

    const created = await createReportShareLink({
      admin: mockAdmin,
      auditId: auditFixture.id,
      userId: auditFixture.user_id,
      guestTokenHash: null,
      label: "Client Executive Share",
      expiresInHours: 48,
      includeAi: true,
    });

    expect(created.sharePath).toBe(`/r/${created.rawToken}`);
    expect(storedRows[0].token_hash).toBe(hashShareToken(created.rawToken));
    expect(storedRows[0].token_hash).not.toBe(created.rawToken);

    // Active share works cleanly
    const active = await resolveActiveShareByToken({
      admin: mockAdmin,
      rawToken: created.rawToken,
    });
    expect(active.ok).toBe(true);
    expect(storedRows[0].access_count).toBe(1);

    // Expired check works cleanly
    const futureMs = Date.now() + 49 * 60 * 60 * 1000;
    const expired = await resolveActiveShareByToken({
      admin: mockAdmin,
      rawToken: created.rawToken,
      nowMs: futureMs,
    });
    expect(expired).toEqual({ ok: false, reason: "expired" });

    // Revoking immediately blocks further resolution
    storedRows[0].revoked_at = new Date().toISOString();
    expect(
      computeShareStatus({
        revoked_at: storedRows[0].revoked_at as string,
        expires_at: storedRows[0].expires_at as string,
      })
    ).toBe("revoked");

    const revoked = await resolveActiveShareByToken({
      admin: mockAdmin,
      rawToken: created.rawToken,
    });
    expect(revoked).toEqual({ ok: false, reason: "revoked" });
  });
});
