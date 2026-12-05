import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  deliverSingleChannel,
  type AlertEventRow,
  type NotificationChannelRow,
} from "@/features/notifications/deliver";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ channelId: string }> }
) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const { channelId } = await context.params;
  if (!z.string().uuid().safeParse(channelId).success) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin)
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });

  const { data: channel } = await admin
    .from("notification_channels")
    .select("*")
    .eq("id", channelId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!channel) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const testAlert: AlertEventRow = {
    id: crypto.randomUUID(),
    user_id: user.id,
    project_id: channel.id,
    event_kind: "rule_alert",
    rule_type: "score_drop",
    severity: "info",
    title: "WebInspect AI test notification",
    summary: `Verification message sent to ${channel.label} (${channel.channel_type}).`,
    evidence: {
      channelTest: true,
      channelType: channel.channel_type,
      sentAt: new Date().toISOString(),
    },
  };

  // Deliver directly (note: deliveries.alert_event_id FK is nullable on test pings by omitting synthetic UUID)
  const { data: deliveryRow } = await admin
    .from("deliveries")
    .insert({
      user_id: user.id,
      alert_event_id: null,
      channel_id: channel.id,
      channel_type: channel.channel_type,
      status: "queued",
      attempt_count: 0,
      max_attempts: 1,
      payload_summary: { channelTest: true, title: testAlert.title },
    })
    .select("id")
    .single();

  const res = await deliverSingleChannel({
    admin,
    channel: channel as NotificationChannelRow,
    alertEvent: testAlert,
    existingDeliveryId: deliveryRow?.id,
    attemptCount: 0,
    maxAttempts: 1,
  });

  if (res.status === "sent") {
    await admin
      .from("notification_channels")
      .update({
        is_verified: true,
        last_tested_at: new Date().toISOString(),
      })
      .eq("id", channel.id);
  }

  return NextResponse.json({
    ok: res.status === "sent",
    status: res.status,
    deliveryId: res.deliveryId,
    ...(res.error ? { happened: res.error } : {}),
  });
}
