import type { SupabaseClient } from "@supabase/supabase-js";
import { send as sendQueueMessage } from "@vercel/queue";
import {
  buildAnonymizedAuditFeatures,
  buildAnonymizedFindingFeedbackFeatures,
  buildAnonymizedPageFeatures,
  extractNormalizedHost,
  extractPathnameOnly,
  hmacAnonymize,
  isExcludedTrainingHost,
} from "./anonymizer";
import {
  ML_CONSENT_VERSION,
  ML_DATASET_SCHEMA_HASH,
  ML_DATASET_VERSION,
  ML_FEATURE_THRESHOLDS,
  type MlConsentState,
  type MlDataReadinessSnapshot,
  type MlModelKey,
  type MlRegistryModelRecord,
  type MlSampleKind,
  type MlThresholdProgress,
} from "./constants";
import { isMlPredictionsEnabled } from "@/flags";
import {
  emitProductionMetric,
  logOperationalEvent,
} from "@/lib/observability/telemetry";

export const ML_COLLECTION_TOPIC = "ml-dataset-collection" as const;

export interface QueuedMlCollectionMessage {
  kind: "audit_completed" | "finding_feedback";
  auditId?: string;
  findingId?: string;
  userId?: string;
}

async function ensureDefaultDatasetVersionId(admin: SupabaseClient): Promise<string> {
  const { data: existing } = await admin
    .from("ml_dataset_versions")
    .select("id")
    .eq("version", ML_DATASET_VERSION)
    .maybeSingle();

  if (existing?.id) return existing.id as string;

  const { data: inserted, error } = await admin
    .from("ml_dataset_versions")
    .insert({
      version: ML_DATASET_VERSION,
      schema_hash: ML_DATASET_SCHEMA_HASH,
      description:
        "Initial anonymized structural telemetry, page structure, and finding resolution dataset (salted HMAC host hashes; URLs/HTML/PII stripped).",
      is_frozen: false,
    })
    .select("id")
    .single();

  if (error || !inserted?.id) {
    throw new Error(error?.message ?? "Failed to initialize ML dataset version.");
  }
  return inserted.id as string;
}

export async function getUserMlConsent(
  client: SupabaseClient,
  userId: string
): Promise<MlConsentState> {
  const [{ data: pref }, { count: sampleCount }] = await Promise.all([
    client
      .from("ml_consent_preferences")
      .select("opted_in, consent_version, consented_at, opted_out_at, purged_at")
      .eq("user_id", userId)
      .maybeSingle(),
    client
      .from("ml_dataset_samples")
      .select("id", { count: "exact", head: true })
      .eq("source_user_id", userId),
  ]);

  return {
    optedIn: Boolean(pref?.opted_in),
    consentVersion: (pref?.consent_version as string | null) ?? ML_CONSENT_VERSION,
    consentedAt: (pref?.consented_at as string | null) ?? null,
    optedOutAt: (pref?.opted_out_at as string | null) ?? null,
    purgedAt: (pref?.purged_at as string | null) ?? null,
    userSampleCount: sampleCount ?? 0,
  };
}

/**
 * Updates user ML training consent (`optedIn`).
 * Opting out or requesting a purge immediately deletes every `ml_dataset_samples` row
 * linked to `userId`.
 */
export async function setUserMlConsent(
  admin: SupabaseClient,
  params: {
    userId: string;
    optedIn: boolean;
    purgeSamples?: boolean;
  }
): Promise<{ consent: MlConsentState; purgedCount: number }> {
  const nowIso = new Date().toISOString();
  const shouldPurge = !params.optedIn || Boolean(params.purgeSamples);
  let purgedCount = 0;

  if (shouldPurge) {
    const { data: deletedRows, error: delErr } = await admin
      .from("ml_dataset_samples")
      .delete()
      .eq("source_user_id", params.userId)
      .select("id");

    if (delErr) {
      throw new Error(delErr.message);
    }
    purgedCount = deletedRows?.length ?? 0;
  }

  const { data: existing } = await admin
    .from("ml_consent_preferences")
    .select("consented_at, purged_at")
    .eq("user_id", params.userId)
    .maybeSingle();

  const payload = {
    user_id: params.userId,
    opted_in: params.optedIn,
    consent_version: ML_CONSENT_VERSION,
    consented_at: params.optedIn
      ? ((existing?.consented_at as string | null) ?? nowIso)
      : ((existing?.consented_at as string | null) ?? null),
    opted_out_at: params.optedIn ? null : nowIso,
    purged_at: shouldPurge ? nowIso : ((existing?.purged_at as string | null) ?? null),
    updated_at: nowIso,
  };

  const { error: upsertErr } = await admin
    .from("ml_consent_preferences")
    .upsert(payload, { onConflict: "user_id" });

  if (upsertErr) {
    throw new Error(upsertErr.message);
  }

  emitProductionMetric("ml.consent_updated", 1, {
    opted_in: String(params.optedIn),
    purged: String(shouldPurge),
  });
  logOperationalEvent("info", "ml.consent_updated", {
    optedIn: params.optedIn,
    purgedCount,
  });

  const consent = await getUserMlConsent(admin, params.userId);
  return { consent, purgedCount };
}

/**
 * Collects anonymized audit telemetry and page structure vectors for a completed audit
 * ONLY if the audit owner is signed-in (non-guest) and explicitly opted into ML consent.
 */
export async function collectConsentedAuditSample(
  admin: SupabaseClient,
  auditId: string
): Promise<{
  collected: boolean;
  reason?: string;
  samplesWritten: number;
  excludedSynthetic: boolean;
}> {
  const { data: audit } = await admin
    .from("audits")
    .select(
      "id, user_id, is_guest, target_url, status, overall_score, pages_crawled, pages_discovered, pages_blocked, max_pages, max_depth, scoring_version, lighthouse_version"
    )
    .eq("id", auditId)
    .maybeSingle();

  if (!audit) {
    return {
      collected: false,
      reason: "audit_not_found",
      samplesWritten: 0,
      excludedSynthetic: false,
    };
  }
  if (audit.is_guest || !audit.user_id) {
    return {
      collected: false,
      reason: "guest_not_consented",
      samplesWritten: 0,
      excludedSynthetic: false,
    };
  }
  if (audit.status !== "done" && audit.status !== "partial") {
    return {
      collected: false,
      reason: "audit_not_terminal",
      samplesWritten: 0,
      excludedSynthetic: false,
    };
  }

  const ownerId = audit.user_id as string;
  const { data: pref } = await admin
    .from("ml_consent_preferences")
    .select("opted_in")
    .eq("user_id", ownerId)
    .maybeSingle();

  if (!pref?.opted_in) {
    return {
      collected: false,
      reason: "not_opted_in",
      samplesWritten: 0,
      excludedSynthetic: false,
    };
  }

  const normalizedHost = extractNormalizedHost(audit.target_url as string);
  const excludedSynthetic = isExcludedTrainingHost(normalizedHost);
  const hostHash = hmacAnonymize("host", normalizedHost || "unknown");
  const auditHash = hmacAnonymize("audit", auditId);

  const [{ data: scores }, { data: perfRows }, { data: pageRows }] = await Promise.all([
    admin
      .from("scores")
      .select(
        "category, status, score, critical_count, high_count, medium_count, low_count"
      )
      .eq("audit_id", auditId),
    admin
      .from("performance_metrics")
      .select("status, lab_lcp_ms, lab_cls")
      .eq("audit_id", auditId),
    admin
      .from("pages")
      .select(
        "id, url, path, http_status, depth, word_count, static_word_count, byte_size, load_ms, title, meta_description, headings, structured_data, in_sitemap, render_mode, language"
      )
      .eq("audit_id", auditId)
      .limit(200),
  ]);

  const measuredPerf = (perfRows ?? []).filter((r) => r.status === "measured");
  const avgLcp =
    measuredPerf.length > 0
      ? Math.round(
          measuredPerf.reduce((sum, r) => sum + Number(r.lab_lcp_ms ?? 0), 0) /
            measuredPerf.length
        )
      : null;
  const avgCls =
    measuredPerf.length > 0
      ? Math.round(
          (measuredPerf.reduce((sum, r) => sum + Number(r.lab_cls ?? 0), 0) /
            measuredPerf.length) *
            1000
        ) / 1000
      : null;

  const auditFeatures = buildAnonymizedAuditFeatures({
    overallScore: (audit.overall_score as number | null) ?? null,
    pagesCrawled: Number(audit.pages_crawled ?? 0),
    pagesDiscovered: Number(audit.pages_discovered ?? 0),
    pagesBlocked: Number(audit.pages_blocked ?? 0),
    maxPages: Number(audit.max_pages ?? 25),
    maxDepth: Number(audit.max_depth ?? 3),
    scoringVersion: String(audit.scoring_version ?? "v1.4"),
    lighthouseVersion: String(audit.lighthouse_version ?? "unknown"),
    categoryScores: (scores ?? []).map((s) => ({
      category: String(s.category),
      status: String(s.status),
      score: (s.score as number | null) ?? null,
      criticalCount: Number(s.critical_count ?? 0),
      highCount: Number(s.high_count ?? 0),
      mediumCount: Number(s.medium_count ?? 0),
      lowCount: Number(s.low_count ?? 0),
    })),
    measuredPerfCount: measuredPerf.length,
    avgLcpMs: avgLcp,
    avgCls,
  });

  const versionId = await ensureDefaultDatasetVersionId(admin);

  const rowsToUpsert: Array<Record<string, unknown>> = [
    {
      dataset_version_id: versionId,
      source_user_id: ownerId,
      sample_kind: "audit_telemetry",
      anon_host_hash: hostHash,
      anon_subject_hash: auditHash,
      scoring_version: String(audit.scoring_version ?? "v1.4"),
      has_measured_cwv: measuredPerf.length > 0,
      is_synthetic_excluded: excludedSynthetic,
      features_json: auditFeatures,
    },
  ];

  for (const p of pageRows ?? []) {
    const httpStatus = (p.http_status as number | null) ?? null;
    if (!httpStatus || httpStatus < 200 || httpStatus >= 300) continue;
    const rawPath =
      (p.path as string | null) || extractPathnameOnly(String(p.url ?? ""));
    const titleStr = typeof p.title === "string" ? p.title.trim() : "";
    const metaDescStr =
      typeof p.meta_description === "string" ? p.meta_description.trim() : "";
    const headingsObj = (p.headings as { h1?: unknown[]; h2?: unknown[] } | null) ?? {};
    const sdList = Array.isArray(p.structured_data) ? p.structured_data : [];

    const pageFeatures = buildAnonymizedPageFeatures({
      httpStatus,
      depth: Number(p.depth ?? 0),
      wordCount: Number(p.word_count ?? 0),
      staticWordCount:
        p.static_word_count !== null && p.static_word_count !== undefined
          ? Number(p.static_word_count)
          : null,
      byteSize: p.byte_size !== null ? Number(p.byte_size) : null,
      loadMs: p.load_ms !== null ? Number(p.load_ms) : null,
      hasTitle: titleStr.length > 0,
      titleLength: titleStr.length,
      hasMetaDescription: metaDescStr.length > 0,
      metaDescriptionLength: metaDescStr.length,
      h1Count: Array.isArray(headingsObj.h1) ? headingsObj.h1.length : 0,
      h2Count: Array.isArray(headingsObj.h2) ? headingsObj.h2.length : 0,
      structuredDataCount: sdList.length,
      inSitemap: Boolean(p.in_sitemap),
      renderMode: (p.render_mode as string | null) ?? null,
      language: (p.language as string | null) ?? null,
    });

    rowsToUpsert.push({
      dataset_version_id: versionId,
      source_user_id: ownerId,
      sample_kind: "page_structure",
      anon_host_hash: hostHash,
      anon_subject_hash: hmacAnonymize("page", `${auditId}:${rawPath}`),
      scoring_version: String(audit.scoring_version ?? "v1.4"),
      has_measured_cwv: measuredPerf.length > 0,
      is_synthetic_excluded: excludedSynthetic,
      features_json: pageFeatures,
    });
  }

  const { error: upsertErr } = await admin
    .from("ml_dataset_samples")
    .upsert(rowsToUpsert, {
      onConflict: "dataset_version_id,sample_kind,anon_subject_hash",
    });

  if (upsertErr) {
    throw new Error(upsertErr.message);
  }

  emitProductionMetric("ml.dataset_collected", rowsToUpsert.length, {
    kind: "audit_and_pages",
    synthetic_excluded: String(excludedSynthetic),
  });

  return {
    collected: true,
    samplesWritten: rowsToUpsert.length,
    excludedSynthetic,
  };
}

/**
 * Records an anonymized finding resolution label (`fixed` / `ignored` / `awaiting_verification`)
 * ONLY when the finding owner has opted in.
 */
export async function collectConsentedFindingFeedback(
  admin: SupabaseClient,
  findingId: string
): Promise<{ collected: boolean; reason?: string }> {
  const { data: finding } = await admin
    .from("findings")
    .select(
      "id, audit_id, user_id, rule_id, category, severity, confidence, effort, is_scored, status, page_url, source_pages"
    )
    .eq("id", findingId)
    .maybeSingle();

  if (!finding || !finding.user_id) {
    return { collected: false, reason: "finding_or_owner_missing" };
  }
  if (finding.status === "open") {
    return { collected: false, reason: "still_open_unlabeled" };
  }

  const ownerId = finding.user_id as string;
  const { data: pref } = await admin
    .from("ml_consent_preferences")
    .select("opted_in")
    .eq("user_id", ownerId)
    .maybeSingle();

  if (!pref?.opted_in) {
    return { collected: false, reason: "not_opted_in" };
  }

  const host = extractNormalizedHost(String(finding.page_url ?? ""));
  const excludedSynthetic = isExcludedTrainingHost(host);
  const sourcePages = Array.isArray(finding.source_pages)
    ? finding.source_pages.length
    : 1;

  const features = buildAnonymizedFindingFeedbackFeatures({
    ruleId: String(finding.rule_id),
    category: String(finding.category),
    severity: String(finding.severity),
    confidence: String(finding.confidence),
    effort: String(finding.effort),
    isScored: Boolean(finding.is_scored),
    resolutionStatus: String(finding.status),
    pagesAffectedCount: sourcePages,
  });

  const versionId = await ensureDefaultDatasetVersionId(admin);
  const { error: upsertErr } = await admin.from("ml_dataset_samples").upsert(
    {
      dataset_version_id: versionId,
      source_user_id: ownerId,
      sample_kind: "finding_feedback",
      anon_host_hash: hmacAnonymize("host", host || "unknown"),
      anon_subject_hash: hmacAnonymize("finding", finding.id as string),
      scoring_version: "v1.4",
      has_measured_cwv: false,
      is_synthetic_excluded: excludedSynthetic,
      features_json: features,
    },
    { onConflict: "dataset_version_id,sample_kind,anon_subject_hash" }
  );

  if (upsertErr) {
    throw new Error(upsertErr.message);
  }

  emitProductionMetric("ml.dataset_collected", 1, {
    kind: "finding_feedback",
    synthetic_excluded: String(excludedSynthetic),
  });

  return { collected: true };
}

/**
 * Publishes an ML collection job to Vercel Queues when available, falling back
 * synchronously to inline collection when queue credentials are absent.
 */
export async function dispatchMlCollectionJob(
  admin: SupabaseClient,
  payload: QueuedMlCollectionMessage
): Promise<{ queued: boolean; fallbackRan: boolean }> {
  try {
    if (process.env.VERCEL === "1" || process.env.VERCEL_OIDC_TOKEN) {
      await sendQueueMessage(ML_COLLECTION_TOPIC, payload, {
        idempotencyKey:
          payload.kind === "audit_completed"
            ? `ml-audit-${payload.auditId}`
            : `ml-finding-${payload.findingId}`,
      });
      return { queued: true, fallbackRan: false };
    }
  } catch {
    // Fall through cleanly to local inline execution
  }

  if (payload.kind === "audit_completed" && payload.auditId) {
    await collectConsentedAuditSample(admin, payload.auditId).catch(() => {});
  } else if (payload.kind === "finding_feedback" && payload.findingId) {
    await collectConsentedFindingFeedback(admin, payload.findingId).catch(() => {});
  }
  return { queued: false, fallbackRan: true };
}

export async function listMlModelRegistry(
  client: SupabaseClient
): Promise<MlRegistryModelRecord[]> {
  const { data } = await client
    .from("ml_model_registry")
    .select("*")
    .order("model_key", { ascending: true });

  return (data ?? []).map((row) => ({
    modelKey: row.model_key as MlModelKey,
    activeVersion: (row.active_version as string | null) ?? null,
    previousVersion: (row.previous_version as string | null) ?? null,
    status: row.status as MlRegistryModelRecord["status"],
    killSwitchEngaged: Boolean(row.kill_switch_engaged),
    minHostsRequired: Number(row.min_hosts_required),
    minSamplesRequired: Number(row.min_samples_required),
    baselineName: String(row.baseline_name),
    agreedMetricName: String(row.agreed_metric_name),
    baselineScore: row.baseline_score !== null ? Number(row.baseline_score) : null,
    candidateScore: row.candidate_score !== null ? Number(row.candidate_score) : null,
    beatsBaseline: Boolean(row.beats_baseline),
    driftStatus: String(row.drift_status ?? "not_measured"),
    driftPsi: row.drift_psi !== null ? Number(row.drift_psi) : null,
    releaseBlockReason: String(row.release_block_reason ?? ""),
    updatedAt: String(row.updated_at),
  }));
}

/**
 * Computes global consented corpus metrics, bias telemetry, and per-feature gate readiness.
 */
export async function getMlReadinessOverview(
  admin: SupabaseClient,
  userId: string | null
): Promise<MlDataReadinessSnapshot> {
  const [flagEnabled, consent, models, optedInRes, samplesRes] = await Promise.all([
    isMlPredictionsEnabled({ userId }),
    userId
      ? getUserMlConsent(admin, userId)
      : Promise.resolve<MlConsentState>({
          optedIn: false,
          consentVersion: ML_CONSENT_VERSION,
          consentedAt: null,
          optedOutAt: null,
          purgedAt: null,
          userSampleCount: 0,
        }),
    listMlModelRegistry(admin),
    admin
      .from("ml_consent_preferences")
      .select("user_id", { count: "exact", head: true })
      .eq("opted_in", true),
    admin
      .from("ml_dataset_samples")
      .select(
        "sample_kind, anon_host_hash, has_measured_cwv, is_synthetic_excluded, features_json"
      )
      .limit(10000),
  ]);

  const rows = samplesRes.data ?? [];
  const hostsByKind: Record<MlSampleKind, Set<string>> = {
    audit_telemetry: new Set(),
    page_structure: new Set(),
    finding_feedback: new Set(),
  };
  const realSampleCountByKind: Record<MlSampleKind, number> = {
    audit_telemetry: 0,
    page_structure: 0,
    finding_feedback: 0,
  };
  const excludedCountByKind: Record<MlSampleKind, number> = {
    audit_telemetry: 0,
    page_structure: 0,
    finding_feedback: 0,
  };
  const cwvCountByKind: Record<MlSampleKind, number> = {
    audit_telemetry: 0,
    page_structure: 0,
    finding_feedback: 0,
  };
  const globalRealHosts = new Set<string>();
  let excludedSyntheticSamplesCount = 0;
  let cwvMeasuredAuditSamplesCount = 0;
  let feedbackPositiveCount = 0;
  let feedbackNegativeCount = 0;

  for (const r of rows) {
    const kind = r.sample_kind as MlSampleKind;
    const isExcluded = Boolean(r.is_synthetic_excluded);
    if (isExcluded) {
      excludedSyntheticSamplesCount += 1;
      excludedCountByKind[kind] += 1;
      continue;
    }

    const hostHash = String(r.anon_host_hash);
    globalRealHosts.add(hostHash);
    hostsByKind[kind].add(hostHash);
    realSampleCountByKind[kind] += 1;

    if (r.has_measured_cwv) {
      cwvCountByKind[kind] += 1;
      if (kind === "audit_telemetry") cwvMeasuredAuditSamplesCount += 1;
    }

    if (kind === "finding_feedback") {
      const fJson = (r.features_json as Record<string, unknown> | null) ?? {};
      if (fJson.positive_action_signal === true) feedbackPositiveCount += 1;
      if (fJson.negative_noise_signal === true) feedbackNegativeCount += 1;
    }
  }

  const features: MlThresholdProgress[] = (
    Object.keys(ML_FEATURE_THRESHOLDS) as MlModelKey[]
  ).map((modelKey) => {
    const spec = ML_FEATURE_THRESHOLDS[modelKey];
    const currentRealHosts = hostsByKind[spec.sampleKind].size;
    const currentSamples = realSampleCountByKind[spec.sampleKind];
    const gateMet =
      currentRealHosts >= spec.minRealHosts && currentSamples >= spec.minSamples;
    const samplePct = Math.min(100, (currentSamples / spec.minSamples) * 100);
    const hostPct = Math.min(100, (currentRealHosts / spec.minRealHosts) * 100);
    const percentComplete = Math.round(Math.min(samplePct, hostPct) * 10) / 10;

    return {
      modelKey,
      label: spec.label,
      sampleKind: spec.sampleKind,
      currentRealHosts,
      minRealHosts: spec.minRealHosts,
      currentSamples,
      minSamples: spec.minSamples,
      currentCwvMeasuredSamples: cwvCountByKind[spec.sampleKind],
      excludedSyntheticSamples: excludedCountByKind[spec.sampleKind],
      gateMet,
      percentComplete,
      baselineName: spec.baselineName,
      agreedMetricName: spec.agreedMetricName,
    };
  });

  const auditTotal = realSampleCountByKind.audit_telemetry;
  return {
    flagEnabled,
    dataGatePassed: features.some((f) => f.gateMet),
    datasetVersion: ML_DATASET_VERSION,
    schemaHash: ML_DATASET_SCHEMA_HASH,
    consent,
    biasReport: {
      optedInUsersCount: optedInRes.count ?? 0,
      realHostsCount: globalRealHosts.size,
      excludedSyntheticSamplesCount,
      cwvMeasuredAuditSamplesCount,
      cwvCoverageRatio:
        auditTotal > 0
          ? Math.round((cwvMeasuredAuditSamplesCount / auditTotal) * 1000) / 1000
          : 0,
      feedbackPositiveCount,
      feedbackNegativeCount,
    },
    features,
    models,
  };
}
