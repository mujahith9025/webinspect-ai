import Link from "next/link";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { ErrorState } from "@/components/ledger/LedgerPrimitives";
import { LEDGER_ERRORS } from "@/lib/microcopy";

export default function NotFoundPage() {
  return (
    <LedgerShell sheetCode="SHEET 404">
      <div className="py-10 space-y-8 max-w-2xl">
        <header className="border-b pb-6 space-y-2">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--signal)]">
            HTTP 404 // SHEET NOT FOUND
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            No ledger sheet exists at this address.
          </h1>
        </header>

        <ErrorState
          notice={LEDGER_ERRORS.NOT_FOUND}
          action={
            <div className="flex flex-wrap gap-2">
              <Link
                href="/"
                className="ledger-btn border border-[var(--ink)] bg-[var(--ink)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider text-[var(--paper)]"
              >
                Return to Intake (/)
              </Link>
              <Link
                href="/design"
                className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
              >
                Open /design Gallery
              </Link>
            </div>
          }
        />
      </div>
    </LedgerShell>
  );
}
