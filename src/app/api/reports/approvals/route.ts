import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { getUserOrgRole } from "@/features/orgs/store";
import {
  createPendingReportApproval,
  decideReportApproval,
  listOrgReportApprovals,
} from "@/features/reports/approvals";
import { isBrandedReportingEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  Vary: "Cookie, Authorization, Host",
} as const;

const QueueApprovalSchema = z.object({
  action: z.literal("queue"),
  orgId: z.string().uuid(),
  auditId: z.string().uuid(),
  template: z.enum(["executive", "developer", "progress"]).optional(),
  sections: z.array(z.string()).optional(),
  recipientEmail: z.string().trim().email().max(254).optional().nullable(),
});

const DecideApprovalSchema = z.object({
  action: z.literal("decide"),
  approvalId: z.string().uuid(),
  decision: z.enum(["approve", "reject"]),
  rejectedReason: z.string().trim().max(400).optional().nullable(),
});

export async function GET(request: NextRequest) {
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

  const orgId = request.nextUrl.searchParams.get("orgId") ?? "";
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

  const approvals = await listOrgReportApprovals(supabase, orgId);
  return NextResponse.json(
    { ok: true, approvals },
    { status: 200, headers: PRIVATE_NO_STORE }
  );
}

export async function POST(request: NextRequest) {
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

  const body = await request.json().catch(() => null);
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SERVICE_UNAVAILABLE" },
      { status: 503, headers: PRIVATE_NO_STORE }
    );
  }

  const queueParsed = QueueApprovalSchema.safeParse(body);
  if (queueParsed.success) {
    const auth = await authorizeAuditAccess(
      createSupabaseAuditStore(admin),
      queueParsed.data.auditId,
      { userId: user.id, guestTokenHash: null },
      { requireWrite: true }
    );
    if (!auth.ok || auth.audit.org_id !== queueParsed.data.orgId) {
      return NextResponse.json(
        { error: auth.ok ? "FORBIDDEN" : auth.code },
        { status: auth.ok ? 403 : auth.status, headers: PRIVATE_NO_STORE }
      );
    }

    const role = await getUserOrgRole(admin, queueParsed.data.orgId, user.id);
    if (!hasOrgPermission(role, "editFindings")) {
      return NextResponse.json(
        { error: "FORBIDDEN" },
        { status: 403, headers: PRIVATE_NO_STORE }
      );
    }

    try {
      const approval = await createPendingReportApproval(admin, {
        orgId: queueParsed.data.orgId,
        auditId: queueParsed.data.auditId,
        createdBy: user.id,
        template: queueParsed.data.template,
        sections: queueParsed.data.sections as never,
        recipientEmail: queueParsed.data.recipientEmail ?? null,
      });
      return NextResponse.json(
        { ok: true, approval },
        { status: 201, headers: PRIVATE_NO_STORE }
      );
    } catch (err) {
      return NextResponse.json(
        {
          error: "APPROVAL_QUEUE_FAILED",
          happened:
            err instanceof Error ? err.message : "Unable to queue report approval.",
        },
        { status: 500, headers: PRIVATE_NO_STORE }
      );
    }
  }

  const decideParsed = DecideApprovalSchema.safeParse(body);
  if (!decideParsed.success) {
    return NextResponse.json(
      { error: "INVALID_APPROVAL_REQUEST" },
      { status: 400, headers: PRIVATE_NO_STORE }
    );
  }

  try {
    const res = await decideReportApproval(admin, {
      approvalId: decideParsed.data.approvalId,
      actorUserId: user.id,
      decision: decideParsed.data.decision,
      rejectedReason: decideParsed.data.rejectedReason,
      siteOrigin: request.nextUrl.origin,
    });
    return NextResponse.json(
      { ok: true, ...res },
      { status: 200, headers: PRIVATE_NO_STORE }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update approval.";
    const status = msg.startsWith("FORBIDDEN")
      ? 403
      : msg.startsWith("NOT_FOUND")
        ? 404
        : 500;
    return NextResponse.json(
      { error: "APPROVAL_DECISION_FAILED", happened: msg },
      { status, headers: PRIVATE_NO_STORE }
    );
  }
}
