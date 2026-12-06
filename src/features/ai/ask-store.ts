import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  PersistedFindingRow,
  PersistedPageRow,
  PersistedScoreRow,
} from "@/features/crawler/jobs";
import { decryptChannelSecret } from "@/features/notifications/crypto";
import { isAskYourAuditEnabled } from "@/flags";
import {
  SAMPLE_COMPARE_BASELINES,
  SAMPLE_FINDINGS,
  SAMPLE_INSPECTION_RUN,
  SAMPLE_PAGES,
} from "@/lib/sample-report";
import type { AskQuotaStore } from "./ask-agent";
import { askYourAudit } from "./ask-agent";
import type {
  ActionDraft,
  AskAnswerEntry,
  AskCitation,
  AskEnquiryResult,
  AskSourceChannel,
  AskToolCallTrace,
} from "./ask-schemas";
import type { AskAuditSnapshot } from "./ask-tools";

export interface PersistedAuditEnquiryRow {
  id: string;
  audit_id: string;
  compare_audit_id: string | null;
  user_id: string | null;
  guest_token_hash: string | null;
  question: string;
  answer_entries: AskAnswerEntry[];
  citations: AskCitation[];
  action_drafts: ActionDraft[];
  tool_calls: AskToolCallTrace[];
  is_missing_data: boolean;
  is_saved: boolean;
  source_channel: AskSourceChannel;
  prompt_version: string;
  model_used: string | null;
  generation_mode: "ai_gateway" | "deterministic_fallback";
  tokens_used: number | null;
  estimated_cost_usd: number | null;
  created_at: string;
  updated_at: string;
}

export function buildSampleAskSnapshot(): AskAuditSnapshot {
  const nowIso = "2026-12-04T09:00:00.000Z";
  const pages: PersistedPageRow[] = SAMPLE_PAGES.map((p, idx) => ({
    id: `sample-page-${idx + 1}`,
    audit_id: SAMPLE_INSPECTION_RUN.id,
    user_id: null,
    url: p.url,
    final_url: p.url,
    path: p.path,
    depth: p.path === "/" ? 0 : 1,
    http_status: p.httpStatus,
    crawl_status: p.status,
    render_mode: "static",
    title: `${p.path === "/" ? "Home" : p.path.slice(1)} — Northwind Press`,
    load_ms: 145 + idx * 24,
    redirect_chain: [],
    response_headers: {},
    meta_description: `Sample description for ${p.path}.`,
    meta_tags: {},
    canonical_url: p.url,
    robots_meta: p.path === "/checkout" ? "noindex, nofollow" : "index, follow",
    x_robots_tag: null,
    headings: [{ level: 1, text: `Northwind Press ${p.path}` }],
    structured_data: [],
    visible_text: "Sample extracted copy for WebInspect AI.",
    word_count: 420 + idx * 35,
    language: "en",
    viewport: "width=device-width, initial-scale=1",
    byte_size: 18400,
    error_reason: null,
    screenshot_path: null,
    in_sitemap: !p.path.includes("legacy"),
    measured_at: nowIso,
    created_at: nowIso,
  }));

  const findings: PersistedFindingRow[] = SAMPLE_FINDINGS.map((f, idx) => ({
    id: `sample-finding-${idx + 1}`,
    audit_id: SAMPLE_INSPECTION_RUN.id,
    page_id: pages.find((p) => p.url === f.pageUrl)?.id ?? null,
    user_id: null,
    rule_id: f.ruleId,
    category: f.category,
    severity: f.severity,
    confidence: f.confidence,
    effort: f.effort,
    measurement_status: "measured",
    is_scored: f.category !== "security",
    page_url: f.pageUrl,
    selector: f.selector,
    snippet: f.snippet,
    highlight_token: null,
    screenshot_path: null,
    highlight_rect: null,
    source_pages: f.sourcePages ?? [],
    finding_fingerprint: `sample-${f.ruleId}-${idx}`,
    evidence: f.evidence,
    why_it_matters: f.whyItMatters,
    how_to_fix: f.howToFix,
    code_patch: f.codePatch ?? null,
    status: "open",
    created_at: nowIso,
  }));

  const scores: PersistedScoreRow[] = SAMPLE_INSPECTION_RUN.categories.map(
    (s, idx) => ({
      id: `sample-score-${idx + 1}`,
      audit_id: SAMPLE_INSPECTION_RUN.id,
      user_id: null,
      category: s.category,
      weight: s.weight,
      status: s.status,
      score: s.score,
      not_measured_reason: s.notMeasuredReason ?? null,
      critical_count: s.findingCounts.critical,
      high_count: s.findingCounts.high,
      medium_count: s.findingCounts.medium,
      low_count: s.findingCounts.low,
      created_at: nowIso,
    })
  );

  const baselineId = "sample-003";
  const comparisonScores: PersistedScoreRow[] = [
    {
      id: "sample-prev-seo",
      audit_id: baselineId,
      user_id: null,
      category: "seo",
      weight: 25,
      status: "measured",
      score: SAMPLE_COMPARE_BASELINES[0].baseline,
      not_measured_reason: null,
      critical_count: 1,
      high_count: 2,
      medium_count: 1,
      low_count: 0,
      created_at: "2026-11-28T09:00:00.000Z",
    },
    {
      id: "sample-prev-perf",
      audit_id: baselineId,
      user_id: null,
      category: "performance",
      weight: 25,
      status: "measured",
      score: SAMPLE_COMPARE_BASELINES[1].baseline,
      not_measured_reason: null,
      critical_count: 1,
      high_count: 2,
      medium_count: 1,
      low_count: 0,
      created_at: "2026-11-28T09:00:00.000Z",
    },
    {
      id: "sample-prev-a11y",
      audit_id: baselineId,
      user_id: null,
      category: "accessibility",
      weight: 20,
      status: "measured",
      score: SAMPLE_COMPARE_BASELINES[2].baseline,
      not_measured_reason: null,
      critical_count: 0,
      high_count: 1,
      medium_count: 1,
      low_count: 0,
      created_at: "2026-11-28T09:00:00.000Z",
    },
  ];

  const comparisonFindings: PersistedFindingRow[] = [
    ...findings.slice(1),
    {
      ...findings[0],
      id: "sample-prev-fixed-1",
      audit_id: baselineId,
      rule_id: "SEO-008",
      category: "seo",
      severity: "high",
      page_url: `${SAMPLE_INSPECTION_RUN.targetUrl}/pricing`,
      evidence: "Missing sitemap declaration fixed before latest crawl.",
    },
  ];

  return {
    audit: {
      id: SAMPLE_INSPECTION_RUN.id,
      targetUrl: SAMPLE_INSPECTION_RUN.targetUrl,
      overallScore: SAMPLE_INSPECTION_RUN.overallScore,
      scoringVersion: "v1.4",
      siteBlockerReason: null,
      previousAuditId: baselineId,
      previousOverallScore: 73,
      createdAt: SAMPLE_INSPECTION_RUN.completedAt ?? nowIso,
      isPublicSample: true,
    },
    pages,
    findings,
    scores,
    comparisonAudit: {
      id: baselineId,
      targetUrl: SAMPLE_INSPECTION_RUN.targetUrl,
      overallScore: 73,
      scoringVersion: "v1.4",
      siteBlockerReason: null,
      previousAuditId: null,
      previousOverallScore: null,
      createdAt: "2026-11-28T09:00:00.000Z",
      isPublicSample: true,
    },
    comparisonScores,
    comparisonFindings,
  };
}

export function createSupabaseAskQuotaStore(admin: SupabaseClient): AskQuotaStore {
  return {
    async countEnquiriesSince({ userId, guestTokenHash, sinceIso }) {
      if (!userId && !guestTokenHash) return 0;
      let query = admin
        .from("audit_enquiries")
        .select("id", { count: "exact", head: true })
        .gte("created_at", sinceIso);
      if (userId) query = query.eq("user_id", userId);
      else if (guestTokenHash) query = query.eq("guest_token_hash", guestTokenHash);
      const { count } = await query;
      return count ?? 0;
    },
    async getDailyGlobalCostUsd(sinceIso) {
      const { data } = await admin
        .from("audit_enquiries")
        .select("estimated_cost_usd")
        .gte("created_at", sinceIso)
        .not("estimated_cost_usd", "is", null)
        .limit(500);
      if (!data) return 0;
      return data.reduce((sum, row) => sum + Number(row.estimated_cost_usd ?? 0), 0);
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

export async function insertAuditEnquiry(params: {
  client: SupabaseClient;
  userId: string | null;
  guestTokenHash: string | null;
  orgId?: string | null;
  result: AskEnquiryResult;
  sourceChannel: AskSourceChannel;
  isSaved?: boolean;
}): Promise<PersistedAuditEnquiryRow> {
  const { data, error } = await params.client
    .from("audit_enquiries")
    .insert({
      audit_id: params.result.auditId,
      compare_audit_id: params.result.compareAuditId,
      org_id: params.orgId ?? null,
      user_id: params.userId,
      guest_token_hash: params.userId ? null : params.guestTokenHash,
      question: params.result.question,
      answer_entries: params.result.answerEntries,
      citations: params.result.citations,
      action_drafts: params.result.actionDrafts,
      tool_calls: params.result.toolCalls,
      is_missing_data: params.result.isMissingData,
      is_saved: Boolean(params.isSaved),
      source_channel: params.sourceChannel,
      prompt_version: params.result.promptVersion,
      model_used: params.result.modelId,
      generation_mode: params.result.generationMode,
      tokens_used: params.result.tokensUsed,
      estimated_cost_usd: params.result.estimatedCostUsd,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to persist audit enquiry.");
  }
  return data as PersistedAuditEnquiryRow;
}

export async function listAuditEnquiries(params: {
  client: SupabaseClient;
  auditId: string;
  userId: string | null;
  guestTokenHash: string | null;
  orgId?: string | null;
  limit?: number;
}): Promise<PersistedAuditEnquiryRow[]> {
  let query = params.client
    .from("audit_enquiries")
    .select("*")
    .eq("audit_id", params.auditId)
    .order("created_at", { ascending: false })
    .limit(params.limit ?? 40);

  if (params.orgId) {
    query = query.eq("org_id", params.orgId);
  } else if (params.userId) {
    query = query.eq("user_id", params.userId);
  } else if (params.guestTokenHash) {
    query = query.eq("guest_token_hash", params.guestTokenHash);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as PersistedAuditEnquiryRow[];
}

export async function verifySlackRequestSignature(params: {
  signingSecret: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  rawBody: string;
  nowMs?: number;
}): Promise<boolean> {
  if (!params.timestampHeader || !params.signatureHeader) return false;
  const ts = Number(params.timestampHeader);
  if (!Number.isFinite(ts)) return false;

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - ts) > 300) return false;

  const baseString = `v0:${params.timestampHeader}:${params.rawBody}`;
  const expected = `v0=${crypto
    .createHmac("sha256", params.signingSecret)
    .update(baseString)
    .digest("hex")}`;

  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(params.signatureHeader, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function formatEnquiryForTeamChat(result: AskEnquiryResult): string {
  const lines = [
    `*Enquiry:* ${result.question}`,
    ...result.answerEntries.map(
      (e) => `${String(e.entryNumber).padStart(2, "0")}. *${e.heading}* — ${e.body}`
    ),
  ];

  if (result.citations.length > 0) {
    lines.push(
      `*Evidence:* ${result.citations
        .slice(0, 4)
        .map((c) => `[${c.citationId}] ${c.ruleId ?? c.kind} (${c.pageUrl ?? "audit"})`)
        .join(" | ")}`
    );
  }

  if (result.actionDrafts.length > 0) {
    lines.push(
      "_Action drafts generated unconfirmed — review & confirm inside WebInspect AI (/ask) before sending._"
    );
  }

  return lines.join("\n");
}

/**
 * Executes an enquiry originating from an authenticated team chat integration
 * (Slack / Discord / signed channel webhook) using strictly the channel owner's
 * Supabase RLS & audit permissions.
 */
export async function executeTeamChatEnquiry(params: {
  admin: SupabaseClient;
  channelType: "slack" | "discord" | "teams";
  externalChannelId: string;
  question: string;
  requestedAuditId?: string;
  preferDeterministic?: boolean;
}): Promise<
  | { ok: true; text: string; result: AskEnquiryResult; ownerUserId: string }
  | { ok: false; status: number; error: string }
> {
  const { data: channels } = await params.admin
    .from("notification_channels")
    .select("id, user_id, channel_type, encrypted_config, is_enabled, is_verified")
    .eq("channel_type", params.channelType)
    .eq("is_enabled", true)
    .limit(100);

  const matched = (channels ?? []).find((ch) => {
    if (!ch.encrypted_config) return false;
    try {
      const decrypted = decryptChannelSecret(ch.encrypted_config as string);
      if (!decrypted) return false;
      const cfg = JSON.parse(decrypted) as {
        channelId?: string;
      };
      return cfg.channelId === params.externalChannelId;
    } catch {
      return false;
    }
  });

  if (!matched) {
    return {
      ok: false,
      status: 403,
      error: "Team chat channel is not linked to an active WebInspect AI account.",
    };
  }

  const ownerUserId = matched.user_id as string;
  if (!(await isAskYourAuditEnabled({ userId: ownerUserId }))) {
    return {
      ok: false,
      status: 503,
      error: "Ask Your Audit is disabled for this workspace.",
    };
  }

  // Resolve target audit strictly scoped to ownerUserId
  let targetAuditId = params.requestedAuditId;
  if (targetAuditId) {
    const { data: owned } = await params.admin
      .from("audits")
      .select("id")
      .eq("id", targetAuditId)
      .eq("user_id", ownerUserId)
      .maybeSingle();
    if (!owned) {
      return {
        ok: false,
        status: 403,
        error: "Requested audit was not found under this channel owner's account.",
      };
    }
  } else {
    const { data: latest } = await params.admin
      .from("audits")
      .select("id")
      .eq("user_id", ownerUserId)
      .eq("status", "done")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!latest) {
      return {
        ok: false,
        status: 404,
        error: "No completed audits found for this workspace owner.",
      };
    }
    targetAuditId = latest.id as string;
  }

  const result = await askYourAudit({
    question: params.question,
    preferDeterministic: params.preferDeterministic,
    toolsContext: {
      auditId: targetAuditId,
      userId: ownerUserId,
      guestTokenHash: null,
      adminClient: params.admin,
    },
    quotaStore: createSupabaseAskQuotaStore(params.admin),
  });

  await insertAuditEnquiry({
    client: params.admin,
    userId: ownerUserId,
    guestTokenHash: null,
    result,
    sourceChannel: params.channelType,
  });

  return {
    ok: true,
    text: formatEnquiryForTeamChat(result),
    result,
    ownerUserId,
  };
}
