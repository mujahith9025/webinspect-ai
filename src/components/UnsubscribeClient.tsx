"use client";

import Link from "next/link";
import { useState } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";

export function UnsubscribeClient({ token }: { token: string | null }) {
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function handleConfirmUnsubscribe() {
    if (!token) {
      setStatus("error");
      setMessage("Missing unsubscribe verification token.");
      return;
    }
    setStatus("busy");
    try {
      const res = await fetch("/api/notifications/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setStatus("error");
        setMessage(json.happened ?? "Unsubscribe token invalid or expired.");
        return;
      }
      setStatus("done");
      setMessage(
        `Confirmed: opted out of ${json.scope === "digest" ? "weekly digests" : "all alert notifications"} for this channel.`
      );
    } catch {
      setStatus("error");
      setMessage("Network error while confirming unsubscribe request.");
    }
  }

  return (
    <div className="border bg-[var(--paper)] p-6 space-y-4 max-w-xl">
      <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
        NOTIFICATION PREFERENCE // OPT-OUT
      </p>
      <h1 className="text-2xl font-semibold tracking-tight">
        Unsubscribe from WebInspect AI Notifications
      </h1>
      <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
        Confirm below to disable notifications for the signed channel token attached to
        your alert or digest message.
      </p>

      {status !== "done" && (
        <LedgerButton
          variant="primary"
          disabled={status === "busy" || !token}
          onClick={handleConfirmUnsubscribe}
        >
          {status === "busy" ? "Processing..." : "Confirm Unsubscribe"}
        </LedgerButton>
      )}

      {message && (
        <p
          role="status"
          className={`border-l-2 p-3 font-mono-ledger text-xs ${
            status === "error"
              ? "border-[var(--signal)] text-[var(--signal)]"
              : "border-[var(--ink)] text-[var(--ink)]"
          } bg-[var(--paper-elevated)]`}
        >
          {message}
        </p>
      )}

      <div className="pt-2 font-mono-ledger text-xs">
        <Link
          href="/alerts"
          className="underline underline-offset-4 hover:text-[var(--signal)]"
        >
          Manage all channels in /alerts →
        </Link>
      </div>
    </div>
  );
}
