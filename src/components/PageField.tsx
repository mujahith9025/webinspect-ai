import type { CrawledPageSummary, PageCrawlStatus } from "@/types/inspection";

interface PageFieldProps {
  pages: CrawledPageSummary[];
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
];

export function PageField({ pages }: PageFieldProps) {
  return (
    <section aria-labelledby="page-field-heading" className="border-t pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-4 border-b">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            03 // PAGE FIELD
          </p>
          <h2
            id="page-field-heading"
            className="mt-1 text-xl font-semibold tracking-tight"
          >
            Crawled Route Matrix
          </h2>
        </div>
        <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
          {pages.length} {pages.length === 1 ? "page" : "pages"} recorded
        </p>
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

      {pages.length === 0 ? (
        <div className="mt-4 border rounded-[2px] p-5 bg-[var(--paper-elevated)]">
          <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink)]">
            No crawl executed yet — 0 squares populated
          </p>
          <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
            Squares populate live as pages are fetched and verified during an
            inspection run. Unreachable or blocked checks always register as{" "}
            <span className="font-mono-ledger">not measured</span>.
          </p>
        </div>
      ) : (
        <div
          role="grid"
          aria-label="Crawled page status squares"
          className="mt-4 flex flex-wrap gap-1.5"
        >
          {pages.map((page) => (
            <div
              key={page.url}
              title={`${page.path} — ${page.status}`}
              aria-label={`${page.path}: ${page.status}`}
              className={`h-5 w-5 rounded-[1px] ${STATUS_PATTERN_CLASS[page.status]}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
