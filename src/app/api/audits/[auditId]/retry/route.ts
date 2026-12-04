import crypto from "node:crypto";
import { cookies } from "next/headers";
import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { createInitialCheckpoint } from "@/features/crawler/discovery";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
  isActiveAuditStatus,
} from "@/features/crawler/jobs";
import { runCrawlStep } from "@/features/crawler/runner";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

function safeOriginFromUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return rawUrl;
  }
}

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
        error: "SERVER_SECRET_REQUIRED",
        happened: "Audit retry requires SUPABASE_SECRET_KEY on the server.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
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
      {
        error: notice.code,
        happened: notice.happened,
        nextAction: notice.nextAction,
      },
      { status: auth.status }
    );
  }

  if (auth.audit.status === "done") {
    return NextResponse.json(
      {
        error: "AUDIT_ALREADY_DONE",
        happened: "This audit has already completed cleanly.",
        nextAction: "Start a new audit run if you want a fresh snapshot.",
      },
      { status: 409 }
    );
  }

  const existingJob = await store.getJob(auditId);
  if (
    isActiveAuditStatus(auth.audit.status) &&
    existingJob?.lease_until &&
    Date.parse(existingJob.lease_until) > Date.now()
  ) {
    return NextResponse.json(
      {
        error: "AUDIT_IN_PROGRESS",
        happened: "An active worker is currently executing this audit.",
        nextAction: "Wait for the current step to finish or cancel first.",
      },
      { status: 409 }
    );
  }

  const seedCheckpoint = createInitialCheckpoint(
    auth.audit.target_url,
    safeOriginFromUrl(auth.audit.target_url)
  );
  const result = await store.resetForRetry(auditId, seedCheckpoint);

  try {
    after(async () => {
      await runCrawlStep({
        store,
        auditId,
        workerId: `retry-${crypto.randomUUID()}`,
        batchSize: 5,
      });
    });
  } catch {
    // Outside Next.js request lifecycle; caller can invoke /step directly.
  }

  return NextResponse.json(result);
}
