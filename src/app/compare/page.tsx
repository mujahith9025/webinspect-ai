import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { CompareAuditsClient } from "@/components/CompareAuditsClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { getAuthenticatedUser } from "@/features/auth/session";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { compareTwoAudits } from "@/features/workspace/compare";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Compare Runs | WebInspect AI",
  description:
    "Side-by-side comparison of baseline and current inspection runs across weighted layers and issue status changes.",
};

async function CompareContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const user = await getAuthenticatedUser();
  const cookieStore = await cookies();
  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  const admin = createSupabaseAdminClient();
  const identity = {
    userId: user?.id ?? null,
    guestTokenHash: verifiedGuest?.tokenHash ?? null,
  };

  if (!admin || (!identity.userId && !identity.guestTokenHash)) {
    return <CompareAuditsClient availableAudits={[]} comparison={null} />;
  }

  const store = createSupabaseAuditStore(admin);
  const allAudits = (await store.listAuditsForIdentity?.(identity)) ?? [];
  const completedAudits = allAudits.filter(
    (a) => a.status === "done" || a.status === "partial"
  );

  if (completedAudits.length < 2) {
    return <CompareAuditsClient availableAudits={completedAudits} comparison={null} />;
  }

  const requestedCurr =
    typeof sp.current === "string" ? sp.current : completedAudits[0].id;
  const currentAudit =
    completedAudits.find((a) => a.id === requestedCurr) ?? completedAudits[0];

  const requestedBase =
    typeof sp.baseline === "string"
      ? sp.baseline
      : completedAudits.find((a) => a.id !== currentAudit.id)?.id;
  const baselineAudit =
    completedAudits.find((a) => a.id === requestedBase) ??
    completedAudits.find((a) => a.id !== currentAudit.id) ??
    completedAudits[1];

  const [baseScores, basePages, baseFindings, currScores, currPages, currFindings] =
    await Promise.all([
      store.listScores ? store.listScores(baselineAudit.id) : Promise.resolve([]),
      store.listPages(baselineAudit.id),
      store.listFindings ? store.listFindings(baselineAudit.id) : Promise.resolve([]),
      store.listScores ? store.listScores(currentAudit.id) : Promise.resolve([]),
      store.listPages(currentAudit.id),
      store.listFindings ? store.listFindings(currentAudit.id) : Promise.resolve([]),
    ]);

  const comparison = compareTwoAudits({
    baseline: {
      audit: baselineAudit,
      scores: baseScores,
      pages: basePages,
      findings: baseFindings,
    },
    current: {
      audit: currentAudit,
      scores: currScores,
      pages: currPages,
      findings: currFindings,
    },
  });

  return (
    <CompareAuditsClient availableAudits={completedAudits} comparison={comparison} />
  );
}

export default function ComparePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 07">
      <Suspense fallback={<LoadingState label="LOADING AUDIT COMPARISON" rows={5} />}>
        <CompareContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
