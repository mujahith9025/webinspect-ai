"use client";

import { memo, useCallback, useEffect, useRef } from "react";
import type { CrawledPageSummary, PageCrawlStatus } from "@/types/inspection";

interface PageFieldProps {
  pages: CrawledPageSummary[];
  selectedPath?: string | null;
  onSelectPath?: (path: string | null) => void;
  title?: string;
}

const STATUS_PATTERN_CLASS: Record<PageCrawlStatus, string> = {
  queued: "border border-dashed border-[var(--ink-muted)] bg-transparent",
  crawling: "border border-[var(--ink)] bg-[var(--paper-elevated)]",
  passed: "border border-[var(--ink)] bg-[var(--ink)]",
  warnings: "border border-[var(--ink)] pattern-warnings",
  critical: "border border-[var(--signal)] pattern-critical",
  not_measured: "border border-[var(--rule)] hatch-unmeasured",
  error: "border border-[var(--signal)] bg-[var(--signal)]",
};

const LEGEND_ITEMS: readonly {
  status: PageCrawlStatus;
  label: string;
}[] = [
  { status: "passed", label: "Passed" },
  { status: "warnings", label: "Warnings (diagonal)" },
  { status: "critical", label: "Critical (cross-hatch)" },
  { status: "not_measured", label: "Not measured (ruled)" },
  { status: "queued", label: "Queued (dashed)" },
  { status: "error", label: "HTTP error (solid signal)" },
];

const PageSquare = memo(function PageSquare({
  page,
  selected,
  interactive,
  onSelect,
}: {
  page: CrawledPageSummary;
  selected: boolean;
  interactive: boolean;
  onSelect: (path: string) => void;
}) {
  const statusLabel = `${page.path}: ${page.status}${
    page.httpStatus ? ` (HTTP ${page.httpStatus})` : ""
  }`;

  if (!interactive) {
    return (
      <div
        title={statusLabel}
        aria-label={statusLabel}
        className={`page-field-cell rounded-[1px] ${STATUS_PATTERN_CLASS[page.status]}`}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelect(page.path)}
      aria-pressed={selected}
      aria-label={`Filter findings by ${statusLabel}`}
      title={statusLabel}
      className={`page-field-cell rounded-[1px] ${STATUS_PATTERN_CLASS[page.status]} ${
        selected ? "ring-2 ring-[var(--signal)] ring-offset-1" : ""
      }`}
    />
  );
});

export function PageField({
  pages,
  selectedPath = null,
  onSelectPath,
  title = "Crawled Route Matrix",
}: PageFieldProps) {
  const visiblePages = pages.slice(0, 500);
  const interactive = Boolean(onSelectPath);
  const selectedRef = useRef(selectedPath);

  useEffect(() => {
    selectedRef.current = selectedPath;
  }, [selectedPath]);

  const handleSelect = useCallback(
    (path: string) => {
      if (!onSelectPath) return;
      onSelectPath(selectedRef.current === path ? null : path);
    },
    [onSelectPath]
  );

  return (
    <section aria-labelledby="page-field-heading" className="border-t pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-4 border-b">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            03 // PAGE FIELD (1–500 SQUARES)
          </p>
          <h2
            id="page-field-heading"
            className="mt-1 text-xl font-semibold tracking-tight"
          >
            {title}
          </h2>
        </div>
        <div className="flex items-center gap-3 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>
            {visiblePages.length} {visiblePages.length === 1 ? "page" : "pages"}{" "}
            recorded
          </span>
          {selectedPath && onSelectPath && (
            <button
              type="button"
              onClick={() => onSelectPath(null)}
              className="border border-[var(--signal)] text-[var(--signal)] px-2 py-1 rounded-[2px] uppercase text-[11px]"
            >
              Clear {selectedPath}
            </button>
          )}
        </div>
      </div>

      {/* Non-colour-only geometric pattern legend */}
      <ul
        aria-label="Page status pattern key"
        className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs font-mono-ledger text-[var(--ink-muted)]"
      >
        {LEGEND_ITEMS.map((item) => (
          <li key={item.status} className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`inline-block h-3.5 w-3.5 rounded-[1px] ${STATUS_PATTERN_CLASS[item.status]}`}
            />
            <span>{item.label}</span>
          </li>
        ))}
      </ul>

      {visiblePages.length === 0 ? (
        <div className="mt-4 border rounded-[2px] p-5 bg-[var(--paper-elevated)]">
          <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink)]">
            No crawl executed yet — 0 squares populated
          </p>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
            Squares populate live as pages are fetched and verified during an inspection
            run. Unreachable or blocked checks always register as{" "}
            <span className="font-mono-ledger">not measured</span>.
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          <div
            role="group"
            aria-label="Crawled page status squares"
            className="page-field-grid"
          >
            {visiblePages.map((page) => (
              <PageSquare
                key={page.url}
                page={page}
                selected={selectedPath === page.path}
                interactive={interactive}
                onSelect={handleSelect}
              />
            ))}
          </div>
          {interactive && (
            <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
              Click or activate any square to filter findings to that route.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
