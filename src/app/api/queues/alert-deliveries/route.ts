import { handleCallback } from "@vercel/queue";
import {
  deliverSingleChannel,
  type AlertEventRow,
  type NotificationChannelRow,
} from "@/features/notifications/deliver";
import { isScheduledAuditsEnabled } from "@/flags";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const POST = handleCallback(async (message: unknown) => {
  const enabled = await isScheduledAuditsEnabled();
  if (!enabled) return;

  const deliveryId = (message as { deliveryId?: string } | null)?.deliveryId;
  if (!deliveryId) return;

  const admin = createSupabaseAdminClient();
  if (!admin) return;

  const { data: delivery } = await admin
    .from("deliveries")
    .select("*")
    .eq("id", deliveryId)
    .maybeSingle();

  if (!delivery || !delivery.channel_id || !delivery.alert_event_id) return;
  if (delivery.status === "sent" || delivery.status === "skipped_unsubscribed") return;

  const [channelRes, alertRes] = await Promise.all([
    admin
      .from("notification_channels")
      .select("*")
      .eq("id", delivery.channel_id)
      .maybeSingle(),
    admin
      .from("alert_events")
      .select("*")
      .eq("id", delivery.alert_event_id)
      .maybeSingle(),
  ]);

  if (!channelRes.data || !alertRes.data) return;

  await deliverSingleChannel({
    admin,
    channel: channelRes.data as NotificationChannelRow,
    alertEvent: alertRes.data as AlertEventRow,
    existingDeliveryId: delivery.id,
    attemptCount: delivery.attempt_count,
    maxAttempts: delivery.max_attempts,
  });
});
