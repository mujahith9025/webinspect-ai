"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LedgerWordmark } from "@/components/ledger/LedgerPrimitives";
import { ThemeToggle } from "@/components/ThemeToggle";

const NAV_LINKS = [
  { href: "/", label: "Intake" },
  { href: "/overview", label: "Overview" },
  { href: "/issues", label: "Issues" },
  { href: "/audit", label: "Live Audit" },
  { href: "/compare", label: "Compare" },
  { href: "/reports", label: "Reports" },
  { href: "/projects", label: "Projects" },
  { href: "/design", label: "Design" },
] as const;

export function LedgerShell({
  sheetCode = "SHEET 00",
  children,
}: {
  sheetCode?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b no-print">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-mono-ledger text-xs uppercase tracking-widest border px-2 py-0.5 rounded-[2px] shrink-0">
              {sheetCode}
            </span>
            <Link href="/" className="hover:opacity-85">
              <LedgerWordmark compact />
            </Link>
          </div>

          <nav
            aria-label="Primary ledger navigation"
            className="hidden lg:flex items-center gap-1"
          >
            {NAV_LINKS.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`min-h-[44px] inline-flex items-center px-2.5 font-mono-ledger text-xs uppercase tracking-wider rounded-[2px] transition-colors ${
                    active
                      ? "bg-[var(--paper-elevated)] border border-[var(--ink)] font-semibold"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-elevated)]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <Link
              href="/sign-in"
              className="hidden sm:inline-flex min-h-[44px] items-center px-2.5 font-mono-ledger text-xs uppercase tracking-wider underline underline-offset-4 hover:text-[var(--signal)]"
            >
              Sign in
            </Link>
            <ThemeToggle />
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
            aria-label="Mobile ledger navigation"
            className="lg:hidden border-t bg-[var(--paper-elevated)] px-4 py-3 grid grid-cols-2 gap-2"
          >
            {[
              ...NAV_LINKS,
              { href: "/settings", label: "Settings" },
              { href: "/sign-in", label: "Sign in" },
            ].map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={`min-h-[44px] inline-flex items-center px-3 font-mono-ledger text-xs uppercase tracking-wider border rounded-[2px] ${
                    active
                      ? "bg-[var(--paper)] border-[var(--ink)] font-semibold"
                      : "border-[var(--rule)]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        )}
      </header>

      <main
        id="ledger-main"
        className="flex-1 mx-auto w-full max-w-[1280px] px-4 sm:px-6 lg:px-8 py-8 space-y-10"
      >
        {children}
      </main>

      <footer className="border-t no-print">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>WebInspect AI — Deterministic Website Inspection Ledger</span>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/settings" className="underline underline-offset-4 hover:text-[var(--ink)]">
              Settings
            </Link>
            <Link href="/design" className="underline underline-offset-4 hover:text-[var(--ink)]">
              /design
            </Link>
            <a href="/api/health" className="underline underline-offset-4 hover:text-[var(--ink)]">
              /api/health
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
