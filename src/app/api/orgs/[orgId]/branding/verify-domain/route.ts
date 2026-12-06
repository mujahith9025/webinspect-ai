import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { getUserOrgRole, recordOrgActivity } from "@/features/orgs/store";
import { getOrgBranding, verifyCustomDomainTxt } from "@/features/reports/branding";
import { isBrandedReportingEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  Vary: "Cookie, Authorization, Host",
} as const;

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ orgId: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401, headers: PRIVATE_NO_STORE }
    );
  }
  if (!(await isBrandedReportingEnabled({ userId: user.id, email: user.email }))) {
    return NextResponse.json(
      { error: "FEATURE_DISABLED" },
      { status: 503, headers: PRIVATE_NO_STORE }
    );
  }

  const { orgId } = await context.params;
  if (!z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json(
      { error: "INVALID_ORG_ID" },
      { status: 400, headers: PRIVATE_NO_STORE }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SERVICE_UNAVAILABLE" },
      { status: 503, headers: PRIVATE_NO_STORE }
    );
  }

  const role = await getUserOrgRole(admin, orgId, user.id);
  if (!hasOrgPermission(role, "manageQuotas")) {
    return NextResponse.json(
      { error: "FORBIDDEN" },
      { status: 403, headers: PRIVATE_NO_STORE }
    );
  }

  const branding = await getOrgBranding(admin, orgId);
  if (!branding.customDomain || !branding.domainVerificationToken) {
    return NextResponse.json(
      {
        error: "DOMAIN_NOT_CONFIGURED",
        happened: "Save a custom domain hostname before running TXT verification.",
      },
      { status: 400, headers: PRIVATE_NO_STORE }
    );
  }

  const check = await verifyCustomDomainTxt(
    branding.customDomain,
    branding.domainVerificationToken
  );

  if (!check.verified) {
    return NextResponse.json(
      {
        ok: false,
        verified: false,
        domain: branding.customDomain,
        expectedRecord: `_webinspect-verify.${branding.customDomain}`,
        expectedValue: branding.domainVerificationToken,
        observedRecords: check.observedRecords,
        happened: check.error ?? "Verification TXT record not found yet.",
      },
      { status: 200, headers: PRIVATE_NO_STORE }
    );
  }

  const verifiedAt = new Date().toISOString();
  await admin
    .from("organization_brandings")
    .update({ domain_verified_at: verifiedAt })
    .eq("org_id", orgId);

  await recordOrgActivity(admin, {
    orgId,
    actorUserId: user.id,
    action: "branding.domain_verified",
    targetLabel: branding.customDomain,
  });

  return NextResponse.json(
    {
      ok: true,
      verified: true,
      domain: branding.customDomain,
      verifiedAt,
    },
    { status: 200, headers: PRIVATE_NO_STORE }
  );
}
