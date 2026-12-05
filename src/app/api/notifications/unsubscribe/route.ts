import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { verifyUnsubscribeToken } from "@/features/notifications/crypto";
import { unsubscribeNotificationChannel } from "@/features/notifications/deliver";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const AuthUnsubscribeSchema = z.object({
  channelId: z.string().uuid(),
  scope: z.enum(["all", "digest"]).default("all"),
});

export async function POST(request: NextRequest) {
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVER_SECRET_REQUIRED" }, { status: 503 });
  }

  const body = await request.json().catch(() => null);

  // Path A: Signed one-click unsubscribe token from email or webhook payload
  if (typeof body?.token === "string") {
    const verified = verifyUnsubscribeToken(body.token);
    if (!verified) {
      return NextResponse.json(
        {
          error: "INVALID_UNSUBSCRIBE_TOKEN",
          happened: "This unsubscribe link has expired or is invalid.",
          nextAction: "Sign in to /alerts to manage notification channels directly.",
        },
        { status: 400 }
      );
    }

    const ok = await unsubscribeNotificationChannel({
      admin,
      channelId: verified.channelId,
      userId: verified.userId,
      scope: verified.scope,
    });

    return NextResponse.json({
      ok,
      scope: verified.scope,
      channelId: verified.channelId,
    });
  }

  // Path B: Authenticated direct channel unsubscribe
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  }

  const parsed = AuthUnsubscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const ok = await unsubscribeNotificationChannel({
    admin,
    channelId: parsed.data.channelId,
    userId: user.id,
    scope: parsed.data.scope,
  });

  return NextResponse.json({
    ok,
    scope: parsed.data.scope,
    channelId: parsed.data.channelId,
  });
}
