import type {
  AuditRecord,
  createSupabaseAuditStore,
  PersistedFindingRow,
  PersistedPageRow,
  PersistedScoreRow,
} from "@/features/crawler/jobs";
import type { ReportProgressDeltaSummary } from "@/features/reports/pdf-generator";
import { compareTwoAudits } from "@/features/workspace/compare";

/**
 * Computes progress delta metadata against a prior completed audit on the same site/project.
 */
export async function loadReportProgressSummary(params: {
  store: ReturnType<typeof createSupabaseAuditStore>;
  currentAudit: AuditRecord;
  currentScores: PersistedScoreRow[];
  currentPages: PersistedPageRow[];
  currentFindings: PersistedFindingRow[];
  baselineCandidate?: AuditRecord | null;
  availableAudits?: AuditRecord[];
}): Promise<ReportProgressDeltaSummary | null> {
  const {
    store,
    currentAudit,
    currentScores,
    currentPages,
    currentFindings,
    baselineCandidate,
    availableAudits = [],
  } = params;

  const baselineAudit =
    baselineCandidate ??
    availableAudits.find(
      (a) =>
        a.id !== currentAudit.id &&
        (a.status === "done" || a.status === "partial") &&
        (currentAudit.project_id
          ? a.project_id === currentAudit.project_id
          : a.target_url === currentAudit.target_url)
    ) ??
    null;

  if (!baselineAudit) {
    return null;
  }

  const [baseScores, basePages, baseFindings] = await Promise.all([
    store.listScores ? store.listScores(baselineAudit.id) : Promise.resolve([]),
    store.listPages(baselineAudit.id),
    store.listFindings ? store.listFindings(baselineAudit.id) : Promise.resolve([]),
  ]);

  const comp = compareTwoAudits({
    baseline: {
      audit: baselineAudit,
      scores: baseScores,
      pages: basePages,
      findings: baseFindings,
    },
    current: {
      audit: currentAudit,
      scores: currentScores,
      pages: currentPages,
      findings: currentFindings,
    },
  });

  return {
    baselineAuditId: baselineAudit.id,
    baselineScore: baselineAudit.overall_score,
    overallDelta: comp.overallDelta,
    resolvedCount: comp.counts.fixed,
    introducedCount: comp.counts.new,
    resolvedRules: Array.from(
      new Set(
        comp.items
          .filter((item) => item.classification === "fixed")
          .map((item) => item.ruleId)
      )
    ).slice(0, 6),
    introducedRules: Array.from(
      new Set(
        comp.items
          .filter((item) => item.classification === "new")
          .map((item) => item.ruleId)
      )
    ).slice(0, 6),
  };
}
