"use client";

import { useEffect, useId, type KeyboardEvent, type ReactNode } from "react";

export interface LedgerTabItem {
  id: string;
  label: string;
  content: ReactNode;
}

export function LedgerTabs({
  tabs,
  activeId,
  onChange,
  ariaLabel = "Ledger sections",
}: {
  tabs: LedgerTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
}) {
  const baseId = useId();
  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = tabs[(index + 1) % tabs.length];
      onChange(next.id);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      const prev = tabs[(index - 1 + tabs.length) % tabs.length];
      onChange(prev.id);
    }
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="flex items-center gap-2 overflow-x-auto border-b pb-3"
      >
        {tabs.map((tab, idx) => {
          const selected = tab.id === activeTab.id;
          return (
            <button
              key={tab.id}
              id={`${baseId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`ledger-btn min-h-[44px] px-3.5 py-2 text-xs font-mono-ledger uppercase tracking-wider whitespace-nowrap border ${
                selected
                  ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)] font-semibold"
                  : "bg-[var(--paper)] text-[var(--ink)] border-[var(--rule)] hover:bg-[var(--paper-elevated)]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        id={`${baseId}-panel-${activeTab.id}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeTab.id}`}
      >
        {activeTab.content}
      </div>
    </div>
  );
}

export function LedgerDrawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg h-full overflow-y-auto bg-[var(--paper)] text-[var(--ink)] border-l border-[var(--ink)] p-6 space-y-5">
        <div className="flex items-center justify-between gap-3 pb-3 border-b">
          <h3 className="text-base font-semibold tracking-tight">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="ledger-btn min-h-[44px] px-3 py-1.5 border font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
          >
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function LedgerToast({
  open,
  kind = "info",
  message,
  onDismiss,
}: {
  open: boolean;
  kind?: "info" | "critical";
  message: string;
  onDismiss: () => void;
}) {
  if (!open) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`border rounded-[2px] bg-[var(--paper)] px-4 py-3 flex items-center justify-between gap-4 ${
        kind === "critical" ? "border-[var(--signal)]" : "border-[var(--ink)]"
      }`}
    >
      <div className="flex items-center gap-2 text-xs font-mono-ledger">
        <span
          aria-hidden="true"
          className={kind === "critical" ? "text-[var(--signal)]" : ""}
        >
          {kind === "critical" ? "◆" : "■"}
        </span>
        <span>{message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="ledger-btn min-h-[44px] px-2.5 py-1 border font-mono-ledger text-[11px] uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
      >
        Dismiss
      </button>
    </div>
  );
}
