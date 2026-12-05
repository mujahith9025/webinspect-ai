import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isScheduledAuditsEnabled } from "@/flags";
import { emitProductionMetric } from "@/lib/observability/telemetry";

export type AlertRuleType =
  | "score_drop"
  | "new_critical"
  | "new_broken_links"
  | "site_unreachable"
  | "cwv_worsened";

export type AlertSeverity = "info" | "medium" | "high" | "critical";
export type CwvRating = "good" | "needs-improvement" | "poor";

export interface AlertRuleConfig {
  ruleType: AlertRuleType;
  isEnabled: boolean;
  thresholdValue: number;
}

export interface AuditFindingSnapshot {
  ruleId: string;
  category: string;
  severity: string;
  status: string;
  title: string;
  pageUrl: string | null;
}

export interface AuditComparisonSnapshot {
  auditId: string;
  projectId: string;
  projectOrigin: string;
  status: string;
  overallScore: number | null;
  pagesCrawled: number;
  scoringVersion: string;
  lighthouseVersion: string;
  blockedReason?: string | null;
  cwvRatings?: {
    lcp?: CwvRating | null;
    inp?: CwvRating | null;
    cls?: CwvRating | null;
  };
  findings: AuditFindingSnapshot[];
}

export interface EvaluatedAlertCandidate {
  eventKind: "rule_alert" | "version_changed";
  ruleType: AlertRuleType | null;
  severity: AlertSeverity;
  dedupeKey: string;
  title: string;
  summary: string;
  evidence: Record<string, unknown>;
}

export interface AlertEvaluationReport {
  candidates: EvaluatedAlertCandidate[];
  suppressedReasons: string[];
  resolvedRuleTypes: AlertRuleType[];
}

export const DEFAULT_ALERT_RULES: AlertRuleConfig[] = [
  { ruleType: "score_drop", isEnabled: true, thresholdValue: 10 },
  { ruleType: "new_critical", isEnabled: true, thresholdValue: 1 },
  { ruleType: "new_broken_links", isEnabled: true, thresholdValue: 1 },
  { ruleType: "site_unreachable", isEnabled: true, thresholdValue: 1 },
  { ruleType: "cwv_worsened", isEnabled: true, thresholdValue: 1 },
];

const CWV_RANK: Record<CwvRating, number> = {
  good: 0,
  "needs-improvement": 1,
  poor: 2,
};

function findingSignature(f: AuditFindingSnapshot): string {
  return `${f.ruleId}::${f.pageUrl ?? "*"}`;
}

function stableHash(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/**
 * Pure deterministic alert rule evaluator with version matching, crawl coverage guard,
 * unreachable retry confirmation, CWV comparison, and fingerprint deduplication.
 */
export function evaluateAuditAlerts(params: {
  current: AuditComparisonSnapshot;
  baseline: AuditComparisonSnapshot | null;
  rules: AlertRuleConfig[];
  unreachableConfirmed: boolean;
}): AlertEvaluationReport {
  const { current, baseline, rules, unreachableConfirmed } = params;
  const candidates: EvaluatedAlertCandidate[] = [];
  const suppressedReasons: string[] = [];
  const resolvedRuleTypes: AlertRuleType[] = [];

  const ruleMap = new Map<AlertRuleType, AlertRuleConfig>();
  for (const def of DEFAULT_ALERT_RULES) {
    ruleMap.set(def.ruleType, def);
  }
  for (const custom of rules) {
    ruleMap.set(custom.ruleType, custom);
  }

  // 1. Site Unreachable (runs even without a prior baseline, gated on confirmation retry)
  const unreachableRule = ruleMap.get("site_unreachable")!;
  const looksUnreachable =
    current.status === "failed" ||
    Boolean(
      current.blockedReason &&
      /unreachable|timeout|dns|enotfound/i.test(current.blockedReason)
    );

  if (unreachableRule.isEnabled && looksUnreachable) {
    if (unreachableConfirmed) {
      candidates.push({
        eventKind: "rule_alert",
        ruleType: "site_unreachable",
        severity: "critical",
        dedupeKey: `site_unreachable:${current.projectId}`,
        title: `Site unreachable after confirmation retry: ${current.projectOrigin}`,
        summary:
          current.blockedReason ??
          "Target origin failed primary crawl and secondary confirmation probe.",
        evidence: {
          auditId: current.auditId,
          status: current.status,
          retryConfirmed: true,
          blockedReason: current.blockedReason ?? null,
        },
      });
    } else {
      suppressedReasons.push(
        "site_unreachable suppressed because retry confirmation probe recovered or did not confirm outage."
      );
    }
  } else {
    resolvedRuleTypes.push("site_unreachable");
  }

  if (!baseline) {
    return { candidates, suppressedReasons, resolvedRuleTypes };
  }

  // 2. Noise Control: Version & Coverage Similarity Checks
  const scoringVersionMatches = baseline.scoringVersion === current.scoringVersion;
  const lighthouseVersionChanged =
    baseline.lighthouseVersion !== current.lighthouseVersion;

  if (lighthouseVersionChanged) {
    candidates.push({
      eventKind: "version_changed",
      ruleType: null,
      severity: "info",
      dedupeKey: `lighthouse_version:${current.projectId}:${current.lighthouseVersion}`,
      title: `Lighthouse engine updated (${baseline.lighthouseVersion} -> ${current.lighthouseVersion})`,
      summary:
        "Performance and CWV baselines reflect an updated Lighthouse version; CWV regression alert suppressed for this transition.",
      evidence: {
        baselineLighthouseVersion: baseline.lighthouseVersion,
        currentLighthouseVersion: current.lighthouseVersion,
        auditId: current.auditId,
        baselineAuditId: baseline.auditId,
      },
    });
  }

  const maxPages = Math.max(baseline.pagesCrawled, current.pagesCrawled);
  const minPages = Math.min(baseline.pagesCrawled, current.pagesCrawled);
  const coverageComparable = maxPages === 0 ? true : minPages / maxPages >= 0.5;

  if (!scoringVersionMatches) {
    suppressedReasons.push(
      `Diff rules suppressed: scoring_version changed (${baseline.scoringVersion} -> ${current.scoringVersion}).`
    );
    return { candidates, suppressedReasons, resolvedRuleTypes };
  }

  if (!coverageComparable) {
    suppressedReasons.push(
      `Diff rules suppressed: crawl coverage differs sharply (${baseline.pagesCrawled} vs ${current.pagesCrawled} pages).`
    );
    return { candidates, suppressedReasons, resolvedRuleTypes };
  }

  // 3. Health Score Drop (default >= 10 points)
  const scoreRule = ruleMap.get("score_drop")!;
  if (
    scoreRule.isEnabled &&
    current.overallScore !== null &&
    baseline.overallScore !== null
  ) {
    const drop = baseline.overallScore - current.overallScore;
    if (drop >= scoreRule.thresholdValue) {
      candidates.push({
        eventKind: "rule_alert",
        ruleType: "score_drop",
        severity: drop >= 20 ? "critical" : "high",
        dedupeKey: `score_drop:${current.projectId}:${current.overallScore}`,
        title: `Health score dropped by ${drop} pts (${baseline.overallScore} -> ${current.overallScore})`,
        summary: `Weighted Site Core dropped ${drop} points below the previous comparable audit (${baseline.overallScore} to ${current.overallScore}).`,
        evidence: {
          baselineScore: baseline.overallScore,
          currentScore: current.overallScore,
          drop,
          threshold: scoreRule.thresholdValue,
          scoringVersion: current.scoringVersion,
          pagesCrawled: current.pagesCrawled,
        },
      });
    } else {
      resolvedRuleTypes.push("score_drop");
    }
  }

  const baselineOpenSigs = new Set(
    baseline.findings.filter((f) => f.status === "open").map((f) => findingSignature(f))
  );

  // 4. New Critical Issues
  const critRule = ruleMap.get("new_critical")!;
  const newCriticals = current.findings.filter(
    (f) =>
      f.status === "open" &&
      f.severity === "critical" &&
      !baselineOpenSigs.has(findingSignature(f))
  );
  if (critRule.isEnabled && newCriticals.length >= critRule.thresholdValue) {
    const fingerprint = stableHash(newCriticals.map(findingSignature).sort().join("|"));
    candidates.push({
      eventKind: "rule_alert",
      ruleType: "new_critical",
      severity: "critical",
      dedupeKey: `new_critical:${current.projectId}:${fingerprint}`,
      title: `${newCriticals.length} new critical issue(s) detected`,
      summary: newCriticals
        .slice(0, 3)
        .map((c) => `${c.ruleId}: ${c.title} (${c.pageUrl ?? current.projectOrigin})`)
        .join("; "),
      evidence: {
        count: newCriticals.length,
        findings: newCriticals.slice(0, 10),
        scoringVersion: current.scoringVersion,
      },
    });
  } else if (
    current.findings.filter((f) => f.status === "open" && f.severity === "critical")
      .length === 0
  ) {
    resolvedRuleTypes.push("new_critical");
  }

  // 5. New Broken Links
  const linkRule = ruleMap.get("new_broken_links")!;
  const newLinks = current.findings.filter(
    (f) =>
      f.status === "open" &&
      f.category === "links" &&
      !baselineOpenSigs.has(findingSignature(f))
  );
  if (linkRule.isEnabled && newLinks.length >= linkRule.thresholdValue) {
    const fingerprint = stableHash(newLinks.map(findingSignature).sort().join("|"));
    candidates.push({
      eventKind: "rule_alert",
      ruleType: "new_broken_links",
      severity: "high",
      dedupeKey: `new_broken_links:${current.projectId}:${fingerprint}`,
      title: `${newLinks.length} new broken link issue(s) found`,
      summary: newLinks
        .slice(0, 3)
        .map((l) => `${l.title} (${l.pageUrl ?? current.projectOrigin})`)
        .join("; "),
      evidence: {
        count: newLinks.length,
        findings: newLinks.slice(0, 10),
      },
    });
  } else if (
    current.findings.filter((f) => f.status === "open" && f.category === "links")
      .length === 0
  ) {
    resolvedRuleTypes.push("new_broken_links");
  }

  // 6. Core Web Vitals Worsened
  const cwvRule = ruleMap.get("cwv_worsened")!;
  if (
    cwvRule.isEnabled &&
    !lighthouseVersionChanged &&
    current.cwvRatings &&
    baseline.cwvRatings
  ) {
    const regressions: Array<{ metric: string; from: CwvRating; to: CwvRating }> = [];
    for (const metric of ["lcp", "inp", "cls"] as const) {
      const prev = baseline.cwvRatings[metric];
      const next = current.cwvRatings[metric];
      if (prev && next && CWV_RANK[next] > CWV_RANK[prev]) {
        regressions.push({ metric: metric.toUpperCase(), from: prev, to: next });
      }
    }

    if (regressions.length > 0) {
      const sig = regressions.map((r) => `${r.metric}:${r.to}`).join(",");
      candidates.push({
        eventKind: "rule_alert",
        ruleType: "cwv_worsened",
        severity: regressions.some((r) => r.to === "poor") ? "high" : "medium",
        dedupeKey: `cwv_worsened:${current.projectId}:${sig}`,
        title: `Core Web Vitals worsened (${regressions.map((r) => `${r.metric}: ${r.from} -> ${r.to}`).join(", ")})`,
        summary: `Measured CWV rating regressed compared to prior baseline (${baseline.lighthouseVersion}).`,
        evidence: {
          regressions,
          lighthouseVersion: current.lighthouseVersion,
        },
      });
    } else {
      resolvedRuleTypes.push("cwv_worsened");
    }
  } else if (lighthouseVersionChanged) {
    suppressedReasons.push(
      "cwv_worsened suppressed due to Lighthouse version transition."
    );
  }

  return { candidates, suppressedReasons, resolvedRuleTypes };
}

/**
 * Performs an independent HTTP HEAD/GET confirmation retry before firing site_unreachable.
 */
export async function confirmOriginUnreachable(originUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(originUrl, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.status >= 500;
  } catch {
    return true;
  }
}

/**
 * Loads audit + baseline + user alert rules, persists non-duplicate alert events,
 * and returns inserted alert IDs for outbound channel delivery.
 */
export async function evaluateAndPersistAuditAlerts(params: {
  admin: SupabaseClient;
  auditId: string;
}): Promise<{ insertedAlertIds: string[]; suppressedReasons: string[] }> {
  const enabled = await isScheduledAuditsEnabled();
  if (!enabled) {
    return { insertedAlertIds: [], suppressedReasons: ["Feature flag disabled."] };
  }

  const { data: currentAudit } = await params.admin
    .from("audits")
    .select("*")
    .eq("id", params.auditId)
    .single();

  if (!currentAudit || !currentAudit.user_id) {
    return { insertedAlertIds: [], suppressedReasons: [] };
  }

  const { data: prevAudits } = await params.admin
    .from("audits")
    .select("*")
    .eq("project_id", currentAudit.project_id)
    .neq("id", currentAudit.id)
    .in("status", ["done", "partial"])
    .order("created_at", { ascending: false })
    .limit(1);

  const baselineRow = prevAudits?.[0] ?? null;

  const [currFindingsRes, baseFindingsRes, currMetricsRes, baseMetricsRes, rulesRes] =
    await Promise.all([
      params.admin
        .from("findings")
        .select("rule_id, category, severity, status, title, page_id")
        .eq("audit_id", currentAudit.id),
      baselineRow
        ? params.admin
            .from("findings")
            .select("rule_id, category, severity, status, title, page_id")
            .eq("audit_id", baselineRow.id)
        : Promise.resolve({ data: [] }),
      params.admin
        .from("performance_metrics")
        .select("lcp_ms, inp_ms, cls, lcp_field_ms, inp_field_ms, cls_field")
        .eq("audit_id", currentAudit.id)
        .eq("strategy", "mobile")
        .limit(1),
      baselineRow
        ? params.admin
            .from("performance_metrics")
            .select("lcp_ms, inp_ms, cls, lcp_field_ms, inp_field_ms, cls_field")
            .eq("audit_id", baselineRow.id)
            .eq("strategy", "mobile")
            .limit(1)
        : Promise.resolve({ data: [] }),
      params.admin
        .from("alert_rules")
        .select("rule_type, is_enabled, threshold_value, project_id")
        .eq("user_id", currentAudit.user_id),
    ]);

  const toRating = (
    val: number | null | undefined,
    goodMax: number,
    poorMin: number
  ): CwvRating | null => {
    if (val === null || val === undefined || Number.isNaN(val)) return null;
    if (val <= goodMax) return "good";
    if (val >= poorMin) return "poor";
    return "needs-improvement";
  };

  const extractCwv = (row: Record<string, number | null> | undefined) =>
    row
      ? {
          lcp: toRating(row.lcp_field_ms ?? row.lcp_ms, 2500, 4000),
          inp: toRating(row.inp_field_ms ?? row.inp_ms, 200, 500),
          cls: toRating(row.cls_field ?? row.cls, 0.1, 0.25),
        }
      : undefined;

  const currentSnap: AuditComparisonSnapshot = {
    auditId: currentAudit.id,
    projectId: currentAudit.project_id,
    projectOrigin: currentAudit.target_url,
    status: currentAudit.status,
    overallScore: currentAudit.overall_score,
    pagesCrawled: Number(currentAudit.pages_crawled ?? 0),
    scoringVersion: currentAudit.scoring_version,
    lighthouseVersion: currentAudit.lighthouse_version,
    blockedReason: currentAudit.blocked_reason,
    cwvRatings: extractCwv(
      currMetricsRes.data?.[0] as Record<string, number | null> | undefined
    ),
    findings: (currFindingsRes.data ?? []).map((f) => ({
      ruleId: f.rule_id,
      category: f.category,
      severity: f.severity,
      status: f.status,
      title: f.title,
      pageUrl: f.page_id ? String(f.page_id) : null,
    })),
  };

  const baselineSnap: AuditComparisonSnapshot | null = baselineRow
    ? {
        auditId: baselineRow.id,
        projectId: baselineRow.project_id,
        projectOrigin: baselineRow.target_url,
        status: baselineRow.status,
        overallScore: baselineRow.overall_score,
        pagesCrawled: Number(baselineRow.pages_crawled ?? 0),
        scoringVersion: baselineRow.scoring_version,
        lighthouseVersion: baselineRow.lighthouse_version,
        cwvRatings: extractCwv(
          baseMetricsRes.data?.[0] as Record<string, number | null> | undefined
        ),
        findings: (baseFindingsRes.data ?? []).map((f) => ({
          ruleId: f.rule_id,
          category: f.category,
          severity: f.severity,
          status: f.status,
          title: f.title,
          pageUrl: f.page_id ? String(f.page_id) : null,
        })),
      }
    : null;

  const userRules: AlertRuleConfig[] = (rulesRes.data ?? [])
    .filter((r) => !r.project_id || r.project_id === currentAudit.project_id)
    .map((r) => ({
      ruleType: r.rule_type as AlertRuleType,
      isEnabled: Boolean(r.is_enabled),
      thresholdValue: Number(r.threshold_value),
    }));

  const looksFailed =
    currentSnap.status === "failed" || Boolean(currentSnap.blockedReason);
  const unreachableConfirmed = looksFailed
    ? await confirmOriginUnreachable(currentAudit.target_url)
    : false;

  const report = evaluateAuditAlerts({
    current: currentSnap,
    baseline: baselineSnap,
    rules: userRules,
    unreachableConfirmed,
  });

  // Auto-resolve previously active alerts for recovered rules
  for (const resolvedRule of report.resolvedRuleTypes) {
    await params.admin
      .from("alert_events")
      .update({ status: "resolved" })
      .eq("project_id", currentAudit.project_id)
      .eq("rule_type", resolvedRule)
      .in("status", ["unread", "acknowledged"]);
  }

  const insertedAlertIds: string[] = [];
  for (const candidate of report.candidates) {
    // Noise control: suppress repeat alert for unchanged active issue
    const { data: existingActive } = await params.admin
      .from("alert_events")
      .select("id")
      .eq("project_id", currentAudit.project_id)
      .eq("dedupe_key", candidate.dedupeKey)
      .in("status", ["unread", "acknowledged"])
      .limit(1);

    if (existingActive && existingActive.length > 0) {
      report.suppressedReasons.push(
        `Suppressed duplicate unchanged alert (${candidate.dedupeKey}).`
      );
      continue;
    }

    const { data: inserted } = await params.admin
      .from("alert_events")
      .insert({
        user_id: currentAudit.user_id,
        project_id: currentAudit.project_id,
        schedule_id: currentAudit.schedule_id ?? null,
        audit_id: currentAudit.id,
        baseline_audit_id: baselineSnap?.auditId ?? null,
        event_kind: candidate.eventKind,
        rule_type: candidate.ruleType,
        severity: candidate.severity,
        dedupe_key: candidate.dedupeKey,
        title: candidate.title,
        summary: candidate.summary,
        evidence: candidate.evidence,
        status: "unread",
      })
      .select("id")
      .single();

    if (inserted?.id) {
      insertedAlertIds.push(inserted.id);
      emitProductionMetric("alerts.fired", 1, {
        rule: candidate.ruleType ?? candidate.eventKind,
        severity: candidate.severity,
      });
    }
  }

  return { insertedAlertIds, suppressedReasons: report.suppressedReasons };
}
