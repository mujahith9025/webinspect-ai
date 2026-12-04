import type { ServiceReadinessItem, SystemHealthSnapshot } from "@/types/inspection";

export interface SupabasePublicEnv {
  url: string;
  publishableKey: string;
}

export function getSupabasePublicEnv(): SupabasePublicEnv | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!url || !publishableKey) {
    return null;
  }

  return { url, publishableKey };
}

export function getSystemHealthSnapshot(): SystemHealthSnapshot {
  const supabasePublic = getSupabasePublicEnv();
  const hasSupabaseSecret = Boolean(process.env.SUPABASE_SECRET_KEY?.trim());
  const hasAiGateway = Boolean(
    process.env.VERCEL_OIDC_TOKEN?.trim() || process.env.AI_GATEWAY_API_KEY?.trim()
  );
  const hasPageSpeedKey = Boolean(process.env.PAGESPEED_API_KEY?.trim());

  const readiness: ServiceReadinessItem[] = [
    {
      id: "supabase-public",
      label: "Supabase Postgres & Auth",
      state: supabasePublic ? "configured" : "not_measured",
      detail: supabasePublic
        ? "Public project URL and publishable key present in runtime environment."
        : "Not measured — NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY not yet set.",
    },
    {
      id: "supabase-server",
      label: "Supabase Server Secret",
      state: hasSupabaseSecret ? "configured" : "not_measured",
      detail: hasSupabaseSecret
        ? "Server-side SUPABASE_SECRET_KEY present."
        : "Not measured — SUPABASE_SECRET_KEY not yet set.",
    },
    {
      id: "ai-gateway",
      label: "Vercel AI Gateway",
      state: hasAiGateway ? "configured" : "not_measured",
      detail: hasAiGateway
        ? "AI Gateway OIDC or API key credential detected."
        : "Not measured — AI Gateway credential not present in local environment.",
    },
    {
      id: "pagespeed-api",
      label: "PageSpeed Insights API",
      state: hasPageSpeedKey ? "configured" : "not_measured",
      detail: hasPageSpeedKey
        ? "PAGESPEED_API_KEY present for server telemetry calls."
        : "Not measured — PAGESPEED_API_KEY not yet set (scheduled for Phase 2).",
    },
  ];

  return {
    service: "webinspect-ai",
    phase: "phase-1-design-system",
    runtime: "nodejs",
    checkedAt: new Date().toISOString(),
    readiness,
  };
}
