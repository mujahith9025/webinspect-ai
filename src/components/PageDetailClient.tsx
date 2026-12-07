"use client";

import Link from "next/link";
import { useState } from "react";
import {
  EvidenceBlock,
  LedgerTable,
  MarginNote,
  type LedgerColumn,
} from "@/components/ledger/LedgerDataDisplay";
import { LedgerDrawer } from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  NotMeasuredBadge,
  SampleBanner,
  SeverityMark,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type {
  PersistedImageRow,
  PersistedLinkRow,
  PersistedPageRow,
} from "@/features/crawler/jobs";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import type { Finding } from "@/types/inspection";

interface HeadingEntry {
  level: number;
  text: string;
}

function normalizeHeadings(raw: unknown[]): HeadingEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((h) => {
      if (h && typeof h === "object") {
        const rec = h as { level?: unknown; text?: unknown };
        const lvl = Number(rec.level);
        if (lvl >= 1 && lvl <= 6) {
          return {
            level: lvl,
            text: typeof rec.text === "string" ? rec.text : "(empty heading)",
          };
        }
      }
      return null;
    })
    .filter((item): item is HeadingEntry => item !== null);
}

export function PageDetailClient({
  page,
  findings,
  links,
  images,
  auditId,
  isSample,
}: {
  page: PersistedPageRow;
  findings: Finding[];
  links: PersistedLinkRow[];
  images: PersistedImageRow[];
  auditId: string | null;
  isSample: boolean;
}) {
  const { viewMode, setViewMode } = useWorkspaceView();
  const [drawerFinding, setDrawerFinding] = useState<Finding | null>(null);
  const headings = normalizeHeadings(page.headings);
  const auditQuery = auditId ? `?auditId=${encodeURIComponent(auditId)}` : "";

  const metaTags = page.meta_tags ?? {};
  const ogTitle = metaTags["og:title"] || page.title || "(no og:title)";
  const ogDesc =
    metaTags["og:description"] || page.meta_description || "(no og:description)";
  const ogImage = metaTags["og:image"] || null;
  const twitterCard = metaTags["twitter:card"] || "summary";

  const titleLength = (page.title ?? "").length;
  const descLength = (page.meta_description ?? "").length;

  const linkColumns: LedgerColumn<PersistedLinkRow>[] = [
    {
      key: "status",
      header: "Status",
      render: (r) => (
        <span
          className={`font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5 rounded-[2px] ${
            r.status === "broken"
              ? "border-[var(--signal)] text-[var(--signal)] font-semibold"
              : "border-[var(--ink-muted)]"
          }`}
        >
          {r.status} {r.http_status ? `(${r.http_status})` : ""}
        </span>
      ),
    },
    {
      key: "target",
      header: "Target URL",
      render: (r) => (
        <span className="font-mono-ledger text-xs break-all">{r.target_url}</span>
      ),
    },
    {
      key: "anchor",
      header: "Anchor",
      render: (r) => (
        <span className="text-xs text-[var(--ink-muted)]">
          {r.anchor_text || "(empty)"}
        </span>
      ),
    },
    {
      key: "scope",
      header: "Scope",
      render: (r) => (
        <span className="font-mono-ledger text-[11px] uppercase">
          {r.is_external ? "External" : "Internal"}
          {r.nofollow ? " · nofollow" : ""}
        </span>
      ),
    },
  ];

  const imageColumns: LedgerColumn<PersistedImageRow>[] = [
    {
      key: "status",
      header: "Status",
      render: (r) => (
        <span
          className={`font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5 rounded-[2px] ${
            r.status === "broken" || r.status === "missing_alt"
              ? "border-[var(--signal)] text-[var(--signal)] font-semibold"
              : "border-[var(--ink-muted)]"
          }`}
        >
          {r.status.replace("_", " ")}
        </span>
      ),
    },
    {
      key: "src",
      header: "Image Source",
      render: (r) => (
        <span className="font-mono-ledger text-xs break-all">{r.src}</span>
      ),
    },
    {
      key: "alt",
      header: "Alt Text",
      render: (r) => (
        <span className="text-xs text-[var(--ink-muted)]">
          {r.has_alt ? `"${r.alt_text ?? ""}"` : "(missing alt attribute)"}
        </span>
      ),
    },
    {
      key: "dims",
      header: "Dimensions / Bytes",
      align: "right",
      render: (r) => (
        <span className="font-mono-ledger text-[11px] tabular-nums whitespace-nowrap">
          {r.width ?? "?"}×{r.height ?? "?"} ·{" "}
          {r.byte_size !== null ? `${Math.round(r.byte_size / 1024)} KB` : "—"}
        </span>
      ),
    },
  ];

  const primaryFinding = findings[0] ?? null;

  return (
    <div className="space-y-8">
      {isSample && (
        <SampleBanner
          stamp={LEDGER_STATE_COPY.sampleStamp}
          meta={`${page.url} · HTTP ${page.http_status ?? "N/A"}`}
        />
      )}

      <nav
        aria-label="Breadcrumb"
        className="font-mono-ledger text-xs text-[var(--ink-muted)]"
      >
        <Link
          href={`/overview${auditQuery}`}
          className="underline underline-offset-4 hover:text-[var(--ink)]"
        >
          Overview
        </Link>{" "}
        / <span>{page.path}</span>
      </nav>

      <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2 min-w-0">
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            05 // PAGE DETAIL WORKSPACE · DEPTH {page.depth} ·{" "}
            {page.render_mode.toUpperCase()}
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight break-all">
            {page.path}
          </h1>
          <p className="font-mono-ledger text-xs text-[var(--ink-muted)] break-all">
            {page.final_url || page.url}
          </p>
        </div>

        <Link
          href={`/issues${auditQuery}${auditQuery ? "&" : "?"}page=${encodeURIComponent(
            page.path
          )}`}
          className="ledger-btn border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)] shrink-0"
        >
          Filter Issues for {page.path} ({findings.length})
        </Link>
      </header>

      {/* Main Sheet (8 cols) + Right Margin Note (4 cols) */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 space-y-8 min-w-0">
          {/* Core Telemetry */}
          <section
            aria-label="Page metadata telemetry"
            className="grid grid-cols-2 sm:grid-cols-4 border bg-[var(--paper)] rounded-[2px] divide-x divide-y sm:divide-y-0"
          >
            <div className="p-3.5">
              <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                HTTP Status
              </p>
              <p className="ledger-numeral text-lg font-semibold mt-0.5">
                {page.http_status ?? "—"}
              </p>
            </div>
            <div className="p-3.5">
              <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                Words / Lang
              </p>
              <p className="ledger-numeral text-lg font-semibold mt-0.5">
                {page.word_count} · {page.language ?? "?"}
              </p>
            </div>
            <div className="p-3.5">
              <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                Load Time
              </p>
              <p className="ledger-numeral text-lg font-semibold mt-0.5">
                {page.load_ms ?? 0}ms
              </p>
            </div>
            <div className="p-3.5">
              <p className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                Findings
              </p>
              <p className="ledger-numeral text-lg font-semibold mt-0.5">
                {findings.length}
              </p>
            </div>
          </section>

          {/* Search Result Preview & Social Preview */}
          <section
            aria-labelledby="serp-social-heading"
            className="grid grid-cols-1 md:grid-cols-2 gap-6"
          >
            <h2 id="serp-social-heading" className="sr-only">
              Search Result and Social Share Previews
            </h2>

            {/* Search Result SERP Preview */}
            <div className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-2.5">
              <div className="flex items-center justify-between border-b pb-2">
                <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                  SEARCH RESULT PREVIEW
                </span>
                <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)] tabular-nums">
                  Title {titleLength}c · Desc {descLength}c
                </span>
              </div>
              <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)] truncate">
                {page.canonical_url || page.url}
              </p>
              <p className="text-base font-semibold text-[var(--ink)] underline underline-offset-4 leading-snug">
                {page.title || "(Missing <title> tag)"}
              </p>
              <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
                {page.meta_description ||
                  "(No meta description set; search engines will extract body copy.)"}
              </p>
            </div>

            {/* Social Share Preview */}
            <div className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-2.5">
              <div className="flex items-center justify-between border-b pb-2">
                <span className="font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                  SOCIAL PREVIEW ({twitterCard.toUpperCase()})
                </span>
                <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                  {ogImage ? "OG IMAGE SET" : "NO OG IMAGE"}
                </span>
              </div>
              <p className="text-sm font-semibold text-[var(--ink)]">{ogTitle}</p>
              <p className="text-xs text-[var(--ink-muted)]">{ogDesc}</p>
              {ogImage && (
                <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)] truncate">
                  og:image → {ogImage}
                </p>
              )}
            </div>
          </section>

          {/* Developer Mode Metadata & HTTP Response Headers */}
          {viewMode === "developer" && (
            <section
              aria-labelledby="dev-headers-heading"
              className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-3"
            >
              <h2
                id="dev-headers-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                CANONICAL, ROBOTS &amp; RESPONSE HEADERS
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono-ledger text-xs">
                <div>
                  <span className="text-[var(--ink-muted)]">Canonical: </span>
                  <span className="break-all">{page.canonical_url ?? "(none)"}</span>
                </div>
                <div>
                  <span className="text-[var(--ink-muted)]">Robots Meta: </span>
                  <span>{page.robots_meta ?? "(none)"}</span>
                </div>
                <div>
                  <span className="text-[var(--ink-muted)]">X-Robots-Tag: </span>
                  <span>{page.x_robots_tag ?? "(none)"}</span>
                </div>
                <div>
                  <span className="text-[var(--ink-muted)]">Viewport: </span>
                  <span>{page.viewport ?? "(none)"}</span>
                </div>
              </div>
              {Object.keys(page.response_headers ?? {}).length > 0 && (
                <pre className="border bg-[var(--paper-elevated)] p-3 rounded-[2px] font-mono-ledger text-[11px] overflow-x-auto max-h-44">
                  {Object.entries(page.response_headers)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join("\n")}
                </pre>
              )}
            </section>
          )}

          {/* Heading Tree */}
          <section
            aria-labelledby="heading-tree-heading"
            className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-3"
          >
            <h2
              id="heading-tree-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              HEADING OUTLINE TREE ({headings.length})
            </h2>
            {headings.length === 0 ? (
              <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                No &lt;h1&gt;–&lt;h6&gt; headings found on this page.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {headings.map((h, idx) => {
                  const prevLvl = idx > 0 ? headings[idx - 1].level : 1;
                  const skipped = h.level > prevLvl + 1;
                  return (
                    <li
                      key={`${h.level}-${idx}`}
                      style={{ paddingLeft: `${(h.level - 1) * 14}px` }}
                      className="flex items-center gap-2 text-sm"
                    >
                      <span
                        className={`font-mono-ledger text-[10px] border px-1.5 py-0.5 rounded-[2px] ${
                          skipped
                            ? "border-[var(--signal)] text-[var(--signal)] font-semibold"
                            : "border-[var(--ink-muted)] text-[var(--ink-muted)]"
                        }`}
                      >
                        H{h.level}
                      </span>
                      <span className="text-[var(--ink)]">{h.text}</span>
                      {skipped && (
                        <span className="font-mono-ledger text-[10px] text-[var(--signal)]">
                          (skipped level)
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Screenshot when captured */}
          {auditId && page.screenshot_path && (
            <section
              aria-labelledby="page-screenshot-heading"
              className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-3"
            >
              <h2
                id="page-screenshot-heading"
                className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
              >
                CAPTURED SANDBOX VIEWPORT SCREENSHOT
              </h2>
              <div className="border bg-[var(--paper-elevated)] rounded-[2px] overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/audits/${auditId}/screenshot?path=${encodeURIComponent(
                    page.screenshot_path
                  )}`}
                  alt={`Rendered viewport screenshot for ${page.path}`}
                  width={1280}
                  height={720}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-auto block"
                />
              </div>
            </section>
          )}

          {/* Links Table */}
          <section aria-labelledby="page-links-heading" className="space-y-3">
            <h2
              id="page-links-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              EXTRACTED LINKS TABLE ({links.length})
            </h2>
            {links.length === 0 ? (
              <p className="border bg-[var(--paper)] p-4 rounded-[2px] font-mono-ledger text-xs text-[var(--ink-muted)]">
                No extracted link rows recorded on this view.
              </p>
            ) : (
              <LedgerTable
                caption="Links extracted on this page"
                columns={linkColumns}
                rows={links.slice(0, 50)}
                rowKey={(r, i) => `${r.target_url}-${i}`}
              />
            )}
          </section>

          {/* Images Table */}
          <section aria-labelledby="page-images-heading" className="space-y-3">
            <h2
              id="page-images-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              EXTRACTED IMAGES TABLE ({images.length})
            </h2>
            {images.length === 0 ? (
              <p className="border bg-[var(--paper)] p-4 rounded-[2px] font-mono-ledger text-xs text-[var(--ink-muted)]">
                No extracted image rows recorded on this view.
              </p>
            ) : (
              <LedgerTable
                caption="Images extracted on this page"
                columns={imageColumns}
                rows={images.slice(0, 50)}
                rowKey={(r, i) => `${r.src}-${i}`}
              />
            )}
          </section>

          {/* Findings attached to this page */}
          <section aria-labelledby="page-findings-heading" className="space-y-4">
            <h2
              id="page-findings-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              ATTACHED FINDINGS ({findings.length})
            </h2>

            {findings.length === 0 ? (
              <EmptyState
                title="No recorded issues on this route"
                description={
                  page.crawl_status === "not_measured"
                    ? "Telemetry coverage for this route was incomplete during inspection."
                    : "All measured inspection checks passed cleanly on this page."
                }
                action={
                  page.crawl_status === "not_measured" ? (
                    <NotMeasuredBadge />
                  ) : undefined
                }
              />
            ) : (
              <div className="space-y-4">
                {findings.map((finding, idx) => (
                  <div
                    key={finding.id ?? `${finding.ruleId}-${idx}`}
                    className="border bg-[var(--paper)] p-4 rounded-[2px] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SeverityMark
                          severity={
                            finding.severity === "info" ? "low" : finding.severity
                          }
                        />
                        <span className="font-mono-ledger text-xs font-semibold">
                          {finding.ruleId}
                        </span>
                        <span className="font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5 rounded-[2px]">
                          {finding.status ?? "open"}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setDrawerFinding(finding)}
                          className="lg:hidden font-mono-ledger text-xs underline underline-offset-4 cursor-pointer"
                        >
                          Margin Note
                        </button>
                        <Link
                          href={`/issues/${encodeURIComponent(finding.ruleId)}${auditQuery}`}
                          className="font-mono-ledger text-xs underline underline-offset-4 hover:text-[var(--signal)]"
                        >
                          Open Finding Sheet →
                        </Link>
                      </div>
                    </div>

                    {viewMode === "developer" ? (
                      <EvidenceBlock
                        pageUrl={finding.pageUrl}
                        selector={finding.selector}
                        snippet={finding.snippet}
                        evidence={finding.evidence}
                      />
                    ) : (
                      <div className="space-y-1.5">
                        <p className="text-sm text-[var(--ink)]">{finding.evidence}</p>
                        <button
                          type="button"
                          onClick={() => setViewMode("developer")}
                          className="font-mono-ledger text-[11px] underline underline-offset-4 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                        >
                          Show CSS selector &amp; markup snippet
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Right Margin Note */}
        <aside
          aria-label="Page guidance margin note"
          className="hidden lg:block lg:col-span-4 space-y-4 lg:sticky lg:top-20"
        >
          {primaryFinding ? (
            <MarginNote
              label={`MARGIN NOTE // ${primaryFinding.ruleId}`}
              title={`${primaryFinding.category.toUpperCase()} ON ${page.path}`}
              whyItMatters={primaryFinding.whyItMatters}
              howToFix={primaryFinding.howToFix}
              codePatch={
                viewMode === "developer" ? primaryFinding.codePatch : undefined
              }
              critical={primaryFinding.severity === "critical"}
            />
          ) : (
            <MarginNote
              label="PAGE STATUS"
              title={`${page.path} cleanly verified`}
              whyItMatters="Clean semantic structure, indexable metadata, and accessible assets strengthen search visibility and conversion."
              howToFix="Monitor changes using History & Compare after template releases."
            />
          )}
        </aside>
      </div>

      <LedgerDrawer
        open={Boolean(drawerFinding)}
        title={drawerFinding ? `Margin Note — ${drawerFinding.ruleId}` : "Margin Note"}
        onClose={() => setDrawerFinding(null)}
      >
        {drawerFinding && (
          <MarginNote
            title={drawerFinding.ruleId}
            whyItMatters={drawerFinding.whyItMatters}
            howToFix={drawerFinding.howToFix}
            codePatch={viewMode === "developer" ? drawerFinding.codePatch : undefined}
            critical={drawerFinding.severity === "critical"}
          />
        )}
      </LedgerDrawer>
    </div>
  );
}
