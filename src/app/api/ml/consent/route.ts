import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { getMlReadinessOverview, setUserMlConsent } from "@/features/ml/collection";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ConsentUpdateSchema = z.object({
  optedIn: z.boolean(),
  purgeSamples: z.boolean().optional(),
});

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: LEDGER_ERRORS.AUTH_REQUIRED.nextAction,
      },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVICE_UNAVAILABLE",
        happened: "Database credentials are unavailable to inspect ML consent state.",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const overview = await getMlReadinessOverview(admin, user.id);
  return NextResponse.json(
    { ok: true, overview },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}

export async function PUT(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: LEDGER_ERRORS.AUTH_REQUIRED.nextAction,
      },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = ConsentUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_CONSENT_REQUEST",
        happened: "Specify optedIn as true or false.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SERVICE_UNAVAILABLE" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const result = await setUserMlConsent(admin, {
      userId: user.id,
      optedIn: parsed.data.optedIn,
      purgeSamples: parsed.data.purgeSamples,
    });
    const overview = await getMlReadinessOverview(admin, user.id);

    return NextResponse.json(
      {
        ok: true,
        purgedCount: result.purgedCount,
        consent: result.consent,
        overview,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: "CONSENT_UPDATE_FAILED",
        happened: err instanceof Error ? err.message : "Failed to update ML consent.",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
