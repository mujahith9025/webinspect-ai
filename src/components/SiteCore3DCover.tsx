"use client";

import { useEffect, useRef, useState } from "react";
import type { CategoryScore } from "@/types/inspection";

interface SiteCore3DCoverProps {
  categories: CategoryScore[];
  overallScore: number | null;
  accentHex?: string;
}

const LAYER_COLORS_DEFAULT = {
  seo: 25,
  performance: 25,
  accessibility: 20,
  links: 10,
  images: 10,
  content: 10,
} as const;

export function SiteCore3DCover({
  categories,
  overallScore,
  accentHex = "#B92F18",
}: SiteCore3DCoverProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [preferStatic, setPreferStatic] = useState(false);
  const [webglReady, setWebglReady] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const reducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const nav = navigator as Navigator & {
      connection?: { saveData?: boolean };
    };
    const saveData = Boolean(nav.connection?.saveData);

    if (reducedMotion || saveData || preferStatic) {
      return;
    }

    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    let frameId = 0;
    let renderer: import("three").WebGLRenderer | null = null;
    const geometries: import("three").BufferGeometry[] = [];
    const materials: import("three").Material[] = [];

    void import("three")
      .then((THREE) => {
        if (cancelled || !hostRef.current) return;

        const width = Math.max(220, host.clientWidth || 280);
        const height = 180;

        try {
          renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        } catch {
          return;
        }

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.setSize(width, height);
        host.innerHTML = "";
        host.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
        camera.position.set(2.9, 2.35, 3.6);
        camera.lookAt(0, 0, 0);

        const rootStyle = getComputedStyle(document.documentElement);
        const inkCss = rootStyle.getPropertyValue("--ink").trim() || "#16181A";
        const mutedCss = rootStyle.getPropertyValue("--ink-muted").trim() || "#57554E";

        const inkMat = new THREE.LineBasicMaterial({ color: inkCss });
        const accentMat = new THREE.LineBasicMaterial({ color: accentHex });
        const mutedMat = new THREE.LineBasicMaterial({ color: mutedCss });
        materials.push(inkMat, accentMat, mutedMat);

        const stackGroup = new THREE.Group();
        scene.add(stackGroup);

        const ordered = categories.length > 0 ? categories : [];
        const totalLayers = Math.max(1, ordered.length);
        let cursorY = -0.85;

        ordered.forEach((cat, idx) => {
          const weight =
            cat.weight ||
            LAYER_COLORS_DEFAULT[cat.category as keyof typeof LAYER_COLORS_DEFAULT] ||
            15;
          const slabH = Math.max(0.13, (weight / 100) * 1.45);
          const isAlert =
            cat.status === "measured" && cat.score !== null && cat.score < 60;
          const mat =
            cat.status === "not_measured" ? mutedMat : isAlert ? accentMat : inkMat;

          const box = new THREE.BoxGeometry(1.75, slabH, 1.35);
          const edges = new THREE.EdgesGeometry(box);
          box.dispose();
          geometries.push(edges);

          const wire = new THREE.LineSegments(edges, mat);
          wire.position.y = cursorY + slabH / 2 + idx * 0.05;
          cursorY += slabH;
          stackGroup.add(wire);
        });

        if (totalLayers === 1 && ordered.length === 0) {
          const box = new THREE.BoxGeometry(1.6, 1.2, 1.2);
          const edges = new THREE.EdgesGeometry(box);
          box.dispose();
          geometries.push(edges);
          stackGroup.add(new THREE.LineSegments(edges, inkMat));
        }

        setWebglReady(true);

        const renderLoop = () => {
          if (cancelled || !renderer) return;
          stackGroup.rotation.y += 0.0028;
          renderer.render(scene, camera);
          frameId = window.requestAnimationFrame(renderLoop);
        };
        renderLoop();
      })
      .catch(() => {
        setWebglReady(false);
      });

    return () => {
      cancelled = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      if (renderer) {
        renderer.dispose();
      }
    };
  }, [accentHex, categories, preferStatic]);

  return (
    <div className="border bg-[var(--paper)] p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
        <span>3D SITE CORE SPECIMEN</span>
        <button
          type="button"
          onClick={() => {
            const next = !preferStatic;
            setPreferStatic(next);
            if (next) setWebglReady(false);
          }}
          aria-pressed={!preferStatic}
          className="border px-1.5 py-0.5 hover:bg-[var(--paper-elevated)] text-[var(--ink)]"
        >
          {preferStatic ? "Enable 3D" : "Static SVG"}
        </button>
      </div>

      <div className="relative min-h-[180px] flex items-center justify-center bg-[var(--paper-elevated)] border">
        <div
          ref={hostRef}
          aria-hidden={!webglReady}
          className={`w-full h-[180px] ${webglReady && !preferStatic ? "block" : "hidden"}`}
        />

        {(!webglReady || preferStatic) && (
          <svg
            width="220"
            height="168"
            viewBox="0 0 220 168"
            role="img"
            aria-label={`Static archival Site Core specimen (${overallScore ?? "unmeasured"} out of 100)`}
            className="mx-auto"
          >
            {categories.map((cat, idx) => {
              const y = 18 + idx * 22;
              const isAlert =
                cat.status === "measured" && cat.score !== null && cat.score < 60;
              const fill =
                cat.status === "not_measured"
                  ? "transparent"
                  : isAlert
                    ? accentHex
                    : "var(--paper)";
              const stroke = isAlert ? accentHex : "var(--ink)";
              return (
                <g key={cat.category}>
                  <polygon
                    points={`44,${y + 6} 110,${y} 176,${y + 6} 110,${y + 14}`}
                    fill={fill}
                    fillOpacity={isAlert ? 0.16 : 1}
                    stroke={stroke}
                    strokeWidth="1.2"
                    strokeDasharray={cat.status === "not_measured" ? "3 2" : undefined}
                  />
                  <line
                    x1="182"
                    y1={y + 6}
                    x2="208"
                    y2={y + 6}
                    stroke="var(--rule)"
                    strokeWidth="1"
                  />
                </g>
              );
            })}
            <text
              x="110"
              y="160"
              textAnchor="middle"
              fill="var(--ink-muted)"
              fontSize="9"
              fontFamily="monospace"
            >
              ISOMETRIC 6-LAYER SPECIMEN · SCORE {overallScore ?? "--"}
            </text>
          </svg>
        )}
      </div>
    </div>
  );
}
