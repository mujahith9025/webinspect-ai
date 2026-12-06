import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authorizeFindingAccess } from "@/features/workspace/finding-auth";

const CreateCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export async function POST(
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

  const json = await request.json().catch(() => null);
  const parsed = CreateCommentSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_COMMENT",
        happened: "Comment text must be between 1 and 2000 characters.",
        nextAction: "Enter a note and submit again.",
      },
      { status: 400 }
    );
  }

  const authorLabel = auth.userEmail ? auth.userEmail.split("@")[0] : "Guest Reviewer";

  const { data: inserted, error: insertErr } = await auth.admin
    .from("finding_comments")
    .insert({
      finding_id: auth.finding.id,
      audit_id: auth.finding.audit_id,
      org_id: auth.orgId,
      user_id: auth.userId,
      guest_token_hash: auth.userId ? null : auth.guestTokenHash,
      author_label: authorLabel,
      body: parsed.data.body,
    })
    .select("*")
    .single();

  if (insertErr || !inserted) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: insertErr?.message ?? "Could not store comment.",
        nextAction: "Retry saving your review note.",
      },
      { status: 500 }
    );
  }

  const nextCount = (auth.finding.comment_count ?? 0) + 1;
  await auth.admin
    .from("findings")
    .update({ comment_count: nextCount })
    .eq("id", auth.finding.id);

  return NextResponse.json({
    comment: {
      id: inserted.id,
      findingId: inserted.finding_id,
      auditId: inserted.audit_id,
      authorLabel: inserted.author_label,
      body: inserted.body,
      createdAt: inserted.created_at,
    },
    commentCount: nextCount,
  });
}
