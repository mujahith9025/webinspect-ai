"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LedgerWordmark } from "@/components/ledger/LedgerPrimitives";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";

interface NavItem {
  code: string;
  href: string;
  label: string;
}

export const CORE_NAV_ITEMS: readonly NavItem[] = [
  { code: "01", href: "/", label: "New Check" },
  { code: "02", href: "/overview", label: "Summary" },
  { code: "03", href: "/issues", label: "Fix List" },
  { code: "04", href: "/reports", label: "Reports" },
  { code: "05", href: "/ask", label: "Ask AI" },
];

export const INSIGHT_NAV_ITEMS: readonly NavItem[] = [
  { code: "06", href: "/audit", label: "Live Checks" },
  { code: "07", href: "/history", label: "History" },
  { code: "08", href: "/compare", label: "Compare" },
  { code: "09", href: "/structure", label: "Site Map" },
  { code: "10", href: "/ai-readiness", label: "AI Search" },
  { code: "11", href: "/rules", label: "Rule Guide" },
];

export const TEAM_NAV_ITEMS: readonly NavItem[] = [
  { code: "12", href: "/projects", label: "Websites" },
  { code: "13", href: "/portfolio", label: "Portfolio" },
  { code: "14", href: "/schedules", label: "Schedules" },
  { code: "15", href: "/alerts", label: "Alerts" },
  { code: "16", href: "/team", label: "Team" },
  { code: "17", href: "/settings", label: "Settings" },
];

function isRouteActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

function hasActiveItem(pathname: string, items: readonly NavItem[]): boolean {
  return items.some((item) => isRouteActive(pathname, item.href));
}

function NavGroupLinks({
  items,
  pathname,
  showCodes,
  compact = false,
  onNavigate,
}: {
  items: readonly NavItem[];
  pathname: string;
  showCodes: boolean;
  compact?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <div className={compact ? "grid grid-cols-2 gap-2" : "space-y-1"}>
      {items.map((item) => {
        const active = isRouteActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={
              compact
                ? `min-h-[44px] inline-flex items-center gap-2 px-3 font-mono-ledger text-xs uppercase tracking-wider border rounded-[2px] ${
                    active
                      ? "bg-[var(--paper)] border-[var(--ink)] font-semibold"
                      : "border-[var(--rule)]"
                  }`
                : `min-h-[40px] flex items-center gap-2.5 px-2.5 font-mono-ledger text-xs uppercase tracking-wider rounded-[2px] transition-colors ${
                    active
                      ? "bg-[var(--paper-elevated)] border-l-2 border-l-[var(--signal)] font-semibold text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-elevated)]"
                  }`
            }
          >
            {showCodes && <span className="text-[11px]">{item.code}</span>}
            <span>{item.label}</span>
          </Link>
        );
      })}
    </div>
  );
}

export function LedgerShell({
  sheetCode = "SHEET 00",
  children,
}: {
  sheetCode?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const { viewMode, toggleViewMode, setCommandOpen } = useWorkspaceView();
  const [menuOpen, setMenuOpen] = useState(false);
  const [insightsToggled, setInsightsToggled] = useState<boolean | null>(null);
  const [teamToggled, setTeamToggled] = useState<boolean | null>(null);

  const insightsOpen = insightsToggled ?? hasActiveItem(pathname, INSIGHT_NAV_ITEMS);
  const teamOpen = teamToggled ?? hasActiveItem(pathname, TEAM_NAV_ITEMS);
  const showCodes = viewMode === "developer";

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b no-print">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {showCodes && (
              <span className="font-mono-ledger text-xs uppercase tracking-widest border px-2 py-0.5 rounded-[2px] shrink-0">
                {sheetCode}
              </span>
            )}
            <Link href="/" className="hover:opacity-85">
              <LedgerWordmark compact />
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pathname !== "/" && (
              <Link
                href="/"
                className="hidden md:inline-flex items-center min-h-[38px] px-3 border border-[var(--ink)] bg-[var(--paper-elevated)] rounded-[2px] font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--ink)] hover:text-[var(--paper)]"
              >
                + New Check
              </Link>
            )}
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
            <Link
              href="/sign-in"
              className="hidden sm:inline-flex items-center min-h-[38px] px-3 border border-[var(--rule)] hover:border-[var(--ink)] rounded-[2px] font-mono-ledger text-xs uppercase tracking-wider bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
            >
              Sign in
            </Link>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-controls="mobile-ledger-nav"
              className="lg:hidden ledger-btn min-h-[44px] px-3 py-2 border font-mono-ledger text-xs uppercase tracking-wider"
            >
              {menuOpen ? "Close" : "Menu"}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            id="mobile-ledger-nav"
            aria-label="Mobile navigation"
            className="lg:hidden border-t bg-[var(--paper-elevated)] px-4 py-3 space-y-4"
          >
            <NavGroupLinks
              items={CORE_NAV_ITEMS}
              pathname={pathname}
              showCodes={showCodes}
              compact
              onNavigate={() => setMenuOpen(false)}
            />

            <div className="border-t pt-3 space-y-2">
              <p className="font-mono-ledger text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
                Insights &amp; Tools
              </p>
              <NavGroupLinks
                items={INSIGHT_NAV_ITEMS}
                pathname={pathname}
                showCodes={showCodes}
                compact
                onNavigate={() => setMenuOpen(false)}
              />
            </div>

            <div className="border-t pt-3 space-y-2">
              <p className="font-mono-ledger text-[10px] uppercase tracking-widest text-[var(--ink-muted)]">
                Team &amp; Automation
              </p>
              <NavGroupLinks
                items={TEAM_NAV_ITEMS}
                pathname={pathname}
                showCodes={showCodes}
                compact
                onNavigate={() => setMenuOpen(false)}
              />
            </div>

            <div className="border-t pt-3 flex items-center justify-between gap-2">
              <Link
                href="/sign-in"
                onClick={() => setMenuOpen(false)}
                className="min-h-[44px] inline-flex items-center justify-center px-3 border border-[var(--ink)] bg-[var(--paper)] font-mono-ledger text-xs uppercase tracking-wider rounded-[2px] flex-1"
              >
                Sign in
              </Link>
            </div>
          </nav>
        )}
      </header>

      <div className="flex-1 mx-auto w-full max-w-[1440px] flex flex-col lg:flex-row">
        <aside
          aria-label="Workspace navigation"
          className="hidden lg:block w-56 shrink-0 border-r no-print py-8 px-4 space-y-6"
        >
          <nav aria-label="Primary ledger navigation" className="space-y-1">
            <NavGroupLinks
              items={CORE_NAV_ITEMS}
              pathname={pathname}
              showCodes={showCodes}
            />
          </nav>

          <div className="border-t pt-4 space-y-2">
            <button
              type="button"
              onClick={() => setInsightsToggled(!insightsOpen)}
              aria-expanded={insightsOpen}
              aria-controls="sidebar-insights-nav"
              className="w-full flex items-center justify-between px-2.5 py-1.5 font-mono-ledger text-[11px] uppercase tracking-widest text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
            >
              <span>Insights &amp; Tools</span>
              <span aria-hidden="true">{insightsOpen ? "−" : "+"}</span>
            </button>
            {insightsOpen && (
              <nav id="sidebar-insights-nav" aria-label="Insights and analysis tools">
                <NavGroupLinks
                  items={INSIGHT_NAV_ITEMS}
                  pathname={pathname}
                  showCodes={showCodes}
                />
              </nav>
            )}
          </div>

          <div className="border-t pt-4 space-y-2">
            <button
              type="button"
              onClick={() => setTeamToggled(!teamOpen)}
              aria-expanded={teamOpen}
              aria-controls="sidebar-team-nav"
              className="w-full flex items-center justify-between px-2.5 py-1.5 font-mono-ledger text-[11px] uppercase tracking-widest text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
            >
              <span>Team &amp; Automation</span>
              <span aria-hidden="true">{teamOpen ? "−" : "+"}</span>
            </button>
            {teamOpen && (
              <nav id="sidebar-team-nav" aria-label="Team, schedules, and settings">
                <NavGroupLinks
                  items={TEAM_NAV_ITEMS}
                  pathname={pathname}
                  showCodes={showCodes}
                />
              </nav>
            )}
          </div>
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
          <span>WebInspect AI — Website Inspection &amp; Health Checker</span>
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
