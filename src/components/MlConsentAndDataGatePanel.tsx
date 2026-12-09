"use client";

import { useState } from "react";
import type { MlDataReadinessSnapshot } from "@/features/ml/constants";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";

export function MlConsentAndDataGatePanel({
  initialOverview,
  signedIn,
}: {
  initialOverview: MlDataReadinessSnapshot;
  signedIn: boolean;
}) {
  const { viewMode } = useWorkspaceView();
  const [overview, setOverview] = useState<MlDataReadinessSnapshot>(initialOverview);
  const [busy, setBusy] = useState(false);
  const [showReadinessDetails, setShowReadinessDetails] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function updateConsent(optedIn: boolean, purgeSamples = false) {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/ml/consent", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ optedIn, purgeSamples }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.overview) {
        setStatusMessage(data?.happened ?? "Unable to update ML consent preferences.");
        return;
      }
      setOverview(data.overview as MlDataReadinessSnapshot);
      setStatusMessage(
        optedIn
          ? "Opt-in consent saved. Only newly consented non-localhost telemetry will be anonymized."
          : `Opted out cleanly. Deleted ${data.purgedCount ?? 0} anonymized dataset sample(s) linked to your account.`
      );
    } finally {
      setBusy(false);
    }
  }

  async function runSelfBackfill() {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/ml/readiness", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.overview) {
        setStatusMessage(data?.happened ?? "Unable to collect snapshots right now.");
        return;
      }
      setOverview(data.overview as MlDataReadinessSnapshot);
      setStatusMessage(
        `Scanned ${data.auditsScanned ?? 0} completed audit(s); wrote ${
          data.samplesWritten ?? 0
        } anonymized ${data.overview.datasetVersion} vector(s).`
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="ml-data-gate"
      aria-labelledby="ml-data-gate-heading"
      className="border border-[var(--ink)] bg-[var(--paper-elevated)] p-5 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div className="space-y-1">
          <p className="font-mono-ledger text-[11px] uppercase tracking-widest text-[var(--ink-muted)]">
            {viewMode === "simple"
              ? "OPTIONAL TELEMETRY // PRIVACY & DATA GATE"
              : "PHASE 18 // ML CONSENT, ANONYMIZED DATASETS & MODEL DATA GATE"}
          </p>
          <h2 id="ml-data-gate-heading" className="text-base font-semibold">
            {viewMode === "simple"
              ? "Optional Predictive Insights & Privacy Consent"
              : `Privacy-First ML Data Collection & Release Gate (${overview.datasetVersion})`}
          </h2>
          <p className="text-xs text-[var(--ink-muted)] max-w-[70ch]">
            {viewMode === "simple" ? (
              <>
                Predictive forecasts are{" "}
                <strong className="text-[var(--ink)]">NOT RELEASED</strong> yet and are
                off by default. You stay opted out unless you choose to help improve
                future forecasts—and your health scores never change.
              </>
            ) : (
              <>
                All predictive models remain{" "}
                <strong className="text-[var(--ink)]">NOT RELEASED</strong> until
                consented, de-identified data meets minimum host/sample thresholds and
                beats a simple held-out baseline. Predictions can never change
                deterministic findings or Site Core health scores.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 font-mono-ledger text-[11px] uppercase">
          <span
            className={`border px-2 py-1 ${
              overview.dataGatePassed
                ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                : "border-dashed border-[var(--signal)] text-[var(--signal)]"
            }`}
          >
            DATA GATE: {overview.dataGatePassed ? "READY" : "NOT ENOUGH DATA"}
          </span>
          <span className="border px-2 py-1 bg-[var(--paper)]">
            ML FLAG: {overview.flagEnabled ? "ON" : "OFF (LOCKED)"}
          </span>
        </div>
      </div>

      {/* Consent & Immediate Opt-Out / Purge Controls */}
      <div className="border bg-[var(--paper)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="font-mono-ledger text-xs uppercase font-semibold">
              Telemetry Consent Status:{" "}
              <span
                className={
                  overview.consent.optedIn
                    ? "text-[var(--ink)]"
                    : "text-[var(--signal)]"
                }
              >
                {overview.consent.optedIn
                  ? "OPTED IN (ANONYMIZED)"
                  : "OPTED OUT (DEFAULT)"}
              </span>
            </p>
            <p className="text-xs text-[var(--ink-muted)]">
              Strips plaintext URLs, HTML markup, selectors, and emails; stores only
              salted domain hashes + numeric vectors. Localhost and{" "}
              <code>.example</code> test hosts are excluded from real-world readiness
              counts. Your contributed rows:{" "}
              <strong className="font-mono-ledger text-[var(--ink)]">
                {overview.consent.userSampleCount}
              </strong>
              .
            </p>
          </div>

          {signedIn ? (
            <div className="flex flex-wrap gap-2">
              {overview.consent.optedIn ? (
                <>
                  <LedgerButton
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void runSelfBackfill()}
                  >
                    Snapshot My Completed Audits
                  </LedgerButton>
                  <LedgerButton
                    variant="primary"
                    disabled={busy}
                    onClick={() => void updateConsent(false, true)}
                  >
                    Opt Out &amp; Purge My Data
                  </LedgerButton>
                </>
              ) : (
                <LedgerButton
                  variant="primary"
                  disabled={busy}
                  onClick={() => void updateConsent(true, false)}
                >
                  Opt In to Anonymized Collection
                </LedgerButton>
              )}
            </div>
          ) : (
            <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
              Sign in on /sign-in to manage consent preferences.
            </span>
          )}
        </div>

        {statusMessage && (
          <div
            role="status"
            className="border bg-[var(--paper-elevated)] px-3 py-2 font-mono-ledger text-xs"
          >
            {statusMessage}
          </div>
        )}
      </div>

      {viewMode === "simple" && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
            {overview.biasReport.realHostsCount} real hosts ·{" "}
            {overview.biasReport.optedInUsersCount} opted-in accounts ·{" "}
            {overview.features.length} candidate models tracked
          </span>
          <button
            type="button"
            aria-expanded={showReadinessDetails}
            onClick={() => setShowReadinessDetails((prev) => !prev)}
            className="border border-[var(--ink)]/50 bg-[var(--paper)] px-2.5 py-1 font-mono-ledger text-[11px] uppercase hover:border-[var(--ink)] cursor-pointer"
          >
            {showReadinessDetails
              ? "Hide dataset & model metrics ▴"
              : "Dataset readiness & model metrics ▾"}
          </button>
        </div>
      )}

      {(viewMode === "developer" || showReadinessDetails) && (
        <>
          {/* Live Bias & Quality Telemetry Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 border bg-[var(--paper)] font-mono-ledger text-xs">
            <div className="p-3 border-b sm:border-b-0 sm:border-r">
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                Opted-In Accounts
              </span>
              <span className="text-base font-semibold tabular-nums">
                {overview.biasReport.optedInUsersCount}
              </span>
            </div>
            <div className="p-3 border-b sm:border-b-0 sm:border-r">
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                Real Distinct Hosts
              </span>
              <span className="text-base font-semibold tabular-nums">
                {overview.biasReport.realHostsCount}
              </span>
            </div>
            <div className="p-3 border-r">
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                Excluded Local/Test
              </span>
              <span className="text-base font-semibold tabular-nums">
                {overview.biasReport.excludedSyntheticSamplesCount}
              </span>
            </div>
            <div className="p-3 border-r">
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                CWV Coverage
              </span>
              <span className="text-base font-semibold tabular-nums">
                {Math.round(overview.biasReport.cwvCoverageRatio * 100)}%
              </span>
            </div>
            <div className="p-3">
              <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                Feedback (+/-)
              </span>
              <span className="text-base font-semibold tabular-nums">
                {overview.biasReport.feedbackPositiveCount} /{" "}
                {overview.biasReport.feedbackNegativeCount}
              </span>
            </div>
          </div>

          {/* Per-Feature Data Gate & Model Registry Status Table */}
          <div className="overflow-x-auto border bg-[var(--paper)]">
            <table className="w-full border-collapse text-left font-mono-ledger text-xs">
              <thead>
                <tr className="border-b bg-[var(--paper-elevated)] text-[10px] uppercase">
                  <th className="py-2 px-3 border-r">MODEL / FEATURE</th>
                  <th className="py-2 px-3 border-r text-right">REAL HOSTS</th>
                  <th className="py-2 px-3 border-r text-right">CONSENTED SAMPLES</th>
                  <th className="py-2 px-3 border-r">SIMPLE BASELINE</th>
                  <th className="py-2 px-3">REGISTRY STATE</th>
                </tr>
              </thead>
              <tbody>
                {overview.features.map((feat) => {
                  const reg = overview.models.find((m) => m.modelKey === feat.modelKey);
                  return (
                    <tr
                      key={feat.modelKey}
                      className="border-b last:border-b-0 align-top"
                    >
                      <td className="py-2.5 px-3 border-r">
                        <span className="font-semibold text-[var(--ink)] block">
                          {feat.label}
                        </span>
                        <span className="text-[10px] text-[var(--ink-muted)]">
                          {feat.agreedMetricName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 border-r text-right tabular-nums whitespace-nowrap">
                        {feat.currentRealHosts.toLocaleString()} /{" "}
                        {feat.minRealHosts.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 border-r text-right tabular-nums whitespace-nowrap">
                        {feat.currentSamples.toLocaleString()} /{" "}
                        {feat.minSamples.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 border-r text-[11px] text-[var(--ink-muted)]">
                        {feat.baselineName}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-block border border-dashed border-[var(--signal)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--signal)]">
                          {(reg?.status ?? "not_released").replace("_", " ")} ·{" "}
                          {reg?.killSwitchEngaged === false
                            ? "SWITCH READY"
                            : "OFF SWITCH ON"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
