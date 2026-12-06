import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  assertNoPiiInFeatures,
  buildAnonymizedAuditFeatures,
  buildAnonymizedFindingFeedbackFeatures,
  buildAnonymizedPageFeatures,
  hmacAnonymize,
  isExcludedTrainingHost,
} from "@/features/ml/anonymizer";
import {
  canReleaseCandidateModel,
  evaluateAnomalyBaseline,
  evaluatePriorityBaseline,
  isModelPredictionServable,
} from "@/features/ml/baselines";
import {
  collectConsentedAuditSample,
  collectConsentedFindingFeedback,
  getMlReadinessOverview,
  getUserMlConsent,
  setUserMlConsent,
} from "@/features/ml/collection";
import { ML_DATASET_VERSION, ML_FEATURE_THRESHOLDS } from "@/features/ml/constants";
import { isMlPredictionsEnabled } from "@/flags";

function loadLocalEnv(): Record<string, string> {
  const envPath = path.join(process.cwd(), ".env.local");
  const out: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const localEnv = loadLocalEnv();
for (const [k, v] of Object.entries(localEnv)) {
  if (!process.env[k]) process.env[k] = v;
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY;

describe("Phase 18 ML Data Gate, Anonymizer & Baselines", () => {
  it("excludes localhost, private IPs, and synthetic .example/.test domains from training counts", () => {
    expect(isExcludedTrainingHost("127.0.0.1")).toBe(true);
    expect(isExcludedTrainingHost("localhost")).toBe(true);
    expect(isExcludedTrainingHost("app.local")).toBe(true);
    expect(isExcludedTrainingHost("harbor.example.com")).toBe(true);
    expect(isExcludedTrainingHost("rls-site-a.example")).toBe(true);
    expect(isExcludedTrainingHost("10.0.0.4")).toBe(true);
    expect(isExcludedTrainingHost("editorial-press.org")).toBe(false);
    expect(isExcludedTrainingHost("docs.acme-widgets.io")).toBe(false);
  });

  it("produces irreversible salted HMAC digests and blocks any URL/HTML/email leakage", () => {
    const h1 = hmacAnonymize("host", "editorial-press.org", "unit-salt-1");
    const h2 = hmacAnonymize("host", "editorial-press.org", "unit-salt-1");
    const h3 = hmacAnonymize("host", "other-press.org", "unit-salt-1");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toContain("editorial");

    expect(() =>
      assertNoPiiInFeatures({ badUrl: "https://editorial-press.org/secret?tok=1" })
    ).toThrow(/ML_ANONYMIZATION_VIOLATION/);
    expect(() =>
      assertNoPiiInFeatures({ badHtml: "<script>alert(1)</script>" })
    ).toThrow(/ML_ANONYMIZATION_VIOLATION/);
    expect(() =>
      assertNoPiiInFeatures({ badEmail: "owner@editorial-press.org" })
    ).toThrow(/ML_ANONYMIZATION_VIOLATION/);

    const cleanAudit = buildAnonymizedAuditFeatures({
      overallScore: 84,
      pagesCrawled: 12,
      pagesDiscovered: 14,
      pagesBlocked: 0,
      maxPages: 25,
      maxDepth: 3,
      scoringVersion: "v1.4",
      lighthouseVersion: "12.2.0",
      categoryScores: [
        {
          category: "seo",
          status: "measured",
          score: 88,
          criticalCount: 0,
          highCount: 1,
          mediumCount: 2,
          lowCount: 0,
        },
      ],
      measuredPerfCount: 0,
      avgLcpMs: null,
      avgCls: null,
    });
    expect(cleanAudit.overall_score).toBe(84);

    const cleanPage = buildAnonymizedPageFeatures({
      httpStatus: 200,
      depth: 1,
      wordCount: 420,
      staticWordCount: 380,
      byteSize: 28000,
      loadMs: 310,
      hasTitle: true,
      titleLength: 48,
      hasMetaDescription: true,
      metaDescriptionLength: 132,
      h1Count: 1,
      h2Count: 4,
      structuredDataCount: 1,
      inSitemap: true,
      renderMode: "playwright",
      language: "en",
    });
    expect(cleanPage.http_status_bucket).toBe(200);

    const cleanFeedback = buildAnonymizedFindingFeedbackFeatures({
      ruleId: "SEO-002",
      category: "seo",
      severity: "critical",
      confidence: "high",
      effort: "quick",
      isScored: true,
      resolutionStatus: "fixed",
      pagesAffectedCount: 4,
    });
    expect(cleanFeedback.positive_action_signal).toBe(true);
    expect(cleanFeedback.negative_noise_signal).toBe(false);
  });

  it("returns not_enough_data for short anomaly histories and detects severe drops with rolling median + MAD baseline", () => {
    const shortRes = evaluateAnomalyBaseline([82, 84, 83]);
    expect(shortRes.status).toBe("not_enough_data");
    expect(shortRes.predictions).toHaveLength(0);

    const longRes = evaluateAnomalyBaseline([84, 85, 84, 86, 85, 84, 85, 86, 84, 52]);
    expect(longRes.status).toBe("ok");
    const last = longRes.predictions[longRes.predictions.length - 1];
    expect(last.isAnomaly).toBe(true);
    expect(last.robustZ).toBeLessThan(-2.5);
    expect(last.factors[0]).toContain("52 vs");
  });

  it("ranks priority deterministically as a separate baseline without touching input findings", () => {
    const ranked = evaluatePriorityBaseline([
      { ruleId: "CONT-001", severity: "low", effort: "moderate", pagesAffected: 2 },
      { ruleId: "SEO-002", severity: "critical", effort: "quick", pagesAffected: 5 },
    ]);
    expect(ranked[0].ruleId).toBe("SEO-002");
    expect(ranked[0].deterministicRankScore).toBeGreaterThan(
      ranked[1].deterministicRankScore
    );
  });

  it("enforces strict Data Gate, baseline-beat, drift, and off-switch release invariants", () => {
    const basePass = {
      modelKey: "anomaly_detector" as const,
      realHostsCount: 180,
      sampleCount: 1900,
      heldOutSitesCount: 60,
      baselineScore: 0.72,
      candidateScore: 0.81,
      beatsBaseline: true,
      killSwitchEngaged: false,
      driftPsi: 0.08,
    };
    expect(canReleaseCandidateModel(basePass).allowed).toBe(true);
    expect(
      canReleaseCandidateModel({ ...basePass, killSwitchEngaged: true }).allowed
    ).toBe(false);
    expect(canReleaseCandidateModel({ ...basePass, realHostsCount: 12 }).allowed).toBe(
      false
    );
    expect(
      canReleaseCandidateModel({
        ...basePass,
        candidateScore: 0.7,
        beatsBaseline: false,
      }).allowed
    ).toBe(false);
    expect(canReleaseCandidateModel({ ...basePass, driftPsi: 0.31 }).allowed).toBe(
      false
    );

    expect(
      isModelPredictionServable(
        {
          modelKey: "anomaly_detector",
          activeVersion: "v1.0.0",
          previousVersion: null,
          status: "active",
          killSwitchEngaged: true,
          minHostsRequired: 150,
          minSamplesRequired: 1500,
          baselineName: ML_FEATURE_THRESHOLDS.anomaly_detector.baselineName,
          agreedMetricName: ML_FEATURE_THRESHOLDS.anomaly_detector.agreedMetricName,
          baselineScore: 0.72,
          candidateScore: 0.81,
          beatsBaseline: true,
          driftStatus: "healthy",
          driftPsi: 0.08,
          releaseBlockReason: "",
          updatedAt: new Date().toISOString(),
        },
        true
      )
    ).toBe(false);
  });

  it("defaults global ML predictions Vercel flag to OFF", async () => {
    const prev = process.env.ML_PREDICTIONS_ENABLED;
    delete process.env.ML_PREDICTIONS_ENABLED;
    try {
      const enabled = await isMlPredictionsEnabled({
        userId: "00000000-0000-4000-8000-000000000001",
      });
      expect(enabled).toBe(false);
    } finally {
      if (prev !== undefined) process.env.ML_PREDICTIONS_ENABLED = prev;
    }
  });
});

describe("Phase 18 Live Supabase Consent, Anonymization, RLS & Instant Opt-Out Purge", () => {
  const canRunLive = Boolean(supabaseUrl && publishableKey && secretKey);
  const testFn = canRunLive ? it : it.skip;

  testFn(
    "enforces opt-in consent, strips PII, excludes synthetic hosts, isolates via RLS, keeps models unreleased, and purges on opt-out",
    async () => {
      const admin = createClient(supabaseUrl!, secretKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const stamp = crypto.randomBytes(4).toString("hex");
      const usersToClean: string[] = [];

      const createSignedInClient = async (email: string) => {
        const created = await admin.auth.admin.createUser({
          email,
          password: `P18-${stamp}!Aa9`,
          email_confirm: true,
        });
        const uid = created.data.user!.id;
        usersToClean.push(uid);
        const client = createClient(supabaseUrl!, publishableKey!, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        await client.auth.signInWithPassword({
          email,
          password: `P18-${stamp}!Aa9`,
        });
        return { uid, client };
      };

      try {
        const userA = await createSignedInClient(`p18-a-${stamp}@example.com`);
        const userB = await createSignedInClient(`p18-b-${stamp}@example.com`);

        // 1. Default consent is opted out
        const initialConsent = await getUserMlConsent(admin, userA.uid);
        expect(initialConsent.optedIn).toBe(false);
        expect(initialConsent.userSampleCount).toBe(0);

        // 2. Provision real-domain audit, synthetic localhost audit, and guest audit for User A
        const { data: realProj } = await admin
          .from("projects")
          .insert({
            user_id: userA.uid,
            name: `Real Press ${stamp}`,
            origin: `https://northwind-live-${stamp}.org`,
            normalized_host: `northwind-live-${stamp}.org`,
          })
          .select("id")
          .single();

        const { data: realAudit } = await admin
          .from("audits")
          .insert({
            user_id: userA.uid,
            project_id: realProj!.id,
            target_url: `https://northwind-live-${stamp}.org/articles/spring`,
            status: "done",
            progress: 100,
            is_guest: false,
            scoring_version: "v1.4",
            overall_score: 79,
            pages_crawled: 1,
          })
          .select("id")
          .single();

        await admin.from("pages").insert({
          audit_id: realAudit!.id,
          user_id: userA.uid,
          url: `https://northwind-live-${stamp}.org/articles/spring`,
          path: "/articles/spring",
          http_status: 200,
          crawl_status: "passed",
          title: "Spring Issue Index",
          word_count: 610,
          static_word_count: 580,
        });

        await admin.from("scores").insert({
          audit_id: realAudit!.id,
          user_id: userA.uid,
          category: "seo",
          weight: 25,
          status: "measured",
          score: 79,
          critical_count: 1,
          high_count: 0,
          medium_count: 0,
          low_count: 0,
        });

        const { data: realFinding } = await admin
          .from("findings")
          .insert({
            audit_id: realAudit!.id,
            user_id: userA.uid,
            rule_id: "SEO-002",
            category: "seo",
            severity: "critical",
            confidence: "high",
            effort: "quick",
            measurement_status: "measured",
            is_scored: true,
            status: "fixed",
            page_url: `https://northwind-live-${stamp}.org/articles/spring`,
            selector: "head",
            snippet: "<head><title>SecretTitle</title></head>",
            evidence: "Meta description missing on spring article.",
            why_it_matters: "Reduces snippet clarity.",
            how_to_fix: "Add meta description.",
          })
          .select("id")
          .single();

        const { data: localAudit } = await admin
          .from("audits")
          .insert({
            user_id: userA.uid,
            target_url: "http://127.0.0.1:3100/",
            status: "done",
            progress: 100,
            is_guest: false,
            scoring_version: "v1.4",
            overall_score: 90,
          })
          .select("id")
          .single();

        const { data: guestAudit } = await admin
          .from("audits")
          .insert({
            user_id: userA.uid,
            target_url: `https://guest-${stamp}.org/`,
            status: "done",
            progress: 100,
            is_guest: true,
            scoring_version: "v1.4",
            overall_score: 75,
          })
          .select("id")
          .single();

        // 3. Collection refuses while opted out
        const optedOutTry = await collectConsentedAuditSample(admin, realAudit!.id);
        expect(optedOutTry.collected).toBe(false);
        expect(optedOutTry.reason).toBe("not_opted_in");

        // 4. Opt in User A -> collect real, localhost synthetic, guest, and finding feedback
        await setUserMlConsent(admin, { userId: userA.uid, optedIn: true });

        const realCollect = await collectConsentedAuditSample(admin, realAudit!.id);
        expect(realCollect.collected).toBe(true);
        expect(realCollect.excludedSynthetic).toBe(false);
        expect(realCollect.samplesWritten).toBe(2); // 1 audit_telemetry + 1 page_structure

        const localCollect = await collectConsentedAuditSample(admin, localAudit!.id);
        expect(localCollect.collected).toBe(true);
        expect(localCollect.excludedSynthetic).toBe(true);

        const guestCollect = await collectConsentedAuditSample(admin, guestAudit!.id);
        expect(guestCollect.collected).toBe(false);
        expect(guestCollect.reason).toBe("guest_not_consented");

        const feedbackCollect = await collectConsentedFindingFeedback(
          admin,
          realFinding!.id
        );
        expect(feedbackCollect.collected).toBe(true);

        // 5. Verify dataset anonymization & zero plaintext leakage
        const { data: storedRows } = await admin
          .from("ml_dataset_samples")
          .select("*")
          .eq("source_user_id", userA.uid);

        expect(storedRows!.length).toBeGreaterThanOrEqual(4);
        const serialized = JSON.stringify(storedRows);
        expect(serialized).not.toContain(`northwind-live-${stamp}.org`);
        expect(serialized).not.toContain("SecretTitle");
        expect(serialized).not.toContain("/articles/spring");

        // 6. Verify RLS isolates User B from reading User A's consent or samples
        const { data: crossConsent } = await userB.client
          .from("ml_consent_preferences")
          .select("*")
          .eq("user_id", userA.uid);
        expect(crossConsent ?? []).toHaveLength(0);

        const { data: crossSamples } = await userB.client
          .from("ml_dataset_samples")
          .select("*")
          .eq("source_user_id", userA.uid);
        expect(crossSamples ?? []).toHaveLength(0);

        // 7. Verify readiness overview keeps Data Gate unmet & all models unreleased
        const overview = await getMlReadinessOverview(admin, userA.uid);
        expect(overview.datasetVersion).toBe(ML_DATASET_VERSION);
        expect(overview.dataGatePassed).toBe(false);
        expect(overview.flagEnabled).toBe(false);
        expect(overview.consent.userSampleCount).toBe(storedRows!.length);
        expect(
          overview.biasReport.excludedSyntheticSamplesCount
        ).toBeGreaterThanOrEqual(1);
        for (const model of overview.models) {
          expect(model.status).toBe("not_released");
          expect(model.killSwitchEngaged).toBe(true);
        }

        // 8. Instant opt-out & purge wipes User A's dataset rows immediately
        const optOutRes = await setUserMlConsent(admin, {
          userId: userA.uid,
          optedIn: false,
        });
        expect(optOutRes.purgedCount).toBe(storedRows!.length);
        expect(optOutRes.consent.optedIn).toBe(false);
        expect(optOutRes.consent.userSampleCount).toBe(0);

        const { count: remaining } = await admin
          .from("ml_dataset_samples")
          .select("id", { count: "exact", head: true })
          .eq("source_user_id", userA.uid);
        expect(remaining).toBe(0);
      } finally {
        for (const uid of usersToClean) {
          await admin.auth.admin.deleteUser(uid).catch(() => {});
        }
      }
    },
    30_000
  );
});
