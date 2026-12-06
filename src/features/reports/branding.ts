import crypto from "node:crypto";
import dns from "node:dns/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildDefaultBrandProfile,
  mapBrandingRow,
  normalizeCustomDomainHost,
  type AgencyBrandProfile,
} from "./branding-shared";

export * from "./branding-shared";

export function generateDomainVerificationToken(): string {
  return `wi-verify=${crypto.randomBytes(16).toString("hex")}`;
}

export async function verifyCustomDomainTxt(
  domain: string,
  expectedToken: string,
  resolveTxtFn: (host: string) => Promise<string[][]> = dns.resolveTxt
): Promise<{ verified: boolean; observedRecords: string[]; error?: string }> {
  const cleanHost = normalizeCustomDomainHost(domain);
  if (!cleanHost) {
    return {
      verified: false,
      observedRecords: [],
      error: "Invalid custom domain hostname.",
    };
  }
  const recordName = `_webinspect-verify.${cleanHost}`;
  try {
    const groups = await resolveTxtFn(recordName);
    const flattened = groups.map((parts) => parts.join("").trim());
    const matched = flattened.some(
      (entry) => entry === expectedToken || entry.includes(expectedToken)
    );
    return {
      verified: matched,
      observedRecords: flattened,
      error: matched
        ? undefined
        : `TXT record ${expectedToken} not yet present on ${recordName}.`,
    };
  } catch (err) {
    return {
      verified: false,
      observedRecords: [],
      error:
        err instanceof Error
          ? `DNS lookup for ${recordName} failed: ${err.message}`
          : `DNS lookup for ${recordName} failed.`,
    };
  }
}

export async function getOrgBranding(
  client: SupabaseClient,
  orgId: string
): Promise<AgencyBrandProfile> {
  const [{ data: row }, { data: org }] = await Promise.all([
    client.from("organization_brandings").select("*").eq("org_id", orgId).maybeSingle(),
    client.from("organizations").select("name").eq("id", orgId).maybeSingle(),
  ]);

  const orgName = (org?.name as string | null) ?? null;
  if (!row) {
    return buildDefaultBrandProfile(orgId, orgName);
  }
  return mapBrandingRow(row as Record<string, unknown>, orgName);
}

export async function findVerifiedBrandingByDomain(
  admin: SupabaseClient,
  hostHeader: string | null | undefined
): Promise<AgencyBrandProfile | null> {
  const cleanHost = normalizeCustomDomainHost(hostHeader);
  if (!cleanHost) return null;

  const { data: row } = await admin
    .from("organization_brandings")
    .select("*")
    .ilike("custom_domain", cleanHost)
    .not("domain_verified_at", "is", null)
    .maybeSingle();

  if (!row) return null;
  return mapBrandingRow(row as Record<string, unknown>);
}
