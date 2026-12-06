"use client";

import Link from "next/link";
import { useId } from "react";
import { ML_FEATURE_THRESHOLDS, type MlModelKey } from "@/features/ml/constants";

interface MlPredictionPlaceholderProps {
  modelKey: MlModelKey;
  observedSamples?: number;
  observedRealHosts?: number;
  compact?: boolean;
  baselineNote?: string;
}

export function MlPredictionPlaceholder({
  modelKey,
  observedSamples = 0,
  observedRealHosts = 0,
  compact = false,
  baselineNote,
}: MlPredictionPlaceholderProps) {
  const hatchId = useId().replace(/:/g, "");
  const spec = ML_FEATURE_THRESHOLDS[modelKey];

  return (
    <section
      aria-label={`${spec.label} ML status`}
      className={`border border-dashed border-[var(--ink-muted)] bg-[var(--paper)] rounded-[2px] ${
        compact ? "p-4 space-y-3" : "p-5 space-y-4"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed pb-2.5">
        <div className="space-y-0.5">
          <p className="font-mono-ledger text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
            ML PREDICTION LAYER · UNRELEASED BY DATA GATE
          </p>
          <h3 className="text-sm font-semibold text-[var(--ink)]">{spec.label}</h3>
        </div>
        <span className="border border-dashed border-[var(--signal)] px-2 py-0.5 font-mono-ledger text-[11px] uppercase font-semibold text-[var(--signal)]">
          NOT ENOUGH DATA · OFF
        </span>
      </div>

      {/* Explicit visual contract: dashed guide + diagonal hatched band vs solid measured telemetry */}
      <div className="grid gap-3 md:grid-cols-12 items-center">
        <div className="md:col-span-5 border border-[var(--rule)] bg-[var(--paper-elevated)] p-2.5 rounded-[2px]">
          <svg
            viewBox="0 0 240 62"
            role="img"
            aria-label="Visual legend: dashed prediction line and diagonal hatched region indicate unreleased ML forecast area"
            className="w-full h-auto block"
          >
            <defs>
              <pattern
                id={`ml-hatch-${hatchId}`}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="6"
                  stroke="var(--ink-muted)"
                  strokeWidth="1.2"
                  strokeOpacity="0.45"
                />
              </pattern>
            </defs>

            {/* Left half: solid measured telemetry */}
            <polyline
              fill="none"
              stroke="var(--ink)"
              strokeWidth="2"
              points="10,44 45,36 80,38 110,28"
            />
            <circle cx="110" cy="28" r="3" fill="var(--ink)" />
            <text
              x="10"
              y="14"
              fontSize="8.5"
              fill="var(--ink)"
              className="font-mono-ledger"
            >
              MEASURED (SOLID)
            </text>

            {/* Right half: hatched & dashed withheld prediction zone */}
            <rect
              x="114"
              y="18"
              width="116"
              height="34"
              fill={`url(#ml-hatch-${hatchId})`}
              stroke="var(--ink-muted)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <line
              x1="114"
              y1="28"
              x2="230"
              y2="24"
              stroke="var(--signal)"
              strokeWidth="1.75"
              strokeDasharray="5 4"
            />
            <text
              x="120"
              y="14"
              fontSize="8.5"
              fill="var(--signal)"
              className="font-mono-ledger"
            >
              ML WITHHELD (DASHED/HATCH)
            </text>
          </svg>
        </div>

        <div className="md:col-span-7 space-y-1.5 text-xs text-[var(--ink-muted)]">
          <p className="leading-relaxed">
            {spec.summary} Model stays strictly disabled until consented data clears{" "}
            <strong className="text-[var(--ink)] font-mono-ledger">
              {spec.minSamples.toLocaleString()} samples
            </strong>{" "}
            across{" "}
            <strong className="text-[var(--ink)] font-mono-ledger">
              {spec.minRealHosts.toLocaleString()} real hosts
            </strong>{" "}
            (currently{" "}
            <span className="font-mono-ledger text-[var(--ink)]">
              {observedSamples.toLocaleString()} / {spec.minSamples.toLocaleString()}
            </span>{" "}
            samples ·{" "}
            <span className="font-mono-ledger text-[var(--ink)]">
              {observedRealHosts.toLocaleString()} /{" "}
              {spec.minRealHosts.toLocaleString()}
            </span>{" "}
            hosts) and beats{" "}
            <span className="font-mono-ledger text-[var(--ink)]">
              {spec.baselineName}
            </span>{" "}
            on held-out sites.
          </p>
          {baselineNote && (
            <p className="font-mono-ledger text-[11px] text-[var(--ink)]">
              Active deterministic fallback: {baselineNote}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono-ledger text-[11px]">
            <span>
              Rule-based findings &amp; Site Core health scores remain untouched.
            </span>
            <Link
              href="/settings#ml-data-gate"
              className="underline underline-offset-4 text-[var(--ink)] hover:text-[var(--signal)]"
            >
              Manage Consent &amp; Data Gate →
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
