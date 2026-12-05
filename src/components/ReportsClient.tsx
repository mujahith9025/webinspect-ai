"use client";

import { useMemo, useState } from "react";
import { ExecutiveSummaryPanel } from "@/components/ExecutiveSummaryPanel";
import { LedgerTabs, LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  LedgerButton,
  LedgerWordmark,
  NotMeasuredBadge,
} from "@/components/ledger/LedgerPrimitives";
import type { AuditRecord } from "@/features/crawler/jobs";
import type { ReportShareSummary } from "@/features/reports/shares";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import type { InspectionRunSummary } from "@/types/inspection";

interface CreatedShareResponse {
  ok: boolean;
  share?: ReportShareSummary;
  sharePath?: string;
  happened?: string;
}

export function ReportsClient({
  run,
  audit,
  isSample,
  initialShares = [],
}: {
  run: InspectionRunSummary;
  audit: AuditRecord | null;
  isSample: boolean;
  initialShares?: ReportShareSummary[];
}) {
  const [activeTab, setActiveTab] = useState("cover");
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [shares, setShares] = useState<ReportShareSummary[]>(initialShares);
  const [shareLabel, setShareLabel] = useState("Private client review link");
  const [expiresInHours, setExpiresInHours] = useState(168);
  const [includeAiInShare, setIncludeAiInShare] = useState(true);
  const [creatingShare, setCreatingShare] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [latestCreatedUrl, setLatestCreatedUrl] = useState<string | null>(null);

  const isPersisted = !isSample && Boolean(audit?.id);

  const markdownSummary = useMemo(() => {
    const lines = [
      `# WebInspect AI — Archival Inspection Report`,
      `- Mode: ${isSample ? LEDGER_STATE_COPY.sampleStamp : "PERSISTED AUDIT DOSSIER"}`,
      `- Target: ${run.targetUrl}`,
      `- Run ID: ${run.id}`,
      `- Overall Measured Score: ${run.overallScore ?? "Not measured"}/100`,
      "",
      "## Weighted Layers",
      ...run.categories.map(
        (c) =>
          `- ${c.label} (${c.weight}%): ${
            c.status === "measured" ? `${c.score}/100` : "NOT MEASURED"
          }`
      ),
      "",
      "## Recorded Findings",
      ...run.findings.map(
        (f) =>
          `- [${f.severity.toUpperCase()}] ${f.ruleId} (${f.pageUrl}): ${f.evidence}`
      ),
    ];
    return lines.join("\n");
  }, [isSample, run]);

  const jsonPreview = useMemo(
    () => (activeTab === "json" ? JSON.stringify(run, null, 2) : ""),
    [activeTab, run]
  );

  async function copyContent(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setToastMessage(`${label} copied to clipboard.`);
    } catch {
      setToastMessage(`${label} is ready in the block below.`);
    }
  }

  async function handleCreateShare() {
    if (!audit?.id || isSample) return;
    setCreatingShare(true);
    try {
      const res = await fetch("/api/reports/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auditId: audit.id,
          label: shareLabel.trim() || "Private client review link",
          expiresInHours,
          includeAi: includeAiInShare,
        }),
      });
      const data = (await res.json()) as CreatedShareResponse;
      if (!res.ok || !data.ok || !data.share || !data.sharePath) {
        setToastMessage(data.happened ?? "Unable to create private share link.");
        return;
      }

      const absoluteUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}${data.sharePath}`
          : data.sharePath;

      setShares((prev) => [data.share!, ...prev]);
      setLatestCreatedUrl(absoluteUrl);
      setToastMessage("Private noindex share link created.");
    } catch {
      setToastMessage("Network error while creating share link.");
    } finally {
      setCreatingShare(false);
    }
  }

  async function handleRevokeShare(shareId: string) {
    setRevokingId(shareId);
    try {
      const res = await fetch(`/api/reports/share/${shareId}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        revokedAt?: string;
        happened?: string;
      };
      if (!res.ok || !data.ok) {
        setToastMessage(data.happened ?? "Could not revoke share link.");
        return;
      }
      setShares((prev) =>
        prev.map((s) =>
          s.id === shareId
            ? {
                ...s,
                revokedAt: data.revokedAt ?? "revoked",
                status: "revoked",
              }
            : s
        )
      );
      setToastMessage("Share link revoked — further access is blocked immediately.");
    } catch {
      setToastMessage("Network error while revoking share link.");
    } finally {
      setRevokingId(null);
    }
  }

  const issuedLabel = audit?.completed_at
    ? audit.completed_at.replace("T", " ").slice(0, 16) + " UTC"
    : "SAMPLE FIXTURE";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <LedgerButton
          variant="secondary"
          onClick={() => copyContent(markdownSummary, "Markdown ledger")}
        >
          Copy Markdown
        </LedgerButton>
        <LedgerButton
          variant="secondary"
          onClick={() =>
            copyContent(jsonPreview || JSON.stringify(run, null, 2), "JSON payload")
          }
        >
          Copy JSON
        </LedgerButton>
        {isPersisted && audit ? (
          <a
            href={`/api/reports/${audit.id}/pdf`}
            download
            className="ledger-btn border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:opacity-90 inline-flex items-center"
          >
            Download B&amp;W PDF Report
          </a>
        ) : (
          <LedgerButton onClick={() => window.print()}>Print / Save PDF</LedgerButton>
        )}
      </div>

      <ExecutiveSummaryPanel auditId={audit?.id} isPersisted={isPersisted} />

      <LedgerTabs
        ariaLabel="Report export format"
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: "cover",
            label: "Archival Cover & Share",
            content: (
              <div className="space-y-6">
                <article
                  aria-label="Printable inspection ledger cover"
                  className="border-2 border-[var(--ink)] bg-[var(--paper)] p-6 sm:p-10 space-y-8"
                >
                  <header className="flex flex-col gap-4 border-b-2 border-[var(--ink)] pb-6 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-2">
                      <LedgerWordmark />
                      <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--signal)]">
                        {isSample
                          ? LEDGER_STATE_COPY.sampleStamp
                          : "PERSISTED INSPECTION LEDGER REPORT"}
                      </p>
                    </div>
                    <div className="font-mono-ledger text-xs sm:text-right text-[var(--ink-muted)] space-y-1">
                      <p>CERTIFICATE // {run.id.toUpperCase()}</p>
                      <p>ISSUED: {issuedLabel}</p>
                      <p>WEIGHT MODEL: 25·25·20·10·10·10</p>
                    </div>
                  </header>

                  <div className="grid grid-cols-1 gap-8 md:grid-cols-12 items-end border-b pb-8">
                    <div className="md:col-span-8 space-y-2">
                      <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                        INSPECTED ORIGIN
                      </p>
                      <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight font-mono-ledger break-all">
                        {run.targetUrl}
                      </h2>
                      <p className="text-sm text-[var(--ink-muted)] max-w-[55ch]">
                        Archival dossier covering {run.pages.length} sampled page(s) and{" "}
                        {run.findings.length} recorded findings. Export includes B&amp;W
                        print cover, weighted scores, method, Fix First queue, evidence,
                        and scope limitations.
                      </p>
                    </div>

                    <div className="md:col-span-4 border p-4 bg-[var(--paper-elevated)]">
                      <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                        MEASURED SITE CORE
                      </p>
                      <p className="ledger-numeral mt-1 text-4xl font-semibold">
                        {run.overallScore ?? "—"}
                        <span className="text-base font-normal text-[var(--ink-muted)]">
                          /100
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {run.categories.map((cat) => (
                      <div
                        key={cat.category}
                        className="border p-4 bg-[var(--paper)] flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-medium">{cat.label}</span>
                          <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                            {cat.weight}%
                          </span>
                        </div>
                        {cat.status === "measured" ? (
                          <p className="ledger-numeral text-2xl font-semibold">
                            {cat.score}/100
                          </p>
                        ) : (
                          <NotMeasuredBadge />
                        )}
                      </div>
                    ))}
                  </div>

                  <footer className="border-t pt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between font-mono-ledger text-xs text-[var(--ink-muted)]">
                    <span>PRIVATE BY DEFAULT · B&amp;W PRINT CALIBRATED</span>
                    <span>UNMEASURED RULES NEVER REPORT AS PASSED</span>
                  </footer>
                </article>

                {/* Private, Revocable, Expiring Web Report Shares */}
                <section
                  aria-label="Private web report share links"
                  className="border bg-[var(--paper-elevated)] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                    <div>
                      <p className="font-mono-ledger text-xs uppercase tracking-widest font-semibold">
                        PRIVATE SHARE LINKS (NOINDEX)
                      </p>
                      <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                        Reports are private by default. Shared links carry explicit{" "}
                        <code>noindex, nofollow</code> directives and can be revoked
                        immediately.
                      </p>
                    </div>
                  </div>

                  {!isPersisted ? (
                    <p className="text-xs text-[var(--ink-muted)]">
                      Inspect a live website to issue expiring, revocable share links.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
                        <div className="sm:col-span-5 space-y-1">
                          <label
                            htmlFor="share-label-input"
                            className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] block"
                          >
                            Link label
                          </label>
                          <input
                            id="share-label-input"
                            type="text"
                            value={shareLabel}
                            onChange={(e) => setShareLabel(e.target.value)}
                            maxLength={110}
                            className="ledger-focus w-full border bg-[var(--paper)] px-2.5 py-1.5 text-xs font-mono-ledger rounded-[2px]"
                          />
                        </div>

                        <div className="sm:col-span-3 space-y-1">
                          <label
                            htmlFor="share-expiry-select"
                            className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] block"
                          >
                            Expires in
                          </label>
                          <select
                            id="share-expiry-select"
                            value={expiresInHours}
                            onChange={(e) => setExpiresInHours(Number(e.target.value))}
                            className="ledger-focus w-full border bg-[var(--paper)] px-2.5 py-1.5 text-xs font-mono-ledger rounded-[2px]"
                          >
                            <option value={24}>24 hours</option>
                            <option value={168}>7 days</option>
                            <option value={720}>30 days</option>
                          </select>
                        </div>

                        <div className="sm:col-span-2 flex items-center gap-2 pb-1.5">
                          <input
                            id="share-include-ai"
                            type="checkbox"
                            checked={includeAiInShare}
                            onChange={(e) => setIncludeAiInShare(e.target.checked)}
                          />
                          <label
                            htmlFor="share-include-ai"
                            className="font-mono-ledger text-xs"
                          >
                            Include AI summary
                          </label>
                        </div>

                        <div className="sm:col-span-2">
                          <LedgerButton
                            className="px-2.5 py-1 text-xs"
                            disabled={creatingShare}
                            onClick={handleCreateShare}
                          >
                            {creatingShare ? "Issuing..." : "Create Share Link"}
                          </LedgerButton>
                        </div>
                      </div>

                      {latestCreatedUrl && (
                        <div className="border-2 border-[var(--ink)] bg-[var(--paper)] p-3 space-y-1.5">
                          <p className="font-mono-ledger text-[10px] uppercase text-[var(--signal)] font-semibold">
                            COPY NOW — SECRET TOKEN SHOWN ONCE
                          </p>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <a
                              href={latestCreatedUrl}
                              className="font-mono-ledger text-xs underline break-all"
                            >
                              {latestCreatedUrl}
                            </a>
                            <LedgerButton
                              className="px-2.5 py-1 text-xs"
                              variant="secondary"
                              onClick={() => copyContent(latestCreatedUrl, "Share URL")}
                            >
                              Copy URL
                            </LedgerButton>
                          </div>
                        </div>
                      )}

                      {shares.length > 0 && (
                        <div className="border bg-[var(--paper)] divide-y">
                          {shares.map((s) => (
                            <div
                              key={s.id}
                              className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="space-y-0.5">
                                <p className="font-medium">{s.label}</p>
                                <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                                  Status: {s.status.toUpperCase()} · Views:{" "}
                                  {s.accessCount} · Expires: {s.expiresAt.slice(0, 10)}
                                </p>
                              </div>

                              {s.status === "active" ? (
                                <LedgerButton
                                  className="px-2.5 py-1 text-xs"
                                  variant="secondary"
                                  disabled={revokingId === s.id}
                                  onClick={() => handleRevokeShare(s.id)}
                                >
                                  {revokingId === s.id ? "Revoking..." : "Revoke Link"}
                                </LedgerButton>
                              ) : (
                                <span className="font-mono-ledger text-[11px] uppercase text-[var(--signal)]">
                                  {s.status}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </section>
              </div>
            ),
          },
          {
            id: "markdown",
            label: "Markdown Ledger",
            content: (
              <pre
                tabIndex={0}
                className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto font-mono-ledger text-xs leading-relaxed"
              >
                {markdownSummary}
              </pre>
            ),
          },
          {
            id: "json",
            label: "JSON Payload",
            content: (
              <pre
                tabIndex={0}
                className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto max-h-[540px] font-mono-ledger text-xs leading-relaxed"
              >
                {jsonPreview}
              </pre>
            ),
          },
        ]}
      />

      <LedgerToast
        open={toastMessage !== null}
        message={toastMessage ?? ""}
        onDismiss={() => setToastMessage(null)}
      />
    </div>
  );
}
