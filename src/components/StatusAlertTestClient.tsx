"use client";

import { useState } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";

interface FiredAlertSummary {
  code: string;
  severity: string;
  title: string;
  detail: string;
  observed: string;
}

export function StatusAlertTestClient() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [firedAlerts, setFiredAlerts] = useState<FiredAlertSummary[]>([]);

  async function triggerTestAlert() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/monitoring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "evaluate_live",
          simulateFailureRatePct: 80,
          simulateQueueDepth: 32,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        alerts?: FiredAlertSummary[];
        dispatched?: number;
        happened?: string;
      };
      if (!res.ok || !json.ok) {
        setNotice(
          json.happened ??
            "Sign in or run an inspection first to trigger authenticated test alerts."
        );
        return;
      }
      setFiredAlerts(json.alerts ?? []);
      setNotice(
        `Dispatched ${json.dispatched ?? 0} operational test alert(s) to usage_events and telemetry logs.`
      );
    } catch {
      setNotice("Network error while triggering synthetic operational alert.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-wider font-semibold">
            ALERT DISPATCH VERIFICATION
          </p>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            Requires an authenticated session or active guest cookie. Evaluates SLO
            thresholds and records sanitized alert telemetry.
          </p>
        </div>
        <LedgerButton
          variant="secondary"
          disabled={busy}
          onClick={triggerTestAlert}
          className="px-3 py-1.5 text-xs"
        >
          {busy ? "Testing Alert..." : "Run Synthetic Alert Test"}
        </LedgerButton>
      </div>

      {notice && (
        <p role="status" className="font-mono-ledger text-xs text-[var(--ink)]">
          {notice}
        </p>
      )}

      {firedAlerts.length > 0 && (
        <ul className="border bg-[var(--paper)] divide-y text-xs">
          {firedAlerts.map((a, idx) => (
            <li
              key={`${a.code}-${idx}`}
              className="p-2.5 flex flex-wrap justify-between gap-2"
            >
              <div>
                <span className="font-mono-ledger font-semibold text-[var(--signal)] mr-2">
                  [{a.code}]
                </span>
                <span>{a.title}</span>
                <span className="block text-[11px] text-[var(--ink-muted)] mt-0.5">
                  {a.detail}
                </span>
              </div>
              <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                {a.observed}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
