import { cookies } from "next/headers";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
  type PersistedFindingRow,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type AuthorizedFindingResult =
  | {
      ok: true;
      finding: PersistedFindingRow;
      userId: string | null;
      userEmail: string | null;
      guestTokenHash: string | null;
      orgId: string | null;
      orgRole: "owner" | "admin" | "analyst" | "client_viewer" | null;
      admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>;
    }
  | {
      ok: false;
      status: number;
      error: string;
      happened: string;
      nextAction: string;
    };

export async function authorizeFindingAccess(
  findingId: string,
  options?: { requireWrite?: boolean }
): Promise<AuthorizedFindingResult> {
  if (!z.string().uuid().safeParse(findingId).success) {
    return {
      ok: false,
      status: 404,
      error: LEDGER_ERRORS.NOT_FOUND.code,
      happened: LEDGER_ERRORS.NOT_FOUND.happened,
      nextAction: LEDGER_ERRORS.NOT_FOUND.nextAction,
    };
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return {
      ok: false,
      status: 503,
      error: "SAVE_FAILED",
      happened: "Database credentials are unavailable to load this finding.",
      nextAction: "Check Supabase server configuration and retry.",
    };
  }

  const { data: finding, error } = await admin
    .from("findings")
    .select("*")
    .eq("id", findingId)
    .maybeSingle();

  if (error || !finding) {
    return {
      ok: false,
      status: 404,
      error: LEDGER_ERRORS.NOT_FOUND.code,
      happened: LEDGER_ERRORS.NOT_FOUND.happened,
      nextAction: LEDGER_ERRORS.NOT_FOUND.nextAction,
    };
  }

  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  const store = createSupabaseAuditStore(admin);
  const auth = await authorizeAuditAccess(
    store,
    finding.audit_id as string,
    {
      userId: user?.id ?? null,
      guestTokenHash: verifiedGuest?.tokenHash ?? null,
    },
    options
  );

  if (!auth.ok) {
    if (auth.code === "FORBIDDEN") {
      return {
        ok: false,
        status: 403,
        error: "FORBIDDEN",
        happened:
          "Read-only client viewers cannot modify findings, verify fixes, or post edits.",
        nextAction:
          "Request an analyst, admin, or owner role to mutate audit findings.",
      };
    }
    const notice =
      auth.code === "AUTH_REQUIRED"
        ? LEDGER_ERRORS.AUTH_REQUIRED
        : LEDGER_ERRORS.NOT_FOUND;
    return {
      ok: false,
      status: auth.status,
      error: notice.code,
      happened: notice.happened,
      nextAction: notice.nextAction,
    };
  }

  return {
    ok: true,
    finding: finding as PersistedFindingRow,
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
    orgId: auth.audit.org_id ?? null,
    orgRole: auth.orgRole,
    admin,
  };
}
