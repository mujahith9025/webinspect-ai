"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PageField } from "@/components/PageField";
import { LedgerTable, type LedgerColumn } from "@/components/ledger/LedgerDataDisplay";
import {
  EmptyState,
  ErrorState,
  LedgerButton,
  LoadingState,
  NotMeasuredBadge,
  PartialState,
  SampleBanner,
} from "@/components/ledger/LedgerPrimitives";
import {
  LEDGER_ERRORS,
  LEDGER_STATE_COPY,
  validatePublicUrlInput,
  type MicrocopyNotice,
} from "@/lib/microcopy";
import { SAMPLE_ORIGIN, SAMPLE_PAGES } from "@/lib/sample-report";
import type { CrawledPageSummary, PageCrawlStatus } from "@/types/inspection";

type AuditPreviewStage = "idle" | "validating" | "crawling" | "partial" | "error";

interface StageLogEntry {
  step: string;
  phase: string;
  status: string;
  detail: string;
}

const STAGE_OPTIONS: { id: AuditPreviewStage; label: string }[] = [
  { id: "crawling", label: "Crawling (14/24)" },
  { id: "partial", label: "Partial (Completed)" },
  { id: "validating", label: "Validating URL" },
  { id: "idle", label: "Idle" },
  { id: "error", label: "Error (Robots / 403)" },
];

const LOG_COLUMNS: LedgerColumn<StageLogEntry>[] = [
  {
    key: "step",
    header: "Stage",
    render: (row) => (
      <span className="font-mono-ledger text-xs font-medium">{row.step}</span>
    ),
  },
  {
    key: "phase",
    header: "Worker",
    render: (row) => (
      <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
        {row.phase}
      </span>
    ),
  },
  {
    key: "status",
    header: "Outcome",
    render: (row) => (
      <span className="font-mono-ledger text-xs uppercase">{row.status}</span>
    ),
  },
  {
    key: "detail",
    header: "Notes",
    render: (row) => <span className="text-xs">{row.detail}</span>,
  },
];

function mapPagesForStage(stage: AuditPreviewStage): CrawledPageSummary[] {
  return SAMPLE_PAGES.map((page, index) => {
    if (stage === "idle") {
      return {
        ...page,
        status: "queued" as PageCrawlStatus,
        httpStatus: null,
        findingCount: 0,
        criticalCount: 0,
      };
    }
    if (stage === "validating") {
      return {
        ...page,
        status:
          index === 0 ? ("crawling" as PageCrawlStatus) : ("queued" as PageCrawlStatus),
        httpStatus: null,
        findingCount: 0,
        criticalCount: 0,
      };
    }
    if (stage === "crawling") {
      if (index < 12) return page;
      if (index < 15) {
        return {
          ...page,
          status: "crawling" as PageCrawlStatus,
          httpStatus: null,
        };
      }
      return {
        ...page,
        status: "queued" as PageCrawlStatus,
        httpStatus: null,
      };
    }
    if (stage === "error") {
      return {
        ...page,
        status:
          index < 2
            ? ("error" as PageCrawlStatus)
            : ("not_measured" as PageCrawlStatus),
        httpStatus: index < 2 ? 403 : null,
      };
    }
    return page;
  });
}

export function LiveAuditSimulator({ initialTarget }: { initialTarget?: string }) {
  const router = useRouter();
  const [urlInput, setUrlInput] = useState(initialTarget || SAMPLE_ORIGIN);
  const [stage, setStage] = useState<AuditPreviewStage>("crawling");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<MicrocopyNotice | null>(() => {
    const check = validatePublicUrlInput(initialTarget || SAMPLE_ORIGIN);
    return check.ok ? null : check.notice;
  });

  const [guestPending, setGuestPending] = useState(false);
  const [livePending, setLivePending] = useState(false);
  const [createdAuditId, setCreatedAuditId] = useState<string | null>(null);
  const [guestStatusText, setGuestStatusText] = useState<string | null>(null);
  const [guestNotice, setGuestNotice] = useState<MicrocopyNotice | null>(null);

  const stagePages = useMemo(() => mapPagesForStage(stage), [stage]);

  const stageLogs: StageLogEntry[] = useMemo(() => {
    if (stage === "idle") {
      return [
        {
          step: "01 Intake",
          phase: "URL Guard",
          status: "Waiting",
          detail: "Awaiting valid public http:// or https:// website URL.",
        },
      ];
    }
    if (stage === "validating") {
      return [
        {
          step: "01 Intake",
          phase: "SSRF & DNS Check",
          status: "Running",
          detail: `Verifying public IP resolution and robots.txt for ${urlInput.trim() || SAMPLE_ORIGIN}.`,
        },
      ];
    }
    if (stage === "error") {
      return [
        {
          step: "01 Intake",
          phase: "URL Guard",
          status: "Passed",
          detail: "Public host resolved and TLS handshake verified.",
        },
        {
          step: "02 Fetch",
          phase: "Crawler",
          status: "Blocked (403)",
          detail: LEDGER_ERRORS.CRAWL_DISALLOWED.happened,
        },
      ];
    }
    if (stage === "crawling") {
      return [
        {
          step: "01 Intake",
          phase: "URL Guard",
          status: "Passed",
          detail: "Public origin validated; sitemap discovered 24 URLs.",
        },
        {
          step: "02 Crawl",
          phase: "Page Worker",
          status: "12 Done / 3 Active",
          detail: "Extracting DOM selectors, headings, images, and canonical links.",
        },
        {
          step: "03 PSI",
          phase: "Vitals API",
          status: "Pending",
          detail: "Awaiting mobile & desktop PageSpeed Insights measurement.",
        },
      ];
    }
    return [
      {
        step: "01 Intake",
        phase: "URL Guard",
        status: "Passed",
        detail: "24 URLs discovered within allowed scope.",
      },
      {
        step: "02 Crawl",
        phase: "Static HTML",
        status: "22 Measured / 2 Blocked",
        detail:
          "/rss.xml (non-HTML) and /admin/preview (HTTP 403) stayed Not measured.",
      },
      {
        step: "03 Content",
        phase: "Copy Analyzer",
        status: "NOT MEASURED",
        detail: "Deferred to Phase 2; score omitted rather than coerced to passed.",
      },
    ];
  }, [stage, urlInput]);

  function handleInspectSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const res = validatePublicUrlInput(urlInput);
    if (!res.ok) {
      setValidationError(res.notice);
      setStage("error");
      return;
    }
    setValidationError(null);
    setStage("crawling");
  }

  async function handleStartGuestAudit() {
    const res = validatePublicUrlInput(urlInput);
    if (!res.ok) {
      setGuestNotice(res.notice);
      return;
    }

    setGuestPending(true);
    setGuestNotice(null);
    setGuestStatusText(null);
    try {
      const response = await fetch("/api/audits/guest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: res.normalizedUrl }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setGuestNotice({
          code: payload.error ?? "RATE_LIMIT_REACHED",
          happened: payload.happened ?? "Guest audit request was rejected.",
          nextAction:
            payload.nextAction ??
            "Sign in on /sign-in to claim guest data and continue.",
        });
        return;
      }

      setStage("validating");
      setCreatedAuditId(payload.audit.id as string);
      setGuestStatusText(
        `Guest audit ${payload.audit.id.slice(0, 8)} queued (10-page / depth-5 cap).`
      );
      router.push(`/audit/${payload.audit.id}`);
    } finally {
      setGuestPending(false);
    }
  }

  async function handleStartLiveAudit() {
    const res = validatePublicUrlInput(urlInput);
    if (!res.ok) {
      setValidationError(res.notice);
      setStage("error");
      return;
    }

    setLivePending(true);
    setValidationError(null);
    setGuestNotice(null);
    try {
      const memberResp = await fetch("/api/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: res.normalizedUrl }),
      });

      if (memberResp.status === 401) {
        await handleStartGuestAudit();
        return;
      }

      const payload = await memberResp.json();
      if (!memberResp.ok) {
        setValidationError({
          code: payload.error ?? "TARGET_BLOCKED_SSRF",
          happened: payload.happened ?? "Could not start live audit.",
          nextAction: payload.nextAction ?? "Verify target URL policy and try again.",
        });
        setStage("error");
        return;
      }

      router.push(`/audit/${payload.audit.id}`);
    } finally {
      setLivePending(false);
    }
  }

  return (
    <div className="space-y-8">
      <SampleBanner
        stamp={LEDGER_STATE_COPY.samplePreviewBanner}
        meta={`TARGET: ${urlInput.trim() || SAMPLE_ORIGIN} · PHASE 1 STATE SIMULATOR`}
      />

      <section aria-labelledby="live-audit-heading" className="border-b pb-6 space-y-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              01 // LIVE AUDIT TELEMETRY PREVIEW
            </p>
            <h1
              id="live-audit-heading"
              className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight"
            >
              Inspection Queue &amp; Crawl Stream
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Launch a live SSRF-guarded crawl (50 pages / depth 5 for members, 10 pages
              for guests) streamed via Supabase Realtime, or inspect simulator states
              below.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/overview"
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              View Overview Sheet
            </Link>
          </div>
        </div>

        <form
          onSubmit={handleInspectSubmit}
          noValidate
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <label
              htmlFor="audit-url-field"
              className="block font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)] mb-1.5"
            >
              Target Public URL
            </label>
            <input
              id="audit-url-field"
              type="url"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="https://example.com"
              className="w-full rounded-[2px] border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)]"
            />
          </div>
          <LedgerButton
            type="button"
            variant="primary"
            disabled={livePending || guestPending}
            onClick={handleStartLiveAudit}
          >
            {livePending ? "Starting Crawl..." : "Start Live Audit"}
          </LedgerButton>
          <LedgerButton type="submit" variant="secondary">
            Preview Run States
          </LedgerButton>
          <LedgerButton
            variant="secondary"
            disabled={guestPending || livePending}
            onClick={handleStartGuestAudit}
          >
            {guestPending ? "Queueing Guest..." : "Start Guest Audit (10p cap)"}
          </LedgerButton>
        </form>

        {guestNotice && (
          <ErrorState
            notice={guestNotice}
            action={
              <Link
                href="/sign-in"
                className="ledger-btn border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)]"
              >
                Sign In to Claim &amp; Continue
              </Link>
            }
          />
        )}

        {guestStatusText && (
          <div
            role="status"
            className="border border-[var(--ink)] bg-[var(--paper-elevated)] p-3 font-mono-ledger text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <span>{guestStatusText}</span>
            {createdAuditId && (
              <Link
                href={`/audit/${createdAuditId}`}
                className="underline underline-offset-4 font-semibold hover:text-[var(--signal)]"
              >
                Open Live Audit Stream
              </Link>
            )}
          </div>
        )}

        <div
          role="group"
          aria-label="Select inspection stage state"
          className="flex flex-wrap items-center gap-2 pt-1"
        >
          <span className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)] mr-1">
            Inspect State:
          </span>
          {STAGE_OPTIONS.map((opt) => {
            const active = stage === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setValidationError(null);
                  setStage(opt.id);
                }}
                className={`ledger-btn border px-2.5 py-1.5 font-mono-ledger text-xs ${
                  active
                    ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                    : "bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-elevated)]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {stage === "idle" && (
        <EmptyState
          title="No active inspection queued"
          description={LEDGER_STATE_COPY.emptyIdle}
          action={
            <LedgerButton onClick={() => setStage("crawling")}>
              Simulate Crawl Stream
            </LedgerButton>
          }
        />
      )}

      {stage === "validating" && (
        <LoadingState
          label="02 // VERIFYING PUBLIC HOST, DNS, AND ROBOTS POLICY"
          rows={3}
        />
      )}

      {stage === "partial" && (
        <PartialState
          measuredCount={5}
          totalCount={6}
          detail="Content & Structure analyzer is not yet enabled; unmeasured categories keep Not measured."
        />
      )}

      {stage === "error" && (
        <ErrorState
          notice={validationError ?? LEDGER_ERRORS.CRAWL_DISALLOWED}
          action={
            <LedgerButton
              variant="secondary"
              onClick={() => {
                setValidationError(null);
                setUrlInput(SAMPLE_ORIGIN);
                setStage("crawling");
              }}
            >
              Reset to Sample Target
            </LedgerButton>
          }
        />
      )}

      <section aria-labelledby="live-pagefield-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="live-pagefield-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            LIVE PAGE FIELD PROGRESSION (24 ROUTES)
          </h2>
          {stage === "crawling" && <NotMeasuredBadge label="3 IN FLIGHT" />}
        </div>

        <PageField
          pages={stagePages}
          selectedPath={selectedPath}
          onSelectPath={(path) =>
            setSelectedPath((prev) => (prev === path ? null : path))
          }
        />
      </section>

      <section aria-labelledby="stage-log-heading" className="space-y-3">
        <h2
          id="stage-log-heading"
          className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
        >
          DISPATCH &amp; ANALYZER LOG
        </h2>
        <LedgerTable
          caption="Inspection pipeline stage status log"
          columns={LOG_COLUMNS}
          rows={stageLogs}
          rowKey={(row) => `${row.step}-${row.phase}`}
        />
      </section>
    </div>
  );
}
