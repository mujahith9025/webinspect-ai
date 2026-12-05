import type { ReactNode } from "react";
import { SeverityMark } from "@/components/ledger/LedgerPrimitives";
import type {
  Finding,
  FindingSeverity,
  HighlightRect,
  InspectionCategory,
} from "@/types/inspection";

function renderHighlightedSnippet(
  snippet: string,
  highlightToken?: string | null,
  selector?: string
): ReactNode {
  if (!snippet) return snippet;

  const candidates: string[] = [];
  if (highlightToken && highlightToken.trim().length > 0) {
    candidates.push(highlightToken.trim());
  }
  if (selector) {
    const attrMatch = selector.match(/\[([^\]=]+)(?:=['"]?([^'"\]]+)['"]?)?\]/);
    if (attrMatch?.[2]) candidates.push(attrMatch[2]);
    if (attrMatch?.[1]) candidates.push(attrMatch[1]);
    const tagMatch = selector.trim().split(/[\s>+~.#:[]/)[0];
    if (tagMatch && tagMatch.length >= 1) {
      candidates.push(`<${tagMatch.toLowerCase()}`);
    }
  }

  const lowerSnippet = snippet.toLowerCase();
  for (const token of candidates) {
    const idx = lowerSnippet.indexOf(token.toLowerCase());
    if (idx !== -1) {
      const before = snippet.slice(0, idx);
      const exact = snippet.slice(idx, idx + token.length);
      const after = snippet.slice(idx + token.length);
      return (
        <>
          {before}
          <mark className="bg-[var(--signal)]/15 border-b-2 border-[var(--signal)] text-[var(--ink)] px-0.5 rounded-[1px] font-semibold">
            {exact}
          </mark>
          {after}
        </>
      );
    }
  }

  return snippet;
}

export function EvidenceBlock({
  pageUrl,
  selector,
  snippet,
  evidence,
  highlightToken,
  screenshotUrl,
  highlightRect,
  sourcePages,
  automatedCheck,
  manualReviewRequired,
  ruleId,
}: Pick<Finding, "pageUrl" | "selector" | "snippet" | "evidence"> & {
  highlightToken?: string | null;
  screenshotUrl?: string | null;
  highlightRect?: HighlightRect | null;
  sourcePages?: string[];
  automatedCheck?: boolean;
  manualReviewRequired?: string[];
  ruleId?: string;
}) {
  const rectStyle =
    highlightRect && highlightRect.viewportWidth > 0 && highlightRect.viewportHeight > 0
      ? {
          left: `${Math.max(0, Math.min(98, (highlightRect.x / highlightRect.viewportWidth) * 100))}%`,
          top: `${Math.max(0, Math.min(98, (highlightRect.y / highlightRect.viewportHeight) * 100))}%`,
          width: `${Math.max(1.5, Math.min(100, (highlightRect.width / highlightRect.viewportWidth) * 100))}%`,
          height: `${Math.max(2, Math.min(100, (highlightRect.height / highlightRect.viewportHeight) * 100))}%`,
        }
      : null;

  return (
    <div className="border rounded-[2px] bg-[var(--paper-elevated)] p-4 space-y-2.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
            OBSERVED EVIDENCE
          </span>
          {automatedCheck && (
            <span className="font-mono-ledger text-[10px] uppercase border border-[var(--rule)] px-1.5 py-0.5 rounded-[2px] text-[var(--ink-muted)]">
              AUTOMATED CHECK
            </span>
          )}
        </div>
        <span className="font-mono-ledger text-xs break-all">{pageUrl}</span>
      </div>

      <div className="font-mono-ledger text-xs text-[var(--ink-muted)] break-all">
        SELECTOR: <span className="text-[var(--ink)]">{selector}</span>
      </div>

      <pre
        tabIndex={0}
        className="overflow-x-auto border bg-[var(--paper)] p-3 rounded-[2px] font-mono-ledger text-xs leading-relaxed"
      >
        <code>{renderHighlightedSnippet(snippet, highlightToken, selector)}</code>
      </pre>

      {screenshotUrl && (
        <div className="space-y-1.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
            <span>
              CAPTURED SCREENSHOT {rectStyle ? "// ELEMENT BOUNDING HIGHLIGHT" : ""}
            </span>
            {rectStyle && highlightRect && (
              <span className="tabular-nums">
                BOX ({highlightRect.x},{highlightRect.y}) {highlightRect.width}×
                {highlightRect.height}px
              </span>
            )}
          </div>
          <div className="relative w-full overflow-hidden border border-[var(--ink)] rounded-[2px] bg-[var(--paper)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={screenshotUrl}
              alt={`Captured page screenshot for ${ruleId ?? "finding"} at ${selector}`}
              width={1280}
              height={720}
              decoding="async"
              className="block w-full h-auto"
            />
            {rectStyle && (
              <div
                aria-label={`Highlighted element region for ${selector}`}
                style={rectStyle}
                className="pointer-events-none absolute border-2 border-[var(--signal)] bg-[var(--signal)]/15"
              >
                <span className="inline-block bg-[var(--signal)] text-[var(--signal-ink)] font-mono-ledger text-[10px] px-1 leading-tight">
                  {ruleId ?? "TARGET"}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <p className="text-xs text-[var(--ink-muted)]">{evidence}</p>

      {sourcePages && sourcePages.length > 0 && (
        <div className="border-t pt-2 space-y-1">
          <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
            CITING SOURCE PAGES ({sourcePages.length})
          </p>
          <ul className="space-y-0.5 font-mono-ledger text-[11px] text-[var(--ink)]">
            {sourcePages.slice(0, 10).map((src) => (
              <li key={src} className="break-all">
                • {src}
              </li>
            ))}
          </ul>
        </div>
      )}

      {manualReviewRequired && manualReviewRequired.length > 0 && (
        <div className="border-t pt-2 space-y-1">
          <p className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
            REQUIRED MANUAL ACCESSIBILITY CHECKS
          </p>
          <ul className="space-y-0.5 text-xs text-[var(--ink-muted)]">
            {manualReviewRequired.map((note) => (
              <li key={note}>• {note}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function MarginNote({
  label = "MARGIN NOTE",
  title,
  whyItMatters,
  howToFix,
  codePatch,
  critical = false,
  pointLeft = true,
}: {
  label?: string;
  title: string;
  whyItMatters: string;
  howToFix: string;
  codePatch?: Finding["codePatch"];
  critical?: boolean;
  pointLeft?: boolean;
}) {
  return (
    <div
      className={`relative border rounded-[2px] p-4 bg-[var(--paper-elevated)] space-y-2.5 ${
        critical ? "border-[var(--ink)]" : ""
      }`}
    >
      {pointLeft && (
        <span
          aria-hidden="true"
          className="hidden lg:block absolute -left-6 top-6 w-6 h-px bg-[var(--ink)]"
        />
      )}
      <div className="flex items-center justify-between gap-2 pb-2 border-b">
        <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
          {label}
        </span>
        <span
          className={`font-mono-ledger text-xs font-semibold ${
            critical ? "text-[var(--signal)]" : "text-[var(--ink)]"
          }`}
        >
          {title}
        </span>
      </div>
      <div>
        <div className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
          Why it matters
        </div>
        <p className="text-xs leading-relaxed mt-0.5">{whyItMatters}</p>
      </div>
      <div>
        <div className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
          How to fix
        </div>
        <p className="text-xs leading-relaxed mt-0.5">{howToFix}</p>
      </div>
      {codePatch && (
        <div className="space-y-1.5 pt-1">
          <div className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
            Draft fix ({codePatch.language})
          </div>
          <pre
            tabIndex={0}
            className="overflow-x-auto border bg-[var(--paper)] p-2 rounded-[2px] font-mono-ledger text-[11px]"
          >
            <code>{`- ${codePatch.before}\n+ ${codePatch.after}`}</code>
          </pre>
        </div>
      )}
    </div>
  );
}

export function FindingRow({
  finding,
  selected = false,
  onSelect,
}: {
  finding: Finding;
  selected?: boolean;
  onSelect?: (finding: Finding) => void;
}) {
  let pathOnly = finding.pageUrl;
  try {
    pathOnly = new URL(finding.pageUrl).pathname;
  } catch {
    // Keep original string if not a full URL.
  }

  return (
    <div
      className={`finding-row-contain border-b py-3 px-2 rounded-[2px] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between ${
        selected ? "bg-[var(--paper-elevated)] border-l-2 border-l-[var(--signal)]" : ""
      }`}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityMark severity={finding.severity} />
          <span className="font-mono-ledger text-xs font-semibold">
            {finding.ruleId}
          </span>
          <span className="font-mono-ledger text-xs text-[var(--ink-muted)] uppercase">
            {finding.category}
          </span>
          <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
            {pathOnly}
          </span>
        </div>
        <p className="text-sm leading-snug">{finding.evidence}</p>
        <p className="font-mono-ledger text-xs text-[var(--ink-muted)] truncate">
          {finding.selector}
        </p>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
          conf:{finding.confidence} · effort:{finding.effort}
        </span>
        {onSelect && (
          <button
            type="button"
            onClick={() => onSelect(finding)}
            aria-pressed={selected}
            className="ledger-btn min-h-[44px] px-3 py-1.5 border text-xs font-mono-ledger uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
          >
            {selected ? "Inspecting" : "Inspect"}
          </button>
        )}
      </div>
    </div>
  );
}

export function FilterBar({
  search,
  onSearchChange,
  category,
  onCategoryChange,
  severity,
  onSeverityChange,
  pageFilter,
  onClearPageFilter,
}: {
  search: string;
  onSearchChange: (val: string) => void;
  category: InspectionCategory | "all";
  onCategoryChange: (val: InspectionCategory | "all") => void;
  severity: FindingSeverity | "all";
  onSeverityChange: (val: FindingSeverity | "all") => void;
  pageFilter: string | null;
  onClearPageFilter?: () => void;
}) {
  return (
    <div className="border rounded-[2px] bg-[var(--paper-elevated)] p-3 grid grid-cols-1 gap-3 md:grid-cols-12 items-end">
      <div className="md:col-span-5">
        <label
          htmlFor="filter-search"
          className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] mb-1"
        >
          Search rule, selector, or evidence
        </label>
        <input
          id="filter-search"
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="e.g. A11Y-004 or /checkout"
          className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-1.5 font-mono-ledger text-xs"
        />
      </div>

      <div className="md:col-span-3">
        <label
          htmlFor="filter-category"
          className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] mb-1"
        >
          Category
        </label>
        <select
          id="filter-category"
          value={category}
          onChange={(e) =>
            onCategoryChange(e.target.value as InspectionCategory | "all")
          }
          className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1.5 font-mono-ledger text-xs"
        >
          <option value="all">All categories</option>
          <option value="seo">SEO</option>
          <option value="performance">Performance</option>
          <option value="accessibility">Accessibility</option>
          <option value="links">Links</option>
          <option value="images">Images</option>
          <option value="content">Content</option>
        </select>
      </div>

      <div className="md:col-span-2">
        <label
          htmlFor="filter-severity"
          className="block font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] mb-1"
        >
          Severity
        </label>
        <select
          id="filter-severity"
          value={severity}
          onChange={(e) => onSeverityChange(e.target.value as FindingSeverity | "all")}
          className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1.5 font-mono-ledger text-xs"
        >
          <option value="all">All levels</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      <div className="md:col-span-2 flex items-center justify-end">
        {pageFilter && onClearPageFilter ? (
          <button
            type="button"
            onClick={onClearPageFilter}
            className="ledger-btn w-full min-h-[44px] px-2.5 py-1.5 border border-[var(--signal)] text-[var(--signal)] font-mono-ledger text-[11px] uppercase truncate"
            title={`Clear page filter: ${pageFilter}`}
          >
            Clear {pageFilter}
          </button>
        ) : (
          <span className="font-mono-ledger text-[11px] text-[var(--ink-muted)] min-h-[44px] inline-flex items-center">
            All pages
          </span>
        )}
      </div>
    </div>
  );
}

export interface LedgerColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  render: (row: T) => ReactNode;
}

export function LedgerTable<T>({
  columns,
  rows,
  rowKey,
  caption,
}: {
  columns: LedgerColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  caption?: string;
}) {
  return (
    <div
      className="overflow-x-auto border-t border-b"
      tabIndex={0}
      role="region"
      aria-label={caption ?? "Inspection ledger table"}
    >
      <table className="w-full border-collapse text-left text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={`py-2.5 pr-4 font-medium whitespace-nowrap ${
                  col.align === "right" ? "text-right" : "text-left"
                }`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)} className="hover:bg-[var(--paper-elevated)]">
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`py-3 pr-4 align-top ${
                    col.align === "right" ? "text-right" : "text-left"
                  }`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
