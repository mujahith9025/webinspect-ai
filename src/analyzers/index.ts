import { analyzeAccessibility } from "@/analyzers/accessibility";
import { runContentAnalyzer } from "@/analyzers/content";
import { probeImagesForSite, runImagesAnalyzer } from "@/analyzers/images";
import { probeLinksForSite, runLinksAnalyzer } from "@/analyzers/links";
import {
  type PerformanceRunOptions,
  runPerformanceAnalyzer,
} from "@/analyzers/performance";
import { createFindingFingerprint } from "@/analyzers/registry";
import { computeDeterministicScores } from "@/analyzers/scoring";
import { runSeoAnalyzer } from "@/analyzers/seo";
import { analyzeSecurity } from "@/analyzers/security";
import type {
  AnalyzerFindingDraft,
  AnalyzerSiteContext,
  PsiMetricSnapshot,
  RuleCategory,
  ScoringBreakdownLedger,
  SitemapAuditEntry,
} from "@/analyzers/types";
import { pinnedFetch } from "@/features/crawler/guard";
import type { GuardOptions } from "@/features/crawler/types";
import type { InspectionCategory } from "@/types/inspection";

export interface CategoryAnalysisSummary {
  category: InspectionCategory | "security";
  status: "measured" | "not_measured";
  score?: number | null;
  notMeasuredReason?: string;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
  totalFindings: number;
}

export interface SiteAnalyzerSuiteResult {
  findings: Array<AnalyzerFindingDraft & { findingFingerprint: string }>;
  categorySummaries: CategoryAnalysisSummary[];
  linkProbes: NonNullable<AnalyzerSiteContext["linkProbes"]>;
  imageProbes: NonNullable<AnalyzerSiteContext["imageProbes"]>;
  performanceMetrics: PsiMetricSnapshot[];
  lighthouseVersion: string | null;
  psiFailureOccurred: boolean;
  scoringBreakdown: ScoringBreakdownLedger;
}

export interface RunSuiteProgressCallbacks {
  onCategoryComplete?: (
    summary: CategoryAnalysisSummary,
    categoryFindings: Array<AnalyzerFindingDraft & { findingFingerprint: string }>
  ) => Promise<void> | void;
  performanceOptions?: PerformanceRunOptions;
}

export async function probeSitemapEntriesForSeo(
  urls: string[],
  guardOptions?: GuardOptions,
  maxToProbe = 25
): Promise<SitemapAuditEntry[]> {
  const unique = Array.from(new Set(urls)).slice(0, maxToProbe);
  const entries: SitemapAuditEntry[] = [];

  for (const url of unique) {
    const res = await pinnedFetch({
      url,
      method: "HEAD",
      timeoutMs: 6_000,
      maxBytes: 64 * 1024,
      guardOptions,
    });
    if (!res.ok) {
      entries.push({
        url,
        status: res.status ?? null,
        redirected: res.redirectChain.length > 0,
        error: `${res.code}: ${res.reason}`,
      });
      continue;
    }

    if (res.status === 405 || res.status === 501) {
      const getRes = await pinnedFetch({
        url,
        method: "GET",
        timeoutMs: 6_000,
        maxBytes: 128 * 1024,
        guardOptions,
      });
      if (!getRes.ok) {
        entries.push({
          url,
          status: getRes.status ?? null,
          redirected: getRes.redirectChain.length > 0,
          error: `${getRes.code}: ${getRes.reason}`,
        });
      } else {
        entries.push({
          url,
          status: getRes.status,
          redirected: getRes.redirectChain.length > 0 || getRes.finalUrl !== url,
          finalUrl: getRes.finalUrl,
        });
      }
    } else {
      entries.push({
        url,
        status: res.status,
        redirected: res.redirectChain.length > 0 || res.finalUrl !== url,
        finalUrl: res.finalUrl,
      });
    }
  }

  return entries;
}

function summarizeCategoryFindings(
  category: RuleCategory,
  drafts: AnalyzerFindingDraft[],
  overrides?: {
    status?: "measured" | "not_measured";
    score?: number | null;
    notMeasuredReason?: string | null;
  }
): CategoryAnalysisSummary {
  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let infoCount = 0;

  for (const item of drafts) {
    if (item.severity === "critical") criticalCount += 1;
    else if (item.severity === "high") highCount += 1;
    else if (item.severity === "medium") mediumCount += 1;
    else if (item.severity === "low") lowCount += 1;
    else infoCount += 1;
  }

  return {
    category,
    status: overrides?.status ?? "measured",
    score: overrides?.score ?? null,
    notMeasuredReason: overrides?.notMeasuredReason ?? undefined,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    infoCount,
    totalFindings: drafts.length,
  };
}

function tagFingerprints(
  drafts: AnalyzerFindingDraft[]
): Array<AnalyzerFindingDraft & { findingFingerprint: string }> {
  const seen = new Set<string>();
  const unique: Array<AnalyzerFindingDraft & { findingFingerprint: string }> = [];

  for (const draft of drafts) {
    const fp = createFindingFingerprint(draft);
    if (seen.has(fp)) continue;
    seen.add(fp);
    unique.push({ ...draft, findingFingerprint: fp });
  }

  return unique;
}

/**
 * Runs all five deterministic Phase 4 analyzers (SEO, Links, Images, Content,
 * Accessibility) plus passive unscored Security Hygiene, emitting category-by-category
 * ledger progress callbacks and leaving Performance marked NOT MEASURED until Phase 5.
 */
export async function runAllPhase4Analyzers(
  baseContext: AnalyzerSiteContext,
  callbacks: RunSuiteProgressCallbacks = {}
): Promise<SiteAnalyzerSuiteResult> {
  const linkProbes =
    baseContext.linkProbes ??
    (await probeLinksForSite({
      pages: baseContext.pages,
      guardOptions: baseContext.guardOptions,
    }));

  const imageProbes =
    baseContext.imageProbes ??
    (await probeImagesForSite({
      pages: baseContext.pages,
      guardOptions: baseContext.guardOptions,
    }));

  const ctx: AnalyzerSiteContext = {
    ...baseContext,
    linkProbes,
    imageProbes,
  };

  const allFindings: Array<AnalyzerFindingDraft & { findingFingerprint: string }> = [];
  const categorySummaries: CategoryAnalysisSummary[] = [];

  // 01. Technical SEO
  const seoDrafts = tagFingerprints(
    await runSeoAnalyzer(ctx, { verifyCanonicals: false })
  );
  const seoSummary = summarizeCategoryFindings("seo", seoDrafts);
  allFindings.push(...seoDrafts);
  categorySummaries.push(seoSummary);
  await callbacks.onCategoryComplete?.(seoSummary, seoDrafts);

  // 02. Performance & PageSpeed Insights (Phase 5)
  const perfResult = await runPerformanceAnalyzer(ctx, callbacks.performanceOptions);
  const perfDrafts = tagFingerprints(perfResult.findings);
  const perfSummary = summarizeCategoryFindings("performance", perfDrafts, {
    status: perfResult.status,
    score: perfResult.performanceScore,
    notMeasuredReason: perfResult.notMeasuredReason,
  });
  allFindings.push(...perfDrafts);
  categorySummaries.push(perfSummary);
  await callbacks.onCategoryComplete?.(perfSummary, perfDrafts);

  // 03. Accessibility
  const a11yDrafts = tagFingerprints(await analyzeAccessibility(ctx));
  const a11ySummary = summarizeCategoryFindings("accessibility", a11yDrafts);
  allFindings.push(...a11yDrafts);
  categorySummaries.push(a11ySummary);
  await callbacks.onCategoryComplete?.(a11ySummary, a11yDrafts);

  // 04. Links
  const linksDrafts = tagFingerprints(await runLinksAnalyzer(ctx));
  const linksSummary = summarizeCategoryFindings("links", linksDrafts);
  allFindings.push(...linksDrafts);
  categorySummaries.push(linksSummary);
  await callbacks.onCategoryComplete?.(linksSummary, linksDrafts);

  // 05. Images
  const imagesDrafts = tagFingerprints(await runImagesAnalyzer(ctx));
  const imagesSummary = summarizeCategoryFindings("images", imagesDrafts);
  allFindings.push(...imagesDrafts);
  categorySummaries.push(imagesSummary);
  await callbacks.onCategoryComplete?.(imagesSummary, imagesDrafts);

  // 06. Content
  const contentDrafts = tagFingerprints(await runContentAnalyzer(ctx));
  const contentSummary = summarizeCategoryFindings("content", contentDrafts);
  allFindings.push(...contentDrafts);
  categorySummaries.push(contentSummary);
  await callbacks.onCategoryComplete?.(contentSummary, contentDrafts);

  // Security Hygiene (informational only, excluded from scores table)
  const securityDrafts = tagFingerprints(await analyzeSecurity(ctx));
  const securitySummary = summarizeCategoryFindings("security", securityDrafts);
  allFindings.push(...securityDrafts);
  categorySummaries.push(securitySummary);
  await callbacks.onCategoryComplete?.(securitySummary, securityDrafts);

  const scoringBreakdown = computeDeterministicScores({
    origin: ctx.origin,
    pages: ctx.pages,
    findings: allFindings,
    psiMetrics: perfResult.metrics,
    performanceScore: perfResult.performanceScore,
    performanceStatus: perfResult.status,
    performanceNotMeasuredReason: perfResult.notMeasuredReason,
    lighthouseVersion: perfResult.lighthouseVersion,
    robotsTxt: ctx.robotsTxt,
  });

  const scoredSummaryByCat = new Map(
    scoringBreakdown.categories.map((c) => [c.category, c])
  );
  const enrichedSummaries: CategoryAnalysisSummary[] = categorySummaries.map((s) => {
    if (s.category === "security") return s;
    const computed = scoredSummaryByCat.get(s.category);
    return computed
      ? {
          ...s,
          status: computed.status,
          score: computed.score,
          notMeasuredReason: computed.notMeasuredReason ?? undefined,
        }
      : s;
  });

  return {
    findings: allFindings,
    categorySummaries: enrichedSummaries,
    linkProbes,
    imageProbes,
    performanceMetrics: perfResult.metrics,
    lighthouseVersion: perfResult.lighthouseVersion,
    psiFailureOccurred: perfResult.psiFailureOccurred,
    scoringBreakdown,
  };
}

export const runAllSiteAnalyzers = runAllPhase4Analyzers;
