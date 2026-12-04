import type { Metadata } from "next";
import { Suspense } from "react";
import { SignInFormClient } from "@/components/SignInFormClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { getAuthenticatedUser } from "@/features/auth/session";
import { LEDGER_ERRORS } from "@/lib/microcopy";

export const metadata: Metadata = {
  title: "Sign In | WebInspect AI",
  description:
    "Sign in via email magic link or Google to save websites, claim guest audits, and manage reports.",
};

async function SignInSessionGate({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const [params, user] = await Promise.all([searchParams, getAuthenticatedUser()]);

  return (
    <SignInFormClient
      nextPath={params.next}
      initialError={params.error}
      signedInEmail={user?.email ?? null}
    />
  );
}

export default function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 10">
      <div className="space-y-8">
        <header className="border-b pb-6 space-y-2 max-w-[65ch]">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            10 // ACCOUNT SESSION
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Sign in to save inspection history
          </h1>
          <p className="text-sm text-[var(--ink-muted)]">
            {LEDGER_ERRORS.AUTH_REQUIRED.happened} Signing in after a guest audit
            automatically claims your 10-page run.
          </p>
        </header>

        <Suspense fallback={<LoadingState label="CHECKING SESSION COOKIE" rows={2} />}>
          <SignInSessionGate searchParams={searchParams} />
        </Suspense>
      </div>
    </LedgerShell>
  );
}
