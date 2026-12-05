import type { SupabaseClient } from "@supabase/supabase-js";
import { getRuleMeta } from "@/analyzers/registry";
import type { AiExplanationCacheStore } from "@/features/ai/explainer";
import type {
  GroundedExecutiveInput,
  GroundedFindingInput,
} from "@/features/ai/guardrails";
import type { AuditRecord, PersistedFindingRow } from "@/features/crawler/jobs";
import type { InspectionRunSummary } from "@/types/inspection";

const SEVERITY_SORT_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export function buildGroundedFindingInputFromRow(
  row: PersistedFindingRow,
  pageTitle?: string | null
): GroundedFindingInput {
  return {
    findingId: row.id,
    auditId: row.audit_id,
    ruleId: row.rule_id,
    category: row.category,
    severity: row.severity,
    pageUrl: row.page_url,
    selector: row.selector,
    snippet: row.snippet,
    evidence: row.evidence,
    whyItMatters: row.why_it_matters,
    howToFix: row.how_to_fix,
    pageTitle: pageTitle ?? null,
    // Findings are derived from crawled DOM/headers; image pixels are not sent to the LLM.
    imageAnalyzedVisually: false,
  };
}

export function buildGroundedExecutiveInput(params: {
  audit: AuditRecord;
  runSummary: InspectionRunSummary;
}): GroundedExecutiveInput {
  const { audit, runSummary } = params;
  const openScored = runSummary.findings.filter(
    (f) => f.isScored && f.status !== "ignored" && f.status !== "fixed"
  );

  const grouped = new Map<
    string,
    {
      ruleId: string;
      severity: string;
      effort: string;
      urls: Set<string>;
    }
  >();

  for (const f of openScored) {
    const existing = grouped.get(f.ruleId);
    if (existing) {
      existing.urls.add(f.pageUrl);
    } else {
      grouped.set(f.ruleId, {
        ruleId: f.ruleId,
        severity: f.severity,
        effort: f.effort,
        urls: new Set([f.pageUrl]),
      });
    }
  }

  const topTasks = Array.from(grouped.values())
    .sort((a, b) => {
      const sevDiff =
        (SEVERITY_SORT_RANK[b.severity] ?? 0) - (SEVERITY_SORT_RANK[a.severity] ?? 0);
      if (sevDiff !== 0) return sevDiff;
      return b.urls.size - a.urls.size;
    })
    .slice(0, 6)
    .map((item, idx) => ({
      rank: idx + 1,
      ruleId: item.ruleId,
      title: getRuleMeta(item.ruleId)?.title ?? item.ruleId,
      severity: item.severity,
      effort: item.effort,
      affectedCount: item.urls.size,
    }));

  return {
    auditId: audit.id,
    targetUrl: audit.target_url,
    overallScore: runSummary.overallScore,
    scoringVersion: audit.scoring_version,
    lighthouseVersion: audit.lighthouse_version,
    pagesCrawled: audit.pages_crawled,
    maxPages: audit.max_pages,
    categoryScores: runSummary.categories.map((cat) => ({
      category: cat.category,
      label: cat.label,
      score: cat.score,
      status: cat.status,
      criticalCount: cat.findingCounts.critical,
      highCount: cat.findingCounts.high,
    })),
    topTasks,
  };
}

export function createSupabaseAiCacheStore(
  admin: SupabaseClient
): AiExplanationCacheStore {
  return {
    async getCached({
      auditId,
      findingId,
      explanationKind,
      promptVersion,
      inputDigest,
    }) {
      let query = admin
        .from("ai_explanations")
        .select("id, model_id, generation_mode, payload, feedback_helpful")
        .eq("audit_id", auditId)
        .eq("explanation_kind", explanationKind)
        .eq("prompt_version", promptVersion)
        .eq("input_digest", inputDigest)
        .eq("status", "completed");

      query = findingId
        ? query.eq("finding_id", findingId)
        : query.is("finding_id", null);

      const { data, error } = await query.maybeSingle();
      if (error || !data) return null;

      return {
        id: data.id as string,
        modelId: (data.model_id as string | null) ?? null,
        generationMode:
          data.generation_mode === "deterministic_fallback"
            ? "deterministic_fallback"
            : "ai_gateway",
        payload: data.payload,
        feedbackHelpful:
          typeof data.feedback_helpful === "boolean" ? data.feedback_helpful : null,
      };
    },

    async saveCached({
      auditId,
      findingId,
      userId,
      guestTokenHash,
      explanationKind,
      promptVersion,
      inputDigest,
      modelId,
      generationMode,
      summaryText,
      payload,
      tokensUsed,
      estimatedCostUsd,
    }) {
      const { data, error } = await admin
        .from("ai_explanations")
        .upsert(
          {
            audit_id: auditId,
            finding_id: findingId ?? null,
            user_id: userId,
            guest_token_hash: guestTokenHash,
            explanation_kind: explanationKind,
            prompt_version: promptVersion,
            input_digest: inputDigest,
            model_id: modelId,
            generation_mode: generationMode,
            status: "completed",
            summary: summaryText.slice(0, 1000),
            payload,
            tokens_used: tokensUsed,
            estimated_cost_usd: estimatedCostUsd,
          },
          { onConflict: "audit_id,prompt_version,input_digest" }
        )
        .select("id")
        .single();

      if (error || !data) {
        throw new Error(error?.message ?? "Failed to persist AI explanation cache.");
      }
      return data.id as string;
    },

    async countUsageSince({ userId, guestTokenHash, eventTypes, sinceIso }) {
      if (!userId && !guestTokenHash) return 0;

      let query = admin
        .from("usage_events")
        .select("id", { count: "exact", head: true })
        .in("event_type", eventTypes)
        .gte("created_at", sinceIso);

      if (userId) {
        query = query.eq("user_id", userId);
      } else if (guestTokenHash) {
        query = query.eq("guest_token_hash", guestTokenHash);
      }

      const { count } = await query;
      return count ?? 0;
    },

    async recordUsageEvent({ userId, guestTokenHash, auditId, eventType, metadata }) {
      await admin.from("usage_events").insert({
        user_id: userId,
        guest_token_hash: guestTokenHash,
        audit_id: auditId,
        event_type: eventType,
        metadata,
      });
    },
  };
}
