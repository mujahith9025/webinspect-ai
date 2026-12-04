"use client";

import { useState, type FormEvent } from "react";

interface ValidationNotice {
  kind: "error" | "ready";
  normalizedUrl?: string;
  message: string;
}

function validateTargetUrl(raw: string): ValidationNotice {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      kind: "error",
      message: "Enter a target http:// or https:// URL to validate.",
    };
  }

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        kind: "error",
        message: "Only http:// and https:// web URLs can be inspected.",
      };
    }
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return {
        kind: "error",
        message: "Enter a valid public domain name (e.g. https://example.com).",
      };
    }

    return {
      kind: "ready",
      normalizedUrl: parsed.toString(),
      message:
        "URL syntax verified. Safe crawl execution and deterministic rules engine are scheduled for Phase 1; no mock findings are generated.",
    };
  } catch {
    return {
      kind: "error",
      message: "Malformed URL. Check the host name and try again.",
    };
  }
}

export function UrlIntakeForm() {
  const [urlValue, setUrlValue] = useState("");
  const [notice, setNotice] = useState<ValidationNotice | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(validateTargetUrl(urlValue));
  }

  return (
    <section
      aria-labelledby="intake-heading"
      className="border-t border-b py-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            01 // TARGET INTAKE
          </p>
          <h2
            id="intake-heading"
            className="mt-1 text-xl font-semibold tracking-tight"
          >
            Inspect a Website URL
          </h2>
        </div>
        <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
          PHASE 0 // LEDGER SHELL
        </span>
      </div>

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
          <p
            id="target-url-help"
            className="mt-1.5 text-xs text-[var(--ink-muted)]"
          >
            Public URL validation runs locally. Crawled HTML is treated strictly
            as untrusted data.
          </p>
        </div>

        <div className="sm:col-span-3 sm:self-start sm:pt-[22px]">
          <button
            type="submit"
            className="ledger-btn w-full min-h-[44px] px-4 py-2.5 text-sm font-semibold tracking-tight bg-[var(--signal)] text-[var(--signal-ink)] border border-[var(--signal)] hover:opacity-90"
          >
            Validate Target
          </button>
        </div>
      </form>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={`mt-4 border-l-2 pl-3 py-1 text-sm ${
            notice.kind === "error"
              ? "border-[var(--signal)] text-[var(--signal)]"
              : "border-[var(--ink)] text-[var(--ink)]"
          }`}
        >
          {notice.normalizedUrl && (
            <p className="font-mono-ledger text-xs mb-1">
              TARGET: {notice.normalizedUrl}
            </p>
          )}
          <p>{notice.message}</p>
        </div>
      )}
    </section>
  );
}
