"use client";

import Link from "next/link";
import { MlPredictionPlaceholder } from "@/components/MlPredictionPlaceholder";
import { LedgerTable, type LedgerColumn } from "@/components/ledger/LedgerDataDisplay";
import { SampleBanner } from "@/components/ledger/LedgerPrimitives";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";

export interface HistoryPoint {
  id: string;
  label: string;
  dateLabel: string;
  targetUrl: string;
  status: string;
  score: number | null;
  pagesCrawled: number;
  scoringVersion: string;
  lighthouseVersion: string;
  versionChanged: boolean;
  versionChangeNote: string | null;
  isSamplePoint?: boolean;
}

export function HistoryTrendClient({
  points,
  isSample,
}: {
  points: HistoryPoint[];
  isSample: boolean;
}) {
  const measured = points.filter((p) => p.score !== null);

  // SVG hairline coordinates
  const width = 760;
  const height = 220;
  const padLeft = 42;
  const padRight = 32;
  const padTop = 26;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const coords = points.map((pt, idx) => {
    const x =
      points.length <= 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (points.length - 1)) * plotW;
    const y =
      pt.score !== null
        ? padTop + ((100 - pt.score) / 100) * plotH
        : padTop + plotH / 2;
    return { ...pt, x, y };
  });

  const polylinePoints = coords
    .filter((c) => c.score !== null)
    .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");

  const columns: LedgerColumn<HistoryPoint>[] = [
    {
      key: "date",
      header: "Date / Run",
      render: (r) => (
        <div className="font-mono-ledger text-xs">
          <span className="font-semibold block">{r.label}</span>
          <span className="text-[11px] text-[var(--ink-muted)]">{r.dateLabel}</span>
        </div>
      ),
    },
    {
      key: "score",
      header: "Health Score",
      align: "right",
      render: (r) => (
        <span className="ledger-numeral text-sm font-semibold tabular-nums">
          {r.score !== null ? `${r.score}/100` : "—"}
        </span>
      ),
    },
    {
      key: "pages",
      header: "Pages",
      align: "right",
      render: (r) => (
        <span className="font-mono-ledger text-xs tabular-nums">{r.pagesCrawled}</span>
      ),
    },
    {
      key: "versions",
      header: "Engine & Lighthouse Versions",
      render: (r) => (
        <div className="space-y-0.5 font-mono-ledger text-xs">
          <span>
            {r.scoringVersion} · LH {r.lighthouseVersion}
          </span>
          {r.versionChanged && r.versionChangeNote && (
            <span className="block text-[11px] text-[var(--signal)] font-semibold">
              VERSION SHIFT: {r.versionChangeNote}
            </span>
          )}
        </div>
      ),
    },
    {
      key: "action",
      header: "Sheet",
      align: "right",
      render: (r) =>
        r.isSamplePoint ? (
          <Link
            href="/overview"
            className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
          >
            Overview
          </Link>
        ) : (
          <Link
            href={`/overview?auditId=${encodeURIComponent(r.id)}`}
            className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
          >
            Open Run →
          </Link>
        ),
    },
  ];

  const versionShifts = coords.filter((c) => c.versionChanged);

  return (
    <div className="space-y-8">
      {isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta="SAMPLE TREND LEDGER · 4 HISTORICAL RUNS WITH VERSION CHANGE MARKERS"
        />
      )}

      <section
        aria-labelledby="history-heading"
        className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
      >
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            06 // SCORE HISTORY &amp; ENGINE TIMELINE
          </p>
          <h1
            id="history-heading"
            className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight"
          >
            Score Over Time
          </h1>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
            Tracks composite health score across runs. Dashed hairline annotations mark
            where scoring rules or Lighthouse versions changed so score jumps are never
            misread.
          </p>
        </div>

        <Link
          href="/compare"
          className="ledger-btn border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)] shrink-0"
        >
          Compare Two Runs
        </Link>
      </section>

      {/* Hairline SVG Trend Chart with direct labels & version annotations */}
      <section
        aria-labelledby="trend-chart-heading"
        className="border bg-[var(--paper)] p-5 rounded-[2px] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="trend-chart-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            HEALTH SCORE TRAJECTORY ({measured.length} MEASURED RUNS)
          </h2>
          <div className="flex items-center gap-4 font-mono-ledger text-[11px] text-[var(--ink-muted)]">
            <span>● Score (0–100)</span>
            <span className="text-[var(--signal)]">
              ┆ Engine/Lighthouse Version Change
            </span>
          </div>
        </div>

        <div
          className="w-full overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label="Score over time chart"
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`Line chart of inspection health score across ${points.length} runs`}
            className="w-full min-w-[480px] h-auto block"
          >
            {[0, 25, 50, 75, 100].map((tick) => {
              const y = padTop + ((100 - tick) / 100) * plotH;
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke="var(--rule)"
                    strokeWidth="1"
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 3}
                    textAnchor="end"
                    fill="var(--ink-muted)"
                    fontSize="10"
                    className="font-mono-ledger"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {/* Dashed vertical annotations for version changes */}
            {versionShifts.map((shift) => (
              <g key={`ver-${shift.id}`}>
                <line
                  x1={shift.x}
                  y1={padTop}
                  x2={shift.x}
                  y2={padTop + plotH}
                  stroke="var(--signal)"
                  strokeWidth="1.25"
                  strokeDasharray="4 3"
                />
                <text
                  x={shift.x}
                  y={padTop - 8}
                  textAnchor="middle"
                  fill="var(--signal)"
                  fontSize="9.5"
                  fontWeight="600"
                  className="font-mono-ledger"
                >
                  {shift.scoringVersion}
                </text>
              </g>
            ))}

            {polylinePoints && (
              <polyline
                fill="none"
                stroke="var(--ink)"
                strokeWidth="1.5"
                points={polylinePoints}
              />
            )}

            {coords.map((pt) => (
              <g key={pt.id}>
                {pt.score !== null && (
                  <>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r="4"
                      fill="var(--paper)"
                      stroke="var(--ink)"
                      strokeWidth="1.5"
                    />
                    <text
                      x={pt.x}
                      y={pt.y - 10}
                      textAnchor="middle"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="600"
                      className="font-mono-ledger"
                    >
                      {pt.score}
                    </text>
                  </>
                )}
                <text
                  x={pt.x}
                  y={height - 10}
                  textAnchor="middle"
                  fill="var(--ink-muted)"
                  fontSize="10"
                  className="font-mono-ledger"
                >
                  {pt.label}
                </text>
              </g>
            ))}
          </svg>
        </div>

        {versionShifts.length > 0 && (
          <div className="border-t pt-3 space-y-1">
            {versionShifts.map((s) => (
              <p
                key={`note-${s.id}`}
                className="font-mono-ledger text-xs text-[var(--signal)]"
              >
                {s.label}: {s.versionChangeNote}
              </p>
            ))}
          </div>
        )}
      </section>

      <MlPredictionPlaceholder
        modelKey="anomaly_detector"
        baselineNote={
          measured.length < 10
            ? `Site has ${measured.length}/10 measured runs required even for rolling-median baseline z-scores.`
            : "Rolling Median + MAD robust Z-score baseline available; ML model unreleased."
        }
      />

      <LedgerTable
        caption="Historical inspection runs and version annotations"
        columns={columns}
        rows={points}
        rowKey={(r) => r.id}
      />
    </div>
  );
}
