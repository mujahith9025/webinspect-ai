import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { transferOrgOwnership } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const TransferSchema = z.object({
  newOwnerUserId: z.string().uuid(),
});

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
  const parsed = TransferSchema.safeParse(body);
  if (!parsed.success || !z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_TRANSFER" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    await transferOrgOwnership(admin, {
      orgId,
      actorUserId: user.id,
      newOwnerUserId: parsed.data.newOwnerUserId,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Transfer failed.";
    const status = msg.startsWith("FORBIDDEN")
      ? 403
      : msg.startsWith("NOT_FOUND")
        ? 404
        : 400;
    return NextResponse.json({ error: "TRANSFER_FAILED", happened: msg }, { status });
  }
}
