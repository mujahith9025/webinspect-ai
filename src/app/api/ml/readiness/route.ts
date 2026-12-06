import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  collectConsentedAuditSample,
  getMlReadinessOverview,
  getUserMlConsent,
} from "@/features/ml/collection";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SERVICE_UNAVAILABLE" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const overview = await getMlReadinessOverview(admin, user.id);
  return NextResponse.json(
    { ok: true, overview },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}

/**
 * Allows an opted-in signed-in user to contribute their already-completed non-guest
 * audits into the anonymized ds-v1.0.0 dataset. Blocked cleanly when opted out.
 */
export async function POST() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SERVICE_UNAVAILABLE" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const consent = await getUserMlConsent(admin, user.id);
  if (!consent.optedIn) {
    return NextResponse.json(
      {
        error: "CONSENT_REQUIRED",
        happened:
          "Enable ML dataset contribution opt-in before collecting anonymized snapshots.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const { data: userAudits } = await admin
    .from("audits")
    .select("id")
    .eq("user_id", user.id)
    .eq("is_guest", false)
    .in("status", ["done", "partial"])
    .order("created_at", { ascending: false })
    .limit(50);

  let samplesWritten = 0;
  let auditsScanned = 0;
  for (const row of userAudits ?? []) {
    auditsScanned += 1;
    const res = await collectConsentedAuditSample(admin, row.id as string);
    samplesWritten += res.samplesWritten;
  }

  const overview = await getMlReadinessOverview(admin, user.id);
  return NextResponse.json(
    {
      ok: true,
      auditsScanned,
      samplesWritten,
      overview,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
