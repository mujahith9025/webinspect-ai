import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { MigrateProjectSchema } from "@/features/orgs/schemas";
import { migratePersonalProjectToOrg } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(
  request: NextRequest,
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
  const body = await request.json().catch(() => null);
  const parsed = MigrateProjectSchema.safeParse(body);
  if (!parsed.success || !z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_MIGRATION_INPUT" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    const out = await migratePersonalProjectToOrg(admin, {
      orgId,
      actorUserId: user.id,
      projectId: parsed.data.projectId,
      folderId: parsed.data.folderId ?? null,
      tags: parsed.data.tags,
    });
    return NextResponse.json({ ok: true, ...out }, { status: 200 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Migration failed.";
    const status = msg.startsWith("FORBIDDEN")
      ? 403
      : msg.startsWith("NOT_FOUND")
        ? 404
        : msg.startsWith("QUOTA_EXCEEDED")
          ? 429
          : 400;
    return NextResponse.json({ error: "MIGRATION_FAILED", happened: msg }, { status });
  }
}
