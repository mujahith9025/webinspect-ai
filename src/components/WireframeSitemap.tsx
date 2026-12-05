"use client";

import dynamic from "next/dynamic";
import { useState, useSyncExternalStore } from "react";

function StaticWireframeSvg({ unfolded }: { unfolded: boolean }) {
  return (
    <svg
      viewBox="0 0 240 130"
      role="img"
      aria-label="Static wireframe site map hierarchy"
      className="w-full h-[160px]"
    >
      {unfolded && (
        <>
          <line x1="120" y1="26" x2="50" y2="62" stroke="var(--ink)" strokeWidth="1" />
          <line x1="120" y1="26" x2="120" y2="62" stroke="var(--ink)" strokeWidth="1" />
          <line
            x1="120"
            y1="26"
            x2="190"
            y2="62"
            stroke="var(--signal)"
            strokeWidth="1.2"
          />
          <line
            x1="50"
            y1="70"
            x2="30"
            y2="104"
            stroke="var(--ink-muted)"
            strokeWidth="1"
            strokeDasharray="3 2"
          />
          <line
            x1="50"
            y1="70"
            x2="72"
            y2="104"
            stroke="var(--ink-muted)"
            strokeWidth="1"
          />
          <line
            x1="190"
            y1="70"
            x2="170"
            y2="104"
            stroke="var(--signal)"
            strokeWidth="1"
          />
        </>
      )}
      <rect
        x="96"
        y="10"
        width="48"
        height="18"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="1.2"
      />
      {unfolded && (
        <>
          <rect
            x="28"
            y="54"
            width="44"
            height="16"
            fill="var(--paper)"
            stroke="var(--ink)"
          />
          <rect
            x="98"
            y="54"
            width="44"
            height="16"
            fill="var(--paper)"
            stroke="var(--ink)"
          />
          <rect
            x="168"
            y="54"
            width="44"
            height="16"
            fill="var(--paper)"
            stroke="var(--signal)"
            strokeWidth="1.2"
          />
          <rect
            x="18"
            y="98"
            width="26"
            height="14"
            fill="var(--paper)"
            stroke="var(--ink-muted)"
          />
          <rect
            x="58"
            y="98"
            width="26"
            height="14"
            fill="var(--paper)"
            stroke="var(--ink-muted)"
          />
          <rect
            x="156"
            y="98"
            width="28"
            height="14"
            fill="var(--paper)"
            stroke="var(--signal)"
          />
        </>
      )}
    </svg>
  );
}

const LazyWireframe3D = dynamic(
  () =>
    import("@/components/WireframeSitemap3D").then((mod) => mod.WireframeSitemapCanvas),
  {
    ssr: false,
    loading: () => <StaticWireframeSvg unfolded={true} />,
  }
);

function subscribeReducedMotion(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function getWebGlEligible(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return false;
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  if (nav.connection?.saveData) return false;
  if (typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency <= 4) {
    return false;
  }
  if (typeof nav.deviceMemory === "number" && nav.deviceMemory <= 4) {
    return false;
  }
  return true;
}

export function WireframeSitemap() {
  const canRun3D = useSyncExternalStore(
    subscribeReducedMotion,
    getWebGlEligible,
    () => false
  );
  // Keep initial / LCP paint strictly WebGL-free; user opts into 3D wireframe on demand.
  const [preferStatic, setPreferStatic] = useState(true);
  const [unfolded, setUnfolded] = useState(true);

  const render3D = canRun3D && !preferStatic;

  return (
    <div className="border rounded-[2px] bg-[var(--paper-elevated)] p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
          SITE TOPOLOGY // {render3D ? "3D WIREFRAME" : "STATIC FALLBACK"}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setUnfolded((prev) => !prev)}
            className="ledger-btn min-h-[36px] px-2 py-1 border font-mono-ledger text-[11px] uppercase hover:bg-[var(--paper)]"
          >
            {unfolded ? "Fold" : "Unfold"}
          </button>
          {canRun3D && (
            <button
              type="button"
              onClick={() => setPreferStatic((prev) => !prev)}
              className="ledger-btn min-h-[36px] px-2 py-1 border font-mono-ledger text-[11px] uppercase hover:bg-[var(--paper)]"
            >
              {preferStatic ? "3D View" : "Static SVG"}
            </button>
          )}
        </div>
      </div>

      {render3D ? (
        <LazyWireframe3D unfolded={unfolded} />
      ) : (
        <StaticWireframeSvg unfolded={unfolded} />
      )}

      <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
        Auto-falls back to static SVG on reduced-motion, Save-Data, or low-core devices.
      </p>
    </div>
  );
}
