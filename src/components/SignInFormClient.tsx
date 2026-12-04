"use client";

import Link from "next/link";
import { useState } from "react";
import { ErrorState, LedgerButton } from "@/components/ledger/LedgerPrimitives";
import type { MicrocopyNotice } from "@/lib/microcopy";

export function SignInFormClient() {
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState<MicrocopyNotice | null>(null);
  const [previewInfo, setPreviewInfo] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPreviewInfo(null);

    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@") || !trimmed.includes(".")) {
      setNotice({
        code: "AUTH_REQUIRED",
        happened: "A valid email address is required to request a magic sign-in link.",
        nextAction: "Enter your work or personal email (e.g. auditor@example.com) and try again.",
      });
      return;
    }

    setNotice(null);
    setPreviewInfo(
      `Phase 1 UI validation passed for ${trimmed}. Supabase Auth magic links connect in Phase 3.`
    );
  }

  return (
    <div className="border bg-[var(--paper-elevated)] p-6 space-y-5 max-w-lg">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label
            htmlFor="signin-email"
            className="block font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)] mb-1.5"
          >
            Email Address
          </label>
          <input
            id="signin-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (notice) setNotice(null);
            }}
            placeholder="auditor@example.com"
            className="w-full rounded-[2px] border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <LedgerButton type="submit">Send Magic Sign-In Link</LedgerButton>
          <Link
            href="/overview"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
          >
            Read Public Sample Ledger
          </Link>
        </div>
      </form>

      {notice && <ErrorState notice={notice} />}

      {previewInfo && (
        <div
          role="status"
          className="border border-[var(--ink)] bg-[var(--paper)] p-3 font-mono-ledger text-xs text-[var(--ink)]"
        >
          {previewInfo}
        </div>
      )}
    </div>
  );
}
