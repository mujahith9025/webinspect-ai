import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ProjectsClient } from "@/components/ProjectsClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { ErrorState, LoadingState } from "@/components/ledger/LedgerPrimitives";
import type { ProjectWithAudits } from "@/features/projects/schemas";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Projects | WebInspect AI",
  description: "Add, rename, and delete inspected websites and review audit history.",
};

async function ProjectsServerLoader({
  searchParams,
}: {
  searchParams: Promise<{ claimed?: string }>;
}) {
  const [params, supabase] = await Promise.all([
    searchParams,
    createSupabaseServerClient(),
  ]);

  if (!supabase) {
    return <ErrorState notice={LEDGER_ERRORS.AUTH_REQUIRED} />;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <ErrorState
        notice={LEDGER_ERRORS.AUTH_REQUIRED}
        action={
          <Link
            href="/sign-in?next=%2Fprojects"
            className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
          >
            Sign In on /sign-in
          </Link>
        }
      />
    );
  }

  const { data: rows } = await supabase
    .from("projects")
    .select(
      `
      id,
      name,
      origin,
      normalized_host,
      last_audited_at,
      created_at,
      audits (
        id,
        target_url,
        status,
        progress,
        scoring_version,
        lighthouse_version,
        is_guest,
        max_pages,
        overall_score,
        created_at
      )
    `
    )
    .order("created_at", { ascending: false });

  const claimedCount = Number.parseInt(params.claimed ?? "0", 10) || 0;

  return (
    <ProjectsClient
      initialProjects={(rows ?? []) as unknown as ProjectWithAudits[]}
      userEmail={user.email ?? user.id}
      claimedCount={claimedCount}
    />
  );
}

export default function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ claimed?: string }>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 07">
      <div className="space-y-8">
        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              07 // TRACKED WEBSITES &amp; AUDIT HISTORY
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Inspected Projects
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Register websites to monitor over time, review audit progress and scoring
              versions, or remove domains and their cascaded records.
            </p>
          </div>
        </header>

        <Suspense
          fallback={
            <LoadingState label="LOADING REGISTERED PROJECTS UNDER RLS" rows={4} />
          }
        >
          <ProjectsServerLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </LedgerShell>
  );
}
