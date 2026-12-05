import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { generateUserWeeklyDigest } from "@/features/alerts/digest";
import { DEFAULT_ALERT_RULES, type AlertRuleType } from "@/features/alerts/evaluator";
import { getAuthenticatedUser } from "@/features/auth/session";
import { dispatchAlertEventNotifications } from "@/features/notifications/deliver";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const PatchAlertBodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("acknowledge_event"),
    eventId: z.string().uuid(),
    status: z.enum(["acknowledged", "resolved"]).default("acknowledged"),
  }),
  z.object({
    action: z.literal("upsert_rule"),
    ruleType: z.enum([
      "score_drop",
      "new_critical",
      "new_broken_links",
      "site_unreachable",
      "cwv_worsened",
    ]),
    isEnabled: z.boolean(),
    thresholdValue: z.number().min(1).max(100),
    projectId: z.string().uuid().nullable().optional(),
  }),
]);

export async function GET() {
  const featureEnabled = await isScheduledAuditsEnabled();
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in to inspect alerts and delivery channels.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });
  }

  const [eventsRes, rulesRes, channelsRes, deliveriesRes] = await Promise.all([
    admin
      .from("alert_events")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100),
    admin.from("alert_rules").select("*").eq("user_id", user.id),
    admin
      .from("notification_channels")
      .select(
        "id, user_id, channel_type, label, target_display, is_enabled, is_verified, digest_subscribed, unsubscribed_at, last_tested_at, created_at"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: true }),
    admin
      .from("deliveries")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const savedRules = new Map<
    AlertRuleType,
    { isEnabled: boolean; thresholdValue: number }
  >();
  for (const r of rulesRes.data ?? []) {
    if (!r.project_id) {
      savedRules.set(r.rule_type as AlertRuleType, {
        isEnabled: Boolean(r.is_enabled),
        thresholdValue: Number(r.threshold_value),
      });
    }
  }

  const rules = DEFAULT_ALERT_RULES.map((def) => {
    const custom = savedRules.get(def.ruleType);
    return {
      ruleType: def.ruleType,
      isEnabled: custom?.isEnabled ?? def.isEnabled,
      thresholdValue: custom?.thresholdValue ?? def.thresholdValue,
    };
  });

  return NextResponse.json({
    ok: true,
    featureEnabled,
    events: eventsRes.data ?? [],
    rules,
    channels: channelsRes.data ?? [],
    deliveries: deliveriesRes.data ?? [],
  });
}

export async function PATCH(request: NextRequest) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Alerts disabled by feature flag.",
        nextAction: "Enable flag first.",
      },
      { status: 503 }
    );
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = PatchAlertBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_ALERT_UPDATE",
        happened: parsed.error.issues[0]?.message ?? "Invalid payload.",
        nextAction: "Retry.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin)
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });

  if (parsed.data.action === "acknowledge_event") {
    const { data, error } = await admin
      .from("alert_events")
      .update({
        status: parsed.data.status,
        acknowledged_at: new Date().toISOString(),
      })
      .eq("id", parsed.data.eventId)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: LEDGER_ERRORS.NOT_FOUND.code },
        { status: 404 }
      );
    }
    return NextResponse.json({ ok: true, event: data });
  }

  const { ruleType, isEnabled, thresholdValue, projectId } = parsed.data;
  let existingQuery = admin
    .from("alert_rules")
    .select("id")
    .eq("user_id", user.id)
    .eq("rule_type", ruleType);

  existingQuery = projectId
    ? existingQuery.eq("project_id", projectId)
    : existingQuery.is("project_id", null);

  const { data: existingRule } = await existingQuery.maybeSingle();

  const { data: savedRule, error } = existingRule
    ? await admin
        .from("alert_rules")
        .update({ is_enabled: isEnabled, threshold_value: thresholdValue })
        .eq("id", existingRule.id)
        .select("*")
        .single()
    : await admin
        .from("alert_rules")
        .insert({
          user_id: user.id,
          project_id: projectId ?? null,
          rule_type: ruleType,
          is_enabled: isEnabled,
          threshold_value: thresholdValue,
        })
        .select("*")
        .single();

  if (error || !savedRule) {
    return NextResponse.json(
      { error: "SAVE_FAILED", happened: error?.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, rule: savedRule });
}

export async function POST(request: NextRequest) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Weekly digest disabled by feature flag.",
        nextAction: "Enable flag first.",
      },
      { status: 503 }
    );
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }

  const body = await request.json().catch(() => null);
  if (body?.action !== "generate_digest") {
    return NextResponse.json({ error: "INVALID_ACTION" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin)
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });

  const digest = await generateUserWeeklyDigest({ admin, userId: user.id });
  if (digest.alertEventId) {
    await dispatchAlertEventNotifications({
      admin,
      alertEventIds: [digest.alertEventId],
    });
  }

  return NextResponse.json({ ok: true, ...digest });
}
