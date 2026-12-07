"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { LedgerWordmark } from "@/components/ledger/LedgerPrimitives";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import { validatePublicUrlInput } from "@/lib/microcopy";

const INDEX_SECTIONS = [
  { code: "01", href: "/", label: "Intake" },
  { code: "02", href: "/audit", label: "Live Audit" },
  { code: "03", href: "/overview", label: "Overview" },
  { code: "04", href: "/issues", label: "Issues" },
  { code: "05", href: "/rules", label: "Rule Library" },
  { code: "06", href: "/history", label: "History" },
  { code: "07", href: "/compare", label: "Compare" },
  { code: "08", href: "/reports", label: "Reports" },
  { code: "09", href: "/projects", label: "Projects" },
  { code: "10", href: "/settings", label: "Settings" },
  { code: "11", href: "/schedules", label: "Schedules" },
  { code: "12", href: "/alerts", label: "Alerts" },
  { code: "13", href: "/design", label: "Design" },
  { code: "14", href: "/sign-in", label: "Sign in" },
  { code: "15", href: "/structure", label: "Site Map" },
  { code: "16", href: "/ai-readiness", label: "AI Ready" },
  { code: "17", href: "/ask", label: "Enquiry" },
  { code: "18", href: "/portfolio", label: "Portfolio" },
  { code: "19", href: "/team", label: "Team" },
] as const;

export function LedgerShell({
  sheetCode = "SHEET 00",
  children,
}: {
  sheetCode?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { viewMode, toggleViewMode, setCommandOpen } = useWorkspaceView();
  const [menuOpen, setMenuOpen] = useState(false);
  const [topUrl, setTopUrl] = useState("");
  const [topError, setTopError] = useState<string | null>(null);

  function handleTopUrlSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const check = validatePublicUrlInput(topUrl);
    if (!check.ok) {
      setTopError(check.notice.happened);
      return;
    }
    setTopError(null);
    router.push(`/audit?target=${encodeURIComponent(check.normalizedUrl)}`);
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b no-print">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-mono-ledger text-xs uppercase tracking-widest border px-2 py-0.5 rounded-[2px] shrink-0">
              {sheetCode}
            </span>
            <Link href="/" className="hover:opacity-85">
              <LedgerWordmark compact />
            </Link>
          </div>

          <form
            onSubmit={handleTopUrlSubmit}
            noValidate
            className="hidden md:flex items-center gap-2 flex-1 max-w-md mx-2"
          >
            <label htmlFor="header-url-bar" className="sr-only">
              Inspect website URL from top bar
            </label>
            <input
              id="header-url-bar"
              type="url"
              value={topUrl}
              onChange={(e) => {
                setTopUrl(e.target.value);
                if (topError) setTopError(null);
              }}
              placeholder="https://example.com"
              aria-invalid={Boolean(topError)}
              className="w-full min-h-[38px] rounded-[2px] border border-[var(--rule)] focus:border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1 font-mono-ledger text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="submit"
              className="ledger-btn min-h-[38px] px-3 py-1 border border-[var(--ink)] bg-[var(--paper-elevated)] font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)] shrink-0"
            >
              Inspect
            </button>
          </form>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[38px] px-2.5 border border-[var(--rule)] hover:border-[var(--ink)] rounded-[2px] font-mono-ledger text-xs bg-[var(--paper)] hover:bg-[var(--paper-elevated)] cursor-pointer"
            >
              <span>Search</span>
              <span className="sr-only">command palette</span>
              <kbd className="text-[10px] text-[var(--ink-muted)] border px-1 rounded-[2px]">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              onClick={toggleViewMode}
              aria-pressed={viewMode === "developer"}
              title={
                viewMode === "simple"
                  ? "Plain-English view active — click or press V to show CSS selectors and code patches"
                  : "Technical Dev View active — click or press V for plain-English view"
              }
              className="min-h-[38px] px-2.5 border border-[var(--rule)] hover:border-[var(--ink)] rounded-[2px] font-mono-ledger text-xs uppercase bg-[var(--paper)] hover:bg-[var(--paper-elevated)] cursor-pointer"
            >
              <span>{viewMode === "developer" ? "Dev View" : "Simple View"}</span>
              <span className="sr-only"> — switch workspace view mode</span>
            </button>
            <ThemeToggle />
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-controls="mobile-ledger-nav"
              className="lg:hidden ledger-btn min-h-[44px] px-3 py-2 border font-mono-ledger text-xs uppercase tracking-wider"
            >
              {menuOpen ? "Close" : "Index"}
            </button>
          </div>
        </div>

        {topError && (
          <div className="border-t bg-[var(--paper-elevated)] px-4 sm:px-6 lg:px-8 py-1.5 font-mono-ledger text-xs text-[var(--signal)]">
            {topError} Enter a valid public http:// or https:// website URL.
          </div>
        )}

        {menuOpen && (
          <nav
            id="mobile-ledger-nav"
            aria-label="Mobile ledger index"
            className="lg:hidden border-t bg-[var(--paper-elevated)] px-4 py-3 grid grid-cols-2 gap-2"
          >
            {INDEX_SECTIONS.map((item) => {
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={`min-h-[44px] inline-flex items-center gap-2 px-3 font-mono-ledger text-xs uppercase tracking-wider border rounded-[2px] ${
                    active
                      ? "bg-[var(--paper)] border-[var(--ink)] font-semibold"
                      : "border-[var(--rule)]"
                  }`}
                >
                  <span className="text-[var(--ink-muted)]">{item.code}</span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        )}
      </header>

      <div className="flex-1 mx-auto w-full max-w-[1440px] flex flex-col lg:flex-row">
        <aside
          aria-label="Ledger section index"
          className="hidden lg:block w-56 shrink-0 border-r no-print py-8 px-4"
        >
          <p className="font-mono-ledger text-[11px] uppercase tracking-widest text-[var(--ink-muted)] px-2.5 pb-3 border-b mb-3">
            INDEX // SHEETS
          </p>
          <nav aria-label="Primary ledger navigation" className="space-y-1">
            {INDEX_SECTIONS.map((item) => {
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`min-h-[40px] flex items-center gap-2.5 px-2.5 font-mono-ledger text-xs uppercase tracking-wider rounded-[2px] transition-colors ${
                    active
                      ? "bg-[var(--paper-elevated)] border-l-2 border-l-[var(--signal)] font-semibold text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-elevated)]"
                  }`}
                >
                  <span className="text-[11px]">{item.code}</span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        <main
          id="ledger-main"
          className="flex-1 min-w-0 min-h-[100dvh] px-4 sm:px-6 lg:px-10 py-8 space-y-10"
        >
          {children}
        </main>
      </div>

      <footer className="border-t no-print">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>WebInspect AI — Deterministic Website Inspection Ledger</span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/status"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              Status
            </Link>
            <Link
              href="/help"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              Help
            </Link>
            <Link
              href="/bot"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              Crawler
            </Link>
            <Link
              href="/privacy"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              Privacy
            </Link>
            <Link
              href="/terms"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              Terms
            </Link>
            <Link
              href="/settings"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              Settings
            </Link>
            <Link
              href="/design"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              /design
            </Link>
            <a
              href="/api/health"
              className="underline underline-offset-4 hover:text-[var(--ink)]"
            >
              /api/health
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
