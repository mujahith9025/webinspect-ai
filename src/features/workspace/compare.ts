import type {
  AuditRecord,
  PersistedFindingRow,
  PersistedPageRow,
  PersistedScoreRow,
} from "@/features/crawler/jobs";
import { SITE_CORE_LAYERS, type ExtendedFindingSeverity } from "@/types/inspection";

export type CompareDiffClassification = "new" | "fixed" | "persisting" | "returning";

export interface CompareFindingDiffItem {
  classification: CompareDiffClassification;
  ruleId: string;
  category: PersistedFindingRow["category"];
  severity: ExtendedFindingSeverity;
  pageUrl: string;
  path: string;
  selector: string;
  evidence: string;
  baselineFindingId: string | null;
  currentFindingId: string | null;
  baselineStatus: string | null;
  currentStatus: string | null;
}

export interface CompareCategoryDelta {
  category: (typeof SITE_CORE_LAYERS)[number]["category"];
  label: string;
  weight: number;
  baselineScore: number | null;
  currentScore: number | null;
  delta: number | null;
  baselineStatus: "measured" | "not_measured";
  currentStatus: "measured" | "not_measured";
}

export interface AuditComparisonResult {
  baselineAudit: Pick<
    AuditRecord,
    | "id"
    | "target_url"
    | "status"
    | "overall_score"
    | "scoring_version"
    | "lighthouse_version"
    | "pages_crawled"
    | "max_pages"
    | "max_depth"
    | "completed_at"
    | "created_at"
  >;
  currentAudit: Pick<
    AuditRecord,
    | "id"
    | "target_url"
    | "status"
    | "overall_score"
    | "scoring_version"
    | "lighthouse_version"
    | "pages_crawled"
    | "max_pages"
    | "max_depth"
    | "completed_at"
    | "created_at"
  >;
  overallDelta: number | null;
  coverageDiff: {
    differs: boolean;
    warnings: string[];
    onlyInBaselinePaths: string[];
    onlyInCurrentPaths: string[];
    sharedPathsCount: number;
  };
  categoryDeltas: CompareCategoryDelta[];
  counts: Record<CompareDiffClassification, number>;
  items: CompareFindingDiffItem[];
}

function normalizePath(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname || "/";
  } catch {
    return rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`;
  }
}

function makeFindingKey(
  f: Pick<PersistedFindingRow, "rule_id" | "page_url" | "selector">
): string {
  return `${f.rule_id}::${normalizePath(f.page_url)}::${f.selector.trim()}`;
}

function makeRulePathKey(f: Pick<PersistedFindingRow, "rule_id" | "page_url">): string {
  return `${f.rule_id}::${normalizePath(f.page_url)}`;
}

/**
 * Compares two audits cleanly across category scores, crawl coverage, and finding
 * lifecycles (new, fixed, persisting, returning).
 */
export function compareTwoAudits(params: {
  baseline: {
    audit: AuditComparisonResult["baselineAudit"];
    scores: PersistedScoreRow[];
    pages: Pick<PersistedPageRow, "url" | "path">[];
    findings: PersistedFindingRow[];
  };
  current: {
    audit: AuditComparisonResult["currentAudit"];
    scores: PersistedScoreRow[];
    pages: Pick<PersistedPageRow, "url" | "path">[];
    findings: PersistedFindingRow[];
  };
  priorHistoryRulePaths?: Set<string>;
}): AuditComparisonResult {
  const { baseline, current, priorHistoryRulePaths } = params;

  const basePaths = new Set(baseline.pages.map((p) => p.path || normalizePath(p.url)));
  const currPaths = new Set(current.pages.map((p) => p.path || normalizePath(p.url)));

  const onlyInBaselinePaths = Array.from(basePaths)
    .filter((p) => !currPaths.has(p))
    .sort();
  const onlyInCurrentPaths = Array.from(currPaths)
    .filter((p) => !basePaths.has(p))
    .sort();
  const sharedPathsCount = Array.from(currPaths).filter((p) => basePaths.has(p)).length;

  const warnings: string[] = [];
  if (onlyInBaselinePaths.length > 0 || onlyInCurrentPaths.length > 0) {
    warnings.push(
      `Crawled route sets differ (${onlyInBaselinePaths.length} only in baseline, ${onlyInCurrentPaths.length} only in current). Fixed/new counts reflect observed URLs cleanly.`
    );
  }
  if (
    baseline.audit.max_pages !== current.audit.max_pages ||
    baseline.audit.max_depth !== current.audit.max_depth
  ) {
    warnings.push(
      `Crawl limits changed between runs (baseline ${baseline.audit.max_pages}p/d${baseline.audit.max_depth} vs current ${current.audit.max_pages}p/d${current.audit.max_depth}).`
    );
  }
  if (baseline.audit.scoring_version !== current.audit.scoring_version) {
    warnings.push(
      `Scoring engine version changed (${baseline.audit.scoring_version} -> ${current.audit.scoring_version}).`
    );
  }
  if (baseline.audit.lighthouse_version !== current.audit.lighthouse_version) {
    warnings.push(
      `Lighthouse telemetry version changed (${baseline.audit.lighthouse_version} -> ${current.audit.lighthouse_version}).`
    );
  }

  const baseScoreByCat = new Map(baseline.scores.map((s) => [s.category, s]));
  const currScoreByCat = new Map(current.scores.map((s) => [s.category, s]));

  const categoryDeltas: CompareCategoryDelta[] = SITE_CORE_LAYERS.map((layer) => {
    const b = baseScoreByCat.get(layer.category);
    const c = currScoreByCat.get(layer.category);
    const baselineScore = b?.score ?? null;
    const currentScore = c?.score ?? null;
    return {
      category: layer.category,
      label: layer.label,
      weight: layer.weight,
      baselineScore,
      currentScore,
      delta:
        baselineScore !== null && currentScore !== null
          ? currentScore - baselineScore
          : null,
      baselineStatus: b?.status ?? "not_measured",
      currentStatus: c?.status ?? "not_measured",
    };
  });

  const baseByKey = new Map<string, PersistedFindingRow>();
  for (const f of baseline.findings) {
    if (f.is_scored === false) continue;
    baseByKey.set(makeFindingKey(f), f);
  }

  const currByKey = new Map<string, PersistedFindingRow>();
  for (const f of current.findings) {
    if (f.is_scored === false) continue;
    currByKey.set(makeFindingKey(f), f);
  }

  const items: CompareFindingDiffItem[] = [];
  const counts: Record<CompareDiffClassification, number> = {
    new: 0,
    fixed: 0,
    persisting: 0,
    returning: 0,
  };

  for (const [key, curr] of currByKey.entries()) {
    const base = baseByKey.get(key);
    const path = normalizePath(curr.page_url);
    const rulePath = makeRulePathKey(curr);

    if (base) {
      // If marked fixed in baseline or verified passed earlier and still present -> returning!
      const isReturning = base.status === "fixed" || base.verify_outcome === "passed";
      const classification: CompareDiffClassification = isReturning
        ? "returning"
        : "persisting";
      counts[classification] += 1;
      items.push({
        classification,
        ruleId: curr.rule_id,
        category: curr.category,
        severity: curr.severity,
        pageUrl: curr.page_url,
        path,
        selector: curr.selector,
        evidence: curr.evidence,
        baselineFindingId: base.id,
        currentFindingId: curr.id,
        baselineStatus: base.status ?? "open",
        currentStatus: curr.status ?? "open",
      });
    } else {
      const seenBefore = priorHistoryRulePaths?.has(rulePath) ?? false;
      const classification: CompareDiffClassification = seenBefore
        ? "returning"
        : "new";
      counts[classification] += 1;
      items.push({
        classification,
        ruleId: curr.rule_id,
        category: curr.category,
        severity: curr.severity,
        pageUrl: curr.page_url,
        path,
        selector: curr.selector,
        evidence: curr.evidence,
        baselineFindingId: null,
        currentFindingId: curr.id,
        baselineStatus: null,
        currentStatus: curr.status ?? "open",
      });
    }
  }

  for (const [key, base] of baseByKey.entries()) {
    if (currByKey.has(key)) continue;
    const path = normalizePath(base.page_url);
    // Only mark fixed if the page was actually crawled in current run (or baseline was open on a covered page)
    if (currPaths.size > 0 && !currPaths.has(path)) continue;
    if (base.status === "ignored") continue;

    counts.fixed += 1;
    items.push({
      classification: "fixed",
      ruleId: base.rule_id,
      category: base.category,
      severity: base.severity,
      pageUrl: base.page_url,
      path,
      selector: base.selector,
      evidence: base.evidence,
      baselineFindingId: base.id,
      currentFindingId: null,
      baselineStatus: base.status ?? "open",
      currentStatus: "fixed",
    });
  }

  const orderWeight: Record<CompareDiffClassification, number> = {
    returning: 0,
    new: 1,
    persisting: 2,
    fixed: 3,
  };
  items.sort((a, b) => {
    if (orderWeight[a.classification] !== orderWeight[b.classification]) {
      return orderWeight[a.classification] - orderWeight[b.classification];
    }
    return a.ruleId.localeCompare(b.ruleId);
  });

  const overallDelta =
    baseline.audit.overall_score !== null && current.audit.overall_score !== null
      ? current.audit.overall_score - baseline.audit.overall_score
      : null;

  return {
    baselineAudit: baseline.audit,
    currentAudit: current.audit,
    overallDelta,
    coverageDiff: {
      differs: warnings.length > 0,
      warnings,
      onlyInBaselinePaths,
      onlyInCurrentPaths,
      sharedPathsCount,
    },
    categoryDeltas,
    counts,
    items,
  };
}

/**
 * Neutralizes spreadsheet CSV formula injection (CWE-1236) and properly quotes fields.
 */
export function safeCsvEscape(value: string | number | null | undefined): string {
  const raw = (value === null || value === undefined ? "" : String(value)).replace(
    /\u0000/g,
    ""
  );
  const formulaSafe = /^\s*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function exportFindingsToCsv(
  rows: Array<{
    ruleId: string;
    category: string;
    severity: string;
    status: string;
    pageUrl: string;
    selector: string;
    evidence: string;
    howToFix: string;
  }>
): string {
  const header = [
    "Rule ID",
    "Category",
    "Severity",
    "Status",
    "Page URL",
    "Selector",
    "Evidence",
    "How To Fix",
  ]
    .map(safeCsvEscape)
    .join(",");

  const body = rows.map((r) =>
    [
      r.ruleId,
      r.category,
      r.severity,
      r.status,
      r.pageUrl,
      r.selector,
      r.evidence,
      r.howToFix,
    ]
      .map(safeCsvEscape)
      .join(",")
  );

  return [header, ...body].join("\r\n");
}
