import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkBotId } from "botid/server";
import type { NextRequest } from "next/server";

export const GUEST_IP_HOURLY_LIMIT = 12;

export function extractClientIp(request: Pick<NextRequest, "headers">): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || "unknown";
}

export function hashClientIp(rawIp: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret || "webinspect-ip-salt")
    .update(rawIp)
    .digest("hex");
}

export interface BotCheckOutcome {
  allowed: boolean;
  isBot: boolean;
  isVerifiedBot: boolean;
  reason?: string;
}

export async function verifyRouteBotProtection(options?: {
  developmentBypass?: "HUMAN" | "BAD-BOT" | "GOOD-BOT";
  checker?: typeof checkBotId;
}): Promise<BotCheckOutcome> {
  const runCheck = options?.checker ?? checkBotId;
  const inVercelRuntime = Boolean(process.env.VERCEL || process.env.VERCEL_OIDC_TOKEN);

  try {
    const verdict = await runCheck(
      inVercelRuntime && !options?.developmentBypass
        ? undefined
        : {
            developmentOptions: {
              isDevelopment: true,
              bypass: options?.developmentBypass,
            },
          }
    );

    if (verdict.isBot && !verdict.isVerifiedBot) {
      return {
        allowed: false,
        isBot: true,
        isVerifiedBot: false,
        reason: "Automated bot traffic blocked by BotID verification.",
      };
    }

    return {
      allowed: true,
      isBot: verdict.isBot,
      isVerifiedBot: verdict.isVerifiedBot,
    };
  } catch {
    // Fail-open outside Vercel runtime only when OIDC context is absent; inside Vercel fail closed.
    if (inVercelRuntime) {
      return {
        allowed: false,
        isBot: true,
        isVerifiedBot: false,
        reason: "BotID verification context failed.",
      };
    }
    return { allowed: true, isBot: false, isVerifiedBot: false };
  }
}

export async function checkAndRecordIpRateLimit(params: {
  admin: SupabaseClient;
  ipHash: string;
  eventType: string;
  maxPerWindow?: number;
  windowMinutes?: number;
}): Promise<{ allowed: boolean; count: number; limit: number }> {
  const limit = params.maxPerWindow ?? GUEST_IP_HOURLY_LIMIT;
  const windowMinutes = params.windowMinutes ?? 60;
  const sinceIso = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();

  const { count } = await params.admin
    .from("usage_events")
    .select("id", { count: "exact", head: true })
    .eq("event_type", params.eventType)
    .eq("ip_hash", params.ipHash)
    .gte("created_at", sinceIso);

  const currentCount = count ?? 0;
  if (currentCount >= limit) {
    return { allowed: false, count: currentCount, limit };
  }

  return { allowed: true, count: currentCount, limit };
}
