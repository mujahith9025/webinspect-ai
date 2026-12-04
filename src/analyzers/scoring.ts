import { SCORING_VERSION } from "@/analyzers/contracts";
import { getRuleMeta } from "@/analyzers/registry";
import type {
  AnalyzedPageInput,
  AnalyzerFindingDraft,
  GroupedFixTask,
  GroupedTaskLocation,
  PsiMetricSnapshot,
  RobotsSiteStatus,
  RuleSeverity,
  ScoringBreakdownLedger,
  ScoringCategoryBreakdown,
  ScoringCategoryDeduction,
} from "@/analyzers/types";
import {
  type FindingConfidence,
  type FindingEffort,
  type InspectionCategory,
  SITE_CORE_LAYERS,
} from "@/types/inspection";

export const SEVERITY_PENALTY: Record<RuleSeverity, number> = {
  critical: 40,
  high: 20,
  medium: 10,
  low: 4,
  info: 0,
};

export const CONFIDENCE_WEIGHT: Record<FindingConfidence, number> = {
  high: 1.0,
  medium: 0.7,
  low: 0.4,
};

export const EFFORT_DIVISOR: Record<FindingEffort, number> = {
  quick: 1,
  moderate: 2,
  substantial: 3,
};

export const CATEGORY_WEIGHTS: Record<InspectionCategory, number> = {
  seo: 25,
  performance: 25,
  accessibility: 20,
  links: 10,
  images: 10,
  content: 10,
};

export const SITE_BLOCKER_SCORE_CAP = 50;

const SEVERITY_ORDER: Record<RuleSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

const CONFIDENCE_ORDER: Record<FindingConfidence, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isRootUrl(rawUrl: string, origin: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const originParsed = new URL(origin);
    return (
      parsed.origin === originParsed.origin &&
      (parsed.pathname === "/" || parsed.pathname === "")
    );
  } catch {
    return rawUrl.endsWith("/");
  }
}

export function detectSiteWideBlocker(params: {
  origin: string;
  pages: AnalyzedPageInput[];
  findings: AnalyzerFindingDraft[];
  robotsTxt?: RobotsSiteStatus;
  explicitBlockReason?: string | null;
}): { triggered: boolean; reason: string | null } {
  if (params.explicitBlockReason) {
    return { triggered: true, reason: params.explicitBlockReason };
  }

  if (params.robotsTxt && params.robotsTxt.allowSeed === false) {
    return {
      triggered: true,
      reason:
        params.robotsTxt.blockReason ??
        "Site-wide blocker: robots.txt disallows crawling of the site root.",
    };
  }

  const rootNoindex = params.findings.find(
    (f) => f.ruleId === "SEO-007" && isRootUrl(f.pageUrl, params.origin)
  );
  if (rootNoindex) {
    return {
      triggered: true,
      reason:
        "Site-wide blocker: homepage emits an accidental noindex directive (SEO-007), capping overall score at 50.",
    };
  }

  const rootPage = params.pages.find((p) =>
    isRootUrl(p.finalUrl || p.url, params.origin)
  );
  if (rootPage && (rootPage.httpStatus === 0 || rootPage.httpStatus >= 400)) {
    return {
      triggered: true,
      reason: `Site-wide blocker: site root returned HTTP ${rootPage.httpStatus}, capping overall score at 50.`,
    };
  }

  return { triggered: false, reason: null };
}

function buildQualitativeEffect(
  ruleId: string,
  category: InspectionCategory | "security"
): string {
  const meta = getRuleMeta(ruleId);
  const spec = SITE_CORE_LAYERS.find((l) => l.category === category);
  const layerLabel = spec?.label ?? "Site Quality";
  if (meta) {
    return `Improves ${layerLabel}: ${meta.whyItMatters}`;
  }
  return `Eliminates recurring ${layerLabel.toLowerCase()} defects across affected templates.`;
}

/**
 * Groups identical findings by ruleId across all affected pages and computes
 * Priority = (severityPenalty * reach * confidence) / effort.
 */
export function groupAndRankFindings(
  findings: AnalyzerFindingDraft[],
  totalPages: number
): GroupedFixTask[] {
  const safeTotalPages = Math.max(1, totalPages);
  const grouped = new Map<
    string,
    {
      ruleId: string;
      category: AnalyzerFindingDraft["category"];
      severity: RuleSeverity;
      confidence: FindingConfidence;
      effort: FindingEffort;
      howToFix: string;
      codePatch: AnalyzerFindingDraft["codePatch"] | null;
      locations: GroupedTaskLocation[];
      uniquePages: Set<string>;
    }
  >();

  for (const finding of findings) {
    if (finding.isScored === false || finding.category === "security") continue;
    if (finding.measurementStatus === "not_measured") continue;

    const existing = grouped.get(finding.ruleId);
    const location: GroupedTaskLocation = {
      pageUrl: finding.pageUrl,
      selector: finding.selector,
      snippet: finding.snippet,
      screenshotPath: finding.screenshotPath ?? null,
      highlightRect: finding.highlightRect ?? null,
      evidence: finding.evidence,
    };

    if (!existing) {
      grouped.set(finding.ruleId, {
        ruleId: finding.ruleId,
        category: finding.category,
        severity: finding.severity,
        confidence: finding.confidence,
        effort: finding.effort,
        howToFix: finding.howToFix,
        codePatch: finding.codePatch ?? null,
        locations: [location],
        uniquePages: new Set([finding.pageUrl]),
      });
    } else {
      existing.locations.push(location);
      existing.uniquePages.add(finding.pageUrl);
      if (SEVERITY_ORDER[finding.severity] > SEVERITY_ORDER[existing.severity]) {
        existing.severity = finding.severity;
      }
      if (
        CONFIDENCE_ORDER[finding.confidence] > CONFIDENCE_ORDER[existing.confidence]
      ) {
        existing.confidence = finding.confidence;
      }
      if (!existing.codePatch && finding.codePatch) {
        existing.codePatch = finding.codePatch;
      }
    }
  }

  const tasks: GroupedFixTask[] = [];
  for (const entry of grouped.values()) {
    const affectedCount = entry.uniquePages.size;
    const reach = round2(Math.min(1, affectedCount / safeTotalPages));
    const penalty = SEVERITY_PENALTY[entry.severity];
    const confWeight = CONFIDENCE_WEIGHT[entry.confidence];
    const effortDiv = EFFORT_DIVISOR[entry.effort];
    const priorityScore = round2((penalty * reach * confWeight) / effortDiv);
    const meta = getRuleMeta(entry.ruleId);

    tasks.push({
      rank: 0,
      ruleId: entry.ruleId,
      title: meta?.title ?? entry.ruleId,
      category: entry.category,
      severity: entry.severity,
      confidence: entry.confidence,
      effort: entry.effort,
      affectedCount,
      totalPages: safeTotalPages,
      reach,
      priorityScore,
      locations: entry.locations,
      expectedEffect: buildQualitativeEffect(entry.ruleId, entry.category),
      howToFix: entry.howToFix,
      codePatch: entry.codePatch,
    });
  }

  tasks.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    if (SEVERITY_ORDER[b.severity] !== SEVERITY_ORDER[a.severity]) {
      return SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity];
    }
    if (b.affectedCount !== a.affectedCount) return b.affectedCount - a.affectedCount;
    return a.ruleId.localeCompare(b.ruleId);
  });

  return tasks.map((task, idx) => ({ ...task, rank: idx + 1 }));
}

export interface ComputeDeterministicScoresInput {
  origin: string;
  pages: AnalyzedPageInput[];
  findings: AnalyzerFindingDraft[];
  psiMetrics: PsiMetricSnapshot[];
  performanceScore?: number | null;
  performanceStatus?: "measured" | "not_measured";
  performanceNotMeasuredReason?: string | null;
  lighthouseVersion?: string | null;
  robotsTxt?: RobotsSiteStatus;
  explicitBlockReason?: string | null;
  categoryStatusOverrides?: Partial<
    Record<
      InspectionCategory,
      { status: "measured" | "not_measured"; reason?: string | null }
    >
  >;
}

/**
 * Pure, deterministic health score calculation matching the exact Phase 5 specification:
 * - Category score = max(0, 100 - sum(severityPenalty * shareOfPagesAffected))
 * - Performance score = Lighthouse Performance lab score (25 weight)
 * - Weights = SEO 25, Performance 25, Accessibility 20, Links 10, Images 10, Content 10
 * - Proportional reweighting across measured categories when any category is not_measured
 * - Site-wide blocker caps overall score at 50
 */
export function computeDeterministicScores(
  input: ComputeDeterministicScoresInput
): ScoringBreakdownLedger {
  const measuredPages = input.pages.filter((p) => p.httpStatus > 0);
  const totalMeasuredPages = Math.max(1, measuredPages.length || input.pages.length);

  // Derive Lighthouse score & version cleanly from psiMetrics when not explicitly passed
  const measuredPsi = input.psiMetrics.filter(
    (m) => m.status === "measured" && m.performanceScore !== null
  );
  const computedPerfScore =
    input.performanceScore !== undefined
      ? input.performanceScore
      : measuredPsi.length > 0
        ? Math.round(
            measuredPsi.reduce((acc, m) => acc + (m.performanceScore ?? 0), 0) /
              measuredPsi.length
          )
        : null;

  const computedPerfStatus: "measured" | "not_measured" =
    input.performanceStatus ??
    (computedPerfScore !== null ? "measured" : "not_measured");

  const lighthouseVersion =
    input.lighthouseVersion ??
    measuredPsi.find((m) => m.lighthouseVersion)?.lighthouseVersion ??
    null;

  const preliminaryCategories: ScoringCategoryBreakdown[] = SITE_CORE_LAYERS.map(
    (layer) => {
      const catFindings = input.findings.filter((f) => f.category === layer.category);

      let criticalCount = 0;
      let highCount = 0;
      let mediumCount = 0;
      let lowCount = 0;
      let infoCount = 0;

      for (const f of catFindings) {
        if (f.severity === "critical") criticalCount += 1;
        else if (f.severity === "high") highCount += 1;
        else if (f.severity === "medium") mediumCount += 1;
        else if (f.severity === "low") lowCount += 1;
        else infoCount += 1;
      }

      const override = input.categoryStatusOverrides?.[layer.category];

      if (layer.category === "performance") {
        const status = override?.status ?? computedPerfStatus;
        const score = status === "measured" ? computedPerfScore : null;
        return {
          category: layer.category,
          label: layer.label,
          baseWeight: CATEGORY_WEIGHTS.performance,
          effectiveWeight: 0,
          status,
          score,
          notMeasuredReason:
            status === "not_measured"
              ? (override?.reason ??
                input.performanceNotMeasuredReason ??
                input.psiMetrics.find((m) => m.notMeasuredReason)?.notMeasuredReason ??
                "PageSpeed Insights telemetry was not measured.")
              : null,
          deductions: [],
          criticalCount,
          highCount,
          mediumCount,
          lowCount,
          infoCount,
        };
      }

      if (override?.status === "not_measured" || input.pages.length === 0) {
        return {
          category: layer.category,
          label: layer.label,
          baseWeight: CATEGORY_WEIGHTS[layer.category],
          effectiveWeight: 0,
          status: "not_measured",
          score: null,
          notMeasuredReason:
            override?.reason ?? "No crawled pages available to evaluate this category.",
          deductions: [],
          criticalCount,
          highCount,
          mediumCount,
          lowCount,
          infoCount,
        };
      }

      // Deduplicate by (ruleId, pageUrl), retaining max severity per rule on each page
      const byRule = new Map<
        string,
        {
          ruleId: string;
          severity: RuleSeverity;
          pages: Set<string>;
        }
      >();

      for (const f of catFindings) {
        if (f.isScored === false || f.measurementStatus === "not_measured") continue;
        const entry = byRule.get(f.ruleId);
        if (!entry) {
          byRule.set(f.ruleId, {
            ruleId: f.ruleId,
            severity: f.severity,
            pages: new Set([f.pageUrl]),
          });
        } else {
          entry.pages.add(f.pageUrl);
          if (SEVERITY_ORDER[f.severity] > SEVERITY_ORDER[entry.severity]) {
            entry.severity = f.severity;
          }
        }
      }

      const deductions: ScoringCategoryDeduction[] = [];
      let totalDeduction = 0;

      for (const ruleEntry of byRule.values()) {
        const penalty = SEVERITY_PENALTY[ruleEntry.severity];
        if (penalty === 0) continue;
        const affectedPages = ruleEntry.pages.size;
        const shareOfPages = round2(Math.min(1, affectedPages / totalMeasuredPages));
        const deductionPoints = round2(penalty * (affectedPages / totalMeasuredPages));
        totalDeduction += penalty * Math.min(1, affectedPages / totalMeasuredPages);

        deductions.push({
          ruleId: ruleEntry.ruleId,
          title: getRuleMeta(ruleEntry.ruleId)?.title ?? ruleEntry.ruleId,
          severity: ruleEntry.severity,
          penaltyWeight: penalty,
          affectedPages,
          totalPages: totalMeasuredPages,
          shareOfPages,
          deductionPoints,
        });
      }

      deductions.sort((a, b) => b.deductionPoints - a.deductionPoints);

      const categoryScore = Math.max(0, Math.round(100 - totalDeduction));

      return {
        category: layer.category,
        label: layer.label,
        baseWeight: CATEGORY_WEIGHTS[layer.category],
        effectiveWeight: 0,
        status: "measured",
        score: categoryScore,
        notMeasuredReason: null,
        deductions,
        criticalCount,
        highCount,
        mediumCount,
        lowCount,
        infoCount,
      };
    }
  );

  const measuredCategories = preliminaryCategories.filter(
    (c) => c.status === "measured" && c.score !== null
  );
  const measuredBaseWeightSum = measuredCategories.reduce(
    (acc, c) => acc + c.baseWeight,
    0
  );
  const reweighted = measuredBaseWeightSum > 0 && measuredBaseWeightSum < 100;

  const categories: ScoringCategoryBreakdown[] = preliminaryCategories.map((c) => ({
    ...c,
    effectiveWeight:
      c.status === "measured" && c.score !== null && measuredBaseWeightSum > 0
        ? round2((c.baseWeight / measuredBaseWeightSum) * 100)
        : 0,
  }));

  let rawWeightedScore: number | null = null;
  let overallScore: number | null = null;
  const overallStatus: "measured" | "not_measured" =
    measuredBaseWeightSum > 0 ? "measured" : "not_measured";

  if (measuredBaseWeightSum > 0) {
    const weightedSum = measuredCategories.reduce(
      (acc, c) => acc + ((c.score ?? 0) * c.baseWeight) / measuredBaseWeightSum,
      0
    );
    rawWeightedScore = round2(weightedSum);
    overallScore = Math.round(weightedSum);
  }

  const blocker = detectSiteWideBlocker({
    origin: input.origin,
    pages: input.pages,
    findings: input.findings,
    robotsTxt: input.robotsTxt,
    explicitBlockReason: input.explicitBlockReason,
  });

  if (blocker.triggered && overallScore !== null) {
    overallScore = Math.min(overallScore, SITE_BLOCKER_SCORE_CAP);
  }

  const fixFirst = groupAndRankFindings(input.findings, totalMeasuredPages);

  return {
    scoringVersion: SCORING_VERSION,
    lighthouseVersion,
    totalMeasuredPages,
    rawWeightedScore,
    overallScore,
    overallStatus,
    siteBlockerTriggered: blocker.triggered,
    siteBlockerReason: blocker.reason,
    reweighted,
    measuredBaseWeightSum,
    categories,
    fixFirst,
  };
}
