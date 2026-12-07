import { z } from "zod";
import type { ServiceReadinessItem, SystemHealthSnapshot } from "@/types/inspection";

const PublicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(10),
  NEXT_PUBLIC_SITE_URL: z.string().url().optional(),
});

const ServerEnvSchema = PublicEnvSchema.partial().extend({
  SUPABASE_SECRET_KEY: z.string().min(10).optional(),
  GUEST_TOKEN_SECRET: z.string().min(16).optional(),
  AI_GATEWAY_API_KEY: z.string().min(1).optional(),
  VERCEL_OIDC_TOKEN: z.string().min(1).optional(),
  PAGESPEED_API_KEY: z.string().min(1).optional(),
  VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),
  VERCEL_URL: z.string().min(1).optional(),
});

export interface SupabasePublicEnv {
  url: string;
  publishableKey: string;
}

export type RuntimeEnvironment = "local" | "development" | "preview" | "production";

export function getRuntimeEnvironment(): RuntimeEnvironment {
  if (process.env.VERCEL_ENV === "production") return "production";
  if (process.env.VERCEL_ENV === "preview") return "preview";
  if (process.env.VERCEL_ENV === "development") return "development";
  return "local";
}

export function validateEnvSchema(raw: Record<string, string | undefined>) {
  return ServerEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: raw.NEXT_PUBLIC_SUPABASE_URL?.trim() || undefined,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      raw.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || undefined,
    NEXT_PUBLIC_SITE_URL: raw.NEXT_PUBLIC_SITE_URL?.trim() || undefined,
    SUPABASE_SECRET_KEY: raw.SUPABASE_SECRET_KEY?.trim() || undefined,
    GUEST_TOKEN_SECRET: raw.GUEST_TOKEN_SECRET?.trim() || undefined,
    AI_GATEWAY_API_KEY: raw.AI_GATEWAY_API_KEY?.trim() || undefined,
    VERCEL_OIDC_TOKEN: raw.VERCEL_OIDC_TOKEN?.trim() || undefined,
    PAGESPEED_API_KEY: raw.PAGESPEED_API_KEY?.trim() || undefined,
    VERCEL_ENV: raw.VERCEL_ENV?.trim() || undefined,
    VERCEL_URL: raw.VERCEL_URL?.trim() || undefined,
  });
}

export function getSupabasePublicEnv(): SupabasePublicEnv | null {
  const parsed = PublicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL?.trim(),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim(),
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL?.trim() || undefined,
  });

  if (!parsed.success) {
    return null;
  }

  return {
    url: parsed.data.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: parsed.data.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
}

export function getSupabaseSecretKey(): string | null {
  const val = process.env.SUPABASE_SECRET_KEY?.trim();
  return val && val.length >= 10 ? val : null;
}

export function getGuestTokenSecret(): string | null {
  const explicit = process.env.GUEST_TOKEN_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return explicit;
  }
  const secretKey = getSupabaseSecretKey();
  if (secretKey) {
    return secretKey;
  }
  return null;
}

export function getCanonicalSiteUrl(requestOrigin?: string): string {
  if (requestOrigin) {
    return requestOrigin.replace(/\/+$/, "");
  }
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    return `https://${vercelUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  }
  return "http://localhost:3000";
}

export function getSystemHealthSnapshot(): SystemHealthSnapshot {
  const supabasePublic = getSupabasePublicEnv();
  const hasSupabaseSecret = Boolean(getSupabaseSecretKey());
  const hasGuestSecret = Boolean(getGuestTokenSecret());
  const hasAiGateway = Boolean(
    process.env.VERCEL_OIDC_TOKEN?.trim() || process.env.AI_GATEWAY_API_KEY?.trim()
  );
  const hasPageSpeedKey = Boolean(getPageSpeedApiKey());
  const envName = getRuntimeEnvironment();

  const readiness: ServiceReadinessItem[] = [
    {
      id: "supabase-public",
      label: "Supabase Postgres & Auth",
      state: supabasePublic ? "configured" : "not_measured",
      detail: supabasePublic
        ? `Public URL and publishable key validated (${envName}).`
        : "Not measured — NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY not yet set.",
    },
    {
      id: "supabase-server",
      label: "Supabase Server Secret",
      state: hasSupabaseSecret ? "configured" : "not_measured",
      detail: hasSupabaseSecret
        ? "Server-side SUPABASE_SECRET_KEY configured for account deletion & guest claim."
        : "Not measured — SUPABASE_SECRET_KEY not yet set.",
    },
    {
      id: "guest-cookie-hmac",
      label: "Guest Quota Cookie Signing",
      state: hasGuestSecret ? "configured" : "not_measured",
      detail: hasGuestSecret
        ? "Server HMAC secret present for signed HttpOnly guest audit tokens."
        : "Not measured — set GUEST_TOKEN_SECRET or SUPABASE_SECRET_KEY to enable persistent guest audits.",
    },
    {
      id: "ai-gateway",
      label: "Vercel AI Gateway",
      state: hasAiGateway ? "configured" : "not_measured",
      detail: hasAiGateway
        ? "AI Gateway OIDC or API key credential detected."
        : `Not measured — AI Gateway credential not configured (${envName}).`,
    },
    {
      id: "pagespeed-api",
      label: "PageSpeed Insights API",
      state: hasPageSpeedKey ? "configured" : "not_measured",
      detail: hasPageSpeedKey
        ? "PAGESPEED_API_KEY present for server-side PageSpeed Insights telemetry."
        : "Optional key not set — PageSpeed Insights runs without API key quota expansion.",
    },
  ];

  return {
    service: "webinspect-ai",
    version: "v3.0.0",
    phase: "phase-2-foundation-data",
    runtime: "nodejs",
    checkedAt: new Date().toISOString(),
    readiness,
  };
}

export function getPageSpeedApiKey(): string | null {
  const raw = process.env.PAGESPEED_API_KEY?.trim();
  return raw && raw.length > 0 ? raw : null;
}
