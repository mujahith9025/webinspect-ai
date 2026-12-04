"use client";

import { useMemo, useState } from "react";
import { NotMeasuredBadge } from "@/components/ledger/LedgerPrimitives";
import type { PerfStrategy } from "@/analyzers/types";
import type { PersistedPerformanceMetricRow } from "@/features/crawler/jobs";

interface ScaleSpec {
  id: string;
  label: string;
  value: number | null;
  unit: "s" | "ms" | "cls";
  goodMax: number;
  poorMin: number;
  scaleMax: number;
  format: (v: number) => string;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatMs(ms: number): string {
  return `${Math.round(ms)}ms`;
}

function formatCls(cls: number): string {
  return cls.toFixed(3);
}

function rateMetric(
  value: number,
  goodMax: number,
  poorMin: number
): "good" | "needs_improvement" | "poor" {
  if (value <= goodMax) return "good";
  if (value > poorMin) return "poor";
  return "needs_improvement";
}

function RuledScaleRow({ spec }: { spec: ScaleSpec }) {
  const goodPct = Math.min(100, Math.max(5, (spec.goodMax / spec.scaleMax) * 100));
  const poorStartPct = Math.min(
    95,
    Math.max(goodPct + 5, (spec.poorMin / spec.scaleMax) * 100)
  );
  const needsWidthPct = poorStartPct - goodPct;

  const valuePct =
    spec.value !== null
      ? Math.min(98.5, Math.max(1.5, (spec.value / spec.scaleMax) * 100))
      : null;

  const rating =
    spec.value !== null ? rateMetric(spec.value, spec.goodMax, spec.poorMin) : null;

  return (
    <div className="space-y-1.5 py-2 border-b last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono-ledger text-xs font-semibold uppercase tracking-wider text-[var(--ink)]">
            {spec.label}
          </span>
          {rating && (
            <span
              className={`font-mono-ledger text-[10px] uppercase px-1.5 py-0.5 rounded-[2px] border ${
                rating === "good"
                  ? "border-[var(--ink)] text-[var(--ink)] bg-[var(--paper-elevated)]"
                  : rating === "poor"
                    ? "border-[var(--signal)] text-[var(--signal)] bg-[var(--paper-elevated)] font-semibold"
                    : "border-[var(--ink-muted)] text-[var(--ink)]"
              }`}
            >
              {rating === "good" ? "GOOD" : rating === "poor" ? "POOR" : "NEEDS WORK"}
            </span>
          )}
        </div>

        <span className="font-mono-ledger text-sm font-semibold tabular-nums">
          {spec.value !== null ? spec.format(spec.value) : "Not measured"}
        </span>
      </div>

      {/* Ruled threshold scale bar with ticks */}
      <div className="relative pt-2 pb-4" aria-hidden="true">
        <div className="relative h-2.5 w-full rounded-[1px] border border-[var(--ink)] bg-[var(--paper)] overflow-hidden flex">
          <div
            style={{ width: `${goodPct}%` }}
            className="h-full bg-[var(--paper-elevated)] border-r border-[var(--ink)]"
            title={`Good <= ${spec.format(spec.goodMax)}`}
          />
          <div
            style={{ width: `${needsWidthPct}%` }}
            className="h-full bg-[#EFE7D6] border-r border-[var(--ink)]"
            title={`Needs improvement <= ${spec.format(spec.poorMin)}`}
          />
          <div
            style={{ width: `${Math.max(0, 100 - poorStartPct)}%` }}
            className="h-full bg-[#F7E0D8]"
            title={`Poor > ${spec.format(spec.poorMin)}`}
          />
        </div>

        {/* Needle / position marker */}
        {valuePct !== null && (
          <div
            style={{ left: `${valuePct}%` }}
            className="absolute top-0.5 -translate-x-1/2 flex flex-col items-center"
          >
            <span className="h-5 w-[2px] bg-[var(--signal)] block" />
          </div>
        )}

        {/* Ruled threshold tick labels */}
        <div className="relative mt-1 h-3.5 font-mono-ledger text-[10px] text-[var(--ink-muted)] tabular-nums">
          <span className="absolute left-0">0</span>
          <span
            style={{ left: `${goodPct}%` }}
            className="absolute -translate-x-1/2 whitespace-nowrap"
          >
            {spec.format(spec.goodMax)}
          </span>
          <span
            style={{ left: `${poorStartPct}%` }}
            className="absolute -translate-x-1/2 whitespace-nowrap"
          >
            {spec.format(spec.poorMin)}
          </span>
          <span className="absolute right-0">{spec.format(spec.scaleMax)}</span>
        </div>
      </div>
    </div>
  );
}

export function CwvRuledScales({
  metrics,
}: {
  metrics: PersistedPerformanceMetricRow[];
}) {
  const [strategy, setStrategy] = useState<PerfStrategy>("mobile");
  const urls = useMemo(
    () => Array.from(new Set(metrics.map((m) => m.target_url))),
    [metrics]
  );
  const [selectedUrl, setSelectedUrl] = useState<string>("");

  const activeUrl =
    selectedUrl && urls.includes(selectedUrl) ? selectedUrl : (urls[0] ?? "");

  const row = useMemo(() => {
    return (
      metrics.find((m) => m.target_url === activeUrl && m.strategy === strategy) ??
      metrics.find((m) => m.strategy === strategy) ??
      metrics[0] ??
      null
    );
  }, [metrics, activeUrl, strategy]);

  if (!row) {
    return (
      <section
        aria-labelledby="cwv-heading"
        className="border bg-[var(--paper)] p-5 rounded-[2px] space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="cwv-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            CORE WEB VITALS &amp; LIGHTHOUSE TELEMETRY
          </h2>
          <NotMeasuredBadge label="PSI TELEMETRY: NOT MEASURED" />
        </div>
        <p className="text-sm text-[var(--ink-muted)]">
          No PageSpeed Insights runs were recorded for this inspection. Lab Core Web
          Vitals and real-user CrUX metrics are explicitly marked unmeasured rather than
          synthesized.
        </p>
      </section>
    );
  }

  const labSpecs: ScaleSpec[] = [
    {
      id: "lab-lcp",
      label: "LCP · Largest Contentful Paint (Lab)",
      value: row.lab_lcp_ms,
      unit: "s",
      goodMax: 2500,
      poorMin: 4000,
      scaleMax: 6000,
      format: formatSeconds,
    },
    {
      id: "lab-cls",
      label: "CLS · Cumulative Layout Shift (Lab)",
      value: row.lab_cls,
      unit: "cls",
      goodMax: 0.1,
      poorMin: 0.25,
      scaleMax: 0.5,
      format: formatCls,
    },
    {
      id: "lab-tbt",
      label: "TBT · Total Blocking Time (Lab)",
      value: row.lab_tbt_ms,
      unit: "ms",
      goodMax: 200,
      poorMin: 600,
      scaleMax: 1200,
      format: formatMs,
    },
    {
      id: "lab-fcp",
      label: "FCP · First Contentful Paint (Lab)",
      value: row.lab_fcp_ms,
      unit: "s",
      goodMax: 1800,
      poorMin: 3000,
      scaleMax: 5000,
      format: formatSeconds,
    },
    {
      id: "lab-si",
      label: "SI · Speed Index (Lab)",
      value: row.lab_speed_index_ms,
      unit: "s",
      goodMax: 3400,
      poorMin: 5800,
      scaleMax: 8000,
      format: formatSeconds,
    },
  ];

  const fieldSpecs: ScaleSpec[] = [
    {
      id: "field-lcp",
      label: "LCP · Real-User p75 (CrUX Field)",
      value: row.field_lcp_ms,
      unit: "s",
      goodMax: 2500,
      poorMin: 4000,
      scaleMax: 6000,
      format: formatSeconds,
    },
    {
      id: "field-inp",
      label: "INP · Interaction to Next Paint p75 (CrUX Field)",
      value: row.field_inp_ms,
      unit: "ms",
      goodMax: 200,
      poorMin: 500,
      scaleMax: 800,
      format: formatMs,
    },
    {
      id: "field-cls",
      label: "CLS · Real-User p75 (CrUX Field)",
      value: row.field_cls,
      unit: "cls",
      goodMax: 0.1,
      poorMin: 0.25,
      scaleMax: 0.5,
      format: formatCls,
    },
  ];

  return (
    <section
      aria-labelledby="cwv-heading"
      className="border bg-[var(--paper)] p-5 rounded-[2px] space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b pb-4">
        <div className="space-y-1">
          <h2
            id="cwv-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            CORE WEB VITALS // LAB vs REAL-USER FIELD LEDGER
          </h2>
          <p className="font-mono-ledger text-xs text-[var(--ink)] tabular-nums">
            {row.lighthouse_version
              ? `LIGHTHOUSE v${row.lighthouse_version}`
              : "LIGHTHOUSE VERSION NOT REPORTED"}{" "}
            · SOURCE: {row.source.toUpperCase()}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {urls.length > 1 && (
            <label className="font-mono-ledger text-xs flex items-center gap-1.5">
              <span className="text-[var(--ink-muted)]">URL:</span>
              <select
                value={activeUrl}
                onChange={(e) => setSelectedUrl(e.target.value)}
                className="border border-[var(--ink)] bg-[var(--paper-elevated)] px-2 py-1 text-xs rounded-[2px] max-w-[220px]"
              >
                {urls.map((u) => {
                  let label = u;
                  try {
                    label = new URL(u).pathname || "/";
                  } catch {
                    label = u;
                  }
                  return (
                    <option key={u} value={u}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </label>
          )}

          <div
            role="group"
            aria-label="PageSpeed Insights viewport strategy"
            className="inline-flex border border-[var(--ink)] rounded-[2px] overflow-hidden"
          >
            {(["mobile", "desktop"] as const).map((strat) => (
              <button
                key={strat}
                type="button"
                onClick={() => setStrategy(strat)}
                aria-pressed={strategy === strat}
                className={`px-3 py-1 font-mono-ledger text-xs uppercase cursor-pointer ${
                  strategy === strat
                    ? "bg-[var(--ink)] text-[var(--paper)] font-semibold"
                    : "bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-elevated)]"
                }`}
              >
                {strat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {row.status === "not_measured" ? (
        <div className="border border-dashed border-[var(--ink-muted)] bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-2">
          <NotMeasuredBadge label={`${strategy.toUpperCase()} PSI: NOT MEASURED`} />
          <p className="text-sm text-[var(--ink)]">
            {row.not_measured_reason ??
              "PageSpeed Insights did not return a score for this strategy."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Lab Telemetry Column (7 cols) */}
          <div className="lg:col-span-7 border bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
              <div>
                <h3 className="font-mono-ledger text-xs font-semibold uppercase tracking-wider">
                  LAB DATA (SIMULATED {strategy.toUpperCase()} RUN)
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  Controlled synthetic throttled trace — not real-user traffic.
                </p>
              </div>
              <span className="font-mono-ledger text-lg font-semibold tabular-nums border border-[var(--ink)] bg-[var(--paper)] px-2.5 py-0.5 rounded-[2px]">
                {row.performance_score !== null ? `${row.performance_score}/100` : "—"}
              </span>
            </div>

            <div>
              {labSpecs.map((spec) => (
                <RuledScaleRow key={spec.id} spec={spec} />
              ))}
            </div>
          </div>

          {/* Field CrUX Telemetry Column (5 cols) */}
          <div className="lg:col-span-5 border bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
              <div>
                <h3 className="font-mono-ledger text-xs font-semibold uppercase tracking-wider">
                  FIELD DATA (REAL USERS · CrUX 28D)
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  Chrome User Experience Report p75 measurements.
                </p>
              </div>
              {row.field_available && row.field_overall_category ? (
                <span className="font-mono-ledger text-xs uppercase border border-[var(--ink)] bg-[var(--paper)] px-2 py-0.5 rounded-[2px]">
                  {row.field_overall_category}
                </span>
              ) : (
                <NotMeasuredBadge label="NO FIELD SAMPLE" />
              )}
            </div>

            {row.field_available ? (
              <div>
                {fieldSpecs.map((spec) => (
                  <RuledScaleRow key={spec.id} spec={spec} />
                ))}
              </div>
            ) : (
              <div className="py-6 space-y-2 text-sm text-[var(--ink-muted)]">
                <p className="font-medium text-[var(--ink)]">
                  Real-user CrUX field telemetry unavailable
                </p>
                <p>
                  This URL does not currently have enough public Chrome UX Report
                  sessions over the last 28 days. Simulated Lighthouse lab values on the
                  left are strictly labeled as Lab Data and never presented as real-user
                  metrics.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
