import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PortfolioRegisterClient } from "@/components/PortfolioRegisterClient";
import { ErrorState, LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { getAuthenticatedUser } from "@/features/auth/session";
import { ACTIVE_ORG_COOKIE_NAME, verifyActiveOrgCookie } from "@/features/orgs/schemas";
import {
  getOrgQuotaUsage,
  getPortfolioRegister,
  listUserOrganizations,
} from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Client Portfolio Register | WebInspect AI",
  description:
    "Dense ruled client portfolio register with miniature Site Core health bars, score delta, critical issues, next audits, and open tasks.",
};

async function PortfolioContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [sp, user, cookieStore] = await Promise.all([
    searchParams,
    getAuthenticatedUser(),
    cookies(),
  ]);

  if (!user) {
    return (
      <ErrorState
        notice={LEDGER_ERRORS.AUTH_REQUIRED}
        action={
          <Link
            href="/sign-in?next=%2Fportfolio"
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
          >
            Sign In on /sign-in
          </Link>
        }
      />
    );
  }

  const [featureEnabled, supabase] = await Promise.all([
    isTeamsPortfoliosEnabled({ userId: user.id, email: user.email }),
    createSupabaseServerClient(),
  ]);

  if (!supabase) {
    return <ErrorState notice={LEDGER_ERRORS.AUTH_REQUIRED} />;
  }

  const organizations = featureEnabled
    ? await listUserOrganizations(supabase, user.id)
    : [];

  const requestedOrg = typeof sp.orgId === "string" ? sp.orgId : null;
  const cookieOrg = verifyActiveOrgCookie(
    cookieStore.get(ACTIVE_ORG_COOKIE_NAME)?.value
  );
  const candidateOrgId =
    requestedOrg && organizations.some((m) => m.org.id === requestedOrg)
      ? requestedOrg
      : cookieOrg &&
          cookieOrg !== "personal" &&
          organizations.some((m) => m.org.id === cookieOrg)
        ? cookieOrg
        : cookieOrg === "personal"
          ? null
          : (organizations[0]?.org.id ?? null);

  const [register, usage] =
    featureEnabled && candidateOrgId
      ? await Promise.all([
          getPortfolioRegister(supabase, {
            orgId: candidateOrgId,
            userId: user.id,
          }),
          getOrgQuotaUsage(supabase, candidateOrgId),
        ])
      : [{ role: null, rows: [] }, null];

  return (
    <PortfolioRegisterClient
      organizations={organizations}
      activeOrgId={candidateOrgId}
      activeRole={register.role}
      usage={usage}
      initialRows={register.rows}
      featureEnabled={featureEnabled}
    />
  );
}

export default function PortfolioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 18">
      <div className="space-y-8">
        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              18 // CLIENT PORTFOLIO REGISTER
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Client Portfolio Register
            </h1>
            <p className="mt-2 text-sm text-[var(--ink-muted)] max-w-2xl">
              One ruled line per client folder: miniature Site Core health spectrum,
              overall score, audit change, critical count, next scheduled audit, and
              open tasks enforced by tenant and client-folder Row Level Security.
            </p>
          </div>
        </header>

        <Suspense
          fallback={<LoadingState label="Loading client portfolio register…" />}
        >
          <PortfolioContent searchParams={searchParams} />
        </Suspense>
      </div>
    </LedgerShell>
  );
}
