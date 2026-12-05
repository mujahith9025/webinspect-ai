import { analyzeAccessibility } from "@/analyzers/accessibility";
import { runContentAnalyzer } from "@/analyzers/content";
import { runImagesAnalyzer } from "@/analyzers/images";
import { probeLinksForSite, runLinksAnalyzer } from "@/analyzers/links";
import { runPerformanceAnalyzer } from "@/analyzers/performance";
import { analyzeSecurity } from "@/analyzers/security";
import { runSeoAnalyzer } from "@/analyzers/seo";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
} from "@/analyzers/types";
import { extractPageData } from "@/features/crawler/extract";
import { pinnedFetch } from "@/features/crawler/guard";
import type { PersistedFindingRow } from "@/features/crawler/jobs";
import type { GuardOptions } from "@/features/crawler/types";

export interface SingleFindingVerifyResult {
  outcome: "passed" | "still_failing" | "not_measured" | "error";
  detail: string;
  checkedAt: string;
}

/**
 * Re-fetches a single target URL with SSRF protection, extracts current markup,
 * and re-runs the relevant rule analyzer to verify whether a specific finding is fixed.
 */
export async function verifySingleFindingOnLiveUrl(params: {
  finding: Pick<
    PersistedFindingRow,
    "id" | "audit_id" | "page_id" | "rule_id" | "category" | "page_url" | "selector"
  >;
  guardOptions?: GuardOptions;
}): Promise<SingleFindingVerifyResult> {
  const checkedAt = new Date().toISOString();
  const { finding, guardOptions } = params;

  const fetched = await pinnedFetch({
    url: finding.page_url,
    method: "GET",
    timeoutMs: 12_000,
    maxBytes: 2 * 1024 * 1024,
    guardOptions,
  });

  if (!fetched.ok) {
    return {
      outcome: "error",
      detail: `Verification fetch blocked or unreachable (${fetched.code}: ${fetched.reason}).`,
      checkedAt,
    };
  }

  if (fetched.status >= 400) {
    return {
      outcome: "still_failing",
      detail: `Target returned HTTP ${fetched.status} during live verification check.`,
      checkedAt,
    };
  }

  const extracted = extractPageData({
    url: finding.page_url,
    finalUrl: fetched.finalUrl,
    httpStatus: fetched.status,
    redirectChain: fetched.redirectChain,
    headers: fetched.headers,
    html: fetched.body,
    renderMode: "static",
    loadMs: 0,
    byteSize: fetched.byteLength,
  });

  const pageInput: AnalyzedPageInput = {
    auditId: finding.audit_id,
    pageId: finding.page_id ?? "verify-single-page",
    url: finding.page_url,
    finalUrl: fetched.finalUrl,
    httpStatus: fetched.status,
    headers: fetched.headers,
    redirectChain: fetched.redirectChain,
    html: fetched.body,
    byteSize: fetched.byteLength,
    renderMode: "static",
    screenshotPath: null,
    renderedMetrics: null,
    extracted,
  };

  let origin = finding.page_url;
  try {
    origin = new URL(fetched.finalUrl).origin;
  } catch {
    origin = finding.page_url;
  }

  const ctx: AnalyzerSiteContext = {
    auditId: finding.audit_id,
    origin,
    pages: [pageInput],
    guardOptions,
  };

  let drafts: AnalyzerFindingDraft[] = [];

  switch (finding.category) {
    case "seo":
      drafts = await runSeoAnalyzer(ctx, { verifyCanonicals: false });
      break;
    case "links": {
      const linkProbes = await probeLinksForSite({
        pages: [pageInput],
        guardOptions,
      });
      drafts = await runLinksAnalyzer({ ...ctx, linkProbes });
      break;
    }
    case "images":
      drafts = await runImagesAnalyzer(ctx);
      break;
    case "content":
      drafts = await runContentAnalyzer(ctx);
      break;
    case "accessibility":
      // Static markup + landmarks checks cleanly run synchronously without needing full trace
      drafts = await analyzeAccessibility(ctx);
      break;
    case "performance": {
      const perf = await runPerformanceAnalyzer(ctx, {
        maxKeyPages: 1,
        strategies: ["mobile"],
      });
      drafts = perf.findings;
      break;
    }
    case "security":
      drafts = await analyzeSecurity(ctx);
      break;
  }

  const stillMatches = drafts.filter(
    (d) =>
      d.ruleId === finding.rule_id &&
      (d.selector === finding.selector ||
        finding.selector === "document" ||
        drafts.some((x) => x.ruleId === finding.rule_id))
  );

  if (stillMatches.length > 0) {
    return {
      outcome: "still_failing",
      detail: `${finding.rule_id} still triggers on ${fetched.finalUrl}: ${stillMatches[0].evidence}`,
      checkedAt,
    };
  }

  return {
    outcome: "passed",
    detail: `Verified against live HTTP ${fetched.status} response from ${fetched.finalUrl}: ${finding.rule_id} no longer triggers.`,
    checkedAt,
  };
}
