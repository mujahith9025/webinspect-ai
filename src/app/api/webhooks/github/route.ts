import { NextResponse, type NextRequest } from "next/server";
import { processGitHubWebhook } from "@/features/github/webhooks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: NextRequest) {
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database admin credentials unavailable for webhook processing.",
      },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  const result = await processGitHubWebhook(admin, {
    rawBody,
    eventType: request.headers.get("x-github-event"),
    deliveryId: request.headers.get("x-github-delivery"),
    signature256: request.headers.get("x-hub-signature-256"),
  });

  return NextResponse.json(
    {
      ok: result.ok,
      processingStatus: result.processingStatus,
      duplicate: Boolean(result.duplicate),
      updatedIssueLinkCount: result.updatedIssueLinkCount,
      updatedFindingCount: result.updatedFindingCount,
      message: result.message,
    },
    { status: result.statusCode }
  );
}
