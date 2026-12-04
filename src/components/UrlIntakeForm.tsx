"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ErrorState, LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { validatePublicUrlInput, type MicrocopyNotice } from "@/lib/microcopy";

interface IntakeState {
  status: "idle" | "error" | "ready";
  normalizedUrl?: string;
  notice?: MicrocopyNotice;
}

export function UrlIntakeForm({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [urlValue, setUrlValue] = useState("");
  const [state, setState] = useState<IntakeState>({ status: "idle" });
  const [launching, setLaunching] = useState(false);

  async function handleStartAudit() {
    if (!state.normalizedUrl) return;
    setLaunching(true);
    try {
      let response = await fetch("/api/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: state.normalizedUrl }),
      });

      if (response.status === 401) {
        response = await fetch("/api/audits/guest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: state.normalizedUrl }),
        });
      }

      const payload = await response.json();
      if (!response.ok) {
        setState({
          status: "error",
          notice: {
            code: payload.error ?? "SAVE_FAILED",
            happened: payload.happened ?? "Could not start live audit.",
            nextAction:
              payload.nextAction ??
              "Sign in on /sign-in or open /audit to review run states.",
          },
        });
        return;
      }

      router.push(`/audit/${payload.audit.id}`);
    } finally {
      setLaunching(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validatePublicUrlInput(urlValue);
    if (!result.ok) {
      setState({ status: "error", notice: result.notice });
      return;
    }
    setState({ status: "ready", normalizedUrl: result.normalizedUrl });
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="grid grid-cols-1 gap-3 sm:grid-cols-12"
      >
        <div className="sm:col-span-9">
          <label
            htmlFor="target-url-input"
            className="block font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)] mb-1.5"
          >
            Target URL (http / https)
          </label>
          <input
            id="target-url-input"
            name="targetUrl"
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://example.com"
            value={urlValue}
            onChange={(event) => setUrlValue(event.target.value)}
            aria-describedby="target-url-help"
            className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />
          {!compact && (
            <p id="target-url-help" className="mt-1.5 text-xs text-[var(--ink-muted)]">
              Validates scheme and rejects private/local SSRF targets. Crawled content
              is treated strictly as untrusted data.
            </p>
          )}
        </div>

        <div className="sm:col-span-3 sm:self-start sm:pt-[22px]">
          <LedgerButton type="submit" variant="primary" className="w-full">
            Validate Target
          </LedgerButton>
        </div>
      </form>

      {state.status === "error" && state.notice && <ErrorState notice={state.notice} />}

      {state.status === "ready" && state.normalizedUrl && (
        <div
          role="status"
          aria-live="polite"
          className="border-l-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-3.5 rounded-[2px] space-y-2.5"
        >
          <p className="font-mono-ledger text-xs">TARGET: {state.normalizedUrl}</p>
          <div className="flex flex-wrap items-center gap-3">
            <LedgerButton
              type="button"
              variant="primary"
              disabled={launching}
              onClick={handleStartAudit}
            >
              {launching ? "Starting Live Crawl..." : "Run Live Audit"}
            </LedgerButton>
            <Link
              href={`/audit?target=${encodeURIComponent(state.normalizedUrl)}`}
              className="underline underline-offset-4 text-xs font-mono-ledger uppercase hover:text-[var(--signal)]"
            >
              Open Audit Queue
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
