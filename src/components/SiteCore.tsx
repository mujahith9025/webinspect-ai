"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { NotMeasuredBadge } from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import {
  SITE_CORE_LAYERS,
  type CategoryScore,
  type CheckMeasurementStatus,
  type InspectionCategory,
} from "@/types/inspection";

interface SiteCoreProps {
  overallScore: number | null;
  overallStatus: CheckMeasurementStatus;
  categories?: CategoryScore[];
  title?: string;
}

const SVG_WIDTH = 220;
const SVG_HEIGHT = 280;

export function SiteCore({
  overallScore,
  overallStatus,
  categories,
  title = "Weighted Six-Layer Health Core",
}: SiteCoreProps) {
  const uid = useId().replace(/:/g, "");
  const { viewMode } = useWorkspaceView();
  const [activeCategory, setActiveCategory] = useState<InspectionCategory>("seo");
  const [showTextAlt, setShowTextAlt] = useState(false);

  const categoryMap = new Map(categories?.map((item) => [item.category, item]));

  const layerGeometries = SITE_CORE_LAYERS.map((spec, index) => {
    const height = (spec.weight / 100) * SVG_HEIGHT;
    const y = SITE_CORE_LAYERS.slice(0, index).reduce(
      (sum, prev) => sum + (prev.weight / 100) * SVG_HEIGHT,
      0
    );
    const entry = categoryMap.get(spec.category);
    const isMeasured = entry?.status === "measured" && entry.score !== null;
    const score = isMeasured ? (entry?.score ?? 0) : null;
    const intactRatio = score !== null ? Math.max(0, Math.min(1, score / 100)) : 0;
    const intactWidth = intactRatio * SVG_WIDTH;
    const damagedWidth = SVG_WIDTH - intactWidth;

    return {
      spec,
      entry,
      y,
      height,
      isMeasured,
      score,
      intactWidth,
      damagedWidth,
    };
  });

  const activeLayer =
    layerGeometries.find((g) => g.spec.category === activeCategory) ??
    layerGeometries[0];

  function handleLayerKeyDown(event: KeyboardEvent<SVGGElement>, index: number) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = layerGeometries[(index + 1) % layerGeometries.length];
      setActiveCategory(next.spec.category);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev =
        layerGeometries[(index - 1 + layerGeometries.length) % layerGeometries.length];
      setActiveCategory(prev.spec.category);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setActiveCategory(layerGeometries[index].spec.category);
    }
  }

  return (
    <section aria-labelledby="site-core-heading" className="border-t pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-4 border-b">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            {viewMode === "simple"
              ? "OVERALL SITE HEALTH"
              : "02 // SITE CORE (25/25/20/10/10/10)"}
          </p>
          <h2
            id="site-core-heading"
            className="mt-1 text-xl font-semibold tracking-tight"
          >
            {title}
          </h2>
        </div>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setShowTextAlt((prev) => !prev)}
            aria-expanded={showTextAlt}
            className="ledger-btn min-h-[44px] px-3 py-1.5 border font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
          >
            {showTextAlt ? "Hide text table" : "Text alternative"}
          </button>
          <div className="text-right">
            <div className="ledger-numeral text-3xl sm:text-4xl font-semibold leading-none">
              {overallStatus === "measured" && overallScore !== null
                ? `${overallScore}`
                : "—"}
              <span className="text-base font-normal text-[var(--ink-muted)]">
                /100
              </span>
            </div>
            <p className="mt-1 font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
              {overallStatus === "measured" ? "Measured" : "Not measured"}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-12 items-start">
        {/* Interactive SVG Core Sample */}
        <div className="sm:col-span-5 space-y-2.5">
          <svg
            viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
            role="group"
            aria-label="Site Core vertical six-layer health sample. Use Tab or arrow keys to inspect each weighted layer."
            className="w-full max-w-[260px] h-auto border border-[var(--ink)] rounded-[2px] bg-[var(--paper)] block"
          >
            <defs>
              <pattern
                id={`hatch-unmeasured-${uid}`}
                width="8"
                height="8"
                patternTransform="rotate(-45)"
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="8"
                  stroke="var(--rule)"
                  strokeWidth="1.5"
                />
              </pattern>
              <pattern
                id={`hatch-damaged-${uid}`}
                width="7"
                height="7"
                patternTransform="rotate(-45)"
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="7"
                  stroke="var(--signal)"
                  strokeWidth="1.75"
                />
              </pattern>
            </defs>

            {layerGeometries.map((layer, index) => {
              const isSelected = layer.spec.category === activeCategory;
              return (
                <g
                  key={layer.spec.category}
                  tabIndex={0}
                  role="button"
                  aria-pressed={isSelected}
                  aria-label={`${layer.spec.label}, weight ${layer.spec.weight} percent, ${
                    layer.isMeasured
                      ? `score ${layer.score} out of 100`
                      : "not measured"
                  }`}
                  onClick={() => setActiveCategory(layer.spec.category)}
                  onMouseEnter={() => setActiveCategory(layer.spec.category)}
                  onFocus={() => setActiveCategory(layer.spec.category)}
                  onKeyDown={(e) => handleLayerKeyDown(e, index)}
                  className="cursor-pointer focus:outline-none"
                >
                  <rect
                    x="0"
                    y={layer.y}
                    width={SVG_WIDTH}
                    height={layer.height}
                    fill={
                      layer.isMeasured
                        ? "var(--paper)"
                        : `url(#hatch-unmeasured-${uid})`
                    }
                  />
                  {layer.isMeasured && layer.damagedWidth > 0 && (
                    <rect
                      x={layer.intactWidth}
                      y={layer.y}
                      width={layer.damagedWidth}
                      height={layer.height}
                      fill={`url(#hatch-damaged-${uid})`}
                    />
                  )}
                  {index > 0 && (
                    <line
                      x1="0"
                      y1={layer.y}
                      x2={SVG_WIDTH}
                      y2={layer.y}
                      stroke="var(--rule)"
                      strokeWidth="1"
                    />
                  )}
                  {isSelected && (
                    <rect
                      x="1.5"
                      y={layer.y + 1.5}
                      width={SVG_WIDTH - 3}
                      height={layer.height - 3}
                      fill="none"
                      stroke="var(--signal)"
                      strokeWidth="2"
                    />
                  )}
                </g>
              );
            })}

            {/* Decorative numeric & tag overlay kept outside button <g> so screen readers get full layer names */}
            <g aria-hidden="true" style={{ pointerEvents: "none" }}>
              {layerGeometries.map((layer) => (
                <g key={`${layer.spec.category}-label`}>
                  <rect
                    x="6"
                    y={layer.y + layer.height / 2 - 8}
                    width="64"
                    height="16"
                    fill="var(--paper)"
                    opacity="0.92"
                  />
                  <text
                    x="10"
                    y={layer.y + layer.height / 2 + 4}
                    fill="var(--ink)"
                    fontSize="11"
                    fontFamily="var(--font-ibm-plex-mono), monospace"
                    fontWeight="600"
                  >
                    {layer.spec.shortLabel} {layer.spec.weight}%
                  </text>
                  <rect
                    x={SVG_WIDTH - 42}
                    y={layer.y + layer.height / 2 - 8}
                    width="36"
                    height="16"
                    fill="var(--paper)"
                    opacity="0.92"
                  />
                  <text
                    x={SVG_WIDTH - 10}
                    y={layer.y + layer.height / 2 + 4}
                    textAnchor="end"
                    fill={
                      layer.isMeasured && (layer.score ?? 100) < 75
                        ? "var(--signal)"
                        : "var(--ink)"
                    }
                    fontSize="11"
                    fontFamily="var(--font-ibm-plex-mono), monospace"
                    fontWeight="600"
                  >
                    {layer.isMeasured ? layer.score : "NM"}
                  </text>
                </g>
              ))}
            </g>
          </svg>

          <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
            Focus or hover any layer to inspect weight and score breakdown.
          </p>
        </div>

        {/* Interactive Layer Detail + 6-Row Ledger */}
        <div className="sm:col-span-7 space-y-4">
          <div
            aria-live="polite"
            className="border border-[var(--ink)] bg-[var(--paper-elevated)] p-3.5 rounded-[2px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono-ledger text-xs uppercase tracking-wider font-semibold">
                {`${activeLayer.spec.code} // ${activeLayer.spec.label} (${activeLayer.spec.weight}%)`}
              </span>
              {activeLayer.isMeasured ? (
                <span className="font-mono-ledger text-sm font-semibold">
                  {activeLayer.score}/100
                </span>
              ) : (
                <NotMeasuredBadge />
              )}
            </div>
            <p className="mt-1.5 text-xs text-[var(--ink-muted)]">
              {activeLayer.entry?.notMeasuredReason ?? activeLayer.spec.description}
            </p>
          </div>

          <ul className="divide-y border-t border-b">
            {layerGeometries.map((layer) => {
              const selected = layer.spec.category === activeCategory;
              const hasCritical = (layer.entry?.findingCounts.critical ?? 0) > 0;
              return (
                <li key={layer.spec.category}>
                  <button
                    type="button"
                    onClick={() => setActiveCategory(layer.spec.category)}
                    className={`w-full text-left py-2.5 px-2 flex flex-wrap items-baseline justify-between gap-2 transition-colors ${
                      selected ? "bg-[var(--paper-elevated)]" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="font-mono-ledger text-xs text-[var(--ink-muted)] mr-2">
                        {layer.spec.code}
                      </span>
                      <span className="font-medium text-sm">{layer.spec.label}</span>
                      <span className="font-mono-ledger text-xs text-[var(--ink-muted)] ml-2">
                        ({layer.spec.weight}%)
                      </span>
                    </div>
                    <div className="font-mono-ledger text-xs shrink-0">
                      {layer.isMeasured ? (
                        <span
                          className={
                            hasCritical
                              ? "text-[var(--signal)] font-semibold"
                              : "font-semibold"
                          }
                        >
                          {layer.score}/100
                        </span>
                      ) : (
                        <NotMeasuredBadge />
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {/* Explicit Accessible Text Alternative Table */}
      {showTextAlt && (
        <div className="mt-5 overflow-x-auto border-t border-b">
          <table className="w-full border-collapse text-left text-xs font-mono-ledger">
            <caption className="sr-only">
              Text alternative for the Site Core six-layer health sample
            </caption>
            <thead>
              <tr className="border-b text-[var(--ink-muted)] uppercase">
                <th scope="col" className="py-2 pr-3">
                  Layer
                </th>
                <th scope="col" className="py-2 pr-3">
                  Weight
                </th>
                <th scope="col" className="py-2 pr-3">
                  Status
                </th>
                <th scope="col" className="py-2 pr-3">
                  Score
                </th>
                <th scope="col" className="py-2">
                  Notes
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {layerGeometries.map((layer) => (
                <tr key={layer.spec.category}>
                  <td className="py-2 pr-3 font-medium">{layer.spec.label}</td>
                  <td className="py-2 pr-3">{layer.spec.weight}%</td>
                  <td className="py-2 pr-3 uppercase">
                    {layer.isMeasured ? "measured" : "not_measured"}
                  </td>
                  <td className="py-2 pr-3">
                    {layer.isMeasured ? `${layer.score}/100` : "—"}
                  </td>
                  <td className="py-2 text-[var(--ink-muted)]">
                    {layer.entry?.notMeasuredReason ?? layer.spec.description}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
