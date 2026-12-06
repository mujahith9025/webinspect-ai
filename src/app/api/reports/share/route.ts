import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { getOrgBranding } from "@/features/reports/branding";
import {
  createReportShareLink,
  listReportSharesForAudit,
} from "@/features/reports/shares";
import {
  normalizeReportSections,
  normalizeReportTemplate,
} from "@/features/reports/templates";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const CreateShareSchema = z.object({
  auditId: z.string().uuid(),
  label: z.string().trim().min(1).max(110).optional(),
  expiresInHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .optional(),
  includeAi: z.boolean().optional(),
  template: z.enum(["executive", "developer", "progress"]).optional(),
  sections: z.array(z.string()).max(12).optional(),
});

async function resolveCallerIdentity() {
  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );
  return {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };
}

export async function GET(request: NextRequest) {
  const auditId = request.nextUrl.searchParams.get("auditId");
  if (!auditId || !z.string().uuid().safeParse(auditId).success) {
    return NextResponse.json(
      {
        error: "INVALID_AUDIT_ID",
        happened: "A valid audit UUID is required to list report shares.",
        nextAction: "Select an inspection run first.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: "Database credentials unavailable.",
        nextAction: "Check server Supabase configuration.",
      },
      { status: 503 }
    );
  }

  const identity = await resolveCallerIdentity();
  const auth = await authorizeAuditAccess(
    createSupabaseAuditStore(admin),
    auditId,
    identity
  );
  if (!auth.ok) {
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return NextResponse.json(
      { error: notice.code, happened: notice.happened, nextAction: notice.nextAction },
      { status: auth.status }
    );
  }

  const shares = await listReportSharesForAudit({ admin, auditId });
  return NextResponse.json({ ok: true, shares }, { status: 200 });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = CreateShareSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_SHARE_REQUEST",
        happened:
          "Provide a valid auditId, expiration hours (1-2160), and optional label.",
        nextAction: "Review share link settings and retry.",
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: "Database credentials unavailable.",
        nextAction: "Check server Supabase configuration.",
      },
      { status: 503 }
    );
  }

  const identity = await resolveCallerIdentity();
  const auth = await authorizeAuditAccess(
    createSupabaseAuditStore(admin),
    parsed.data.auditId,
    identity,
    { requireWrite: true }
  );

  if (!auth.ok) {
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return NextResponse.json(
      { error: notice.code, happened: notice.happened, nextAction: notice.nextAction },
      { status: auth.status }
    );
  }

  const branding = auth.audit.org_id
    ? await getOrgBranding(admin, auth.audit.org_id)
    : null;
  const template = parsed.data.template
    ? normalizeReportTemplate(parsed.data.template)
    : (branding?.defaultTemplate ?? "executive");
  const sections = parsed.data.sections
    ? normalizeReportSections(parsed.data.sections, template)
    : branding?.sectionOrder;

  const created = await createReportShareLink({
    admin,
    auditId: parsed.data.auditId,
    userId: identity.userId,
    orgId: auth.audit.org_id ?? null,
    guestTokenHash: identity.guestTokenHash,
    label: parsed.data.label,
    expiresInHours: parsed.data.expiresInHours,
    includeAi: parsed.data.includeAi,
    template,
    sections,
    brandingSnapshot: branding,
  });

  return NextResponse.json(
    {
      ok: true,
      share: created.share,
      rawToken: created.rawToken,
      sharePath: created.sharePath,
    },
    {
      status: 201,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "CDN-Cache-Control": "no-store",
        Vary: "Cookie, Authorization, Host",
      },
    }
  );
}
