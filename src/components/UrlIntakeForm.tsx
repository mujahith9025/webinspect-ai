"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ErrorState, LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { validatePublicUrlInput, type MicrocopyNotice } from "@/lib/microcopy";

export function UrlIntakeForm({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [urlValue, setUrlValue] = useState("");
  const [errorNotice, setErrorNotice] = useState<MicrocopyNotice | null>(null);
  const [launching, setLaunching] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (launching) return;

    const result = validatePublicUrlInput(urlValue);
    if (!result.ok) {
      setErrorNotice(result.notice);
      return;
    }

    setErrorNotice(null);
    setLaunching(true);
    try {
      let response = await fetch("/api/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: result.normalizedUrl }),
      });

      if (response.status === 401) {
        response = await fetch("/api/audits/guest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: result.normalizedUrl }),
        });
      }

      const payload = await response.json();
      if (!response.ok || !payload?.audit?.id) {
        setErrorNotice({
          code: payload?.error ?? "SAVE_FAILED",
          happened: payload?.happened ?? "Could not start the website check right now.",
          nextAction:
            payload?.nextAction ??
            "Sign in on /sign-in or open /audit to check recent runs.",
        });
        return;
      }

      router.push(`/audit/${payload.audit.id}`);
    } catch {
      setErrorNotice({
        code: "SAVE_FAILED",
        happened: "Network error while starting your website check.",
        nextAction: "Check your internet connection and click Check Website again.",
      });
    } finally {
      setLaunching(false);
    }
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
            Website address (https://...)
          </label>
          <input
            id="target-url-input"
            name="targetUrl"
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://example.com"
            value={urlValue}
            onChange={(event) => {
              setUrlValue(event.target.value);
              if (errorNotice) setErrorNotice(null);
            }}
            aria-describedby="target-url-help"
            className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />
          {!compact && (
            <div
              id="target-url-help"
              className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-muted)]"
            >
              <span>
                Free 10-page instant check · Private or internal addresses are blocked
                automatically.
              </span>
              <Link
                href="/overview?sample=1"
                className="underline underline-offset-4 text-[var(--ink)] hover:text-[var(--signal)] font-medium"
              >
                See example report →
              </Link>
            </div>
          )}
        </div>

        <div className="sm:col-span-3 sm:self-start sm:pt-[22px]">
          <LedgerButton
            type="submit"
            variant="primary"
            disabled={launching}
            className="w-full"
          >
            {launching ? "Starting Check..." : "Check Website"}
          </LedgerButton>
        </div>
      </form>

      {errorNotice && <ErrorState notice={errorNotice} />}
    </div>
  );
}
