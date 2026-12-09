"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getRuleMeta } from "@/analyzers/registry";
import { GitHubExportWorkOrderModal } from "@/components/GitHubExportWorkOrderModal";
import { MlPredictionPlaceholder } from "@/components/MlPredictionPlaceholder";
import { EvidenceBlock, MarginNote } from "@/components/ledger/LedgerDataDisplay";
import { LedgerDrawer, LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  LedgerButton,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import { exportFindingsToCsv } from "@/features/workspace/compare";
import { pagePathToSlug } from "@/lib/page-slug";
import type {
  Finding,
  FindingResolutionStatus,
  FindingSeverity,
  InspectionCategory,
} from "@/types/inspection";

type SortKey = "severity" | "ruleId" | "page" | "category" | "status";
type GroupKey = "none" | "rule" | "category" | "page";

const SEVERITY_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

function formatEffortLabel(effort: Finding["effort"]): string {
  if (effort === "quick") return "Quick fix";
  if (effort === "moderate") return "Moderate fix";
  if (effort === "substantial") return "Larger fix";
  return effort;
}

export interface InitialExplorerFilters {
  q?: string;
  category?: string;
  severity?: string;
  page?: string;
  status?: string;
  sort?: string;
  group?: string;
}

export function IssuesExplorerClient({
  findings: initialFindings,
  auditId = null,
  initialFilters = {},
  githubIssuesEnabled = true,
}: {
  findings: Finding[];
  auditId?: string | null;
  initialFilters?: InitialExplorerFilters;
  githubIssuesEnabled?: boolean;
}) {
  const { viewMode, setViewMode } = useWorkspaceView();
  const [statusOverrides, setStatusOverrides] = useState<
    Record<string, { status: FindingResolutionStatus; statusReason: string | null }>
  >({});
  const findings = useMemo(
    () =>
      initialFindings.map((item) => {
        const key = item.id ?? item.ruleId;
        const ov = statusOverrides[key];
        return ov
          ? { ...item, status: ov.status, statusReason: ov.statusReason }
          : item;
      }),
    [initialFindings, statusOverrides]
  );
  const [search, setSearch] = useState(initialFilters.q ?? "");
  const [category, setCategory] = useState<InspectionCategory | "all" | "security">(
    (initialFilters.category as InspectionCategory | "all" | "security") || "all"
  );
  const [severity, setSeverity] = useState<FindingSeverity | "all" | "info">(
    (initialFilters.severity as FindingSeverity | "all" | "info") || "all"
  );
  const [pageFilter, setPageFilter] = useState<string>(initialFilters.page ?? "");
  const [statusFilter, setStatusFilter] = useState<FindingResolutionStatus | "all">(
    (initialFilters.status as FindingResolutionStatus | "all") || "all"
  );
  const [sortBy, setSortBy] = useState<SortKey>(
    (initialFilters.sort as SortKey) || "severity"
  );
  const [groupBy, setGroupBy] = useState<GroupKey>(
    (initialFilters.group as GroupKey) || "none"
  );

  const [selectedRuleKey, setSelectedRuleKey] = useState<string>(
    initialFindings[0]?.id ?? initialFindings[0]?.ruleId ?? ""
  );
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [bulkReason, setBulkReason] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(() =>
    Boolean(
      initialFilters.page ||
      (initialFilters.sort && initialFilters.sort !== "severity") ||
      (initialFilters.group && initialFilters.group !== "none") ||
      initialFilters.status === "awaiting_verification" ||
      initialFilters.status === "ignored"
    )
  );
  const [toast, setToast] = useState<string | null>(null);
  const [githubModalState, setGithubModalState] = useState<{
    open: boolean;
    findings: Finding[];
    mode: "single" | "grouped" | "batch";
  }>({ open: false, findings: [], mode: "single" });
  const [linkedIssueBadges, setLinkedIssueBadges] = useState<
    Record<string, { issueNumber: number; issueUrl: string }>
  >({});

  // Shareable filter URL sync cleanly via replaceState
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (auditId) params.set("auditId", auditId);
    if (search.trim()) params.set("q", search.trim());
    if (category !== "all") params.set("category", category);
    if (severity !== "all") params.set("severity", severity);
    if (pageFilter) params.set("page", pageFilter);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (sortBy !== "severity") params.set("sort", sortBy);
    if (groupBy !== "none") params.set("group", groupBy);

    const nextQuery = params.toString();
    const targetUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`;
    window.history.replaceState(null, "", targetUrl);
  }, [auditId, category, groupBy, pageFilter, search, severity, sortBy, statusFilter]);

  const pageOptions = useMemo(() => {
    const paths = new Set<string>();
    for (const f of findings) {
      try {
        paths.add(new URL(f.pageUrl).pathname || "/");
      } catch {
        paths.add(f.pageUrl);
      }
    }
    return Array.from(paths).sort();
  }, [findings]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = findings.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (severity !== "all" && item.severity !== severity) return false;
      const itemStatus = item.status ?? "open";
      if (statusFilter !== "all" && itemStatus !== statusFilter) return false;
      if (pageFilter) {
        try {
          if ((new URL(item.pageUrl).pathname || "/") !== pageFilter) return false;
        } catch {
          if (!item.pageUrl.includes(pageFilter)) return false;
        }
      }
      if (q) {
        const hay =
          `${item.ruleId} ${item.selector} ${item.evidence} ${item.pageUrl} ${item.howToFix}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "severity") {
        const diff =
          (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
        if (diff !== 0) return diff;
      } else if (sortBy === "ruleId") {
        return a.ruleId.localeCompare(b.ruleId);
      } else if (sortBy === "page") {
        return a.pageUrl.localeCompare(b.pageUrl);
      } else if (sortBy === "category") {
        return a.category.localeCompare(b.category);
      } else if (sortBy === "status") {
        return (a.status ?? "open").localeCompare(b.status ?? "open");
      }
      return a.ruleId.localeCompare(b.ruleId);
    });

    return list;
  }, [category, findings, pageFilter, search, severity, sortBy, statusFilter]);

  const groupedSections = useMemo(() => {
    if (groupBy === "none") {
      return [{ label: "All Matching Findings", rows: filtered }];
    }
    const map = new Map<string, Finding[]>();
    for (const item of filtered) {
      let key = item.ruleId;
      if (groupBy === "category") key = item.category.toUpperCase();
      else if (groupBy === "page") {
        try {
          key = new URL(item.pageUrl).pathname || "/";
        } catch {
          key = item.pageUrl;
        }
      }
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([label, rows]) => ({ label, rows }));
  }, [filtered, groupBy]);

  const active =
    filtered.find((f) => (f.id ?? f.ruleId) === selectedRuleKey) ??
    filtered[0] ??
    findings[0];

  // j / k keyboard navigation across filtered findings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (filtered.length === 0) return;

      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const currentIdx = filtered.findIndex(
          (f) => (f.id ?? f.ruleId) === (active?.id ?? active?.ruleId)
        );
        const delta = e.key === "j" ? 1 : -1;
        const nextIdx =
          (Math.max(0, currentIdx) + delta + filtered.length) % filtered.length;
        const next = filtered[nextIdx];
        if (next) setSelectedRuleKey(next.id ?? next.ruleId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, filtered]);

  function getPageSlugFromUrl(pageUrl: string): string {
    try {
      return pagePathToSlug(new URL(pageUrl).pathname);
    } catch {
      return "home";
    }
  }

  const toggleRowCheck = useCallback((key: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  async function applyBulkStatus(targetStatus: FindingResolutionStatus) {
    if (!auditId) {
      setToast("Bulk persistence requires a saved audit run.");
      return;
    }
    const ids = Array.from(checkedIds).filter((id) => !id.startsWith("sample-"));
    if (ids.length === 0) {
      setToast("Select one or more persisted findings first.");
      return;
    }
    if (targetStatus === "ignored" && !bulkReason.trim()) {
      setToast("Enter an ignore reason before bulk ignoring.");
      return;
    }
    setBulkBusy(true);
    try {
      const res = await fetch("/api/findings/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auditId,
          findingIds: ids,
          status: targetStatus,
          statusReason: bulkReason.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setToast(data.happened ?? "Bulk update failed.");
        return;
      }
      setStatusOverrides((prev) => {
        const next = { ...prev };
        for (const id of ids) {
          next[id] = {
            status: targetStatus,
            statusReason: bulkReason.trim() || null,
          };
        }
        return next;
      });
      setCheckedIds(new Set());
      setBulkReason("");
      setToast(`Marked ${data.updatedCount} finding(s) as ${targetStatus}.`);
    } finally {
      setBulkBusy(false);
    }
  }

  function handleExportCsv() {
    const csv = exportFindingsToCsv(
      filtered.map((f) => ({
        ruleId: f.ruleId,
        category: f.category,
        severity: f.severity,
        status: f.status ?? "open",
        pageUrl: f.pageUrl,
        selector: f.selector,
        evidence: f.evidence,
        howToFix: f.howToFix,
      }))
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `webinspect-findings${auditId ? `-${auditId.slice(0, 8)}` : ""}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast(`Exported ${filtered.length} finding(s) to CSV.`);
  }

  async function handleCopyShareUrl() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setToast("Shareable filter URL copied to clipboard.");
    } catch {
      setToast("Copy filter URL from your browser address bar.");
    }
  }

  const auditQuery = auditId ? `?auditId=${encodeURIComponent(auditId)}` : "";

  const statusCounts = useMemo(() => {
    let openCount = 0;
    let fixedCount = 0;
    for (const item of findings) {
      const s = item.status ?? "open";
      if (s === "fixed") fixedCount += 1;
      else if (s === "open") openCount += 1;
    }
    return { total: findings.length, openCount, fixedCount };
  }, [findings]);

  const filtersExpanded = showMoreFilters || viewMode === "developer";

  return (
    <div className="space-y-6">
      {/* Focused Controls Strip (Simple by default; More filters toggleable) */}
      <section
        aria-label="Filter, sort, group, and export controls"
        className="border bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
          <div
            role="group"
            aria-label="Quick status filters"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                { id: "all", label: `All issues (${statusCounts.total})` },
                { id: "open", label: `Needs fixing (${statusCounts.openCount})` },
                { id: "fixed", label: `Fixed (${statusCounts.fixedCount})` },
              ] as const
            ).map((pill) => {
              const selected = statusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setStatusFilter(pill.id)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-[2px] border font-mono-ledger text-xs transition-colors cursor-pointer ${
                    selected
                      ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)] font-semibold"
                      : "bg-[var(--paper)] text-[var(--ink)] border-[var(--rule)] hover:border-[var(--ink)]"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-expanded={filtersExpanded}
            onClick={() => setShowMoreFilters((prev) => !prev)}
            className="min-h-[34px] px-2.5 py-1 rounded-[2px] border bg-[var(--paper)] font-mono-ledger text-xs text-[var(--ink)] hover:border-[var(--ink)] cursor-pointer"
          >
            {filtersExpanded ? "Less filters ▴" : "More filters ▾"}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="sm:col-span-2">
            <label
              htmlFor="explorer-search"
              className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
            >
              Search rule, selector, URL, or evidence
            </label>
            <input
              id="explorer-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                viewMode === "simple"
                  ? "Search by topic, page URL, or rule code (e.g. meta, /pricing)"
                  : "e.g. SEO-001, img, /checkout"
              }
              className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 text-xs font-mono-ledger"
            />
          </div>

          <div>
            <label
              htmlFor="explorer-category"
              className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
            >
              Category
            </label>
            <select
              id="explorer-category"
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as InspectionCategory | "all" | "security")
              }
              className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger"
            >
              <option value="all">All Categories</option>
              <option value="seo">SEO &amp; Search</option>
              <option value="performance">Speed &amp; Vitals</option>
              <option value="accessibility">Accessibility</option>
              <option value="links">Broken Links</option>
              <option value="images">Images &amp; Alt Text</option>
              <option value="content">Content &amp; Clarity</option>
              <option value="security">Security Headers (Info)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="explorer-severity"
              className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
            >
              Severity
            </label>
            <select
              id="explorer-severity"
              value={severity}
              onChange={(e) =>
                setSeverity(e.target.value as FindingSeverity | "all" | "info")
              }
              className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger"
            >
              <option value="all">All Priorities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="info">Info</option>
            </select>
          </div>
        </div>

        {filtersExpanded && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t">
            <div>
              <label
                htmlFor="explorer-status"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Status
              </label>
              <select
                id="explorer-status"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as FindingResolutionStatus | "all")
                }
                className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger"
              >
                <option value="all">All Statuses</option>
                <option value="open">Open</option>
                <option value="awaiting_verification">Awaiting Verification</option>
                <option value="fixed">Fixed</option>
                <option value="ignored">Ignored</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="explorer-page"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Page Route
              </label>
              <select
                id="explorer-page"
                value={pageFilter}
                onChange={(e) => setPageFilter(e.target.value)}
                className="w-full min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger"
              >
                <option value="">All Pages ({pageOptions.length})</option>
                {pageOptions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="explorer-sort"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Sort
              </label>
              <select
                id="explorer-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                aria-label="Sort findings"
                className="w-full min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger rounded-[2px]"
              >
                <option value="severity">Priority (High to Low)</option>
                <option value="ruleId">Rule ID</option>
                <option value="category">Category</option>
                <option value="page">Page URL</option>
                <option value="status">Resolution Status</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="explorer-group"
                className="block font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] mb-1"
              >
                Group
              </label>
              <select
                id="explorer-group"
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as GroupKey)}
                aria-label="Group findings"
                className="w-full min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2 text-xs font-mono-ledger rounded-[2px]"
              >
                <option value="none">Flat List</option>
                <option value="rule">By Rule ID</option>
                <option value="category">By Category</option>
                <option value="page">By Page Route</option>
              </select>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
          <div className="flex flex-wrap items-center gap-3 font-mono-ledger text-xs">
            <span className="text-[var(--ink-muted)] tabular-nums">
              Showing {filtered.length} of {findings.length}
            </span>
            <button
              type="button"
              onClick={() =>
                setViewMode(viewMode === "simple" ? "developer" : "simple")
              }
              className="underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
            >
              {viewMode === "simple"
                ? "Show CSS selectors & code"
                : "Hide technical selectors"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {filtersExpanded && (
              <LedgerButton variant="secondary" onClick={handleCopyShareUrl}>
                Copy Filter URL
              </LedgerButton>
            )}
            <LedgerButton variant="secondary" onClick={handleExportCsv}>
              Export CSV
            </LedgerButton>
          </div>
        </div>

        {/* Bulk Actions Bar */}
        {checkedIds.size > 0 && (
          <div className="border-t pt-3 flex flex-wrap items-center gap-2 font-mono-ledger text-xs">
            <span className="font-semibold">{checkedIds.size} selected:</span>
            <input
              type="text"
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="Reason (required for Ignore)"
              aria-label="Bulk status reason"
              className="border border-[var(--ink)] bg-[var(--paper)] px-2 py-1 rounded-[2px] min-w-[200px]"
            />
            <LedgerButton
              variant="secondary"
              disabled={bulkBusy}
              onClick={() => applyBulkStatus("fixed")}
            >
              Bulk Mark Fixed
            </LedgerButton>
            <LedgerButton
              variant="secondary"
              disabled={bulkBusy}
              onClick={() => applyBulkStatus("ignored")}
            >
              Bulk Ignore
            </LedgerButton>
            <LedgerButton
              variant="secondary"
              disabled={bulkBusy}
              onClick={() => applyBulkStatus("open")}
            >
              Re-open
            </LedgerButton>
            {githubIssuesEnabled && (
              <LedgerButton
                variant="primary"
                disabled={bulkBusy || !auditId}
                onClick={() => {
                  const selected = findings.filter((f) =>
                    checkedIds.has(f.id ?? f.ruleId)
                  );
                  setGithubModalState({
                    open: true,
                    findings: selected,
                    mode: "batch",
                  });
                }}
              >
                Export to GitHub
              </LedgerButton>
            )}
            <button
              type="button"
              onClick={() => setCheckedIds(new Set())}
              className="underline underline-offset-4 text-[var(--ink-muted)] cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}
      </section>

      {/* Main Table + Sticky Right Margin Note */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 space-y-4 min-w-0">
          {filtered.length === 0 ? (
            <EmptyState
              title="No matching findings"
              description="Clear the search string or reset category/severity/status filters to view all inspection evidence."
              action={
                <LedgerButton
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setCategory("all");
                    setSeverity("all");
                    setStatusFilter("all");
                    setPageFilter("");
                  }}
                >
                  Reset Filters
                </LedgerButton>
              }
            />
          ) : (
            groupedSections.map((group) => (
              <div
                key={group.label}
                className="border bg-[var(--paper)] rounded-[2px] overflow-hidden"
              >
                {groupBy !== "none" && (
                  <div className="border-b bg-[var(--paper-elevated)] px-3 py-2 flex items-center justify-between font-mono-ledger text-xs">
                    <span className="font-semibold">{group.label}</span>
                    <span className="text-[var(--ink-muted)] tabular-nums">
                      {group.rows.length} {group.rows.length === 1 ? "item" : "items"}
                    </span>
                  </div>
                )}

                <div
                  className="overflow-x-auto"
                  tabIndex={0}
                  role="region"
                  aria-label="Findings ledger table"
                >
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b bg-[var(--paper-elevated)] font-mono-ledger text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">
                        <th className="p-2.5 w-8">
                          <input
                            type="checkbox"
                            aria-label={`Select all in ${group.label}`}
                            checked={
                              group.rows.length > 0 &&
                              group.rows.every((r) => checkedIds.has(r.id ?? r.ruleId))
                            }
                            onChange={(e) => {
                              setCheckedIds((prev) => {
                                const next = new Set(prev);
                                for (const r of group.rows) {
                                  const key = r.id ?? r.ruleId;
                                  if (e.target.checked) next.add(key);
                                  else next.delete(key);
                                }
                                return next;
                              });
                            }}
                          />
                        </th>
                        <th className="p-2.5">
                          {viewMode === "simple" ? "Issue" : "Rule"}
                        </th>
                        <th className="p-2.5">Severity</th>
                        <th className="p-2.5">Status</th>
                        <th className="p-2.5">
                          {viewMode === "simple"
                            ? "Page & What Happened"
                            : "Route / Summary"}
                        </th>
                        {viewMode === "developer" && (
                          <th className="p-2.5">Selector</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {group.rows.map((item) => {
                        const rowKey = item.id ?? `${item.ruleId}-${item.pageUrl}`;
                        const isSelected =
                          (active?.id ?? active?.ruleId) === (item.id ?? item.ruleId);
                        const itemStatus = item.status ?? "open";
                        let routePath = item.pageUrl;
                        try {
                          routePath = new URL(item.pageUrl).pathname || "/";
                        } catch {
                          routePath = item.pageUrl;
                        }
                        return (
                          <tr
                            key={rowKey}
                            onClick={() => {
                              setSelectedRuleKey(item.id ?? item.ruleId);
                              if (window.innerWidth < 1024) setDrawerOpen(true);
                            }}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-[var(--paper-elevated)]"
                                : "hover:bg-[var(--paper-elevated)]"
                            }`}
                          >
                            <td
                              className="p-2.5 align-top"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                aria-label={`Select finding ${item.ruleId}`}
                                checked={checkedIds.has(item.id ?? item.ruleId)}
                                onChange={() => toggleRowCheck(item.id ?? item.ruleId)}
                              />
                            </td>
                            <td className="p-2.5 align-top">
                              {(() => {
                                const ruleMeta = getRuleMeta(item.ruleId);
                                const linkedIssue =
                                  linkedIssueBadges[item.ruleId]?.issueNumber ??
                                  item.githubIssueNumber;
                                const linkedUrl =
                                  linkedIssueBadges[item.ruleId]?.issueUrl ??
                                  item.githubIssueUrl ??
                                  "#";
                                return (
                                  <>
                                    <div className="flex flex-wrap items-baseline gap-1.5">
                                      <Link
                                        href={`/issues/${encodeURIComponent(item.ruleId)}${auditQuery}`}
                                        onClick={(e) => e.stopPropagation()}
                                        className="font-semibold text-[var(--ink)] underline underline-offset-4 hover:text-[var(--signal)]"
                                      >
                                        {viewMode === "simple" ? (
                                          <>
                                            <span>
                                              {ruleMeta?.title ?? item.ruleId}
                                            </span>
                                            <span className="block font-mono-ledger text-[10px] font-normal text-[var(--ink-muted)] uppercase no-underline">
                                              {item.ruleId} · {item.category} ·{" "}
                                              {formatEffortLabel(item.effort)}
                                            </span>
                                          </>
                                        ) : (
                                          <span className="font-mono-ledger whitespace-nowrap">
                                            {item.ruleId}
                                          </span>
                                        )}
                                      </Link>
                                      {linkedIssue !== undefined && (
                                        <a
                                          href={linkedUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          title="Linked GitHub Issue"
                                          className="inline-block border border-[var(--ink)] bg-[var(--paper-elevated)] px-1 py-0.5 text-[10px] font-mono-ledger hover:text-[var(--signal)]"
                                        >
                                          #{linkedIssue}
                                        </a>
                                      )}
                                    </div>
                                    {viewMode === "developer" && (
                                      <span className="block text-[10px] font-mono-ledger font-normal text-[var(--ink-muted)] uppercase">
                                        {item.category}
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </td>
                            <td className="p-2.5 align-top whitespace-nowrap">
                              <SeverityMark
                                severity={
                                  item.severity === "info" ? "low" : item.severity
                                }
                              />
                            </td>
                            <td className="p-2.5 align-top whitespace-nowrap font-mono-ledger uppercase text-[10px]">
                              <span
                                className={`inline-block border px-1.5 py-0.5 rounded-[2px] ${
                                  itemStatus === "fixed"
                                    ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                                    : itemStatus === "ignored"
                                      ? "border-[var(--ink-muted)] text-[var(--ink-muted)]"
                                      : itemStatus === "awaiting_verification"
                                        ? "border-[var(--ink)] bg-[var(--paper-elevated)] text-[var(--ink)]"
                                        : "border-[var(--signal)] text-[var(--signal)]"
                                }`}
                              >
                                {itemStatus.replace("_", " ")}
                              </span>
                            </td>
                            <td className="p-2.5 align-top">
                              <span className="font-mono-ledger text-[var(--ink-muted)] block">
                                {routePath}
                              </span>
                              <span className="text-[var(--ink)] line-clamp-2">
                                {item.evidence}
                              </span>
                            </td>
                            {viewMode === "developer" && (
                              <td className="p-2.5 align-top font-mono-ledger text-[11px] text-[var(--ink-muted)] max-w-[160px] truncate">
                                {item.selector}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Sticky Margin Note (Desktop) */}
        <aside
          aria-label="Selected finding proof and margin note"
          className="hidden lg:block lg:col-span-5 space-y-4 lg:sticky lg:top-20"
        >
          {active && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <span className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  {viewMode === "simple" ? "FIX GUIDE" : "EVIDENCE"} {"//"}{" "}
                  {active.ruleId} ({(active.status ?? "open").replace("_", " ")})
                  {(linkedIssueBadges[active.ruleId]?.issueNumber ??
                    active.githubIssueNumber) !== undefined && (
                    <a
                      href={
                        linkedIssueBadges[active.ruleId]?.issueUrl ??
                        active.githubIssueUrl ??
                        "#"
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="ml-2 border border-[var(--ink)] px-1.5 py-0.5 text-[10px] text-[var(--ink)] hover:text-[var(--signal)]"
                    >
                      GH #
                      {linkedIssueBadges[active.ruleId]?.issueNumber ??
                        active.githubIssueNumber}
                    </a>
                  )}
                </span>
                <div className="flex items-center gap-3">
                  {githubIssuesEnabled &&
                    auditId &&
                    active.id &&
                    !active.id.startsWith("sample-") && (
                      <button
                        type="button"
                        onClick={() =>
                          setGithubModalState({
                            open: true,
                            findings: [active],
                            mode: "single",
                          })
                        }
                        className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)] cursor-pointer"
                      >
                        GitHub Issue →
                      </button>
                    )}
                  <Link
                    href={`/pages/${getPageSlugFromUrl(active.pageUrl)}${auditQuery}`}
                    className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
                  >
                    Page Sheet
                  </Link>
                  <Link
                    href={`/issues/${encodeURIComponent(active.ruleId)}${auditQuery}`}
                    className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
                  >
                    {viewMode === "simple"
                      ? "Open Full Guide →"
                      : "Full Detail Sheet →"}
                  </Link>
                </div>
              </div>

              {viewMode === "developer" && (
                <EvidenceBlock
                  pageUrl={active.pageUrl}
                  selector={active.selector}
                  snippet={active.snippet}
                  evidence={active.evidence}
                />
              )}

              <MarginNote
                label={
                  viewMode === "simple"
                    ? `HOW TO FIX // ${active.ruleId}`
                    : `MARGIN NOTE // ${active.ruleId}`
                }
                title={
                  viewMode === "simple"
                    ? `${getRuleMeta(active.ruleId)?.title ?? active.category.toUpperCase()} · ${formatEffortLabel(active.effort)}`
                    : `${active.category.toUpperCase()} · ${active.effort.toUpperCase()} EFFORT`
                }
                whyItMatters={active.whyItMatters}
                howToFix={active.howToFix}
                codePatch={viewMode === "developer" ? active.codePatch : undefined}
                critical={active.severity === "critical"}
              />

              <LedgerButton
                variant="secondary"
                onClick={() => setDrawerOpen(true)}
                className="w-full justify-center"
              >
                {viewMode === "simple" ? "Open Larger Fix Guide" : "Inspect in Drawer"}
              </LedgerButton>
            </>
          )}
        </aside>
      </div>

      {/* Bottom Drawer for mobile view */}
      <MlPredictionPlaceholder
        modelKey="priority_tuner"
        compact
        baselineNote="Deterministic Severity x Effort ranking remains active in the Issue Explorer above."
      />

      <LedgerDrawer
        open={drawerOpen}
        title={active ? `Finding Drawer — ${active.ruleId}` : "Finding Drawer"}
        onClose={() => setDrawerOpen(false)}
      >
        {active && (
          <div className="space-y-4">
            {viewMode === "developer" && (
              <EvidenceBlock
                pageUrl={active.pageUrl}
                selector={active.selector}
                snippet={active.snippet}
                evidence={active.evidence}
              />
            )}
            <MarginNote
              title={active.ruleId}
              whyItMatters={active.whyItMatters}
              howToFix={active.howToFix}
              codePatch={viewMode === "developer" ? active.codePatch : undefined}
              critical={active.severity === "critical"}
            />
            {githubIssuesEnabled &&
              auditId &&
              active.id &&
              !active.id.startsWith("sample-") && (
                <LedgerButton
                  variant="secondary"
                  onClick={() => {
                    setDrawerOpen(false);
                    setGithubModalState({
                      open: true,
                      findings: [active],
                      mode: "single",
                    });
                  }}
                  className="w-full justify-center"
                >
                  Export to GitHub Work Order
                </LedgerButton>
              )}
            <Link
              href={`/issues/${encodeURIComponent(active.ruleId)}${auditQuery}`}
              className="ledger-btn border border-[var(--ink)] px-3 py-2 font-mono-ledger text-xs uppercase rounded-[2px] block text-center bg-[var(--paper-elevated)]"
            >
              Open Full Fix Guide, Verification &amp; Comments →
            </Link>
          </div>
        )}
      </LedgerDrawer>

      <GitHubExportWorkOrderModal
        open={githubModalState.open}
        auditId={auditId}
        findings={githubModalState.findings}
        defaultMode={githubModalState.mode}
        onClose={() => setGithubModalState((prev) => ({ ...prev, open: false }))}
        onExportCompleted={(summary) => {
          setLinkedIssueBadges((prev) => {
            const next = { ...prev };
            for (const item of summary.results) {
              if (item.issueNumber !== null && item.issueUrl) {
                next[item.ruleId] = {
                  issueNumber: item.issueNumber,
                  issueUrl: item.issueUrl,
                };
              }
            }
            return next;
          });
          setToast(
            `GitHub export: ${summary.createdCount} created, ${summary.deduplicatedCount} deduplicated, ${summary.failedCount} failed.`
          );
        }}
      />

      <LedgerToast
        open={Boolean(toast)}
        message={toast ?? ""}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
