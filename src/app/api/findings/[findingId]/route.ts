import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { dispatchMlCollectionJob } from "@/features/ml/collection";
import { authorizeFindingAccess } from "@/features/workspace/finding-auth";

const UpdateStatusSchema = z.object({
  status: z.enum(["open", "fixed", "ignored", "awaiting_verification"]),
  statusReason: z.string().trim().max(500).optional().nullable(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ findingId: string }> }
) {
  const { findingId } = await context.params;
  const auth = await authorizeFindingAccess(findingId, { requireWrite: true });
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error, happened: auth.happened, nextAction: auth.nextAction },
      { status: auth.status }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = UpdateStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_STATUS_INPUT",
        happened: "Provide status as open, fixed, or ignored.",
        nextAction: "Select a valid resolution state and optional reason.",
      },
      { status: 400 }
    );
  }

  const reason = parsed.data.statusReason?.trim() || null;
  if (parsed.data.status === "ignored" && !reason) {
    return NextResponse.json(
      {
        error: "REASON_REQUIRED",
        happened: "Ignoring a finding requires a short audit trail reason.",
        nextAction: "Enter why this rule does not apply before marking ignored.",
      },
      { status: 400 }
    );
  }

  const { data: updated, error } = await auth.admin
    .from("findings")
    .update({
      status: parsed.data.status,
      status_reason: reason,
      status_updated_at: new Date().toISOString(),
    })
    .eq("id", auth.finding.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: error?.message ?? "Failed to update finding resolution status.",
        nextAction: "Retry saving the status update.",
      },
      { status: 500 }
    );
  }

  try {
    await dispatchMlCollectionJob(auth.admin, {
      kind: "finding_feedback",
      findingId: auth.finding.id,
    });
  } catch {
    // Non-fatal ML collection hook
  }

  return NextResponse.json({ finding: updated });
}
