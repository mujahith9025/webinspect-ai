"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  LedgerButton,
  SampleBanner,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type { AuditRecord } from "@/features/crawler/jobs";
import {
  exportSiteStructureToCsv,
  type SiteStructureDiff,
  type SiteStructureGraph,
  type StructureIssueFilter,
  type StructureNode,
  type StructureOverlayMode,
} from "@/features/structure/graph";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import { pagePathToSlug } from "@/lib/page-slug";

const DEPTH_COLUMN_KEYS = ["0", "1", "2", "3", "4+", "unreachable"] as const;

function getDepthBucketKey(depth: number | null): (typeof DEPTH_COLUMN_KEYS)[number] {
  if (depth === null) return "unreachable";
  if (depth === 0) return "0";
  if (depth === 1) return "1";
  if (depth === 2) return "2";
  if (depth === 3) return "3";
  return "4+";
}

function getNodeStatusPatternClass(node: StructureNode): string {
  if (node.crawlStatus === "critical" || node.criticalCount > 0) {
    return "pattern-critical";
  }
  if (node.crawlStatus === "warnings" || node.hasRedirectingInbound) {
    return "pattern-warnings";
  }
  if (node.crawlStatus === "not_measured" || node.crawlStatus === "queued") {
    return "hatch-unmeasured";
  }
  return "";
}

function getOverlayReadout(
  node: StructureNode,
  overlay: StructureOverlayMode
): { label: string; highlight: "signal" | "ink" | "muted" } {
  if (overlay === "health") {
    return {
      label: node.crawlStatus.replace("_", " "),
      highlight:
        node.crawlStatus === "critical" || node.crawlStatus === "error"
          ? "signal"
          : node.crawlStatus === "passed"
            ? "ink"
            : "muted",
    };
  }
  if (overlay === "severity") {
    if (node.openFindingCount === 0) {
      return { label: "0 issues", highlight: "ink" };
    }
    return {
      label: `${node.maxSeverity.toUpperCase()} · ${node.openFindingCount}`,
      highlight:
        node.maxSeverity === "critical" || node.maxSeverity === "high"
          ? "signal"
          : "muted",
    };
  }
  if (overlay === "status_code") {
    const code = node.httpStatus;
    return {
      label: code ? `HTTP ${code}` : "not measured",
      highlight:
        code !== null && code >= 400
          ? "signal"
          : code !== null && code < 300
            ? "ink"
            : "muted",
    };
  }
  return {
    label: node.wordCount > 0 ? `${node.wordCount}w` : "0w (thin)",
    highlight:
      node.wordCount > 0 && node.wordCount < 150
        ? "signal"
        : node.wordCount > 0
          ? "ink"
          : "muted",
  };
}

function matchesIssueFilter(
  node: StructureNode,
  issueFilter: StructureIssueFilter
): boolean {
  if (issueFilter === "all") return true;
  if (issueFilter === "orphan") return node.isOrphanCandidate;
  if (issueFilter === "hub") return node.isLinkHub;
  if (issueFilter === "dead_end") return node.isDeadEnd;
  if (issueFilter === "deep") return node.isDeepPage;
  if (issueFilter === "redirect_link") {
    return node.hasRedirectingInbound || node.hasRedirectingOutbound;
  }
  if (issueFilter === "has_issues") return node.openFindingCount > 0;
  if (issueFilter === "critical") return node.criticalCount > 0;
  return true;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildBlueprintSvgMarkup(
  graph: SiteStructureGraph,
  overlay: StructureOverlayMode
): string {
  const width = 1280;
  const colWidth = 180;
  const startX = 160;
  const headerY = 72;
  const folderRowHeight = 76;
  const shownFolders = graph.folderBlocks.slice(0, 14);
  const height = Math.max(420, headerY + shownFolders.length * folderRowHeight + 60);

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#F4F3EE"/>`,
    `<text x="24" y="34" font-family="monospace" font-size="16" font-weight="700" fill="#16181A">WEBINSPECT AI // ARCHITECTURAL SITE STRUCTURE PLAN</text>`,
    `<text x="24" y="54" font-family="monospace" font-size="11" fill="#57554E">${escapeXml(graph.origin)} · ${graph.totalNodes} nodes · Overlays: ${overlay.toUpperCase()} · Orphans: ${graph.counts.orphans} · Hubs: ${graph.counts.hubs}</text>`,
  ];

  graph.depthColumns.forEach((col, colIdx) => {
    const x = startX + colIdx * colWidth;
    lines.push(
      `<line x1="${x}" y1="${headerY}" x2="${x}" y2="${height - 24}" stroke="#D8D5CB" stroke-width="1"/>`,
      `<text x="${x + 8}" y="${headerY - 8}" font-family="monospace" font-size="10" font-weight="700" fill="#57554E">${escapeXml(col.label.toUpperCase())} (${col.count})</text>`
    );
  });

  shownFolders.forEach((fb, rowIdx) => {
    const y = headerY + rowIdx * folderRowHeight;
    lines.push(
      `<line x1="24" y1="${y}" x2="${width - 24}" y2="${y}" stroke="#D8D5CB" stroke-width="1"/>`,
      `<rect x="24" y="${y + 8}" width="124" height="28" fill="#ECEAE2" stroke="#16181A" stroke-width="1"/>`,
      `<text x="32" y="${y + 26}" font-family="monospace" font-size="11" font-weight="700" fill="#16181A">${escapeXml(fb.label.slice(0, 16))}</text>`,
      `<text x="32" y="${y + 52}" font-family="monospace" font-size="9" fill="#57554E">${fb.nodeCount} routes</text>`
    );

    const members = fb.nodeUrls
      .map((u) => graph.nodeByUrl[u])
      .filter((n): n is StructureNode => Boolean(n));

    DEPTH_COLUMN_KEYS.forEach((key, colIdx) => {
      const bucketNodes = members.filter(
        (n) => getDepthBucketKey(n.depthFromHome) === key
      );
      bucketNodes.slice(0, 2).forEach((node, slotIdx) => {
        const x = startX + colIdx * colWidth + 8;
        const boxY = y + 8 + slotIdx * 30;
        const stroke =
          node.isOrphanCandidate || node.criticalCount > 0 ? "#B92F18" : "#16181A";
        const dash = node.isOrphanCandidate ? ` stroke-dasharray="4 2"` : "";
        const readout = getOverlayReadout(node, overlay).label;
        lines.push(
          `<rect x="${x}" y="${boxY}" width="${colWidth - 20}" height="24" fill="#F4F3EE" stroke="${stroke}" stroke-width="1.2"${dash}/>`,
          `<text x="${x + 6}" y="${boxY + 11}" font-family="monospace" font-size="9" font-weight="700" fill="#16181A">${escapeXml(node.path.slice(0, 22))}</text>`,
          `<text x="${x + 6}" y="${boxY + 21}" font-family="monospace" font-size="8" fill="#57554E">${escapeXml(readout)}</text>`
        );
      });
      if (bucketNodes.length > 2) {
        const x = startX + colIdx * colWidth + 12;
        lines.push(
          `<text x="${x}" y="${y + 70}" font-family="monospace" font-size="8" fill="#57554E">+${bucketNodes.length - 2} more</text>`
        );
      }
    });
  });

  lines.push(`</svg>`);
  return lines.join("");
}

const BlueprintNodeTile = memo(function BlueprintNodeTile({
  node,
  overlay,
  isSelected,
  isConnected,
  diffBadge,
  registerRef,
  onSelect,
}: {
  node: StructureNode;
  overlay: StructureOverlayMode;
  isSelected: boolean;
  isConnected: boolean;
  diffBadge?: "added" | "moved" | null;
  registerRef: (url: string, el: HTMLButtonElement | null) => void;
  onSelect: (url: string) => void;
}) {
  const readout = getOverlayReadout(node, overlay);
  const patternClass = getNodeStatusPatternClass(node);
  const roleFlags = [
    node.isLinkHub ? "HUB" : null,
    node.isOrphanCandidate ? "ORPHAN" : null,
    node.isDeadEnd ? "DEAD" : null,
    node.isDeepPage ? `D${node.depthFromHome}` : null,
  ].filter(Boolean);

  return (
    <button
      ref={(el) => registerRef(node.url, el)}
      type="button"
      onClick={() => onSelect(node.url)}
      aria-pressed={isSelected}
      aria-label={`Select page ${node.path} (depth ${node.depthFromHome ?? "unlinked"}, ${readout.label})`}
      className={`w-full text-left border px-2 py-1.5 rounded-[2px] font-mono-ledger text-[11px] leading-tight cursor-pointer transition-colors relative ${
        isSelected
          ? "border-2 border-[var(--signal)] bg-[var(--paper-elevated)] ring-1 ring-[var(--signal)]"
          : isConnected
            ? "border-[var(--ink)] bg-[var(--paper-elevated)]"
            : node.isOrphanCandidate
              ? "border-dashed border-[var(--signal)] bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
              : "border-[var(--ink)]/50 bg-[var(--paper)] hover:border-[var(--ink)] hover:bg-[var(--paper-elevated)]"
      } ${node.isLinkHub ? "outline outline-1 outline-offset-1 outline-[var(--ink)]/50" : ""} ${
        node.isDeadEnd ? "border-b-2 border-b-[var(--ink)]" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <span className="flex items-center gap-1.5 min-w-0">
          <span
            aria-hidden="true"
            className={`inline-block w-2.5 h-2.5 shrink-0 border border-[var(--ink)] ${
              node.crawlStatus === "passed"
                ? "bg-[var(--ink)]"
                : node.crawlStatus === "error"
                  ? "bg-[var(--signal)]"
                  : patternClass
            }`}
          />
          <span className="truncate font-semibold text-[var(--ink)]">{node.path}</span>
        </span>
        {diffBadge && (
          <span
            className={`text-[9px] uppercase px-1 border shrink-0 ${
              diffBadge === "added"
                ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                : "border-[var(--signal)] text-[var(--signal)]"
            }`}
          >
            {diffBadge === "added" ? "+NEW" : "MOVED"}
          </span>
        )}
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px]">
        <span
          className={
            readout.highlight === "signal"
              ? "text-[var(--signal)] font-semibold"
              : "text-[var(--ink-muted)]"
          }
        >
          {readout.label}
        </span>
        <span className="text-[var(--ink-muted)]">
          ←{node.inboundCount} →{node.outboundCount}
        </span>
      </div>

      {roleFlags.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {roleFlags.map((flag) => (
            <span
              key={flag}
              className={`text-[9px] uppercase px-1 border ${
                flag === "ORPHAN"
                  ? "border-[var(--signal)] text-[var(--signal)]"
                  : "border-[var(--ink)]/40 text-[var(--ink-muted)]"
              }`}
            >
              {flag}
            </span>
          ))}
        </div>
      )}
    </button>
  );
});

interface ConnectorPath {
  key: string;
  d: string;
  isOutbound: boolean;
  isRedirecting: boolean;
}

export function SiteStructureMapClient({
  graph,
  diff,
  availableAudits,
  selectedAuditId,
  baselineAuditId,
  isSample,
  featureEnabled = true,
}: {
  graph: SiteStructureGraph;
  diff: SiteStructureDiff | null;
  availableAudits: AuditRecord[];
  selectedAuditId: string | null;
  baselineAuditId: string | null;
  isSample: boolean;
  featureEnabled?: boolean;
}) {
  const router = useRouter();
  const { viewMode } = useWorkspaceView();
  const [overlay, setOverlay] = useState<StructureOverlayMode>("health");
  const [folderFilter, setFolderFilter] = useState<string>("all");
  const [depthFilter, setDepthFilter] = useState<string>("all");
  const [issueFilter, setIssueFilter] = useState<StructureIssueFilter>("all");
  const [search, setSearch] = useState("");
  const [viewOverride, setViewOverride] = useState<"auto" | "plan" | "table">("auto");
  const [showMoreFilters, setShowMoreFilters] = useState(() =>
    Boolean(baselineAuditId)
  );
  const [selectedUrl, setSelectedUrl] = useState<string>(
    graph.homeUrl || graph.nodes[0]?.url || ""
  );
  const [tableLimit, setTableLimit] = useState<number>(150);
  const [connectors, setConnectors] = useState<ConnectorPath[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const blueprintContainerRef = useRef<HTMLDivElement | null>(null);
  const tileRefMap = useRef<Map<string, HTMLButtonElement>>(new Map());

  const registerTileRef = useCallback((url: string, el: HTMLButtonElement | null) => {
    if (el) {
      tileRefMap.current.set(url, el);
    } else {
      tileRefMap.current.delete(url);
    }
  }, []);

  const diffLookup = useMemo(() => {
    const addedSet = new Set<string>();
    const movedMap = new Map<string, SiteStructureDiff["moved"][number]>();
    if (diff) {
      for (const n of diff.added) addedSet.add(n.path);
      for (const m of diff.moved) movedMap.set(m.path, m);
    }
    return { addedSet, movedMap };
  }, [diff]);

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return graph.nodes.filter((node) => {
      if (folderFilter !== "all" && node.folder !== folderFilter) return false;
      if (depthFilter !== "all") {
        if (getDepthBucketKey(node.depthFromHome) !== depthFilter) return false;
      }
      if (!matchesIssueFilter(node, issueFilter)) return false;
      if (q) {
        const hay = `${node.path} ${node.title} ${node.folder}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [depthFilter, folderFilter, graph.nodes, issueFilter, search]);

  const visibleFolderBlocks = useMemo(() => {
    const byFolder = new Map<string, StructureNode[]>();
    for (const node of filteredNodes) {
      const list = byFolder.get(node.folder) ?? [];
      list.push(node);
      byFolder.set(node.folder, list);
    }
    return graph.folderBlocks
      .filter((fb) => byFolder.has(fb.folder))
      .map((fb) => ({
        ...fb,
        members: byFolder.get(fb.folder) ?? [],
      }));
  }, [filteredNodes, graph.folderBlocks]);

  const activeNode =
    graph.nodeByUrl[selectedUrl] ?? filteredNodes[0] ?? graph.nodes[0] ?? null;

  const activeInbound = useMemo(
    () => (activeNode ? (graph.inboundByUrl[activeNode.url] ?? []) : []),
    [activeNode, graph.inboundByUrl]
  );
  const activeOutbound = useMemo(
    () => (activeNode ? (graph.outboundByUrl[activeNode.url] ?? []) : []),
    [activeNode, graph.outboundByUrl]
  );

  const connectedUrlSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeNode) return set;
    for (const e of activeInbound) set.add(e.sourceUrl);
    for (const e of activeOutbound) {
      if (!e.isExternal) set.add(e.resolvedTargetUrl);
    }
    return set;
  }, [activeInbound, activeNode, activeOutbound]);

  // Compute orthogonal thin architectural connectors for the active node cleanly
  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      const container = blueprintContainerRef.current;
      const activeEl = activeNode ? tileRefMap.current.get(activeNode.url) : null;
      if (!container || !activeNode || !activeEl) {
        setConnectors([]);
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const scrollLeft = container.scrollLeft;
      const scrollTop = container.scrollTop;

      function getAnchor(el: HTMLElement) {
        const rect = el.getBoundingClientRect();
        return {
          left: rect.left - containerRect.left + scrollLeft,
          right: rect.right - containerRect.left + scrollLeft,
          midY: rect.top - containerRect.top + scrollTop + rect.height / 2,
        };
      }

      const activeBox = getAnchor(activeEl);
      const nextPaths: ConnectorPath[] = [];
      const drawn = new Set<string>();

      for (const edge of activeInbound.slice(0, 20)) {
        const srcEl = tileRefMap.current.get(edge.sourceUrl);
        if (!srcEl || edge.sourceUrl === activeNode.url) continue;
        const key = `in:${edge.sourceUrl}->${activeNode.url}`;
        if (drawn.has(key)) continue;
        drawn.add(key);

        const srcBox = getAnchor(srcEl);
        const startX = srcBox.right;
        const startY = srcBox.midY;
        const endX = activeBox.left;
        const endY = activeBox.midY;
        const midX = Math.round((startX + endX) / 2);
        nextPaths.push({
          key,
          d: `M ${startX} ${startY} L ${midX} ${startY} L ${midX} ${endY} L ${endX} ${endY}`,
          isOutbound: false,
          isRedirecting: edge.isRedirecting,
        });
      }

      for (const edge of activeOutbound.filter((e) => !e.isExternal).slice(0, 20)) {
        const tgtEl = tileRefMap.current.get(edge.resolvedTargetUrl);
        if (!tgtEl || edge.resolvedTargetUrl === activeNode.url) continue;
        const key = `out:${activeNode.url}->${edge.resolvedTargetUrl}`;
        if (drawn.has(key)) continue;
        drawn.add(key);

        const tgtBox = getAnchor(tgtEl);
        const startX = activeBox.right;
        const startY = activeBox.midY;
        const endX = tgtBox.left;
        const endY = tgtBox.midY;
        const midX = Math.round((startX + endX) / 2);
        nextPaths.push({
          key,
          d: `M ${startX} ${startY} L ${midX} ${startY} L ${midX} ${endY} L ${endX} ${endY}`,
          isOutbound: true,
          isRedirecting: edge.isRedirecting,
        });
      }

      setConnectors(nextPaths);
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [activeInbound, activeNode, activeOutbound, filteredNodes, viewOverride]);

  const handleExportCsv = useCallback(() => {
    const csv = exportSiteStructureToCsv(graph, diff);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const hostSlug = graph.origin.replace(/[^a-zA-Z0-9.-]/g, "_");
    a.download = `site-structure-${hostSlug}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setToast(`Exported ${graph.totalNodes} rows to CSV.`);
  }, [diff, graph]);

  const handleExportImage = useCallback(async () => {
    const svgMarkup = buildBlueprintSvgMarkup(graph, overlay);
    const hostSlug = graph.origin.replace(/[^a-zA-Z0-9.-]/g, "_");
    try {
      const svgBlob = new Blob([svgMarkup], {
        type: "image/svg+xml;charset=utf-8",
      });
      const svgUrl = URL.createObjectURL(svgBlob);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("SVG render failed"));
        img.src = svgUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = img.width || 1280;
      canvas.height = img.height || 720;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.fillStyle = "#F4F3EE";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(svgUrl);

      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((blob) => resolve(blob), "image/png")
      );
      if (!pngBlob) throw new Error("PNG export unavailable");
      const pngUrl = URL.createObjectURL(pngBlob);
      const link = document.createElement("a");
      link.href = pngUrl;
      link.download = `site-structure-${hostSlug}.png`;
      link.click();
      URL.revokeObjectURL(pngUrl);
      setToast("Downloaded architectural plan PNG.");
    } catch {
      // Deterministic clean SVG fallback
      const fallbackBlob = new Blob([svgMarkup], {
        type: "image/svg+xml;charset=utf-8",
      });
      const url = URL.createObjectURL(fallbackBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `site-structure-${hostSlug}.svg`;
      a.click();
      URL.revokeObjectURL(url);
      setToast("Downloaded architectural plan SVG.");
    }
  }, [graph, overlay]);

  function handleBaselineChange(nextBaselineId: string) {
    const params = new URLSearchParams();
    if (selectedAuditId) params.set("auditId", selectedAuditId);
    if (nextBaselineId) params.set("compareId", nextBaselineId);
    router.push(`/structure?${params.toString()}`);
  }

  if (!featureEnabled) {
    return (
      <EmptyState
        title="Site Structure Map disabled"
        description="The site-structure-map-enabled feature flag is currently switched off. Enable it in Vercel Flags to view link graphs and depth maps."
      />
    );
  }

  const displayedTableNodes = filteredNodes.slice(0, tableLimit);
  const planVisibilityClass =
    viewOverride === "table"
      ? "hidden"
      : viewOverride === "plan"
        ? "block"
        : "hidden lg:block";
  const tableVisibilityClass =
    viewOverride === "plan"
      ? "hidden"
      : viewOverride === "table"
        ? "block"
        : "block lg:hidden";

  const activeSuggestions = activeNode
    ? graph.suggestions.filter(
        (s) => s.sourceUrl === activeNode.url || s.targetUrl === activeNode.url
      )
    : [];

  const filtersExpanded =
    showMoreFilters ||
    viewMode === "developer" ||
    folderFilter !== "all" ||
    depthFilter !== "all" ||
    issueFilter !== "all" ||
    Boolean(baselineAuditId);

  const overviewQuery = isSample
    ? "?sample=1"
    : selectedAuditId
      ? `?auditId=${encodeURIComponent(selectedAuditId)}`
      : "";

  return (
    <div className="space-y-8">
      {isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${graph.origin} · ${graph.totalNodes} NODES · DEPTH 0..${graph.maxDepthReached}`}
        />
      )}

      {/* Header + Export Controls */}
      <header className="border-b pb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1.5">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            {viewMode === "simple"
              ? `SITE STRUCTURE MAP // ${graph.origin}`
              : `ARCHITECTURAL SITE PLAN // ${graph.origin}`}
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Site Structure Map &amp; Link Graph
          </h1>
          <p className="text-sm text-[var(--ink-muted)] max-w-[68ch]">
            {viewMode === "simple" ? (
              <>
                See how many clicks it takes to reach every page from{" "}
                <span className="font-mono-ledger">{graph.homePath}</span>, plus
                unlinked orphan pages, dead ends, and redirect chains.
              </>
            ) : (
              <>
                Ruled by BFS click depth from{" "}
                <span className="font-mono-ledger">{graph.homePath}</span> after
                resolving canonicals and redirects. Folders form labelled swimlanes; the
                keyboard-accessible Tree Table mirrors all graph metrics.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href={`/overview${overviewQuery}`}
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
          >
            Back to Overview
          </Link>
          <LedgerButton variant="secondary" onClick={handleExportImage}>
            Export Image
          </LedgerButton>
          <LedgerButton variant="secondary" onClick={handleExportCsv}>
            Export CSV
          </LedgerButton>
        </div>
      </header>

      {/* Summary Strip */}
      <section
        aria-label="Structure graph summary metrics"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
      >
        {[
          {
            label: viewMode === "simple" ? "Pages Found" : "Total Nodes",
            value: graph.totalNodes,
            filter: "all" as const,
          },
          {
            label: viewMode === "simple" ? "Orphan Pages" : "Orphan Candidates",
            value: graph.counts.orphans,
            filter: "orphan" as const,
            warn: graph.counts.orphans > 0,
          },
          {
            label: viewMode === "simple" ? "Key Link Hubs" : "Link Hubs",
            value: graph.counts.hubs,
            filter: "hub" as const,
          },
          {
            label: "Dead Ends",
            value: graph.counts.deadEnds,
            filter: "dead_end" as const,
            warn: graph.counts.deadEnds > 0,
          },
          {
            label: viewMode === "simple" ? "Deep (4+ Clicks)" : "Deep Pages (4+)",
            value: graph.counts.deepPages,
            filter: "deep" as const,
            warn: graph.counts.deepPages > 0,
          },
          {
            label: "Redirecting Links",
            value: graph.counts.redirectingLinks,
            filter: "redirect_link" as const,
            warn: graph.counts.redirectingLinks > 0,
          },
        ].map((stat) => (
          <button
            key={stat.label}
            type="button"
            onClick={() => setIssueFilter(stat.filter)}
            className={`text-left border p-3 rounded-[2px] cursor-pointer transition-colors ${
              issueFilter === stat.filter
                ? "border-[var(--ink)] bg-[var(--paper-elevated)]"
                : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
            }`}
          >
            <p className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
              {stat.label}
            </p>
            <p
              className={`ledger-numeral text-2xl font-semibold mt-1 ${
                stat.warn ? "text-[var(--signal)]" : "text-[var(--ink)]"
              }`}
            >
              {stat.value}
            </p>
          </button>
        ))}
      </section>

      {graph.orphansUncertain && graph.orphanUncertaintyReason && (
        <div
          role="status"
          className="border-l-2 border-[var(--signal)] bg-[var(--paper-elevated)] p-3.5 text-xs space-y-1"
        >
          <p className="font-mono-ledger font-semibold uppercase text-[var(--signal)]">
            CRAWL COVERAGE NOTE // ORPHAN UNCERTAINTY
          </p>
          <p className="text-[var(--ink)]">{graph.orphanUncertaintyReason}</p>
        </div>
      )}

      {/* Controls: View Switcher, Overlays, Filters & Audit Diff Selector */}
      <section
        aria-label="Structure map filters and overlay controls"
        className="border bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] mr-1">
              Overlay:
            </span>
            {(
              [
                { id: "health", label: "Health" },
                { id: "severity", label: "Severity" },
                { id: "status_code", label: "Status Code" },
                { id: "word_count", label: "Word Count" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={overlay === opt.id}
                onClick={() => setOverlay(opt.id)}
                className={`border px-2.5 py-1 font-mono-ledger text-xs uppercase rounded-[2px] cursor-pointer ${
                  overlay === opt.id
                    ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                    : "border-[var(--ink)]/40 bg-[var(--paper)] hover:border-[var(--ink)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Structure representation mode"
            className="flex flex-wrap items-center gap-1.5 font-mono-ledger text-xs"
          >
            {(
              [
                { id: "auto", label: "Auto (Responsive)" },
                { id: "plan", label: "Architectural Plan" },
                { id: "table", label: "Tree Table" },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                aria-pressed={viewOverride === mode.id}
                onClick={() => setViewOverride(mode.id)}
                className={`border px-2.5 py-1 uppercase rounded-[2px] cursor-pointer ${
                  viewOverride === mode.id
                    ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                    : "border-[var(--ink)]/40 bg-[var(--paper)] hover:border-[var(--ink)]"
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex-1 max-w-md">
            <label
              htmlFor="structure-search"
              className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
            >
              Route Search
            </label>
            <input
              id="structure-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="/docs, /pricing..."
              className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 text-xs font-mono-ledger"
            />
          </div>

          {viewMode === "simple" && (
            <button
              type="button"
              aria-expanded={filtersExpanded}
              onClick={() => setShowMoreFilters((prev) => !prev)}
              className="min-h-[38px] border border-[var(--ink)]/50 bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs rounded-[2px] hover:border-[var(--ink)] self-start sm:self-auto cursor-pointer"
            >
              {filtersExpanded
                ? "Hide folder & compare filters ▴"
                : "More filters & compare ▾"}
            </button>
          )}
        </div>

        {filtersExpanded && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t">
            <div>
              <label
                htmlFor="structure-folder"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Folder Block
              </label>
              <select
                id="structure-folder"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger"
              >
                <option value="all">All Folders ({graph.folderBlocks.length})</option>
                {graph.folderBlocks.map((fb) => (
                  <option key={fb.folder} value={fb.folder}>
                    {fb.label} ({fb.nodeCount})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="structure-depth"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Click Depth
              </label>
              <select
                id="structure-depth"
                value={depthFilter}
                onChange={(e) => setDepthFilter(e.target.value)}
                className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger"
              >
                <option value="all">All Depths ({graph.totalNodes})</option>
                {graph.depthColumns.map((col) => (
                  <option key={col.key} value={col.key}>
                    {col.label} ({col.count})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="structure-issue-filter"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Structure / Issue
              </label>
              <select
                id="structure-issue-filter"
                value={issueFilter}
                onChange={(e) => setIssueFilter(e.target.value as StructureIssueFilter)}
                className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger"
              >
                <option value="all">All Routes</option>
                <option value="orphan">Orphan Candidates</option>
                <option value="hub">Link Hubs</option>
                <option value="dead_end">Dead Ends</option>
                <option value="deep">Deep Pages (4+)</option>
                <option value="redirect_link">Redirecting Internal Links</option>
                <option value="has_issues">Has Open Issues</option>
                <option value="critical">Critical Severity Only</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="structure-compare"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Compare Baseline Audit
              </label>
              <select
                id="structure-compare"
                value={baselineAuditId ?? ""}
                onChange={(e) => handleBaselineChange(e.target.value)}
                disabled={availableAudits.length < 2}
                className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger disabled:opacity-60"
              >
                <option value="">
                  {availableAudits.length < 2
                    ? "Single audit only"
                    : "None (Current only)"}
                </option>
                {availableAudits
                  .filter((a) => a.id !== selectedAuditId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {new Date(a.created_at).toLocaleDateString()} ·{" "}
                      {a.pages_crawled ?? 0}p · score {a.overall_score ?? "—"}
                    </option>
                  ))}
              </select>
            </div>
          </div>
        )}
      </section>

      {/* Diff Strip (Added / Removed / Moved Pages) */}
      {diff && (
        <section
          aria-labelledby="structure-diff-heading"
          className="border border-[var(--ink)] bg-[var(--paper)] p-4 rounded-[2px] space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
            <h2
              id="structure-diff-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest"
            >
              STRUCTURE COMPARISON // ADDED · REMOVED · MOVED
            </h2>
            <p className="font-mono-ledger text-xs tabular-nums">
              +{diff.added.length} added · -{diff.removed.length} removed ·{" "}
              {diff.moved.length} moved · {diff.unchangedCount} unchanged
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                Added Pages ({diff.added.length})
              </p>
              {diff.added.length === 0 ? (
                <p className="text-[var(--ink-muted)]">None</p>
              ) : (
                <ul className="space-y-1 font-mono-ledger">
                  {diff.added.slice(0, 8).map((n) => (
                    <li key={n.path}>
                      <button
                        type="button"
                        onClick={() => setSelectedUrl(n.url)}
                        className="underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer"
                      >
                        + {n.path} (D{n.depthFromHome ?? "?"})
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-1">
              <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                Removed Pages ({diff.removed.length})
              </p>
              {diff.removed.length === 0 ? (
                <p className="text-[var(--ink-muted)]">None</p>
              ) : (
                <ul className="space-y-1 font-mono-ledger text-[var(--signal)]">
                  {diff.removed.slice(0, 8).map((n) => (
                    <li key={n.path}>- {n.path}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-1">
              <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                Moved / Depth Changed ({diff.moved.length})
              </p>
              {diff.moved.length === 0 ? (
                <p className="text-[var(--ink-muted)]">None</p>
              ) : (
                <ul className="space-y-1 font-mono-ledger">
                  {diff.moved.slice(0, 8).map((m) => (
                    <li key={m.path} className="truncate" title={m.reasons.join("; ")}>
                      Δ {m.path} (D{m.baselineDepth ?? "?"} → D{m.currentDepth ?? "?"})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Main Split: Left (Blueprint Plan & Tree Table) + Right Margin (Node Inspector & Suggestions) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6 min-w-0">
          {/* DESKTOP ARCHITECTURAL BLUEPRINT (Ruled Depth Columns x Labelled Folder Blocks + SVG Connectors) */}
          <section
            aria-label="Architectural Blueprint Plan"
            className={`${planVisibilityClass} border border-[var(--ink)] bg-[var(--paper)] rounded-[2px] overflow-hidden`}
          >
            <div className="border-b bg-[var(--paper-elevated)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-ledger">
              <span className="uppercase tracking-wider font-semibold">
                ARCHITECTURAL ELEVATION // DEPTH COLUMNS × FOLDER BLOCKS (
                {filteredNodes.length} SHOWN)
              </span>
              <span className="text-[var(--ink-muted)]">
                Pattern legend: solid=pass · diag=warn · cross=crit · dashed=orphan ·
                double-frame=hub
              </span>
            </div>

            <div
              ref={blueprintContainerRef}
              tabIndex={0}
              role="region"
              aria-label="Scrollable architectural site plan"
              className="relative overflow-x-auto max-h-[680px] overflow-y-auto"
            >
              {/* Thin SVG Connectors Layer scoped to selected page */}
              {connectors.length > 0 && (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 w-full h-full z-10"
                >
                  {connectors.map((c) => (
                    <path
                      key={c.key}
                      d={c.d}
                      fill="none"
                      stroke={
                        c.isRedirecting || c.isOutbound ? "var(--signal)" : "var(--ink)"
                      }
                      strokeWidth={c.isRedirecting ? "1.6" : "1.2"}
                      strokeDasharray={c.isRedirecting ? "4 3" : undefined}
                      strokeOpacity="0.85"
                    />
                  ))}
                </svg>
              )}

              <div className="min-w-[880px] relative z-20">
                {/* Ruled Depth Column Header */}
                <div className="grid grid-cols-7 border-b border-[var(--ink)] bg-[var(--paper-elevated)] sticky top-0 z-30 font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                  <div className="p-2.5 border-r font-semibold text-[var(--ink)]">
                    Folder Block
                  </div>
                  {graph.depthColumns.map((col) => (
                    <div key={col.key} className="p-2.5 border-r last:border-r-0">
                      <span className="block text-[var(--ink)] font-semibold">
                        {col.label}
                      </span>
                      <span>{col.count} routes</span>
                    </div>
                  ))}
                </div>

                {visibleFolderBlocks.length === 0 ? (
                  <div className="p-6 text-xs font-mono-ledger text-[var(--ink-muted)]">
                    No routes match your active folder, depth, or issue filters.
                  </div>
                ) : (
                  visibleFolderBlocks.map((fb) => (
                    <div
                      key={fb.folder}
                      className="grid grid-cols-7 border-b last:border-b-0 items-stretch"
                    >
                      {/* Folder Swimlane Label Block */}
                      <div className="p-3 border-r bg-[var(--paper-elevated)]/60 flex flex-col justify-between gap-1">
                        <div>
                          <p className="font-mono-ledger text-xs font-semibold break-all">
                            {fb.label}
                          </p>
                          <p className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                            {fb.members.length} visible
                          </p>
                        </div>
                        {(fb.orphanCount > 0 || fb.criticalCount > 0) && (
                          <div className="font-mono-ledger text-[9px] uppercase text-[var(--signal)]">
                            {fb.orphanCount > 0 ? `${fb.orphanCount} orphan ` : ""}
                            {fb.criticalCount > 0 ? `${fb.criticalCount} crit` : ""}
                          </div>
                        )}
                      </div>

                      {/* 6 Depth Columns */}
                      {DEPTH_COLUMN_KEYS.map((colKey) => {
                        const cellNodes = fb.members.filter(
                          (n) => getDepthBucketKey(n.depthFromHome) === colKey
                        );
                        return (
                          <div
                            key={`${fb.folder}-${colKey}`}
                            className="p-2 border-r last:border-r-0 space-y-1.5 min-h-[58px]"
                          >
                            {cellNodes.map((node) => (
                              <BlueprintNodeTile
                                key={node.url}
                                node={node}
                                overlay={overlay}
                                isSelected={activeNode?.url === node.url}
                                isConnected={connectedUrlSet.has(node.url)}
                                diffBadge={
                                  diffLookup.addedSet.has(node.path)
                                    ? "added"
                                    : diffLookup.movedMap.has(node.path)
                                      ? "moved"
                                      : null
                                }
                                registerRef={registerTileRef}
                                onSelect={setSelectedUrl}
                              />
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* EQUIVALENT ACCESSIBLE TREE TABLE (Mobile Default + Screen-Reader / Keyboard Parity) */}
          <section
            aria-label="Accessible site structure tree table"
            className={`${tableVisibilityClass} border border-[var(--ink)] bg-[var(--paper)] rounded-[2px] overflow-hidden`}
          >
            <div className="border-b bg-[var(--paper-elevated)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-mono-ledger text-xs uppercase tracking-wider font-semibold">
                STRUCTURE TREE TABLE ({filteredNodes.length} ROUTES)
              </h2>
              <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                Keyboard &amp; Screen-Reader Equivalent
              </span>
            </div>

            <div
              className="overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label="Scrollable site structure tree table"
            >
              <table
                role="treegrid"
                aria-label="Site structure hierarchy and link metrics"
                className="w-full border-collapse text-left text-xs"
              >
                <thead>
                  <tr className="border-b bg-[var(--paper-elevated)] font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                    <th className="p-2.5">Route / Folder</th>
                    <th className="p-2.5">Depth</th>
                    <th className="p-2.5">Overlay ({overlay.replace("_", " ")})</th>
                    <th className="p-2.5">In / Out</th>
                    <th className="p-2.5">Structure Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {displayedTableNodes.map((node) => {
                    const readout = getOverlayReadout(node, overlay);
                    const indentLevel = (node.depthFromHome ?? 1) + 1;
                    const indentPx = Math.min((node.depthFromHome ?? 0) * 14, 56);
                    const isSelected = activeNode?.url === node.url;
                    const roles = [
                      node.isOrphanCandidate ? "Orphan" : null,
                      node.isLinkHub ? "Hub" : null,
                      node.isDeadEnd ? "Dead End" : null,
                      node.isDeepPage ? "Deep" : null,
                      node.hasRedirectingInbound ? "Redirect Target" : null,
                    ]
                      .filter(Boolean)
                      .join(", ");

                    return (
                      <tr
                        key={node.url}
                        aria-level={indentLevel}
                        aria-selected={isSelected}
                        className={
                          isSelected
                            ? "bg-[var(--paper-elevated)]"
                            : "hover:bg-[var(--paper-elevated)]/60"
                        }
                      >
                        <td className="p-2.5 font-mono-ledger">
                          <div
                            style={{ paddingLeft: `${indentPx}px` }}
                            className="flex items-center gap-1.5"
                          >
                            {indentPx > 0 && (
                              <span
                                aria-hidden="true"
                                className="text-[var(--ink-muted)]"
                              >
                                └─
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedUrl(node.url)}
                              className="text-left font-semibold underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer break-all"
                            >
                              {node.path}
                            </button>
                          </div>
                          <span
                            style={{ paddingLeft: `${indentPx}px` }}
                            className="block text-[10px] text-[var(--ink-muted)]"
                          >
                            Folder: {node.folder}
                          </span>
                        </td>
                        <td className="p-2.5 font-mono-ledger tabular-nums whitespace-nowrap">
                          {node.depthFromHome === null
                            ? "Unlinked"
                            : `D${node.depthFromHome}`}
                        </td>
                        <td className="p-2.5 font-mono-ledger whitespace-nowrap">
                          <span
                            className={
                              readout.highlight === "signal"
                                ? "text-[var(--signal)] font-semibold"
                                : ""
                            }
                          >
                            {readout.label}
                          </span>
                        </td>
                        <td className="p-2.5 font-mono-ledger tabular-nums whitespace-nowrap">
                          ←{node.inboundCount} / →{node.outboundCount}
                        </td>
                        <td className="p-2.5 font-mono-ledger text-[10px] uppercase">
                          {roles || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredNodes.length > displayedTableNodes.length && (
              <div className="border-t p-3 flex items-center justify-between bg-[var(--paper-elevated)] text-xs font-mono-ledger">
                <span>
                  Showing {displayedTableNodes.length} of {filteredNodes.length} routes
                </span>
                <LedgerButton
                  variant="secondary"
                  onClick={() => setTableLimit(filteredNodes.length)}
                >
                  Show All {filteredNodes.length} Routes
                </LedgerButton>
              </div>
            )}
          </section>

          {/* Rule-Based Internal Link Suggestions Sheet */}
          <section
            aria-labelledby="suggestions-heading"
            className="border bg-[var(--paper)] p-5 rounded-[2px] space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
              <h2
                id="suggestions-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                SUGGESTED INTERNAL LINKS ({graph.suggestions.length} CANDIDATES)
              </h2>
              <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                Rule-based graph candidates
              </span>
            </div>

            {graph.suggestions.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)]">
                No missing orphan, deep-page, dead-end, or redirecting link
                opportunities detected.
              </p>
            ) : (
              <ul className="divide-y text-xs">
                {graph.suggestions.slice(0, 12).map((sug) => (
                  <li key={sug.id} className="py-2.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-ledger">
                      <span>
                        <span className="uppercase border px-1 py-0.5 mr-2 text-[10px]">
                          {sug.priority} · {sug.kind.replace(/_/g, " ")}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedUrl(sug.sourceUrl)}
                          className="underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer"
                        >
                          {sug.sourcePath}
                        </button>{" "}
                        →{" "}
                        <button
                          type="button"
                          onClick={() => setSelectedUrl(sug.targetUrl)}
                          className="font-semibold underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer"
                        >
                          {sug.targetPath}
                        </button>
                      </span>
                    </div>
                    <p className="text-[var(--ink-muted)]">{sug.reason}</p>
                    <p className="font-mono-ledger text-[11px] text-[var(--ink)]">
                      Impact: {sug.expectedImpact}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Right Sticky Margin Inspector: Selected Page Inbound & Outbound Links */}
        <aside
          aria-label="Selected page inbound and outbound links inspector"
          className="lg:col-span-4 space-y-4 lg:sticky lg:top-20"
        >
          {activeNode ? (
            <div className="border border-[var(--ink)] bg-[var(--paper)] p-4 rounded-[2px] space-y-4">
              <div className="border-b pb-3 space-y-1">
                <p className="font-mono-ledger text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
                  {viewMode === "simple"
                    ? `SELECTED PAGE // ${activeNode.folder}`
                    : `NODE INSPECTOR // ${activeNode.folder}`}
                </p>
                <h2 className="text-base font-semibold font-mono-ledger break-all">
                  {activeNode.path}
                </h2>
                <p className="text-xs text-[var(--ink-muted)] truncate">
                  {activeNode.title}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-2 font-mono-ledger text-xs border-b pb-3">
                <div>
                  <dt className="text-[10px] uppercase text-[var(--ink-muted)]">
                    Click Depth
                  </dt>
                  <dd className="font-semibold">
                    {activeNode.depthFromHome === null
                      ? "Unlinked / Orphan"
                      : `${activeNode.depthFromHome} click(s) from /`}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[var(--ink-muted)]">
                    HTTP / Health
                  </dt>
                  <dd className="font-semibold">
                    {activeNode.httpStatus ?? "—"} · {activeNode.crawlStatus}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[var(--ink-muted)]">
                    Word Count
                  </dt>
                  <dd>{activeNode.wordCount} words</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[var(--ink-muted)]">
                    In Sitemap
                  </dt>
                  <dd>{activeNode.inSitemap ? "Yes" : "No"}</dd>
                </div>
              </dl>

              {activeNode.canonicalTargetDifferent && activeNode.canonicalUrl && (
                <div className="border-l-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-2.5 text-xs font-mono-ledger">
                  <span className="block text-[10px] uppercase text-[var(--ink-muted)]">
                    Canonical Points Elsewhere
                  </span>
                  <span className="break-all">{activeNode.canonicalUrl}</span>
                </div>
              )}

              {activeNode.orphanReason && (
                <div className="border border-[var(--signal)] bg-[var(--paper-elevated)] p-2.5 text-xs">
                  <p className="font-mono-ledger text-[10px] uppercase text-[var(--signal)] font-semibold">
                    Orphan Candidate
                  </p>
                  <p>{activeNode.orphanReason}</p>
                </div>
              )}

              {/* Inbound Links */}
              <div className="space-y-1.5">
                <h3 className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Inbound Internal Links ({activeInbound.length})
                </h3>
                {activeInbound.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)] font-mono-ledger">
                    None recorded from crawled pages.
                  </p>
                ) : (
                  <ul className="divide-y border max-h-44 overflow-y-auto text-xs font-mono-ledger">
                    {activeInbound.map((edge, idx) => (
                      <li key={`${edge.sourceUrl}-${idx}`} className="p-2 space-y-0.5">
                        <button
                          type="button"
                          onClick={() => setSelectedUrl(edge.sourceUrl)}
                          className="underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer break-all text-left"
                        >
                          ← {edge.sourcePath}
                        </button>
                        <p className="text-[10px] text-[var(--ink-muted)] truncate">
                          “{edge.anchorText}”
                          {edge.isRedirecting ? " · REDIRECTING" : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Outbound Links */}
              <div className="space-y-1.5">
                <h3 className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Outbound Links ({activeOutbound.length})
                </h3>
                {activeOutbound.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)] font-mono-ledger">
                    Dead end — 0 outgoing links extracted.
                  </p>
                ) : (
                  <ul className="divide-y border max-h-44 overflow-y-auto text-xs font-mono-ledger">
                    {activeOutbound.map((edge, idx) => (
                      <li key={`${edge.targetUrl}-${idx}`} className="p-2 space-y-0.5">
                        {edge.isExternal ? (
                          <span className="text-[var(--ink-muted)] break-all">
                            ↗ [ext] {edge.targetUrl}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (graph.nodeByUrl[edge.resolvedTargetUrl]) {
                                setSelectedUrl(edge.resolvedTargetUrl);
                              }
                            }}
                            className="underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer break-all text-left"
                          >
                            → {edge.resolvedTargetPath}
                          </button>
                        )}
                        <p className="text-[10px] text-[var(--ink-muted)] truncate">
                          “{edge.anchorText}” ·{" "}
                          {edge.httpStatus
                            ? `HTTP ${edge.httpStatus}`
                            : edge.linkStatus}
                          {edge.isRedirecting ? " · REDIRECT" : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {activeSuggestions.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t">
                  <h3 className="font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                    Suggestions Involving This Route
                  </h3>
                  {activeSuggestions.slice(0, 3).map((s) => (
                    <p key={s.id} className="text-xs text-[var(--ink)]">
                      • {s.sourcePath} → {s.targetPath}: {s.reason}
                    </p>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-2 border-t">
                <Link
                  href={`/pages/${pagePathToSlug(activeNode.path)}${
                    selectedAuditId
                      ? `?auditId=${encodeURIComponent(selectedAuditId)}`
                      : ""
                  }`}
                  className="ledger-btn border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-1.5 font-mono-ledger text-xs uppercase hover:bg-[var(--ink)] hover:text-[var(--paper)]"
                >
                  Open Page Sheet →
                </Link>
                {activeNode.openFindingCount > 0 && (
                  <Link
                    href={`/issues?${new URLSearchParams({
                      ...(selectedAuditId ? { auditId: selectedAuditId } : {}),
                      page: activeNode.path,
                    }).toString()}`}
                    className="ledger-btn border px-3 py-1.5 font-mono-ledger text-xs uppercase hover:border-[var(--ink)]"
                  >
                    Issues ({activeNode.openFindingCount})
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <EmptyState
              title="No page selected"
              description="No pages match your current filter criteria. Reset filters to inspect site structure nodes."
            />
          )}
        </aside>
      </div>

      <LedgerToast
        open={Boolean(toast)}
        message={toast ?? ""}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
