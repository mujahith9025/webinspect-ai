import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(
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

  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  const admin = createSupabaseAdminClient();
  if (admin) {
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

    const [job, pages, logs, findings, scores, performanceMetrics] = await Promise.all([
      store.getJob(auditId),
      store.listPages(auditId),
      store.listLogs(auditId, 200),
      store.listFindings ? store.listFindings(auditId) : Promise.resolve([]),
      store.listScores ? store.listScores(auditId) : Promise.resolve([]),
      store.listPerformanceMetrics
        ? store.listPerformanceMetrics(auditId)
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      audit: auth.audit,
      job,
      pages,
      logs,
      findings,
      scores,
      performanceMetrics,
    });
  }

  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: LEDGER_ERRORS.AUTH_REQUIRED.nextAction,
      },
      { status: 401 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      {
        error: "SUPABASE_NOT_CONFIGURED",
        happened: "Supabase client is not configured.",
        nextAction: "Check environment settings and retry.",
      },
      { status: 503 }
    );
  }

  const { data: audit, error: auditErr } = await supabase
    .from("audits")
    .select("*")
    .eq("id", auditId)
    .maybeSingle();

  if (auditErr) {
    return NextResponse.json(
      {
        error: "AUDIT_FETCH_FAILED",
        happened: auditErr.message,
        nextAction: "Refresh the ledger sheet to retry.",
      },
      { status: 500 }
    );
  }

  if (!audit) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: LEDGER_ERRORS.NOT_FOUND.happened,
        nextAction: LEDGER_ERRORS.NOT_FOUND.nextAction,
      },
      { status: 404 }
    );
  }

  const [
    { data: job },
    { data: pages },
    { data: logs },
    { data: findings },
    { data: scores },
    { data: performanceMetrics },
  ] = await Promise.all([
    supabase.from("audit_jobs").select("*").eq("audit_id", auditId).maybeSingle(),
    supabase
      .from("pages")
      .select("*")
      .eq("audit_id", auditId)
      .order("depth", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("audit_logs")
      .select("*")
      .eq("audit_id", auditId)
      .order("created_at", { ascending: true })
      .limit(200),
    supabase
      .from("findings")
      .select("*")
      .eq("audit_id", auditId)
      .order("created_at", { ascending: true }),
    supabase
      .from("scores")
      .select("*")
      .eq("audit_id", auditId)
      .order("created_at", { ascending: true }),
    supabase
      .from("performance_metrics")
      .select("*")
      .eq("audit_id", auditId)
      .order("created_at", { ascending: true }),
  ]);

  return NextResponse.json({
    audit,
    job: job ?? null,
    pages: pages ?? [],
    logs: logs ?? [],
    findings: findings ?? [],
    scores: scores ?? [],
    performanceMetrics: performanceMetrics ?? [],
  });
}
