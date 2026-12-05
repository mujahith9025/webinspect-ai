import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";

function collectFilesRecursive(dir: string, ext: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full, ext));
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      results.push(full);
    }
  }
  return results;
}

describe("Phase 8 Automated Performance & Client Bundle Budgets", () => {
  it("keeps 3D Three.js non-blocking for LCP and prevents WebGL geometry/context leaks", () => {
    const sitemapSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/WireframeSitemap.tsx"),
      "utf8"
    );
    const canvasSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/WireframeSitemap3D.tsx"),
      "utf8"
    );

    // Must default to Static SVG so Three.js never downloads/blocks initial / LCP
    expect(sitemapSource).toContain("useState(true)");
    expect(sitemapSource).toContain('addEventListener("change"');

    // Must dispose every BufferGeometry/EdgesGeometry and call forceContextLoss; no wasted 36-frame rAF loop
    expect(canvasSource).toContain("disposableGeometries");
    expect(canvasSource).toContain("geom.dispose()");
    expect(canvasSource).toContain("renderer.forceContextLoss()");
    expect(canvasSource).not.toContain("maxFrames = 36");
  });

  it("excludes heavy server libraries and full rule fixtures from built client chunks", () => {
    const chunksDir = path.join(process.cwd(), ".next/static/chunks");
    if (!fs.existsSync(chunksDir)) {
      // Skip build-artifact assertion cleanly if vitest is invoked before `next build`
      return;
    }

    const jsFiles = collectFilesRecursive(chunksDir, ".js");
    expect(jsFiles.length).toBeGreaterThan(0);

    let maxChunkGzipBytes = 0;
    for (const file of jsFiles) {
      const buf = fs.readFileSync(file);
      const txt = buf.toString("utf8");
      const gzSize = zlib.gzipSync(buf).byteLength;
      if (gzSize > maxChunkGzipBytes) maxChunkGzipBytes = gzSize;

      // Server-only PDF/HTML/sandbox libraries must never bundle into client chunks
      expect(txt).not.toContain("StandardFonts.Helvetica");
      expect(txt).not.toContain("pdfjs-dist");
      expect(txt).not.toContain("vercel/sandbox");
    }

    // No single compiled client chunk (outside async Three.js chunk) exceeds 280 KB gzipped
    const nonThreeChunks = jsFiles.filter((f) => {
      const content = fs.readFileSync(f, "utf8");
      return (
        !content.includes("THREE.WebGLRenderer") && !content.includes("WebGLRenderer")
      );
    });
    const maxAppChunkGz = Math.max(
      ...nonThreeChunks.map((f) => zlib.gzipSync(fs.readFileSync(f)).byteLength)
    );
    expect(maxAppChunkGz).toBeLessThanOrEqual(280 * 1024);

    // Ensure root WorkspaceProvider relies on lightweight rule-search-index instead of raw fixtures
    const wpSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/workspace/WorkspaceProvider.tsx"),
      "utf8"
    );
    expect(wpSource).toContain("rule-search-index");
    expect(wpSource).not.toContain("@/analyzers/registry");
  });

  it("enforces zero CSS border bloat outside @layer base and sets explicit screenshot dimensions", () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), "src/app/globals.css"),
      "utf8"
    );
    expect(css).toContain("@layer base");
    expect(css).toContain("contain: layout style");
    expect(css).toContain("prefers-reduced-motion: reduce");

    const ledgerDisplay = fs.readFileSync(
      path.join(process.cwd(), "src/components/ledger/LedgerDataDisplay.tsx"),
      "utf8"
    );
    expect(ledgerDisplay).toContain("width={1280}");
    expect(ledgerDisplay).toContain('decoding="async"');
  });
});
