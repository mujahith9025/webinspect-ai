import { NextResponse, type NextRequest } from "next/server";
import { authorizeFindingAccess } from "@/features/workspace/finding-auth";
import { verifySingleFindingOnLiveUrl } from "@/features/workspace/verify";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ findingId: string }> }
) {
  const { findingId } = await context.params;
  const auth = await authorizeFindingAccess(findingId);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error, happened: auth.happened, nextAction: auth.nextAction },
      { status: auth.status }
    );
  }

  let guardOptions;
  if (process.env.NODE_ENV !== "production") {
    try {
      const targetUrl = new URL(auth.finding.page_url);
      if (targetUrl.hostname === "127.0.0.1" || targetUrl.hostname === "localhost") {
        const port = Number(
          targetUrl.port || (targetUrl.protocol === "https:" ? 443 : 80)
        );
        guardOptions = {
          allowLoopbackForTestOnly: true,
          allowedTestPorts: [port],
        };
      }
    } catch {
      // Malformed URL falls through to standard SSRF guard rejection.
    }
  }

  // Optional body flag to force SSRF guard test cleanly in production
  const reqBody = await request.json().catch(() => ({}));
  if (reqBody && reqBody.enforceStrictGuard === true) {
    guardOptions = undefined;
  }

  const verification = await verifySingleFindingOnLiveUrl({
    finding: auth.finding,
    guardOptions,
  });

  const patch: Record<string, unknown> = {
    verified_at: verification.checkedAt,
    verify_outcome: verification.outcome,
    verify_detail: verification.detail,
  };

  if (verification.outcome === "passed" && auth.finding.status !== "ignored") {
    patch.status = "fixed";
    patch.status_reason =
      auth.finding.status_reason ??
      "Verified clear during live single-finding recheck.";
    patch.status_updated_at = verification.checkedAt;
  }

  const { data: updated, error } = await auth.admin
    .from("findings")
    .update(patch)
    .eq("id", auth.finding.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: error?.message ?? "Failed to record verification result.",
        nextAction: "Retry verifying this finding.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    verification,
    finding: updated,
  });
}
