import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { guardTargetUrl } from "@/features/crawler/guard";
import {
  encryptChannelSecret,
  maskChannelTarget,
} from "@/features/notifications/crypto";
import { isScheduledAuditsEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const CreateChannelSchema = z.object({
  channelType: z.enum(["in_app", "email", "slack", "discord", "teams", "webhook"]),
  label: z.string().trim().min(1).max(80),
  email: z.string().trim().email().optional(),
  webhookUrl: z.string().trim().url().optional(),
  connectorUid: z.string().trim().min(1).max(120).optional(),
  channelId: z.string().trim().min(1).max(80).optional(),
  digestSubscribed: z.boolean().default(true),
});

export async function POST(request: NextRequest) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Notification channels disabled by feature flag.",
        nextAction: "Enable flag.",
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
  const parsed = CreateChannelSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_CHANNEL_INPUT",
        happened: parsed.error.issues[0]?.message ?? "Invalid channel.",
        nextAction: "Check destination.",
      },
      { status: 400 }
    );
  }

  const {
    channelType,
    label,
    email,
    webhookUrl,
    connectorUid,
    channelId,
    digestSubscribed,
  } = parsed.data;

  let targetDisplay = "";
  let secretPayload: Record<string, string> | null = null;
  let webhookSecretEncrypted: string | null = null;

  if (channelType === "in_app") {
    targetDisplay = "In-App Alert Logbook (/alerts)";
  } else if (channelType === "email") {
    const destEmail = email ?? user.email;
    if (!destEmail) {
      return NextResponse.json(
        {
          error: "EMAIL_REQUIRED",
          happened: "Email destination is required.",
          nextAction: "Enter an email address.",
        },
        { status: 400 }
      );
    }
    targetDisplay = maskChannelTarget(destEmail);
    secretPayload = { email: destEmail };
  } else if (webhookUrl) {
    const ssrf = await guardTargetUrl(webhookUrl, {
      allowLoopbackForTestOnly: process.env.NODE_ENV !== "production",
    });
    if (!ssrf.ok) {
      return NextResponse.json(
        {
          error: "UNSAFE_WEBHOOK_URL",
          happened: ssrf.reason,
          nextAction: "Provide a public HTTPS webhook endpoint.",
        },
        { status: 400 }
      );
    }
    targetDisplay = maskChannelTarget(webhookUrl);
    secretPayload = { webhookUrl };
    if (channelType === "webhook") {
      const signingSecret = crypto.randomBytes(24).toString("hex");
      webhookSecretEncrypted = encryptChannelSecret(signingSecret);
    }
  } else if (
    connectorUid &&
    channelId &&
    (channelType === "slack" || channelType === "discord")
  ) {
    targetDisplay = `${connectorUid} (${channelId})`;
    secretPayload = { connectorUid, channelId };
  } else {
    return NextResponse.json(
      {
        error: "CHANNEL_TARGET_REQUIRED",
        happened:
          "Provide an HTTPS webhook URL or Vercel Connect connector + channel ID.",
        nextAction: "Paste an incoming webhook URL or connector details.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin)
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });

  const encryptedConfig = secretPayload
    ? encryptChannelSecret(JSON.stringify(secretPayload))
    : null;

  const { data: created, error } = await admin
    .from("notification_channels")
    .insert({
      user_id: user.id,
      channel_type: channelType,
      label,
      target_display: targetDisplay,
      encrypted_config: encryptedConfig,
      webhook_secret_encrypted: webhookSecretEncrypted,
      is_enabled: true,
      is_verified: channelType === "in_app",
      digest_subscribed: digestSubscribed,
    })
    .select(
      "id, user_id, channel_type, label, target_display, is_enabled, is_verified, digest_subscribed, unsubscribed_at, last_tested_at, created_at"
    )
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: "SAVE_FAILED", happened: error?.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, channel: created }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  if (!(await isScheduledAuditsEnabled())) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "Notification channels disabled by flag.",
        nextAction: "Enable flag.",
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

  const channelId = request.nextUrl.searchParams.get("channelId");
  if (!channelId || !z.string().uuid().safeParse(channelId).success) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin)
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });

  // Wipe encrypted tokens & remove channel on Disconnect
  await admin
    .from("notification_channels")
    .update({
      encrypted_config: null,
      webhook_secret_encrypted: null,
      is_enabled: false,
    })
    .eq("id", channelId)
    .eq("user_id", user.id);

  await admin
    .from("notification_channels")
    .delete()
    .eq("id", channelId)
    .eq("user_id", user.id);

  return NextResponse.json({ ok: true, disconnected: true });
}
