"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ErrorState, LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { MagicLinkSchema, sanitizeNextPath } from "@/features/auth/validation";
import type { MicrocopyNotice } from "@/lib/microcopy";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export function SignInFormClient({
  nextPath,
  initialError,
  signedInEmail,
}: {
  nextPath?: string;
  initialError?: string;
  signedInEmail?: string | null;
}) {
  const router = useRouter();
  const safeNext = sanitizeNextPath(nextPath);
  const [email, setEmail] = useState("");
  const [loadingMagic, setLoadingMagic] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [notice, setNotice] = useState<MicrocopyNotice | null>(() =>
    initialError
      ? {
          code: "AUTH_REQUIRED",
          happened: `Sign-in did not complete (${initialError}).`,
          nextAction:
            "Request a fresh magic link or check Google provider settings in Supabase.",
        }
      : null
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function handleMagicLinkSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage(null);

    const parsed = MagicLinkSchema.safeParse({ email });
    if (!parsed.success) {
      setNotice({
        code: "AUTH_REQUIRED",
        happened:
          parsed.error.issues[0]?.message ?? "A valid email address is required.",
        nextAction: "Enter your email address and request a magic sign-in link.",
      });
      return;
    }

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setNotice({
        code: "AUTH_REQUIRED",
        happened: "Supabase Auth is not configured in this environment.",
        nextAction:
          "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
      });
      return;
    }

    setLoadingMagic(true);
    setNotice(null);

    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
    const { error } = await supabase.auth.signInWithOtp({
      email: parsed.data.email,
      options: {
        emailRedirectTo: redirectTo,
      },
    });

    setLoadingMagic(false);

    if (error) {
      setNotice({
        code: "AUTH_REQUIRED",
        happened: error.message,
        nextAction: "Confirm the email address and retry in a few seconds.",
      });
      return;
    }

    setStatusMessage(
      `Magic sign-in link sent to ${parsed.data.email}. Open the link in your inbox to continue to ${safeNext}.`
    );
  }

  async function handleGoogleSignIn() {
    setStatusMessage(null);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setNotice({
        code: "AUTH_REQUIRED",
        happened: "Supabase Auth is not configured in this environment.",
        nextAction:
          "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
      });
      return;
    }

    setLoadingGoogle(true);
    setNotice(null);

    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
      },
    });

    if (error) {
      setLoadingGoogle(false);
      setNotice({
        code: "AUTH_REQUIRED",
        happened: error.message,
        nextAction:
          "Confirm Google OAuth is enabled in Supabase Authentication Providers, or use email magic link above.",
      });
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    await fetch("/api/auth/signout", { method: "POST" });
    setSigningOut(false);
    router.refresh();
  }

  if (signedInEmail) {
    return (
      <div className="border bg-[var(--paper-elevated)] p-6 space-y-4 max-w-md">
        <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
          ACTIVE SESSION
        </p>
        <p className="text-sm font-medium">
          Signed in as <span className="font-mono-ledger">{signedInEmail}</span>
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link
            href={safeNext}
            className="ledger-btn min-h-[44px] inline-flex items-center border border-[var(--signal)] bg-[var(--signal)] px-4 py-2 text-sm font-semibold text-[var(--signal-ink)]"
          >
            Continue to {safeNext}
          </Link>
          <LedgerButton
            variant="secondary"
            disabled={signingOut}
            onClick={handleSignOut}
          >
            {signingOut ? "Signing out..." : "Sign out"}
          </LedgerButton>
        </div>
      </div>
    );
  }

  return (
    <div className="border bg-[var(--paper-elevated)] p-6 space-y-5 max-w-md">
      <form onSubmit={handleMagicLinkSubmit} noValidate className="space-y-4">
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
            className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)]"
          />
        </div>

        <LedgerButton
          type="submit"
          variant="primary"
          disabled={loadingMagic}
          className="w-full"
        >
          {loadingMagic ? "Sending Magic Link..." : "Send Magic Sign-In Link"}
        </LedgerButton>
      </form>

      <div className="border-t pt-4 space-y-3">
        <LedgerButton
          variant="secondary"
          disabled={loadingGoogle}
          onClick={handleGoogleSignIn}
          className="w-full"
        >
          {loadingGoogle ? "Connecting Google..." : "Continue with Google"}
        </LedgerButton>

        <div className="text-center">
          <Link
            href="/overview"
            className="font-mono-ledger text-xs underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            Continue reading the public sample ledger
          </Link>
        </div>
      </div>

      {notice && <ErrorState notice={notice} />}

      {statusMessage && (
        <div
          role="status"
          className="border border-[var(--ink)] bg-[var(--paper)] p-3 font-mono-ledger text-xs text-[var(--ink)]"
        >
          {statusMessage}
        </div>
      )}
    </div>
  );
}
