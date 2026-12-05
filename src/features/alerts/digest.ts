import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuditFindingSnapshot } from "./evaluator";

export interface DigestDiffSummary {
  projectId: string;
  projectOrigin: string;
  latestScore: number | null;
  scoreDelta: number | null;
  newCount: number;
  fixedCount: number;
  returningCount: number;
  topNewTitles: string[];
}

function keyOf(f: AuditFindingSnapshot): string {
  return `${f.ruleId}::${f.pageUrl ?? "*"}`;
}

/**
 * Pure weekly digest classifier across 3 ordered audit snapshots:
 * olderBaseline -> previous -> latest.
 * - new: open in latest, never seen open in previous or olderBaseline
 * - fixed: open in previous, NOT open in latest
 * - returning: seen open in olderBaseline, NOT open in previous (was fixed), open again in latest
 */
export function computeWeeklyDigestDiff(params: {
  projectId: string;
  projectOrigin: string;
  latestScore: number | null;
  previousScore: number | null;
  latestFindings: AuditFindingSnapshot[];
  previousFindings: AuditFindingSnapshot[];
  olderFindings: AuditFindingSnapshot[];
}): DigestDiffSummary {
  const latestOpen = params.latestFindings.filter((f) => f.status === "open");
  const prevOpenSet = new Set(
    params.previousFindings.filter((f) => f.status === "open").map(keyOf)
  );
  const olderOpenSet = new Set(
    params.olderFindings.filter((f) => f.status === "open").map(keyOf)
  );
  const latestOpenSet = new Set(latestOpen.map(keyOf));

  const newItems: AuditFindingSnapshot[] = [];
  const returningItems: AuditFindingSnapshot[] = [];

  for (const finding of latestOpen) {
    const k = keyOf(finding);
    if (!prevOpenSet.has(k)) {
      if (olderOpenSet.has(k)) {
        returningItems.push(finding);
      } else {
        newItems.push(finding);
      }
    }
  }

  let fixedCount = 0;
  for (const prevKey of prevOpenSet) {
    if (!latestOpenSet.has(prevKey)) {
      fixedCount += 1;
    }
  }

  const scoreDelta =
    params.latestScore !== null && params.previousScore !== null
      ? params.latestScore - params.previousScore
      : null;

  return {
    projectId: params.projectId,
    projectOrigin: params.projectOrigin,
    latestScore: params.latestScore,
    scoreDelta,
    newCount: newItems.length,
    fixedCount,
    returningCount: returningItems.length,
    topNewTitles: newItems.slice(0, 5).map((i) => `${i.ruleId}: ${i.title}`),
  };
}

/**
 * Builds and persists a weekly_digest alert event for a user's digest-enabled schedules.
 */
export async function generateUserWeeklyDigest(params: {
  admin: SupabaseClient;
  userId: string;
  now?: Date;
}): Promise<{ alertEventId: string | null; projects: DigestDiffSummary[] }> {
  const now = params.now ?? new Date();
  const { data: schedules } = await params.admin
    .from("schedules")
    .select("project_id, projects!inner(origin)")
    .eq("user_id", params.userId)
    .eq("is_active", true)
    .eq("digest_enabled", true);

  if (!schedules || schedules.length === 0) {
    return { alertEventId: null, projects: [] };
  }

  const summaries: DigestDiffSummary[] = [];

  for (const row of schedules) {
    const projectOrigin =
      (row.projects as { origin?: string } | null)?.origin ?? "Scheduled project";
    const { data: audits } = await params.admin
      .from("audits")
      .select("id, overall_score, created_at")
      .eq("project_id", row.project_id)
      .in("status", ["done", "partial"])
      .order("created_at", { ascending: false })
      .limit(3);

    if (!audits || audits.length === 0) continue;

    const latest = audits[0]!;
    const previous = audits[1] ?? null;
    const older = audits[2] ?? null;

    const loadFindings = async (auditId: string | null) => {
      if (!auditId) return [];
      const { data } = await params.admin
        .from("findings")
        .select("rule_id, category, severity, status, title, page_id")
        .eq("audit_id", auditId);
      return (data ?? []).map((f) => ({
        ruleId: f.rule_id,
        category: f.category,
        severity: f.severity,
        status: f.status,
        title: f.title,
        pageUrl: f.page_id ? String(f.page_id) : null,
      }));
    };

    const [latestFindings, previousFindings, olderFindings] = await Promise.all([
      loadFindings(latest.id),
      loadFindings(previous?.id ?? null),
      loadFindings(older?.id ?? null),
    ]);

    summaries.push(
      computeWeeklyDigestDiff({
        projectId: row.project_id,
        projectOrigin,
        latestScore: latest.overall_score,
        previousScore: previous?.overall_score ?? null,
        latestFindings,
        previousFindings,
        olderFindings,
      })
    );
  }

  if (summaries.length === 0) {
    return { alertEventId: null, projects: [] };
  }

  const totals = summaries.reduce(
    (acc, s) => ({
      newCount: acc.newCount + s.newCount,
      fixedCount: acc.fixedCount + s.fixedCount,
      returningCount: acc.returningCount + s.returningCount,
    }),
    { newCount: 0, fixedCount: 0, returningCount: 0 }
  );

  const weekKey = `${now.getUTCFullYear()}-W${String(Math.ceil((now.getUTCDate() + 6) / 7)).padStart(2, "0")}-${now.getUTCMonth() + 1}`;
  const { data: inserted } = await params.admin
    .from("alert_events")
    .insert({
      user_id: params.userId,
      project_id: summaries[0]!.projectId,
      event_kind: "weekly_digest",
      severity: "info",
      dedupe_key: `weekly_digest:${params.userId}:${weekKey}`,
      title: `Weekly digest: +${totals.newCount} new, -${totals.fixedCount} fixed, ${totals.returningCount} returning`,
      summary: summaries
        .map(
          (s) =>
            `${s.projectOrigin} (${s.latestScore ?? "—"}/100): +${s.newCount} new, -${s.fixedCount} fixed, ${s.returningCount} returning`
        )
        .join(" | "),
      evidence: {
        weekKey,
        totals,
        projects: summaries,
      },
      status: "unread",
    })
    .select("id")
    .single();

  return { alertEventId: inserted?.id ?? null, projects: summaries };
}
