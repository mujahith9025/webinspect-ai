import type { Metadata } from "next";
import { SignInFormClient } from "@/components/SignInFormClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { SampleBanner } from "@/components/ledger/LedgerPrimitives";
import { LEDGER_ERRORS, LEDGER_STATE_COPY } from "@/lib/microcopy";

export const metadata: Metadata = {
  title: "Sign In | WebInspect AI",
  description:
    "Authenticate to store inspection history, compare runs over time, and create share links.",
};

export default function SignInPage() {
  return (
    <LedgerShell sheetCode="SHEET 10">
      <div className="space-y-8">
        <SampleBanner
          stamp={LEDGER_STATE_COPY.samplePreviewBanner}
          meta="PUBLIC INSPECTIONS STAY OPEN · ACCOUNTS UNLOCK ARCHIVE & COMPARE IN PHASE 3"
        />

        <header className="border-b pb-6 space-y-2 max-w-[65ch]">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            10 // ACCOUNT SESSION
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Sign in to save inspection history
          </h1>
          <p className="text-sm text-[var(--ink-muted)]">
            {LEDGER_ERRORS.AUTH_REQUIRED.happened}{" "}
            {LEDGER_ERRORS.AUTH_REQUIRED.nextAction}
          </p>
        </header>

        <SignInFormClient />
      </div>
    </LedgerShell>
  );
}
