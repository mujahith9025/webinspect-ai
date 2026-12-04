import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { z } from "zod";
import { LiveAuditStreamClient } from "@/components/LiveAuditStreamClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { ErrorState, LoadingState } from "@/components/ledger/LedgerPrimitives";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  authorizeAuditAccess,
  createSupabaseAuditStore,
} from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Live Audit Stream | WebInspect AI",
  description:
    "Realtime crawl frontier, SSRF guard decisions, Page Field matrix, and monospace activity log.",
};

async function LiveAuditDetailContent({
  params,
}: {
  params: Promise<{ auditId: string }>;
}) {
  const { auditId } = await params;

  if (!z.string().uuid().safeParse(auditId).success) {
    return (
      <ErrorState
        notice={LEDGER_ERRORS.NOT_FOUND}
        action={
          <Link
            href="/audit"
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
          >
            Return to Audit Queue
          </Link>
        }
      />
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return (
      <ErrorState
        notice={{
          code: "SAVE_FAILED",
          happened:
            "Server database credentials are not configured to load audit stream rows.",
          nextAction:
            "Set SUPABASE_SECRET_KEY in environment configuration or open /audit for simulator view.",
        }}
      />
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
    return (
      <ErrorState
        notice={
          auth.code === "AUTH_REQUIRED"
            ? LEDGER_ERRORS.AUTH_REQUIRED
            : LEDGER_ERRORS.NOT_FOUND
        }
        action={
          <Link
            href={auth.code === "AUTH_REQUIRED" ? "/sign-in" : "/audit"}
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
          >
            {auth.code === "AUTH_REQUIRED" ? "Sign In" : "Back to Live Audit"}
          </Link>
        }
      />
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

  return (
    <LiveAuditStreamClient
      initialAudit={auth.audit}
      initialJob={job}
      initialPages={pages}
      initialLogs={logs}
      initialFindings={findings}
      initialScores={scores}
      initialPerformanceMetrics={performanceMetrics}
    />
  );
}

export default function LiveAuditDetailPage({
  params,
}: {
  params: Promise<{ auditId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-8">
          <LoadingState label="LOADING LIVE AUDIT STREAM & PAGE FIELD" rows={4} />
        </div>
      }
    >
      <LedgerShell sheetCode="SHEET 02">
        <LiveAuditDetailContent params={params} />
      </LedgerShell>
    </Suspense>
  );
}
