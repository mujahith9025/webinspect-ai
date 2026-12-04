import { cookies } from "next/headers";
import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { LIGHTHOUSE_ENGINE_VERSION, SCORING_VERSION } from "@/analyzers/contracts";
import { getAuthenticatedUser } from "@/features/auth/session";
import { createInitialCheckpoint } from "@/features/crawler/discovery";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { runCrawlStep } from "@/features/crawler/runner";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ auditId: string }> }
) {
  const { auditId } = await context.params;
  if (!z.string().uuid().safeParse(auditId).success) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: LEDGER_ERRORS.NOT_FOUND.happened,
        nextAction: LEDGER_ERRORS.NOT_FOUND.nextAction,
      },
      { status: 404 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: "Database credentials unavailable to enqueue audit re-run.",
        nextAction: "Check server environment and retry.",
      },
      { status: 503 }
    );
  }

  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  const store = createSupabaseAuditStore(admin);
  const auth = await authorizeAuditAccess(store, auditId, {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  });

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

  const sourceAudit = auth.audit;
  let origin = sourceAudit.target_url;
  try {
    origin = new URL(sourceAudit.target_url).origin;
  } catch {
    origin = sourceAudit.target_url;
  }

  const { data: created, error } = await admin
    .from("audits")
    .insert({
      project_id: sourceAudit.project_id,
      user_id: sourceAudit.user_id,
      guest_token_hash: sourceAudit.user_id ? null : sourceAudit.guest_token_hash,
      is_guest: sourceAudit.is_guest,
      target_url: sourceAudit.target_url,
      status: "queued",
      progress: 0,
      scoring_version: SCORING_VERSION,
      lighthouse_version: LIGHTHOUSE_ENGINE_VERSION,
      max_pages: sourceAudit.max_pages,
      max_depth: sourceAudit.max_depth,
    })
    .select("*")
    .single();

  if (error || !created) {
    return NextResponse.json(
      {
        error: "AUDIT_CREATE_FAILED",
        happened: error?.message ?? "Could not enqueue re-run audit.",
        nextAction: "Retry launching the re-run from Overview.",
      },
      { status: 500 }
    );
  }

  const newAuditId = created.id as string;
  await store.ensureJobForAudit(
    created,
    createInitialCheckpoint(sourceAudit.target_url, origin)
  );

  await store.appendLog({
    audit_id: newAuditId,
    user_id: sourceAudit.user_id,
    guest_token_hash: sourceAudit.guest_token_hash,
    level: "info",
    stage: "queued",
    url: sourceAudit.target_url,
    message: `Re-run queued from baseline audit ${sourceAudit.id.slice(0, 8)} (${sourceAudit.max_pages} pages, depth ${sourceAudit.max_depth}).`,
  });

  after(async () => {
    try {
      await runCrawlStep({
        store: createSupabaseAuditStore(admin),
        auditId: newAuditId,
        workerId: `web-rerun-${newAuditId.slice(0, 8)}`,
        batchSize: 4,
      });
    } catch {
      // Background kickoff best effort; live stream steps continue.
    }
  });

  return NextResponse.json({
    audit: created,
    auditId: newAuditId,
    nextUrl: `/audit/${newAuditId}`,
  });
}
