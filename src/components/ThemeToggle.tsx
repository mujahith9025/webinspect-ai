"use client";

import { useSyncExternalStore } from "react";

type ThemeMode = "light" | "dark";

const THEME_EVENT = "webinspect-theme-change";

function subscribe(callback: () => void) {
  window.addEventListener(THEME_EVENT, callback);
  return () => window.removeEventListener(THEME_EVENT, callback);
}

function getSnapshot(): ThemeMode {
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}

function getServerSnapshot(): ThemeMode {
  return "light";
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  function toggleTheme() {
    const next: ThemeMode = theme === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("webinspect-theme", next);
    } catch {
      // Ignore storage restrictions.
    }
    window.dispatchEvent(new Event(THEME_EVENT));
  }

  const label = theme === "dark" ? "Carbon" : "Paper";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-pressed={theme === "dark"}
      className="ledger-btn min-h-[44px] inline-flex items-center gap-2 border px-3 py-2 text-xs font-mono-ledger uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
    >
      <span
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 rounded-[1px] border border-[var(--ink)]"
        style={{
          backgroundColor: theme === "dark" ? "var(--ink)" : "transparent",
        }}
      />
      <span>{label}</span>
      <span className="sr-only"> — switch surface theme</span>
    </button>
  );
}
