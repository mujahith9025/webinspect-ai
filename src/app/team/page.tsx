import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { TeamWorkspaceClient } from "@/components/TeamWorkspaceClient";
import { ErrorState, LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { getAuthenticatedUser } from "@/features/auth/session";
import { ACTIVE_ORG_COOKIE_NAME, verifyActiveOrgCookie } from "@/features/orgs/schemas";
import { listUserOrganizations } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Team, Client Folders & Quotas | WebInspect AI",
  description:
    "Manage organizations, role-based invitations, client folder permissions, personal project migration, task assignments, free-plan quotas, export, and ownership.",
};

async function TeamContent({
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
            href="/sign-in?next=%2Fteam"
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

  const [organizations, personalRes] = featureEnabled
    ? await Promise.all([
        listUserOrganizations(supabase, user.id),
        supabase
          .from("projects")
          .select("id, name, origin")
          .eq("user_id", user.id)
          .is("org_id", null)
          .order("created_at", { ascending: false }),
      ])
    : [[], { data: [] }];

  const cookieOrg = verifyActiveOrgCookie(
    cookieStore.get(ACTIVE_ORG_COOKIE_NAME)?.value
  );
  const requestedOrg = typeof sp.orgId === "string" ? sp.orgId : null;
  const activeOrgId =
    requestedOrg && organizations.some((m) => m.org.id === requestedOrg)
      ? requestedOrg
      : cookieOrg &&
          cookieOrg !== "personal" &&
          organizations.some((m) => m.org.id === cookieOrg)
        ? cookieOrg
        : (organizations[0]?.org.id ?? null);

  const initialInviteToken = typeof sp.invite === "string" ? sp.invite : "";

  return (
    <TeamWorkspaceClient
      currentUserId={user.id}
      currentUserEmail={user.email ?? user.id}
      organizations={organizations}
      activeOrgId={activeOrgId}
      initialInviteToken={initialInviteToken}
      personalProjects={
        (personalRes.data ?? []) as Array<{ id: string; name: string; origin: string }>
      }
      featureEnabled={featureEnabled}
    />
  );
}

export default function TeamPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 19">
      <div className="space-y-8">
        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              19 // TEAM, FOLDERS, TASKS &amp; QUOTAS
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Teams &amp; Client Folders
            </h1>
            <p className="mt-2 text-sm text-[var(--ink-muted)] max-w-2xl">
              Organize client portfolios with role-based memberships, scoped client
              folders, safe personal-to-org project migration, due-dated tasks, and free
              plan quota governance.
            </p>
          </div>
        </header>

        <Suspense fallback={<LoadingState label="Loading team workspace…" />}>
          <TeamContent searchParams={searchParams} />
        </Suspense>
      </div>
    </LedgerShell>
  );
}
