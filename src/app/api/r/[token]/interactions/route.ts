import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { findVerifiedBrandingByDomain } from "@/features/reports/branding";
import {
  addReportAcknowledgement,
  addReportComment,
  listReportInteractions,
  resolveActiveShareByToken,
} from "@/features/reports/shares";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  Vary: "Cookie, Authorization, Host",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
} as const;

const InteractionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("comment"),
    authorName: z.string().trim().min(1).max(80),
    body: z.string().trim().min(2).max(1500),
  }),
  z.object({
    kind: z.literal("acknowledge"),
    authorName: z.string().trim().min(1).max(80),
    findingId: z.string().uuid().optional().nullable(),
    ruleId: z.string().trim().max(80).optional().nullable(),
    statusNote: z.string().trim().min(2).max(400),
  }),
]);

async function assertCustomDomainTenantMatch(
  request: NextRequest,
  admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>,
  shareOrgId: string | null
): Promise<boolean> {
  const customDomainHost = request.headers.get("x-webinspect-custom-domain");
  if (!customDomainHost) return true;
  const domainBrand = await findVerifiedBrandingByDomain(admin, customDomainHost);
  if (!domainBrand || !shareOrgId) return false;
  return domainBrand.orgId === shareOrgId;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SERVICE_UNAVAILABLE" },
      { status: 503, headers: PRIVATE_NO_STORE }
    );
  }

  const resolved = await resolveActiveShareByToken({
    admin,
    rawToken: token,
    skipAccessBump: true,
  });
  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.reason.toUpperCase() },
      { status: 404, headers: PRIVATE_NO_STORE }
    );
  }

  const hostMatch = await assertCustomDomainTenantMatch(
    request,
    admin,
    resolved.share.orgId
  );
  if (!hostMatch) {
    return NextResponse.json(
      { error: "NOT_FOUND" },
      { status: 404, headers: PRIVATE_NO_STORE }
    );
  }

  const interactions = await listReportInteractions(admin, resolved.share.id);
  return NextResponse.json(
    { ok: true, ...interactions },
    { status: 200, headers: PRIVATE_NO_STORE }
  );
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = InteractionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_INTERACTION",
        happened: parsed.error.issues[0]?.message ?? "Invalid portal input.",
      },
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

  const resolved = await resolveActiveShareByToken({
    admin,
    rawToken: token,
    skipAccessBump: true,
  });
  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.reason.toUpperCase() },
      { status: 404, headers: PRIVATE_NO_STORE }
    );
  }

  const hostMatch = await assertCustomDomainTenantMatch(
    request,
    admin,
    resolved.share.orgId
  );
  if (!hostMatch) {
    return NextResponse.json(
      { error: "NOT_FOUND" },
      { status: 404, headers: PRIVATE_NO_STORE }
    );
  }

  if (parsed.data.kind === "comment") {
    const comment = await addReportComment(admin, {
      shareId: resolved.share.id,
      auditId: resolved.share.auditId,
      orgId: resolved.share.orgId,
      authorName: parsed.data.authorName,
      authorRole: "client_reviewer",
      body: parsed.data.body,
    });
    return NextResponse.json(
      { ok: true, comment },
      { status: 201, headers: PRIVATE_NO_STORE }
    );
  }

  const acknowledgement = await addReportAcknowledgement(admin, {
    shareId: resolved.share.id,
    auditId: resolved.share.auditId,
    orgId: resolved.share.orgId,
    findingId: parsed.data.findingId ?? null,
    ruleId: parsed.data.ruleId ?? null,
    acknowledgedByName: parsed.data.authorName,
    statusNote: parsed.data.statusNote,
  });

  return NextResponse.json(
    { ok: true, acknowledgement },
    { status: 201, headers: PRIVATE_NO_STORE }
  );
}
