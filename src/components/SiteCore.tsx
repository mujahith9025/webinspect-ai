import {
  SITE_CORE_LAYERS,
  type CategoryScore,
  type CheckMeasurementStatus,
} from "@/types/inspection";

interface SiteCoreProps {
  overallScore: number | null;
  overallStatus: CheckMeasurementStatus;
  categories?: CategoryScore[];
}

export function SiteCore({
  overallScore,
  overallStatus,
  categories,
}: SiteCoreProps) {
  const categoryMap = new Map(categories?.map((item) => [item.category, item]));

  return (
    <section
      aria-labelledby="site-core-heading"
      className="border-t pt-6"
    >
      <div className="flex items-baseline justify-between gap-4 pb-4 border-b">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            02 // SITE CORE
          </p>
          <h2
            id="site-core-heading"
            className="mt-1 text-xl font-semibold tracking-tight"
          >
            Weighted Six-Layer Health Core
          </h2>
        </div>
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

      <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-12">
        {/* Vertical Core Column */}
        <div className="sm:col-span-4">
          <div
            role="img"
            aria-label="Vertical site core sample divided into six weighted inspection layers"
            className="flex flex-col border border-[var(--ink)] rounded-[2px] overflow-hidden bg-[var(--paper)]"
          >
            {SITE_CORE_LAYERS.map((spec, index) => {
              const entry = categoryMap.get(spec.category);
              const isMeasured =
                entry?.status === "measured" && entry.score !== null;
              const score = isMeasured ? (entry?.score ?? 0) : null;
              const damagePct = score !== null ? Math.max(0, 100 - score) : 0;
              const heightPx = Math.max(36, Math.round(spec.weight * 2.4));

              return (
                <div
                  key={spec.category}
                  style={{ height: `${heightPx}px` }}
                  className={`relative flex items-center justify-between px-3 text-xs font-mono-ledger ${
                    index > 0 ? "border-t border-[var(--rule)]" : ""
                  } ${!isMeasured ? "hatch-unmeasured" : ""}`}
                >
                  {isMeasured && damagePct > 0 && (
                    <div
                      aria-hidden="true"
                      className="hatch-damaged absolute inset-y-0 right-0 opacity-75"
                      style={{ width: `${damagePct}%` }}
                    />
                  )}
                  <span className="relative z-10 font-medium bg-[var(--paper)] px-1">
                    {spec.code}
                  </span>
                  <span className="relative z-10 bg-[var(--paper)] px-1 text-[var(--ink-muted)]">
                    {spec.weight}%
                  </span>
                </div>
              );
            })}
          </div>
          <p className="mt-2 font-mono-ledger text-[11px] text-[var(--ink-muted)]">
            Hatched segment = unmeasured or damaged ratio. Solid ink = intact.
          </p>
        </div>

        {/* Layer Ledger Table */}
        <div className="sm:col-span-8">
          <ul className="divide-y border-t border-b">
            {SITE_CORE_LAYERS.map((spec) => {
              const entry = categoryMap.get(spec.category);
              const isMeasured =
                entry?.status === "measured" && entry.score !== null;
              const hasCritical = (entry?.findingCounts.critical ?? 0) > 0;

              return (
                <li
                  key={spec.category}
                  className="py-3 flex flex-wrap items-baseline justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                        {spec.code}
                      </span>
                      <span className="font-medium text-sm">{spec.label}</span>
                      <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                        ({spec.weight}%)
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                      {spec.description}
                    </p>
                  </div>
                  <div className="font-mono-ledger text-xs text-right shrink-0">
                    {isMeasured ? (
                      <span
                        className={
                          hasCritical
                            ? "text-[var(--signal)] font-semibold"
                            : "text-[var(--ink)] font-semibold"
                        }
                      >
                        {entry?.score}/100
                      </span>
                    ) : (
                      <span className="inline-block border px-1.5 py-0.5 rounded-[2px] uppercase tracking-wider text-[11px] text-[var(--ink-muted)]">
                        Not measured
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
