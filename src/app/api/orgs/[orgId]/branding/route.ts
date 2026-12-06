import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { getUserOrgRole, recordOrgActivity } from "@/features/orgs/store";
import {
  evaluateBrandAccentContrast,
  generateDomainVerificationToken,
  getOrgBranding,
  normalizeCustomDomainHost,
  sanitizeAgencySvg,
  UpsertBrandingSchema,
} from "@/features/reports/branding";
import {
  normalizeReportSections,
  normalizeReportTemplate,
} from "@/features/reports/templates";
import { isBrandedReportingEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  Vary: "Cookie, Authorization, Host",
} as const;

export async function GET(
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

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "SERVICE_UNAVAILABLE" },
      { status: 503, headers: PRIVATE_NO_STORE }
    );
  }

  const role = await getUserOrgRole(supabase, orgId, user.id);
  if (!role) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.NOT_FOUND.code },
      { status: 404, headers: PRIVATE_NO_STORE }
    );
  }

  const branding = await getOrgBranding(supabase, orgId);
  const contrast = evaluateBrandAccentContrast(branding.accentHex);

  return NextResponse.json(
    { ok: true, role, branding, contrast },
    { status: 200, headers: PRIVATE_NO_STORE }
  );
}

export async function PUT(
  request: NextRequest,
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
      {
        error: "FORBIDDEN",
        happened: "Only organization owners or admins can configure brand kits.",
      },
      { status: 403, headers: PRIVATE_NO_STORE }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = UpsertBrandingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_BRANDING",
        happened: parsed.error.issues[0]?.message ?? "Invalid brand configuration.",
      },
      { status: 400, headers: PRIVATE_NO_STORE }
    );
  }

  const contrast = evaluateBrandAccentContrast(parsed.data.accentHex);
  if (!contrast.aaTextOnPaper) {
    return NextResponse.json(
      {
        error: "CONTRAST_TOO_LOW",
        happened: `Accent ${contrast.accentHex} fails WCAG 2.2 AA contrast on archival paper (${contrast.contrastOnPaper}:1 < 4.5:1).`,
        contrast,
        suggestedHex: contrast.suggestedHex,
      },
      { status: 400, headers: PRIVATE_NO_STORE }
    );
  }

  const existing = await getOrgBranding(admin, orgId);
  let nextLogoPath = existing.logoStoragePath;

  const logoSvgRaw = typeof body?.logoSvg === "string" ? body.logoSvg.trim() : null;
  const logoPngBase64 =
    typeof body?.logoPngBase64 === "string" ? body.logoPngBase64.trim() : null;

  if (body?.removeLogo === true) {
    nextLogoPath = null;
  } else if (logoSvgRaw) {
    const svgCheck = sanitizeAgencySvg(logoSvgRaw);
    if (!svgCheck.ok) {
      return NextResponse.json(
        { error: "INVALID_SVG_LOGO", happened: svgCheck.reason },
        { status: 400, headers: PRIVATE_NO_STORE }
      );
    }
    const targetPath = `brand/${orgId}/agency-mark.svg`;
    const { error: uploadErr } = await admin.storage
      .from("audit-reports")
      .upload(targetPath, Buffer.from(svgCheck.cleanedSvg, "utf8"), {
        contentType: "image/svg+xml",
        upsert: true,
      });
    if (uploadErr) {
      return NextResponse.json(
        { error: "LOGO_UPLOAD_FAILED", happened: uploadErr.message },
        { status: 500, headers: PRIVATE_NO_STORE }
      );
    }
    nextLogoPath = targetPath;
  } else if (logoPngBase64) {
    const cleanB64 = logoPngBase64.replace(/^data:image\/png;base64,/i, "");
    const pngBuffer = Buffer.from(cleanB64, "base64");
    const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (
      pngBuffer.length < 16 ||
      pngBuffer.length > 500_000 ||
      !pngBuffer.subarray(0, 8).equals(PNG_MAGIC)
    ) {
      return NextResponse.json(
        {
          error: "INVALID_PNG_LOGO",
          happened: "Uploaded file must be a valid PNG image under 500 KB.",
        },
        { status: 400, headers: PRIVATE_NO_STORE }
      );
    }
    const targetPath = `brand/${orgId}/agency-mark.png`;
    const { error: uploadErr } = await admin.storage
      .from("audit-reports")
      .upload(targetPath, pngBuffer, {
        contentType: "image/png",
        upsert: true,
      });
    if (uploadErr) {
      return NextResponse.json(
        { error: "LOGO_UPLOAD_FAILED", happened: uploadErr.message },
        { status: 500, headers: PRIVATE_NO_STORE }
      );
    }
    nextLogoPath = targetPath;
  }

  let nextCustomDomain: string | null = null;
  let nextVerifyToken: string | null = existing.domainVerificationToken;
  let nextVerifiedAt: string | null = existing.domainVerifiedAt;

  if (parsed.data.customDomain && parsed.data.customDomain.trim().length > 0) {
    nextCustomDomain = normalizeCustomDomainHost(parsed.data.customDomain);
    if (!nextCustomDomain) {
      return NextResponse.json(
        {
          error: "INVALID_CUSTOM_DOMAIN",
          happened:
            "Enter a valid public domain such as reports.agency.com (localhost and raw IPs are rejected).",
        },
        { status: 400, headers: PRIVATE_NO_STORE }
      );
    }
    if (nextCustomDomain !== existing.customDomain) {
      nextVerifyToken = generateDomainVerificationToken();
      nextVerifiedAt = null;
    } else if (!nextVerifyToken) {
      nextVerifyToken = generateDomainVerificationToken();
    }
  } else {
    nextCustomDomain = null;
    nextVerifyToken = null;
    nextVerifiedAt = null;
  }

  const template = normalizeReportTemplate(parsed.data.defaultTemplate);
  const sectionOrder = normalizeReportSections(parsed.data.sectionOrder, template);

  const { error: upsertErr } = await admin.from("organization_brandings").upsert(
    {
      org_id: orgId,
      agency_name: parsed.data.agencyName,
      logo_storage_path: nextLogoPath,
      accent_hex: contrast.accentHex,
      contrast_on_paper: contrast.contrastOnPaper,
      contrast_on_ink: contrast.contrastOnInk,
      cover_headline: parsed.data.coverHeadline,
      footer_text: parsed.data.footerText,
      custom_method_note: parsed.data.customMethodNote?.trim() || null,
      default_template: template,
      section_order: sectionOrder,
      custom_domain: nextCustomDomain,
      domain_verification_token: nextVerifyToken,
      domain_verified_at: nextVerifiedAt,
      updated_by: user.id,
    },
    { onConflict: "org_id" }
  );

  if (upsertErr) {
    return NextResponse.json(
      {
        error: "BRANDING_SAVE_FAILED",
        happened:
          upsertErr.code === "23505"
            ? "Custom domain is already claimed by another organization."
            : upsertErr.message,
      },
      { status: upsertErr.code === "23505" ? 409 : 500, headers: PRIVATE_NO_STORE }
    );
  }

  await recordOrgActivity(admin, {
    orgId,
    actorUserId: user.id,
    action: "branding.updated",
    targetLabel: `${parsed.data.agencyName} (${contrast.accentHex})`,
  });

  const saved = await getOrgBranding(admin, orgId);
  return NextResponse.json(
    { ok: true, branding: saved, contrast },
    { status: 200, headers: PRIVATE_NO_STORE }
  );
}
