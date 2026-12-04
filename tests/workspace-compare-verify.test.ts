import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AuditRecord,
  PersistedFindingRow,
  PersistedScoreRow,
} from "@/features/crawler/jobs";
import { compareTwoAudits, exportFindingsToCsv } from "@/features/workspace/compare";
import { verifySingleFindingOnLiveUrl } from "@/features/workspace/verify";

function makeAudit(overrides: Partial<AuditRecord> = {}): AuditRecord {
  return {
    id: overrides.id ?? "audit-1",
    project_id: "proj-1",
    user_id: "user-1",
    target_url: "https://example.com/",
    status: "done",
    progress: 100,
    scoring_version: "ledger-v1.1.0",
    lighthouse_version: "12.4.0",
    is_guest: false,
    guest_token_hash: null,
    max_pages: 50,
    max_depth: 5,
    pages_discovered: 3,
    pages_crawled: 3,
    pages_blocked: 0,
    overall_score: 82,
    error_code: null,
    blocked_reason: null,
    cancel_requested_at: null,
    started_at: "2026-12-01T10:00:00.000Z",
    completed_at: "2026-12-01T10:01:00.000Z",
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:01:00.000Z",
    ...overrides,
  };
}

function makeFinding(
  overrides: Partial<PersistedFindingRow> & { id: string; rule_id: string }
): PersistedFindingRow {
  return {
    audit_id: "audit-1",
    page_id: "page-1",
    user_id: "user-1",
    category: "seo",
    severity: "high",
    confidence: "high",
    effort: "quick",
    measurement_status: "measured",
    is_scored: true,
    page_url: "https://example.com/",
    selector: "head",
    snippet: "<head>...</head>",
    highlight_token: null,
    screenshot_path: null,
    highlight_rect: null,
    source_pages: [],
    finding_fingerprint: `${overrides.rule_id}-fp`,
    evidence: "Sample evidence",
    why_it_matters: "Matters",
    how_to_fix: "Fix it",
    code_patch: null,
    status: "open",
    created_at: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeScore(
  category: PersistedScoreRow["category"],
  score: number
): PersistedScoreRow {
  return {
    id: `sc-${category}`,
    audit_id: "audit-1",
    user_id: "user-1",
    category,
    weight: 25,
    status: "measured",
    score,
    not_measured_reason: null,
    critical_count: 0,
    high_count: 1,
    medium_count: 0,
    low_count: 0,
    created_at: "2026-12-01T10:00:00.000Z",
  };
}

describe("Phase 6 Workspace Compare, CSV Export & Single Finding Verification", () => {
  let server: http.Server;
  let port = 0;
  let missingDesc = true;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Verify Target</title>${
          missingDesc
            ? ""
            : '<meta name="description" content="Fixed description added cleanly.">'
        }</head><body><main><h1>Verify</h1></main></body></html>`
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("classifies new, fixed, persisting, and returning findings and detects crawl coverage diffs", () => {
    const baseline = {
      audit: makeAudit({
        id: "audit-base",
        overall_score: 76,
        max_pages: 25,
        scoring_version: "ledger-v1.0.0",
      }),
      scores: [makeScore("seo", 70), makeScore("links", 90)],
      pages: [
        { url: "https://example.com/", path: "/" },
        { url: "https://example.com/pricing", path: "/pricing" },
      ],
      findings: [
        makeFinding({ id: "b1", rule_id: "SEO-004", page_url: "https://example.com/" }),
        makeFinding({
          id: "b2",
          rule_id: "SEO-002",
          page_url: "https://example.com/pricing",
        }),
        makeFinding({
          id: "b3",
          rule_id: "IMG-001",
          category: "images",
          page_url: "https://example.com/",
          status: "fixed",
        }),
      ],
    };

    const current = {
      audit: makeAudit({
        id: "audit-curr",
        overall_score: 88,
        max_pages: 50,
        scoring_version: "ledger-v1.1.0",
      }),
      scores: [makeScore("seo", 90), makeScore("links", 90)],
      pages: [
        { url: "https://example.com/", path: "/" },
        { url: "https://example.com/pricing", path: "/pricing" },
        { url: "https://example.com/blog", path: "/blog" },
      ],
      findings: [
        makeFinding({ id: "c1", rule_id: "SEO-004", page_url: "https://example.com/" }), // persisting
        makeFinding({
          id: "c2",
          rule_id: "IMG-001",
          category: "images",
          page_url: "https://example.com/",
        }), // returning
        makeFinding({
          id: "c3",
          rule_id: "CNT-002",
          category: "content",
          page_url: "https://example.com/blog",
        }), // new
      ],
    };

    const diff = compareTwoAudits({ baseline, current });

    expect(diff.overallDelta).toBe(12);
    expect(diff.counts).toEqual({
      new: 1,
      fixed: 1, // SEO-002 on /pricing gone
      persisting: 1, // SEO-004
      returning: 1, // IMG-001 returned after status='fixed'
    });
    expect(diff.coverageDiff.differs).toBe(true);
    expect(diff.coverageDiff.warnings.length).toBeGreaterThanOrEqual(2);
    expect(diff.coverageDiff.onlyInCurrentPaths).toEqual(["/blog"]);
  });

  it("exports CSV with CWE-1236 spreadsheet formula neutralization", () => {
    const csv = exportFindingsToCsv([
      {
        ruleId: "SEO-004",
        category: "seo",
        severity: "high",
        status: "open",
        pageUrl: "https://example.com/",
        selector: "=cmd|' /C calc'!A0",
        evidence: 'Contains "quotes", commas & +formulas',
        howToFix: "Add meta description",
      },
    ]);

    expect(csv).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(csv).toContain(`"Contains ""quotes"", commas & +formulas"`);
  });

  it("re-fetches and verifies a single fixed finding cleanly", async () => {
    missingDesc = true;
    const stillFailing = await verifySingleFindingOnLiveUrl({
      finding: {
        id: "f-verify-1",
        audit_id: "a1",
        page_id: "p1",
        rule_id: "SEO-004",
        category: "seo",
        page_url: `http://127.0.0.1:${port}/`,
        selector: "head",
      },
      guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
    });
    expect(stillFailing.outcome).toBe("still_failing");

    missingDesc = false;
    const passed = await verifySingleFindingOnLiveUrl({
      finding: {
        id: "f-verify-1",
        audit_id: "a1",
        page_id: "p1",
        rule_id: "SEO-004",
        category: "seo",
        page_url: `http://127.0.0.1:${port}/`,
        selector: "head",
      },
      guardOptions: { allowLoopbackForTestOnly: true, allowedTestPorts: [port] },
    });
    expect(passed.outcome).toBe("passed");
    expect(passed.detail).toMatch(/SEO-004 no longer triggers/i);
  });
});
