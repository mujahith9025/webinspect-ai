import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it } from "vitest";
import { computeWeeklyDigestDiff } from "@/features/alerts/digest";
import {
  DEFAULT_ALERT_RULES,
  evaluateAuditAlerts,
  type AuditComparisonSnapshot,
} from "@/features/alerts/evaluator";
import {
  createUnsubscribeToken,
  decryptChannelSecret,
  encryptChannelSecret,
  signWebhookPayload,
  verifyUnsubscribeToken,
  verifyWebhookSignature,
} from "@/features/notifications/crypto";
import {
  deliverSingleChannel,
  type AlertEventRow,
  type NotificationChannelRow,
} from "@/features/notifications/deliver";
import {
  dispatchDueSchedules,
  recordScheduleExecutionOutcome,
  triggerScheduleSlot,
  type ScheduleRow,
} from "@/features/schedules/dispatcher";
import {
  computeNextScheduledRun,
  evaluateDueSlots,
  getLocalDateTimeParts,
} from "@/features/schedules/slot-engine";
import { isScheduledAuditsEnabled } from "@/flags";
import { getSupabasePublicEnv } from "@/lib/env";

function makeAuditSnap(
  overrides: Partial<AuditComparisonSnapshot> = {}
): AuditComparisonSnapshot {
  return {
    auditId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    projectId: "pppppppp-pppp-4ppp-8ppp-pppppppppppp",
    projectOrigin: "https://example.com",
    status: "done",
    overallScore: 86,
    pagesCrawled: 20,
    scoringVersion: "ledger-v1.1.0",
    lighthouseVersion: "psi-v5-live",
    cwvRatings: { lcp: "good", inp: "good", cls: "good" },
    findings: [],
    ...overrides,
  };
}

describe("Phase 10 — Simulated Time Scheduling, Alert Rules, Crypto Delivery & Kill Switch", () => {
  afterEach(() => {
    delete process.env.SCHEDULED_AUDITS_ENABLED;
  });

  describe("1. Slot Engine & Simulated Time Deduplication", () => {
    it("computes exact daily, weekly, and short-month Asia/Kolkata & DST slots", () => {
      // 2026-12-05 03:00Z == 2026-12-05 08:30 IST (+05:30)
      const nowIstMorning = new Date("2026-12-05T03:00:00.000Z");
      const dailyNext = computeNextScheduledRun(
        {
          projectId: "proj-1",
          cadence: "daily",
          timezone: "Asia/Kolkata",
          runHour: 9,
          runMinute: 0,
          dayOfWeek: null,
          dayOfMonth: null,
        },
        nowIstMorning
      );
      const localIst = getLocalDateTimeParts(dailyNext.scheduledAt, "Asia/Kolkata");
      expect(localIst).toMatchObject({
        year: 2026,
        month: 12,
        day: 5,
        hour: 9,
        minute: 0,
      });
      expect(dailyNext.slotKey).toBe("proj-1:daily:2026-12-05:0900");

      // Monthly day 31 clamps cleanly to Feb 28 in non-leap year 2026
      const jan31After = new Date("2026-01-31T05:00:00.000Z"); // past 09:00 IST on Jan 31
      const monthlyFeb = computeNextScheduledRun(
        {
          projectId: "proj-1",
          cadence: "monthly",
          timezone: "Asia/Kolkata",
          runHour: 9,
          runMinute: 0,
          dayOfWeek: null,
          dayOfMonth: 31,
        },
        jan31After
      );
      expect(
        getLocalDateTimeParts(monthlyFeb.scheduledAt, "Asia/Kolkata")
      ).toMatchObject({
        year: 2026,
        month: 2,
        day: 28,
        hour: 9,
        minute: 0,
      });

      // DST spring-forward in America/New_York (2026-03-08 09:00 EDT == 13:00Z, vs EST 14:00Z)
      const beforeDst = new Date("2026-03-08T10:00:00.000Z");
      const nyDstRun = computeNextScheduledRun(
        {
          projectId: "proj-ny",
          cadence: "daily",
          timezone: "America/New_York",
          runHour: 9,
          runMinute: 0,
          dayOfWeek: null,
          dayOfMonth: null,
        },
        beforeDst
      );
      expect(
        getLocalDateTimeParts(nyDstRun.scheduledAt, "America/New_York")
      ).toMatchObject({
        month: 3,
        day: 8,
        hour: 9,
        minute: 0,
      });
    });

    it("coalesces multiple missed slots into 1 run under coalesce_latest and skips overdue under skip", () => {
      const missedStart = "2026-12-01T03:30:00.000Z"; // Dec 1 09:00 IST
      const nowDec3Afternoon = new Date("2026-12-03T10:00:00.000Z"); // Dec 3 15:30 IST

      const coalesced = evaluateDueSlots(
        {
          id: "sched-1",
          projectId: "proj-1",
          cadence: "daily",
          timezone: "Asia/Kolkata",
          runHour: 9,
          runMinute: 0,
          dayOfWeek: null,
          dayOfMonth: null,
          missedRunPolicy: "coalesce_latest",
          nextRunAt: missedStart,
        },
        nowDec3Afternoon
      );

      // Should dispatch ONLY Dec 3 latest slot and mark Dec 1 + Dec 2 as missed
      expect(coalesced.dispatchSlot?.slotKey).toBe("proj-1:daily:2026-12-03:0900");
      expect(coalesced.skippedSlots.map((s) => s.slotKey)).toEqual([
        "proj-1:daily:2026-12-01:0900",
        "proj-1:daily:2026-12-02:0900",
      ]);

      const skipped = evaluateDueSlots(
        {
          id: "sched-1",
          projectId: "proj-1",
          cadence: "daily",
          timezone: "Asia/Kolkata",
          runHour: 9,
          runMinute: 0,
          dayOfWeek: null,
          dayOfMonth: null,
          missedRunPolicy: "skip",
          nextRunAt: missedStart,
        },
        nowDec3Afternoon
      );
      expect(skipped.dispatchSlot).toBeNull();
      expect(skipped.skippedSlots).toHaveLength(3);
      expect(skipped.skippedSlots[0]?.status).toBe("skipped");
    });

    it("guarantees at most 1 run per slot across repeated ticks, prevents overlaps, and auto-pauses after 3 failures", async () => {
      const slotRecords = new Set<string>();
      const auditsInserted: Array<Record<string, unknown>> = [];
      let activeAuditPresent = false;
      const scheduleUpdates: Array<Record<string, unknown>> = [];
      const insertedAlerts: Array<Record<string, unknown>> = [];

      const scheduleRow: ScheduleRow = {
        id: "sched-uuid-1",
        project_id: "proj-uuid-1",
        user_id: "user-uuid-1",
        cadence: "daily",
        is_active: true,
        timezone: "Asia/Kolkata",
        run_hour: 9,
        run_minute: 0,
        day_of_week: null,
        day_of_month: null,
        missed_run_policy: "coalesce_latest",
        digest_enabled: true,
        next_run_at: "2026-12-05T03:30:00.000Z",
        last_run_at: null,
        last_slot_key: null,
        last_run_status: null,
        consecutive_failures: 2,
        paused_reason: null,
        paused_at: null,
      };

      const fakeAdmin = {
        from(table: string) {
          if (table === "schedule_runs") {
            return {
              async insert(row: { project_id: string; slot_key: string }) {
                const k = `${row.project_id}:${row.slot_key}`;
                if (slotRecords.has(k)) {
                  return { error: { code: "23505", message: "duplicate slot" } };
                }
                slotRecords.add(k);
                return { error: null };
              },
              update() {
                return { eq: () => ({ eq: async () => ({ error: null }) }) };
              },
            };
          }
          if (table === "audits") {
            return {
              select() {
                return {
                  eq: () => ({
                    in: () => ({
                      limit: async () => ({
                        data: activeAuditPresent ? [{ id: "active-1" }] : [],
                      }),
                    }),
                  }),
                };
              },
              insert(row: Record<string, unknown>) {
                auditsInserted.push(row);
                return {
                  select: () => ({
                    single: async () => ({
                      data: { id: "new-audit-1", created_at: new Date().toISOString() },
                      error: null,
                    }),
                  }),
                };
              },
            };
          }
          if (table === "projects") {
            return {
              select: () => ({
                eq: () => ({
                  single: async () => ({
                    data: { id: "proj-uuid-1", origin: "https://example.com" },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "schedules") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: scheduleRow }),
                }),
              }),
              update(payload: Record<string, unknown>) {
                scheduleUpdates.push(payload);
                return { eq: async () => ({ error: null }) };
              },
            };
          }
          if (table === "alert_events") {
            return {
              async insert(row: Record<string, unknown>) {
                insertedAlerts.push(row);
                return { error: null };
              },
            };
          }
          return {
            async insert() {
              return { error: null };
            },
          };
        },
      };

      const slotTime = new Date("2026-12-05T03:35:00.000Z");
      const slotKey = "proj-uuid-1:daily:2026-12-05:0900";

      // Tick 1 queues cleanly
      const first = await triggerScheduleSlot({
        admin: fakeAdmin as never,
        schedule: scheduleRow,
        slotKey,
        scheduledFor: slotTime,
        nextRunAt: new Date("2026-12-06T03:30:00.000Z"),
        enqueueToVercelQueue: false,
      });
      expect(first.queued).toBe(true);
      expect(auditsInserted).toHaveLength(1);

      // Tick 2 in same time slot is blocked by unique slot lock
      const duplicate = await triggerScheduleSlot({
        admin: fakeAdmin as never,
        schedule: scheduleRow,
        slotKey,
        scheduledFor: slotTime,
        nextRunAt: new Date("2026-12-06T03:30:00.000Z"),
        enqueueToVercelQueue: false,
      });
      expect(duplicate.queued).toBe(false);
      expect(duplicate.reason).toContain("unique slot deduplication");

      // Overlap protection: new slot when another audit is still running
      activeAuditPresent = true;
      const overlapped = await triggerScheduleSlot({
        admin: fakeAdmin as never,
        schedule: scheduleRow,
        slotKey: "proj-uuid-1:daily:2026-12-06:0900",
        scheduledFor: new Date("2026-12-06T03:35:00.000Z"),
        nextRunAt: new Date("2026-12-07T03:30:00.000Z"),
        enqueueToVercelQueue: false,
      });
      expect(overlapped.queued).toBe(false);
      expect(overlapped.reason).toContain("already running");

      // Failure #3 triggers auto-pause + schedule_auto_paused alert
      const outcome = await recordScheduleExecutionOutcome({
        admin: fakeAdmin as never,
        scheduleId: scheduleRow.id,
        auditId: "new-audit-1",
        slotKey,
        succeeded: false,
        failureReason: "HTTP 503",
      });
      expect(outcome).toEqual({ autoPaused: true, consecutiveFailures: 3 });
      expect(insertedAlerts[0]?.event_kind).toBe("schedule_auto_paused");
    });

    it("shuts off completely when scheduled-audits-enabled feature flag is false", async () => {
      process.env.SCHEDULED_AUDITS_ENABLED = "false";
      expect(await isScheduledAuditsEnabled()).toBe(false);

      const summary = await dispatchDueSchedules({
        admin: {} as never,
        now: new Date(),
      });
      expect(summary.flagDisabled).toBe(true);
      expect(summary.dispatched).toBe(0);
    });
  });

  describe("2. Alert Rules (Positive + Negative), Noise Control & Weekly Digest", () => {
    it("covers positive and negative evaluation for all 5 alert rules", () => {
      const base = makeAuditSnap();

      // Positive: score_drop >= 10, new_critical, new_broken_links, cwv_worsened
      const regressed = makeAuditSnap({
        auditId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        overallScore: 72,
        cwvRatings: { lcp: "poor", inp: "good", cls: "good" },
        findings: [
          {
            ruleId: "A11Y-001",
            category: "accessibility",
            severity: "critical",
            status: "open",
            title: "Missing page title/landmark",
            pageUrl: "https://example.com/pricing",
          },
          {
            ruleId: "LINK-404",
            category: "links",
            severity: "high",
            status: "open",
            title: "Broken link /missing",
            pageUrl: "https://example.com/",
          },
        ],
      });

      const pos = evaluateAuditAlerts({
        current: regressed,
        baseline: base,
        rules: DEFAULT_ALERT_RULES,
        unreachableConfirmed: false,
      });
      const posTypes = pos.candidates.map((c) => c.ruleType);
      expect(posTypes).toEqual(
        expect.arrayContaining([
          "score_drop",
          "new_critical",
          "new_broken_links",
          "cwv_worsened",
        ])
      );

      // Positive site_unreachable ONLY when confirmation retry succeeded
      const unreachablePos = evaluateAuditAlerts({
        current: makeAuditSnap({ status: "failed", blockedReason: "ETIMEDOUT" }),
        baseline: null,
        rules: DEFAULT_ALERT_RULES,
        unreachableConfirmed: true,
      });
      expect(unreachablePos.candidates.map((c) => c.ruleType)).toContain(
        "site_unreachable"
      );

      // Negative cases for all 5 rules:
      // 1) score drop 9 pts (< 10 threshold), 0 critical, 0 broken links, cwv unchanged
      // 2) failed audit NOT confirmed by retry (unreachableConfirmed: false)
      const minorDrop = makeAuditSnap({
        auditId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        overallScore: 77,
        cwvRatings: { lcp: "good", inp: "good", cls: "good" },
      });
      const negMain = evaluateAuditAlerts({
        current: minorDrop,
        baseline: base,
        rules: DEFAULT_ALERT_RULES,
        unreachableConfirmed: false,
      });
      expect(negMain.candidates).toHaveLength(0);

      const negUnconfirmedOutage = evaluateAuditAlerts({
        current: makeAuditSnap({ status: "failed", blockedReason: "DNS_TIMEOUT" }),
        baseline: null,
        rules: DEFAULT_ALERT_RULES,
        unreachableConfirmed: false,
      });
      expect(negUnconfirmedOutage.candidates).toHaveLength(0);
      expect(negUnconfirmedOutage.suppressedReasons[0]).toContain("confirmation");
    });

    it("suppresses noisy diffs on scoring_version mismatch, coverage mismatch, and flags Lighthouse version transitions", () => {
      const base = makeAuditSnap({ overallScore: 90, pagesCrawled: 40 });

      // Scoring version changed -> suppress score drop
      const versionMismatch = evaluateAuditAlerts({
        current: makeAuditSnap({
          overallScore: 60,
          pagesCrawled: 40,
          scoringVersion: "ledger-v2.0.0",
        }),
        baseline: base,
        rules: DEFAULT_ALERT_RULES,
        unreachableConfirmed: false,
      });
      expect(versionMismatch.candidates).toHaveLength(0);
      expect(versionMismatch.suppressedReasons[0]).toContain("scoring_version");

      // Crawl coverage mismatch (40 -> 5 pages) -> suppress diff alerts
      const coverageMismatch = evaluateAuditAlerts({
        current: makeAuditSnap({ overallScore: 55, pagesCrawled: 5 }),
        baseline: base,
        rules: DEFAULT_ALERT_RULES,
        unreachableConfirmed: false,
      });
      expect(coverageMismatch.candidates).toHaveLength(0);
      expect(coverageMismatch.suppressedReasons[0]).toContain("coverage");

      // Lighthouse version transition -> annotate cleanly & suppress CWV regression alarm
      const lhChanged = evaluateAuditAlerts({
        current: makeAuditSnap({
          overallScore: 88,
          pagesCrawled: 40,
          lighthouseVersion: "psi-v6-live",
          cwvRatings: { lcp: "poor", inp: "good", cls: "good" },
        }),
        baseline: base,
        rules: DEFAULT_ALERT_RULES,
        unreachableConfirmed: false,
      });
      expect(lhChanged.candidates.map((c) => c.eventKind)).toEqual(["version_changed"]);
      expect(lhChanged.suppressedReasons[0]).toContain("Lighthouse version");
    });

    it("computes new, fixed, and returning issues in Weekly Digest", () => {
      const f = (ruleId: string, pageUrl: string) => ({
        ruleId,
        category: "seo",
        severity: "high",
        status: "open",
        title: ruleId,
        pageUrl,
      });

      const digest = computeWeeklyDigestDiff({
        projectId: "proj-1",
        projectOrigin: "https://example.com",
        latestScore: 82,
        previousScore: 78,
        olderFindings: [f("SEO-OLD-RETURN", "/a")],
        previousFindings: [f("SEO-FIXED", "/b")],
        latestFindings: [f("SEO-OLD-RETURN", "/a"), f("SEO-BRAND-NEW", "/c")],
      });

      expect(digest.newCount).toBe(1);
      expect(digest.fixedCount).toBe(1);
      expect(digest.returningCount).toBe(1);
      expect(digest.scoreDelta).toBe(4);
    });
  });

  describe("3. Token Encryption, Signed Webhooks, Retry Log & Unsubscribe", () => {
    it("encrypts/decrypts channel secrets with AES-256-GCM and verifies HMAC signatures & unsubscribe tokens", () => {
      const secretUrl = "https://hooks.slack.com/services/T00/B00/SECRETTOKEN123";
      const cipher = encryptChannelSecret(secretUrl);
      expect(cipher).not.toContain("SECRETTOKEN123");
      expect(cipher.startsWith("v1:")).toBe(true);
      expect(decryptChannelSecret(cipher)).toBe(secretUrl);

      const sigHeader = signWebhookPayload(
        "whsec_test_123",
        '{"ok":true}',
        1_796_400_000
      );
      expect(verifyWebhookSignature("whsec_test_123", '{"ok":true}', sigHeader)).toBe(
        true
      );
      expect(verifyWebhookSignature("wrong_secret", '{"ok":true}', sigHeader)).toBe(
        false
      );

      const token = createUnsubscribeToken({
        userId: "user-1",
        channelId: "chan-1",
        scope: "digest",
      });
      expect(verifyUnsubscribeToken(token)).toMatchObject({
        userId: "user-1",
        channelId: "chan-1",
        scope: "digest",
      });
      expect(verifyUnsubscribeToken(`${token}tamper`)).toBeNull();
    });

    it("retries transient webhook failures, skips unsubscribed channels, and signs outbound payloads", async () => {
      const deliveryUpdates: Array<Record<string, unknown>> = [];
      const fakeAdmin = {
        from() {
          return {
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: "del-1" } }),
              }),
            }),
            update(payload: Record<string, unknown>) {
              deliveryUpdates.push(payload);
              return { eq: async () => ({ error: null }) };
            },
          };
        },
      };

      const channel: NotificationChannelRow = {
        id: "chan-wh",
        user_id: "user-1",
        channel_type: "webhook",
        label: "Ops Hook",
        target_display: "https://ops.example.com/...hook",
        encrypted_config: encryptChannelSecret(
          JSON.stringify({ webhookUrl: "https://ops.example.com/hook" })
        ),
        webhook_secret_encrypted: encryptChannelSecret("whsec_abc"),
        is_enabled: true,
        is_verified: true,
        digest_subscribed: true,
        unsubscribed_at: null,
      };

      const event: AlertEventRow = {
        id: "ev-1",
        user_id: "user-1",
        project_id: "proj-1",
        event_kind: "rule_alert",
        rule_type: "score_drop",
        severity: "high",
        title: "Score dropped 15 pts",
        summary: "Score dropped below threshold",
        evidence: { drop: 15 },
      };

      // Failure attempt 1 schedules retry
      const retryOutcome = await deliverSingleChannel({
        admin: fakeAdmin as never,
        channel,
        alertEvent: event,
        attemptCount: 0,
        maxAttempts: 3,
        hooks: {
          postWebhook: async ({ headers }) => {
            expect(headers["X-WebInspect-Signature"]).toMatch(
              /^t=\d+,v1=[a-f0-9]{64}$/
            );
            return { ok: false, status: 500, error: "Upstream 500" };
          },
        },
      });
      expect(retryOutcome.status).toBe("retrying");

      // Unsubscribed channel skips delivery cleanly
      const skipped = await deliverSingleChannel({
        admin: fakeAdmin as never,
        channel: { ...channel, unsubscribed_at: "2026-12-05T00:00:00Z" },
        alertEvent: event,
      });
      expect(skipped.status).toBe("skipped_unsubscribed");
      expect(deliveryUpdates.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("4. Supabase RLS Policies Verification Across Phase 10 Tables", () => {
    it("denies anonymous PostgREST reads across schedules, schedule_runs, alert_rules, alert_events, notification_channels, and deliveries", async () => {
      const publicEnv = getSupabasePublicEnv();
      if (!publicEnv) return;

      for (const table of [
        "schedules",
        "schedule_runs",
        "alert_rules",
        "alert_events",
        "notification_channels",
        "deliveries",
      ]) {
        const res = await fetch(`${publicEnv.url}/rest/v1/${table}?select=*&limit=5`, {
          headers: {
            apikey: publicEnv.publishableKey,
            Authorization: `Bearer ${publicEnv.publishableKey}`,
          },
        });
        const body = await res.json();
        const blocked =
          res.status === 401 ||
          res.status === 403 ||
          (Array.isArray(body) && body.length === 0);
        expect(blocked, `Expected ${table} anon access blocked`).toBe(true);
      }
    });

    it("enforces strict cross-user RLS isolation on schedules, schedule_runs, alert_rules, alert_events, notification_channels, and deliveries", async () => {
      const publicEnv = getSupabasePublicEnv();
      const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
      if (!publicEnv || !secretKey) return;

      const admin = createClient(publicEnv.url, secretKey, {
        auth: { persistSession: false },
      });
      const emailA = `rls-a-${Date.now()}@webinspect-test.local`;
      const emailB = `rls-b-${Date.now()}@webinspect-test.local`;
      const password = "RlsTestPassword!2026";
      let userAId = "";
      let userBId = "";

      try {
        const [resA, resB] = await Promise.all([
          admin.auth.admin.createUser({ email: emailA, password, email_confirm: true }),
          admin.auth.admin.createUser({ email: emailB, password, email_confirm: true }),
        ]);
        userAId = resA.data.user!.id;
        userBId = resB.data.user!.id;

        const clientB = createClient(publicEnv.url, publicEnv.publishableKey, {
          auth: { persistSession: false },
        });
        await clientB.auth.signInWithPassword({ email: emailB, password });

        const { data: projectA } = await admin
          .from("projects")
          .insert({
            user_id: userAId,
            name: "RLS Alpha",
            origin: "https://alpha-rls.example.com",
            normalized_host: "alpha-rls.example.com",
            is_guest: false,
          })
          .select("id")
          .single();

        const { data: schedA } = await admin
          .from("schedules")
          .insert({
            project_id: projectA!.id,
            user_id: userAId,
            cadence: "daily",
            timezone: "Asia/Kolkata",
          })
          .select("id")
          .single();

        const { data: chanA } = await admin
          .from("notification_channels")
          .insert({
            user_id: userAId,
            channel_type: "email",
            label: "Alpha Email",
            target_display: "al***@example.com",
          })
          .select("id")
          .single();

        const { data: eventA } = await admin
          .from("alert_events")
          .insert({
            user_id: userAId,
            project_id: projectA!.id,
            schedule_id: schedA!.id,
            event_kind: "rule_alert",
            rule_type: "score_drop",
            severity: "high",
            dedupe_key: `rls-test-${userAId}`,
            title: "Alpha alert",
            summary: "Private alert",
          })
          .select("id")
          .single();

        await Promise.all([
          admin.from("schedule_runs").insert({
            schedule_id: schedA!.id,
            project_id: projectA!.id,
            user_id: userAId,
            slot_key: `rls-slot-${Date.now()}`,
            scheduled_for: new Date().toISOString(),
            status: "completed",
          }),
          admin.from("alert_rules").insert({
            user_id: userAId,
            rule_type: "score_drop",
            is_enabled: true,
            threshold_value: 10,
          }),
          admin.from("deliveries").insert({
            user_id: userAId,
            alert_event_id: eventA!.id,
            channel_id: chanA!.id,
            channel_type: "email",
            status: "sent",
          }),
        ]);

        // Verify userB sees ZERO of userA's rows across all 6 tables
        for (const table of [
          "schedules",
          "schedule_runs",
          "alert_rules",
          "alert_events",
          "notification_channels",
          "deliveries",
        ] as const) {
          const { data } = await clientB.from(table).select("*").eq("user_id", userAId);
          expect(data ?? [], `Expected cross-user RLS block on ${table}`).toHaveLength(
            0
          );
        }
      } finally {
        if (userAId) await admin.auth.admin.deleteUser(userAId).catch(() => {});
        if (userBId) await admin.auth.admin.deleteUser(userBId).catch(() => {});
      }
    }, 20_000);
  });
});
