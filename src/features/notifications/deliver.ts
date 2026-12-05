import crypto from "node:crypto";
import { createDiscordAdapter } from "@chat-adapter/discord";
import { createSlackAdapter } from "@chat-adapter/slack";
import type { SupabaseClient } from "@supabase/supabase-js";
import { connectDiscordAdapter, connectSlackAdapter } from "@vercel/connect/chat";
import { send } from "@vercel/queue";
import { Resend } from "resend";
import { guardTargetUrl } from "@/features/crawler/guard";
import { isScheduledAuditsEnabled } from "@/flags";
import { getCanonicalSiteUrl } from "@/lib/env";
import {
  emitProductionMetric,
  logOperationalEvent,
} from "@/lib/observability/telemetry";
import {
  createUnsubscribeToken,
  decryptChannelSecret,
  signWebhookPayload,
} from "./crypto";

export type ChannelType =
  "in_app" | "email" | "slack" | "discord" | "teams" | "webhook";

export interface ChannelConfigSecret {
  email?: string;
  webhookUrl?: string;
  connectorUid?: string;
  channelId?: string;
  botToken?: string;
}

export interface NotificationChannelRow {
  id: string;
  user_id: string;
  channel_type: ChannelType;
  label: string;
  target_display: string;
  encrypted_config: string | null;
  webhook_secret_encrypted: string | null;
  is_enabled: boolean;
  is_verified: boolean;
  digest_subscribed: boolean;
  unsubscribed_at: string | null;
}

export interface AlertEventRow {
  id: string;
  user_id: string;
  project_id: string;
  event_kind:
    "rule_alert" | "weekly_digest" | "schedule_auto_paused" | "version_changed";
  rule_type: string | null;
  severity: string;
  title: string;
  summary: string;
  evidence: Record<string, unknown>;
}

export interface ChannelTransportHooks {
  sendEmail?: (args: {
    to: string;
    subject: string;
    text: string;
    unsubscribeUrl: string;
  }) => Promise<{ ok: boolean; messageId?: string; error?: string; status?: number }>;
  postWebhook?: (args: {
    url: string;
    body: string;
    headers: Record<string, string>;
  }) => Promise<{ ok: boolean; status: number; error?: string }>;
  postChatSdk?: (args: {
    channelType: "slack" | "discord" | "teams";
    connectorUid?: string;
    channelId?: string;
    webhookUrl?: string;
    markdown: string;
  }) => Promise<{ ok: boolean; status: number; messageId?: string; error?: string }>;
}

async function defaultSendEmail(args: {
  to: string;
  subject: string;
  text: string;
  unsubscribeUrl: string;
}) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || "WebInspect AI <onboarding@resend.dev>";

  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "RESEND_API_KEY is not configured in environment.",
    };
  }

  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send({
      from: fromEmail,
      to: args.to,
      subject: args.subject,
      text: `${args.text}\n\n---\nUnsubscribe: ${args.unsubscribeUrl}`,
      headers: {
        "List-Unsubscribe": `<${args.unsubscribeUrl}>`,
      },
    });
    if (error) {
      return { ok: false, status: 502, error: error.message };
    }
    return { ok: true, status: 200, messageId: data?.id ?? "resend_sent" };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : "Email dispatch failed",
    };
  }
}

async function defaultPostWebhook(args: {
  url: string;
  body: string;
  headers: Record<string, string>;
}) {
  const safe = await guardTargetUrl(args.url, {
    allowLoopbackForTestOnly: process.env.NODE_ENV !== "production",
  });
  if (!safe.ok) {
    return { ok: false, status: 400, error: safe.reason };
  }

  try {
    const res = await fetch(safe.target.normalizedUrl, {
      method: "POST",
      headers: args.headers,
      body: args.body,
      redirect: "manual",
    });
    return {
      ok: res.ok,
      status: res.status,
      ...(res.ok ? {} : { error: `HTTP ${res.status}` }),
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : "Webhook delivery failed",
    };
  }
}

async function defaultPostChatSdk(args: {
  channelType: "slack" | "discord" | "teams";
  connectorUid?: string;
  channelId?: string;
  webhookUrl?: string;
  markdown: string;
}) {
  // Path A: Vercel Connect connector + Chat SDK adapters (opt-in managed OAuth)
  if (args.connectorUid && args.channelId) {
    try {
      if (args.channelType === "slack") {
        const adapter = createSlackAdapter(connectSlackAdapter(args.connectorUid));
        const posted = await adapter.postMessage(args.channelId, args.markdown);
        return { ok: true, status: 200, messageId: String(posted.id) };
      }
      if (args.channelType === "discord") {
        const adapter = createDiscordAdapter(connectDiscordAdapter(args.connectorUid));
        const posted = await adapter.postMessage(args.channelId, args.markdown);
        return { ok: true, status: 200, messageId: String(posted.id) };
      }
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : "Chat SDK delivery failed",
      };
    }
  }

  // Path B: SSRF-verified incoming webhook URL for Slack / Discord / Teams
  if (args.webhookUrl) {
    const payload =
      args.channelType === "discord"
        ? JSON.stringify({ content: args.markdown.slice(0, 1900) })
        : JSON.stringify({ text: args.markdown });
    const res = await defaultPostWebhook({
      url: args.webhookUrl,
      body: payload,
      headers: { "Content-Type": "application/json" },
    });
    return { ok: res.ok, status: res.status, error: res.error };
  }

  return {
    ok: false,
    status: 400,
    error: "No Vercel Connect channelId or incoming webhook URL configured.",
  };
}

/**
 * Delivers an alert event or test ping across a single channel and writes a delivery log row.
 */
export async function deliverSingleChannel(params: {
  admin: SupabaseClient;
  channel: NotificationChannelRow;
  alertEvent: AlertEventRow;
  existingDeliveryId?: string;
  attemptCount?: number;
  maxAttempts?: number;
  hooks?: ChannelTransportHooks;
}): Promise<{
  deliveryId: string | null;
  status: "sent" | "retrying" | "failed" | "skipped_unsubscribed";
  error?: string;
}> {
  const { channel, alertEvent } = params;
  const attempt = (params.attemptCount ?? 0) + 1;
  const maxAttempts = params.maxAttempts ?? 3;

  // Respect unsubscribe opt-out cleanly
  if (
    !channel.is_enabled ||
    channel.unsubscribed_at ||
    (alertEvent.event_kind === "weekly_digest" && !channel.digest_subscribed)
  ) {
    const { data: skipRow } = await params.admin
      .from("deliveries")
      .insert({
        user_id: channel.user_id,
        alert_event_id: alertEvent.id,
        channel_id: channel.id,
        channel_type: channel.channel_type,
        status: "skipped_unsubscribed",
        attempt_count: attempt,
        max_attempts: maxAttempts,
        payload_summary: { title: alertEvent.title, severity: alertEvent.severity },
      })
      .select("id")
      .single();
    return { deliveryId: skipRow?.id ?? null, status: "skipped_unsubscribed" };
  }

  let deliveryId = params.existingDeliveryId ?? null;
  if (!deliveryId) {
    const { data: created } = await params.admin
      .from("deliveries")
      .insert({
        user_id: channel.user_id,
        alert_event_id: alertEvent.id,
        channel_id: channel.id,
        channel_type: channel.channel_type,
        status: "queued",
        attempt_count: 0,
        max_attempts: maxAttempts,
        payload_summary: {
          title: alertEvent.title,
          severity: alertEvent.severity,
          eventKind: alertEvent.event_kind,
        },
      })
      .select("id")
      .single();
    deliveryId = created?.id ?? null;
  }

  const secretJson = decryptChannelSecret(channel.encrypted_config);
  let config: ChannelConfigSecret = {};
  if (secretJson) {
    try {
      config = JSON.parse(secretJson) as ChannelConfigSecret;
    } catch {
      config = {};
    }
  }

  const siteUrl = getCanonicalSiteUrl();
  const unsubToken = createUnsubscribeToken({
    userId: channel.user_id,
    channelId: channel.id,
    scope: alertEvent.event_kind === "weekly_digest" ? "digest" : "all",
  });
  const unsubscribeUrl = `${siteUrl}/unsubscribe?token=${encodeURIComponent(unsubToken)}`;

  let ok = false;
  let httpStatus: number | null = null;
  let messageId: string | null = null;
  let signatureHeader: string | null = null;
  let errorMsg: string | null = null;

  if (channel.channel_type === "in_app") {
    ok = true;
    httpStatus = 200;
    messageId = `inbox:${alertEvent.id}`;
  } else if (channel.channel_type === "email") {
    const to = config.email || channel.target_display;
    const emailFn = params.hooks?.sendEmail ?? defaultSendEmail;
    const res = await emailFn({
      to,
      subject: `[WebInspect AI · ${alertEvent.severity.toUpperCase()}] ${alertEvent.title}`,
      text: `${alertEvent.title}\n\n${alertEvent.summary}\n\nInspect Inbox: ${siteUrl}/alerts`,
      unsubscribeUrl,
    });
    ok = res.ok;
    httpStatus = res.status ?? (ok ? 200 : 500);
    messageId = res.messageId ?? null;
    errorMsg = res.error ?? null;
  } else if (channel.channel_type === "webhook") {
    const webhookUrl = config.webhookUrl;
    if (!webhookUrl) {
      errorMsg = "Encrypted webhook URL unavailable.";
    } else {
      const signingSecret =
        decryptChannelSecret(channel.webhook_secret_encrypted) ||
        crypto.randomBytes(16).toString("hex");
      const bodyJson = JSON.stringify({
        id: alertEvent.id,
        eventKind: alertEvent.event_kind,
        ruleType: alertEvent.rule_type,
        severity: alertEvent.severity,
        title: alertEvent.title,
        summary: alertEvent.summary,
        evidence: alertEvent.evidence,
        unsubscribeUrl,
      });
      signatureHeader = signWebhookPayload(signingSecret, bodyJson);
      const hookFn = params.hooks?.postWebhook ?? defaultPostWebhook;
      const res = await hookFn({
        url: webhookUrl,
        body: bodyJson,
        headers: {
          "Content-Type": "application/json",
          "X-WebInspect-Event": alertEvent.event_kind,
          "X-WebInspect-Signature": signatureHeader,
        },
      });
      ok = res.ok;
      httpStatus = res.status;
      errorMsg = res.error ?? null;
    }
  } else {
    // slack | discord | teams via Chat SDK / Vercel Connect / Webhook
    const chatFn = params.hooks?.postChatSdk ?? defaultPostChatSdk;
    const res = await chatFn({
      channelType: channel.channel_type,
      connectorUid: config.connectorUid,
      channelId: config.channelId,
      webhookUrl: config.webhookUrl,
      markdown: `**[${alertEvent.severity.toUpperCase()}] ${alertEvent.title}**\n${alertEvent.summary}\nOpen ledger: ${siteUrl}/alerts`,
    });
    ok = res.ok;
    httpStatus = res.status;
    messageId = res.messageId ?? null;
    errorMsg = res.error ?? null;
  }

  const finalStatus: "sent" | "retrying" | "failed" = ok
    ? "sent"
    : attempt < maxAttempts
      ? "retrying"
      : "failed";

  const backoffMinutes = 2 ** attempt; // 2m, 4m
  const nextRetryAt =
    finalStatus === "retrying"
      ? new Date(Date.now() + backoffMinutes * 60 * 1000).toISOString()
      : null;

  if (deliveryId) {
    await params.admin
      .from("deliveries")
      .update({
        status: finalStatus,
        attempt_count: attempt,
        next_retry_at: nextRetryAt,
        provider_message_id: messageId,
        signature_header: signatureHeader,
        http_status: httpStatus,
        error_message: errorMsg,
        ...(ok ? { delivered_at: new Date().toISOString() } : {}),
      })
      .eq("id", deliveryId);

    if (finalStatus === "retrying") {
      try {
        await send(
          "alert-deliveries",
          { deliveryId },
          { delaySeconds: backoffMinutes * 60 }
        );
      } catch {
        // Handled cleanly by retry sweep locally/in tests
      }
    }
  }

  emitProductionMetric("deliveries.outcome", 1, {
    channelType: channel.channel_type,
    status: finalStatus,
  });
  logOperationalEvent(ok ? "info" : "warn", "delivery.processed", {
    deliveryId,
    channelType: channel.channel_type,
    status: finalStatus,
    attempt,
    httpStatus,
  });

  return { deliveryId, status: finalStatus, ...(errorMsg ? { error: errorMsg } : {}) };
}

/**
 * Fans out newly persisted alert_events across all enabled channels for their owner.
 */
export async function dispatchAlertEventNotifications(params: {
  admin: SupabaseClient;
  alertEventIds: string[];
  hooks?: ChannelTransportHooks;
}): Promise<{ dispatchedCount: number }> {
  const enabled = await isScheduledAuditsEnabled();
  if (!enabled || params.alertEventIds.length === 0) {
    return { dispatchedCount: 0 };
  }

  const { data: events } = await params.admin
    .from("alert_events")
    .select("*")
    .in("id", params.alertEventIds);

  if (!events || events.length === 0) {
    return { dispatchedCount: 0 };
  }

  let dispatchedCount = 0;
  for (const ev of events as AlertEventRow[]) {
    const { data: channels } = await params.admin
      .from("notification_channels")
      .select("*")
      .eq("user_id", ev.user_id)
      .eq("is_enabled", true);

    for (const ch of (channels ?? []) as NotificationChannelRow[]) {
      await deliverSingleChannel({
        admin: params.admin,
        channel: ch,
        alertEvent: ev,
        hooks: params.hooks,
      });
      dispatchedCount += 1;
    }
  }

  return { dispatchedCount };
}

/**
 * Unsubscribes a channel via verified signed token or authenticated user disconnect.
 */
export async function unsubscribeNotificationChannel(params: {
  admin: SupabaseClient;
  channelId: string;
  userId: string;
  scope: "all" | "digest";
}): Promise<boolean> {
  const updateFields =
    params.scope === "digest"
      ? { digest_subscribed: false }
      : { is_enabled: false, unsubscribed_at: new Date().toISOString() };

  const { error } = await params.admin
    .from("notification_channels")
    .update(updateFields)
    .eq("id", params.channelId)
    .eq("user_id", params.userId);

  return !error;
}
