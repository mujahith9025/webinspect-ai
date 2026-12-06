import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { exportOrganizationArchive } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ orgId: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }
  if (!(await isTeamsPortfoliosEnabled({ userId: user.id, email: user.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const { orgId } = await context.params;
  if (!z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_ORG_ID" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    const bundle = await exportOrganizationArchive(admin, {
      orgId,
      actorUserId: user.id,
    });
    return new NextResponse(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="webinspect-org-${orgId.slice(0, 8)}.json"`,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Export failed.";
    return NextResponse.json(
      { error: "EXPORT_FAILED", happened: msg },
      { status: msg.startsWith("FORBIDDEN") ? 403 : 400 }
    );
  }
}
