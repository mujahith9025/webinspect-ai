"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

export function WireframeSitemapCanvas({ unfolded }: { unfolded: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const width = Math.max(240, host.clientWidth || 320);
    const height = 160;

    let renderer: THREE.WebGLRenderer;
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
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    camera.position.set(0, 1.4, 5.2);
    camera.lookAt(0, 0, 0);

    const rootStyle = getComputedStyle(document.documentElement);
    const inkHex = rootStyle.getPropertyValue("--ink").trim() || "#16181A";
    const signalHex =
      rootStyle.getPropertyValue("--signal").trim() || "#B92F18";

    const inkMat = new THREE.LineBasicMaterial({ color: inkHex });
    const signalMat = new THREE.LineBasicMaterial({ color: signalHex });

    const group = new THREE.Group();
    scene.add(group);

    function makeWireNode(
      w: number,
      h: number,
      d: number,
      mat: THREE.LineBasicMaterial
    ) {
      const box = new THREE.BoxGeometry(w, h, d);
      const edges = new THREE.EdgesGeometry(box);
      box.dispose();
      return new THREE.LineSegments(edges, mat);
    }

    const rootNode = makeWireNode(0.95, 0.28, 0.55, inkMat);
    rootNode.position.set(0, 0.72, 0);
    group.add(rootNode);

    const childSpecs = [
      { x: -1.45, y: 0.05, z: 0.2, critical: false },
      { x: 0, y: 0.05, z: 0.0, critical: false },
      { x: 1.45, y: 0.05, z: -0.15, critical: true },
    ];

    const subSpecs = [
      { parent: 0, x: -1.9, y: -0.62, z: 0.35, critical: false },
      { parent: 0, x: -1.0, y: -0.62, z: 0.3, critical: false },
      { parent: 2, x: 1.45, y: -0.62, z: 0.1, critical: true },
    ];

    const childMeshes = childSpecs.map((spec) => {
      const node = makeWireNode(
        0.75,
        0.22,
        0.42,
        spec.critical ? signalMat : inkMat
      );
      node.position.set(
        unfolded ? spec.x : 0,
        unfolded ? spec.y : 0.72,
        unfolded ? spec.z : 0
      );
      group.add(node);

      const lineGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.58, 0),
        new THREE.Vector3(
          unfolded ? spec.x : 0,
          unfolded ? spec.y + 0.12 : 0.65,
          unfolded ? spec.z : 0
        ),
      ]);
      group.add(
        new THREE.Line(lineGeom, spec.critical ? signalMat : inkMat)
      );
      return node;
    });

    if (unfolded) {
      subSpecs.forEach((spec) => {
        const parent = childMeshes[spec.parent];
        const node = makeWireNode(
          0.56,
          0.18,
          0.32,
          spec.critical ? signalMat : inkMat
        );
        node.position.set(spec.x, spec.y, spec.z);
        group.add(node);

        const lineGeom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(parent.position.x, parent.position.y - 0.11, parent.position.z),
          new THREE.Vector3(spec.x, spec.y + 0.09, spec.z),
        ]);
        group.add(
          new THREE.Line(lineGeom, spec.critical ? signalMat : inkMat)
        );
      });
    }

    function applyThemeColors() {
      const style = getComputedStyle(document.documentElement);
      const nextInk = style.getPropertyValue("--ink").trim() || "#16181A";
      const nextSignal =
        style.getPropertyValue("--signal").trim() || "#B92F18";
      inkMat.color.set(nextInk);
      signalMat.color.set(nextSignal);
      renderer.render(scene, camera);
    }

    const themeObserver = new MutationObserver(() => {
      applyThemeColors();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    let rafId = 0;
    let frame = 0;
    const maxFrames = 36;

    function renderFrame() {
      frame += 1;
      group.rotation.y = unfolded ? 0.18 : 0.04;
      group.rotation.x = 0.08;
      renderer.render(scene, camera);
      if (frame < maxFrames) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    }
    renderFrame();

    return () => {
      themeObserver.disconnect();
      window.cancelAnimationFrame(rafId);
      renderer.dispose();
      inkMat.dispose();
      signalMat.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [unfolded]);

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label="3D wireframe site map unfolding into page nodes"
      className="w-full h-[160px]"
    />
  );
}
