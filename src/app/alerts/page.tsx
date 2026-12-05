import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  AlertInboxClient,
  type AlertEventItem,
  type DeliveryItem,
  type NotificationChannelItem,
} from "@/components/AlertInboxClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { ErrorState, LoadingState } from "@/components/ledger/LedgerPrimitives";
import { DEFAULT_ALERT_RULES, type AlertRuleType } from "@/features/alerts/evaluator";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Alert Logbook & Channels | WebInspect AI",
  description:
    "Chronological alert inbox with evidence margin drawer, notification channels, weekly digests, and delivery logs.",
};

async function AlertsServerLoader() {
  const featureEnabled = await isScheduledAuditsEnabled();
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return <ErrorState notice={LEDGER_ERRORS.AUTH_REQUIRED} />;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <ErrorState
        notice={LEDGER_ERRORS.AUTH_REQUIRED}
        action={
          <Link
            href="/sign-in?next=%2Falerts"
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
          >
            Sign In on /sign-in
          </Link>
        }
      />
    );
  }

  const [eventsRes, rulesRes, channelsRes, deliveriesRes] = await Promise.all([
    supabase
      .from("alert_events")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("alert_rules").select("*").eq("user_id", user.id),
    supabase
      .from("notification_channels")
      .select(
        "id, user_id, channel_type, label, target_display, is_enabled, is_verified, digest_subscribed, unsubscribed_at, last_tested_at"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("deliveries")
      .select(
        "id, channel_type, status, attempt_count, http_status, error_message, created_at"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const savedMap = new Map<
    AlertRuleType,
    { isEnabled: boolean; thresholdValue: number }
  >();
  for (const r of rulesRes.data ?? []) {
    if (!r.project_id) {
      savedMap.set(r.rule_type as AlertRuleType, {
        isEnabled: Boolean(r.is_enabled),
        thresholdValue: Number(r.threshold_value),
      });
    }
  }

  const rules = DEFAULT_ALERT_RULES.map((def) => {
    const custom = savedMap.get(def.ruleType);
    return {
      ruleType: def.ruleType,
      isEnabled: custom?.isEnabled ?? def.isEnabled,
      thresholdValue: custom?.thresholdValue ?? def.thresholdValue,
    };
  });

  return (
    <AlertInboxClient
      initialFeatureEnabled={featureEnabled}
      initialEvents={(eventsRes.data ?? []) as AlertEventItem[]}
      initialRules={rules}
      initialChannels={(channelsRes.data ?? []) as NotificationChannelItem[]}
      initialDeliveries={(deliveriesRes.data ?? []) as DeliveryItem[]}
      userEmail={user.email ?? null}
    />
  );
}

export default function AlertsPage() {
  return (
    <LedgerShell sheetCode="SHEET 14">
      <Suspense fallback={<LoadingState label="Loading alert logbook..." />}>
        <AlertsServerLoader />
      </Suspense>
    </LedgerShell>
  );
}
