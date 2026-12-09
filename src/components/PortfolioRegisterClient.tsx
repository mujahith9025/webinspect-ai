"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState } from "react";
import { MiniatureSiteCore } from "@/components/MiniatureSiteCore";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type { OrgRole } from "@/features/orgs/schemas";
import type {
  OrganizationMembershipSummary,
  OrgUsageSummary,
  PortfolioClientRow,
} from "@/features/orgs/store";

type SortColumn =
  "client" | "health" | "delta" | "critical" | "websites" | "nextAudit" | "tasks";

type SortDirection = "asc" | "desc";

export const PORTFOLIO_PAGE_SIZE = 25;

function formatShortDate(iso: string | null): string {
  if (!iso) return "Unscheduled";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "Unscheduled";
  return new Date(parsed).toISOString().slice(0, 16).replace("T", " ") + "Z";
}

function roleLabel(role: OrgRole | null): string {
  switch (role) {
    case "owner":
      return "OWNER";
    case "admin":
      return "ADMIN";
    case "analyst":
      return "ANALYST";
    case "client_viewer":
      return "CLIENT VIEWER (READ ONLY)";
    default:
      return "PERSONAL";
  }
}

export function PortfolioRegisterClient({
  organizations,
  activeOrgId,
  activeRole,
  usage,
  initialRows,
  featureEnabled,
}: {
  organizations: OrganizationMembershipSummary[];
  activeOrgId: string | null;
  activeRole: OrgRole | null;
  usage: OrgUsageSummary | null;
  initialRows: PortfolioClientRow[];
  featureEnabled: boolean;
}) {
  const router = useRouter();
  const { viewMode } = useWorkspaceView();
  const [selectedOrgId, setSelectedOrgId] = useState<string>(activeOrgId ?? "personal");
  const [switching, setSwitching] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string>("all");
  const [sortCol, setSortCol] = useState<SortColumn>("health");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [expandedFolderIds, setExpandedFolderIds] = useState<Record<string, boolean>>(
    {}
  );
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);

  const allTags = useMemo(() => {
    const tags = new Set<string>();
    for (const row of initialRows) {
      for (const tag of row.tags) tags.add(tag);
      for (const site of row.websites) {
        for (const tag of site.tags) tags.add(tag);
      }
    }
    return Array.from(tags).sort();
  }, [initialRows]);

  const filteredAndSortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = initialRows.filter((row) => {
      if (selectedTag !== "all") {
        const hasRowTag = row.tags.includes(selectedTag);
        const hasSiteTag = row.websites.some((w) => w.tags.includes(selectedTag));
        if (!hasRowTag && !hasSiteTag) return false;
      }
      if (!q) return true;
      return (
        row.folderName.toLowerCase().includes(q) ||
        (row.contactName ?? "").toLowerCase().includes(q) ||
        row.tags.some((t) => t.toLowerCase().includes(q)) ||
        row.websites.some(
          (w) => w.name.toLowerCase().includes(q) || w.origin.toLowerCase().includes(q)
        )
      );
    });

    return [...filtered].sort((a, b) => {
      const dir = sortDir === "asc" ? 1 : -1;
      switch (sortCol) {
        case "client":
          return a.folderName.localeCompare(b.folderName) * dir;
        case "health": {
          const av = a.aggregateScore ?? -1;
          const bv = b.aggregateScore ?? -1;
          return (av - bv) * dir;
        }
        case "delta": {
          const av = a.scoreDelta ?? -999;
          const bv = b.scoreDelta ?? -999;
          return (av - bv) * dir;
        }
        case "critical":
          return (a.criticalCount - b.criticalCount) * dir;
        case "websites":
          return (a.websiteCount - b.websiteCount) * dir;
        case "nextAudit": {
          const av = a.nextScheduledAuditAt
            ? Date.parse(a.nextScheduledAuditAt)
            : Number.MAX_SAFE_INTEGER;
          const bv = b.nextScheduledAuditAt
            ? Date.parse(b.nextScheduledAuditAt)
            : Number.MAX_SAFE_INTEGER;
          return (av - bv) * dir;
        }
        case "tasks":
          return (a.openTaskCount - b.openTaskCount) * dir;
      }
    });
  }, [initialRows, searchQuery, selectedTag, sortCol, sortDir]);

  const totals = useMemo(() => {
    let websites = 0;
    let critical = 0;
    let openTasks = 0;
    for (const row of filteredAndSortedRows) {
      websites += row.websiteCount;
      critical += row.criticalCount;
      openTasks += row.openTaskCount;
    }
    return {
      clients: filteredAndSortedRows.length,
      websites,
      critical,
      openTasks,
    };
  }, [filteredAndSortedRows]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredAndSortedRows.length / PORTFOLIO_PAGE_SIZE)
  );
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * PORTFOLIO_PAGE_SIZE;
    return filteredAndSortedRows.slice(start, start + PORTFOLIO_PAGE_SIZE);
  }, [filteredAndSortedRows, safePage]);

  function toggleSort(col: SortColumn) {
    setPage(1);
    if (sortCol === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir(col === "client" || col === "nextAudit" ? "asc" : "desc");
    }
  }

  function toggleExpanded(folderId: string) {
    setExpandedFolderIds((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  }

  async function handleOrgSwitch(nextOrgId: string) {
    setSwitching(true);
    setNotice(null);
    setSelectedOrgId(nextOrgId);
    try {
      const res = await fetch("/api/orgs/switch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgId: nextOrgId }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        setNotice(payload?.happened ?? "Unable to switch workspace context.");
      } else {
        router.refresh();
      }
    } finally {
      setSwitching(false);
    }
  }

  if (!featureEnabled) {
    return (
      <section className="border p-6 bg-[var(--paper)] space-y-2">
        <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
          FEATURE GATED
        </p>
        <p className="text-sm">
          Teams &amp; Client Portfolios are disabled for this environment. Enable{" "}
          <code>teams-portfolios-enabled</code> in flags or use{" "}
          <Link href="/projects" className="underline">
            Personal Projects
          </Link>
          .
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="border p-4 bg-[var(--paper)] flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <label
              htmlFor="portfolio-org-select"
              className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]"
            >
              Active Organization
            </label>
            <select
              id="portfolio-org-select"
              value={selectedOrgId}
              disabled={switching}
              onChange={(e) => handleOrgSwitch(e.target.value)}
              className="min-h-[40px] border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs"
            >
              <option value="personal">Personal Workspace</option>
              {organizations.map((m) => (
                <option key={m.org.id} value={m.org.id}>
                  {m.org.name} ({m.role})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <span className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
              Access Scope
            </span>
            <span className="inline-flex min-h-[40px] items-center border px-3 font-mono-ledger text-xs bg-[var(--paper-elevated)]">
              {roleLabel(activeRole)}
            </span>
          </div>

          {usage && (
            <div className="space-y-1">
              <span className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                Free Plan Usage
              </span>
              <span className="inline-flex min-h-[40px] items-center border px-3 font-mono-ledger text-xs">
                {usage.websitesUsed}/{usage.maxWebsites} sites ·{" "}
                {usage.monthlyAuditsUsed}/{usage.monthlyAuditLimit} audits/mo
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono-ledger text-xs">
          <Link
            href="/team"
            className="ledger-btn min-h-[40px] inline-flex items-center border px-3 py-1.5 hover:bg-[var(--paper-elevated)]"
          >
            Team, Folders &amp; Tasks →
          </Link>
          <Link
            href="/projects"
            className="ledger-btn min-h-[40px] inline-flex items-center border px-3 py-1.5 hover:bg-[var(--paper-elevated)]"
          >
            Websites
          </Link>
        </div>
      </div>

      {notice && (
        <div
          role="alert"
          className="border border-[var(--signal)] px-4 py-3 font-mono-ledger text-xs text-[var(--signal)]"
        >
          {notice}
        </div>
      )}

      {!activeOrgId ? (
        <section className="border p-6 bg-[var(--paper)] space-y-3">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            NO ORGANIZATION SELECTED
          </p>
          <p className="text-sm text-[var(--ink-muted)] max-w-2xl">
            {organizations.length > 0
              ? "Select an organization above to inspect its Client Portfolio Register, or manage folders and memberships on /team."
              : "Create your first free organization or accept a team invitation on /team to organize client websites into folders with scoped permissions."}
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/team"
              className="ledger-btn inline-flex items-center border bg-[var(--ink)] text-[var(--paper)] px-4 py-2 font-mono-ledger text-xs uppercase"
            >
              Open Team &amp; Organizations
            </Link>
          </div>
        </section>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 border bg-[var(--paper)]">
            <div className="p-4 border-b lg:border-b-0 border-r">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                Visible Clients
              </p>
              <p className="mt-1 font-mono-ledger text-2xl font-semibold tabular-nums">
                {totals.clients}
              </p>
            </div>
            <div className="p-4 border-b lg:border-b-0 lg:border-r">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                Monitored Sites
              </p>
              <p className="mt-1 font-mono-ledger text-2xl font-semibold tabular-nums">
                {totals.websites}
              </p>
            </div>
            <div className="p-4 border-r">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                Open Critical Issues
              </p>
              <p
                className={`mt-1 font-mono-ledger text-2xl font-semibold tabular-nums ${
                  totals.critical > 0 ? "text-[var(--signal)]" : ""
                }`}
              >
                {totals.critical}
              </p>
            </div>
            <div className="p-4">
              <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                Open Client Tasks
              </p>
              <p className="mt-1 font-mono-ledger text-2xl font-semibold tabular-nums">
                {totals.openTasks}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="portfolio-filter-input" className="sr-only">
                Filter client portfolio rows
              </label>
              <input
                id="portfolio-filter-input"
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search client, website, or tag…"
                className="min-h-[40px] w-full sm:w-72 border bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs"
              />
              {allTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTag("all");
                      setPage(1);
                    }}
                    className={`min-h-[36px] border px-2.5 font-mono-ledger text-[11px] uppercase ${
                      selectedTag === "all"
                        ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)]"
                        : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
                    }`}
                  >
                    All Tags
                  </button>
                  {allTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        setSelectedTag(tag);
                        setPage(1);
                      }}
                      className={`min-h-[36px] border px-2.5 font-mono-ledger text-[11px] ${
                        selectedTag === tag
                          ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)]"
                          : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
              {viewMode === "simple"
                ? "Click any column header to sort"
                : "Ruled Portfolio Register · Click header to sort"}
            </p>
          </div>

          {filteredAndSortedRows.length === 0 ? (
            <div className="border p-6 bg-[var(--paper)] space-y-2">
              <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                NO MATCHING CLIENT FOLDERS
              </p>
              <p className="text-sm text-[var(--ink-muted)]">
                {activeRole === "client_viewer"
                  ? "No client folders are currently assigned to your viewer account."
                  : "Create a client folder or migrate a personal project from /team."}
              </p>
            </div>
          ) : (
            <div className="border bg-[var(--paper)]">
              {/* Desktop Ruled Register Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b bg-[var(--paper-elevated)] font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSort("client")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                        >
                          Client Folder
                          {sortCol === "client"
                            ? sortDir === "asc"
                              ? " ▲"
                              : " ▼"
                            : ""}
                        </button>
                      </th>
                      <th className="py-2.5 px-3">Site Core</th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("health")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                        >
                          Health
                          {sortCol === "health"
                            ? sortDir === "asc"
                              ? " ▲"
                              : " ▼"
                            : ""}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("delta")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                        >
                          Change
                          {sortCol === "delta" ? (sortDir === "asc" ? " ▲" : " ▼") : ""}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("critical")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                        >
                          Critical
                          {sortCol === "critical"
                            ? sortDir === "asc"
                              ? " ▲"
                              : " ▼"
                            : ""}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("websites")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                        >
                          Sites
                          {sortCol === "websites"
                            ? sortDir === "asc"
                              ? " ▲"
                              : " ▼"
                            : ""}
                        </button>
                      </th>
                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSort("nextAudit")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                        >
                          Next Audit
                          {sortCol === "nextAudit"
                            ? sortDir === "asc"
                              ? " ▲"
                              : " ▼"
                            : ""}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("tasks")}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                        >
                          Tasks
                          {sortCol === "tasks" ? (sortDir === "asc" ? " ▲" : " ▼") : ""}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedRows.map((row) => {
                      const isExpanded = Boolean(expandedFolderIds[row.folderId]);
                      const deltaText =
                        row.scoreDelta === null
                          ? "—"
                          : row.scoreDelta > 0
                            ? `+${row.scoreDelta}`
                            : String(row.scoreDelta);

                      return (
                        <Fragment key={row.folderId}>
                          <tr className="border-b hover:bg-[var(--paper-elevated)] transition-colors">
                            <td className="py-3 px-3 align-middle">
                              <button
                                type="button"
                                onClick={() => toggleExpanded(row.folderId)}
                                aria-expanded={isExpanded}
                                className="text-left group inline-flex items-start gap-2"
                              >
                                <span className="font-mono-ledger text-xs text-[var(--ink-muted)] mt-0.5">
                                  {isExpanded ? "▾" : "▸"}
                                </span>
                                <span>
                                  <span className="font-medium text-sm group-hover:underline block">
                                    {row.folderName}
                                  </span>
                                  <span className="block font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                                    {row.tags.length > 0
                                      ? row.tags.join(" · ")
                                      : (row.contactName ?? row.folderSlug)}
                                  </span>
                                </span>
                              </button>
                            </td>
                            <td className="py-3 px-3 align-middle">
                              <MiniatureSiteCore
                                layers={row.layers}
                                score={row.aggregateScore}
                                label={row.folderName}
                              />
                            </td>
                            <td className="py-3 px-3 align-middle text-right font-mono-ledger text-sm font-semibold tabular-nums">
                              {row.aggregateScore !== null ? row.aggregateScore : "—"}
                            </td>
                            <td
                              className={`py-3 px-3 align-middle text-right font-mono-ledger text-xs tabular-nums ${
                                row.scoreDelta !== null && row.scoreDelta < 0
                                  ? "text-[var(--signal)] font-semibold"
                                  : "text-[var(--ink-muted)]"
                              }`}
                            >
                              {deltaText}
                            </td>
                            <td
                              className={`py-3 px-3 align-middle text-right font-mono-ledger text-xs tabular-nums ${
                                row.criticalCount > 0
                                  ? "text-[var(--signal)] font-semibold"
                                  : ""
                              }`}
                            >
                              {row.criticalCount}
                            </td>
                            <td className="py-3 px-3 align-middle text-right font-mono-ledger text-xs tabular-nums">
                              {row.websiteCount}
                            </td>
                            <td className="py-3 px-3 align-middle font-mono-ledger text-xs text-[var(--ink-muted)]">
                              {formatShortDate(row.nextScheduledAuditAt)}
                            </td>
                            <td className="py-3 px-3 align-middle text-right font-mono-ledger text-xs tabular-nums">
                              {row.openTaskCount}
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="border-b bg-[var(--paper-elevated)]">
                              <td colSpan={8} className="px-6 py-3">
                                {row.websites.length === 0 ? (
                                  <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                                    No websites assigned to this client folder yet.
                                  </p>
                                ) : (
                                  <div className="space-y-2">
                                    {row.websites.map((site) => (
                                      <div
                                        key={site.projectId}
                                        className="flex flex-wrap items-center justify-between gap-2 border-b last:border-b-0 pb-2 last:pb-0 text-xs"
                                      >
                                        <div className="min-w-0">
                                          <span className="font-medium mr-2">
                                            {site.name}
                                          </span>
                                          <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)] break-all">
                                            {site.origin}
                                          </span>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-3 font-mono-ledger text-[11px]">
                                          <span>
                                            Score:{" "}
                                            <strong>
                                              {site.latestScore !== null
                                                ? site.latestScore
                                                : "—"}
                                            </strong>
                                          </span>
                                          <span>Critical: {site.criticalCount}</span>
                                          <span>Tasks: {site.openTaskCount}</span>
                                          {site.latestAuditId && (
                                            <>
                                              <Link
                                                href={`/overview?auditId=${site.latestAuditId}`}
                                                className="underline hover:opacity-80"
                                              >
                                                Overview
                                              </Link>
                                              <Link
                                                href={`/issues?auditId=${site.latestAuditId}`}
                                                className="underline hover:opacity-80"
                                              >
                                                Issues
                                              </Link>
                                              <Link
                                                href={`/ask?auditId=${site.latestAuditId}`}
                                                className="underline hover:opacity-80"
                                              >
                                                Enquiry
                                              </Link>
                                            </>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Compact Ruled Register Rows */}
              <div className="md:hidden divide-y">
                {paginatedRows.map((row) => (
                  <div key={row.folderId} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(row.folderId)}
                        className="text-left"
                      >
                        <p className="font-medium text-sm">{row.folderName}</p>
                        <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                          {row.websiteCount} site(s) ·{" "}
                          {row.tags.join(" · ") || "Untagged"}
                        </p>
                      </button>
                      <div className="text-right font-mono-ledger">
                        <p className="text-base font-semibold tabular-nums">
                          {row.aggregateScore !== null ? row.aggregateScore : "—"}
                        </p>
                        <p className="text-[11px] text-[var(--ink-muted)]">
                          {row.criticalCount} crit · {row.openTaskCount} tasks
                        </p>
                      </div>
                    </div>
                    <MiniatureSiteCore
                      layers={row.layers}
                      score={row.aggregateScore}
                      label={row.folderName}
                    />
                    {expandedFolderIds[row.folderId] && row.websites.length > 0 && (
                      <div className="pt-2 border-t space-y-2">
                        {row.websites.map((site) => (
                          <div key={site.projectId} className="text-xs space-y-1">
                            <p className="font-medium truncate">{site.name}</p>
                            {site.latestAuditId && (
                              <div className="flex flex-wrap gap-3 font-mono-ledger text-[11px]">
                                <Link
                                  href={`/overview?auditId=${site.latestAuditId}`}
                                  className="underline"
                                >
                                  Overview ({site.latestScore ?? "—"})
                                </Link>
                                <Link
                                  href={`/issues?auditId=${site.latestAuditId}`}
                                  className="underline"
                                >
                                  Issues
                                </Link>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {totalPages > 1 && (
                <nav
                  aria-label="Portfolio pagination"
                  className="border-t px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[var(--paper-elevated)] font-mono-ledger text-xs"
                >
                  <span className="text-[var(--ink-muted)] tabular-nums">
                    Showing {(safePage - 1) * PORTFOLIO_PAGE_SIZE + 1}–
                    {Math.min(
                      safePage * PORTFOLIO_PAGE_SIZE,
                      filteredAndSortedRows.length
                    )}{" "}
                    of {filteredAndSortedRows.length} client folders
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      className="min-h-[36px] border px-3 py-1 bg-[var(--paper)] disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span className="tabular-nums">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                      className="min-h-[36px] border px-3 py-1 bg-[var(--paper)] disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </nav>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
