"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { RULE_SEARCH_INDEX } from "@/analyzers/rule-search-index";

export type WorkspaceViewMode = "simple" | "developer";

interface CommandItem {
  id: string;
  group: "Sheet" | "Action" | "Rule";
  title: string;
  subtitle: string;
  shortcut?: string;
  run: () => void;
}

interface WorkspaceContextValue {
  viewMode: WorkspaceViewMode;
  setViewMode: (mode: WorkspaceViewMode) => void;
  toggleViewMode: () => void;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue>({
  viewMode: "simple",
  setViewMode: () => {},
  toggleViewMode: () => {},
  commandOpen: false,
  setCommandOpen: () => {},
});

export function useWorkspaceView() {
  return useContext(WorkspaceContext);
}

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

function subscribeViewMode(callback: () => void): () => void {
  const onEvent = () => callback();
  window.addEventListener("storage", onEvent);
  window.addEventListener("webinspect-view-mode", onEvent);
  return () => {
    window.removeEventListener("storage", onEvent);
    window.removeEventListener("webinspect-view-mode", onEvent);
  };
}

function getViewModeSnapshot(): WorkspaceViewMode {
  try {
    const stored = window.localStorage.getItem("webinspect-view-mode");
    return stored === "simple" || stored === "developer" ? stored : "simple";
  } catch {
    return "simple";
  }
}

function getViewModeServerSnapshot(): WorkspaceViewMode {
  return "simple";
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const viewMode = useSyncExternalStore(
    subscribeViewMode,
    getViewModeSnapshot,
    getViewModeServerSnapshot
  );
  const [commandOpen, setCommandOpenRaw] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const chordRef = useRef<string | null>(null);
  const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const setCommandOpen = useCallback((open: boolean) => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
    setCommandOpenRaw(open);
  }, []);

  const setViewMode = useCallback((mode: WorkspaceViewMode) => {
    try {
      window.localStorage.setItem("webinspect-view-mode", mode);
      window.dispatchEvent(new Event("webinspect-view-mode"));
    } catch {
      // Ignore storage failures cleanly.
    }
  }, []);

  const toggleViewMode = useCallback(() => {
    const next: WorkspaceViewMode =
      getViewModeSnapshot() === "developer" ? "simple" : "developer";
    setViewMode(next);
  }, [setViewMode]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Cmd/Ctrl + K opens global command search from anywhere
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(!commandOpen);
        return;
      }

      if (commandOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          setCommandOpen(false);
        }
        return;
      }

      if (isTypingElement(event.target)) return;

      if (event.key === "/" || event.key === "?") {
        event.preventDefault();
        setCommandOpen(true);
        return;
      }

      if (event.key.toLowerCase() === "v" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        toggleViewMode();
        return;
      }

      // Two-key Go-To navigation chords: g + o/i/r/h/c/p
      const lower = event.key.toLowerCase();
      if (chordRef.current === "g") {
        if (chordTimerRef.current) {
          clearTimeout(chordTimerRef.current);
          chordTimerRef.current = null;
        }
        chordRef.current = null;
        const map: Record<string, string> = {
          o: "/overview",
          i: "/issues",
          r: "/rules",
          h: "/history",
          c: "/compare",
          p: "/projects",
          a: "/audit",
        };
        const dest = map[lower];
        if (dest) {
          event.preventDefault();
          router.push(dest);
        }
        return;
      }

      if (lower === "g" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        chordRef.current = "g";
        if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
        chordTimerRef.current = setTimeout(() => {
          chordRef.current = null;
          chordTimerRef.current = null;
        }, 900);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (chordTimerRef.current) {
        clearTimeout(chordTimerRef.current);
        chordTimerRef.current = null;
      }
    };
  }, [commandOpen, router, setCommandOpen, toggleViewMode]);

  useEffect(() => {
    if (commandOpen) {
      const id = setTimeout(() => searchInputRef.current?.focus(), 20);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [commandOpen]);

  const commands = useMemo<CommandItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      setCommandOpen(false);
      fn();
    };

    const sheets: CommandItem[] = [
      {
        id: "nav-overview",
        group: "Sheet",
        title: "Overview Ledger",
        subtitle:
          "Site Core, category deltas, top 5 Fix First, Page Field & Audit Facts",
        shortcut: "G O",
        run: closeAnd(() => router.push("/overview")),
      },
      {
        id: "nav-issues",
        group: "Sheet",
        title: "Issue Explorer",
        subtitle: "Filter, sort, group, bulk update & export findings to CSV",
        shortcut: "G I",
        run: closeAnd(() => router.push("/issues")),
      },
      {
        id: "nav-audit",
        group: "Sheet",
        title: "Live Audit Stream",
        subtitle: "Start new inspection or watch active crawler progress",
        shortcut: "G A",
        run: closeAnd(() => router.push("/audit")),
      },
      {
        id: "nav-rules",
        group: "Sheet",
        title: "Inspection Rule Library",
        subtitle: "Browse all 52 deterministic inspection rules & fixtures",
        shortcut: "G R",
        run: closeAnd(() => router.push("/rules")),
      },
      {
        id: "nav-history",
        group: "Sheet",
        title: "Audit Score History",
        subtitle:
          "Annotated trend chart over time across scoring & Lighthouse versions",
        shortcut: "G H",
        run: closeAnd(() => router.push("/history")),
      },
      {
        id: "nav-compare",
        group: "Sheet",
        title: "Compare Two Audits",
        subtitle: "Inspect new, fixed, persisting, returning findings & coverage diffs",
        shortcut: "G C",
        run: closeAnd(() => router.push("/compare")),
      },
      {
        id: "nav-projects",
        group: "Sheet",
        title: "Saved Websites & Projects",
        subtitle: "Manage tracked websites and past inspections",
        shortcut: "G P",
        run: closeAnd(() => router.push("/projects")),
      },
      {
        id: "nav-reports",
        group: "Sheet",
        title: "Reports & PDF Export",
        subtitle: "Download summary PDF reports and manage client share links",
        run: closeAnd(() => router.push("/reports")),
      },
      {
        id: "nav-ask",
        group: "Sheet",
        title: "Ask AI About This Audit",
        subtitle: "Ask plain-English questions backed by stored page evidence",
        run: closeAnd(() => router.push("/ask")),
      },
      {
        id: "nav-structure",
        group: "Sheet",
        title: "Site Map & Link Graph",
        subtitle: "Inspect page reachability, orphan pages, and internal links",
        run: closeAnd(() => router.push("/structure")),
      },
      {
        id: "nav-ai-readiness",
        group: "Sheet",
        title: "AI Search Readiness",
        subtitle: "Check how AI search crawlers and bots can read your site",
        run: closeAnd(() => router.push("/ai-readiness")),
      },
      {
        id: "nav-portfolio",
        group: "Sheet",
        title: "Client Portfolio",
        subtitle: "Review health scores and tasks across client websites",
        run: closeAnd(() => router.push("/portfolio")),
      },
      {
        id: "nav-schedules",
        group: "Sheet",
        title: "Scheduled Checks",
        subtitle: "Automate recurring weekly or monthly website checks",
        run: closeAnd(() => router.push("/schedules")),
      },
      {
        id: "nav-alerts",
        group: "Sheet",
        title: "Score Drop & Error Alerts",
        subtitle: "Configure alert rules and email or webhook notifications",
        run: closeAnd(() => router.push("/alerts")),
      },
      {
        id: "nav-team",
        group: "Sheet",
        title: "Team Access & Roles",
        subtitle: "Invite team members and manage workspace permissions",
        run: closeAnd(() => router.push("/team")),
      },
      {
        id: "nav-settings",
        group: "Sheet",
        title: "Workspace Settings",
        subtitle: "Theme, view preferences, integrations, and data controls",
        run: closeAnd(() => router.push("/settings")),
      },
      {
        id: "nav-design",
        group: "Sheet",
        title: "Design System Specimen (/design)",
        subtitle: "Browse UI tokens, components, and state patterns",
        run: closeAnd(() => router.push("/design")),
      },
    ];

    const actions: CommandItem[] = [
      {
        id: "act-toggle-view",
        group: "Action",
        title: `Switch to ${viewMode === "developer" ? "Simple View (Plain English)" : "Dev View (Selectors & Code)"}`,
        subtitle: `Currently in ${viewMode === "developer" ? "Dev View (technical details visible)" : "Simple View (plain-English guidance)"}`,
        shortcut: "V",
        run: closeAnd(() => toggleViewMode()),
      },
    ];

    const rules: CommandItem[] = RULE_SEARCH_INDEX.map((r) => ({
      id: `rule-${r.ruleId}`,
      group: "Rule",
      title: `${r.ruleId} — ${r.title}`,
      subtitle: `${r.category.toUpperCase()} · ${r.defaultSeverity} · effort: ${r.effort}`,
      run: closeAnd(() => router.push(`/rules?q=${encodeURIComponent(r.ruleId)}`)),
    }));

    return [...sheets, ...actions, ...rules];
  }, [router, setCommandOpen, toggleViewMode, viewMode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.slice(0, 10);
    return commands
      .filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.subtitle.toLowerCase().includes(q) ||
          c.group.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [commands, query]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      viewMode,
      setViewMode,
      toggleViewMode,
      commandOpen,
      setCommandOpen,
    }),
    [commandOpen, setCommandOpen, setViewMode, toggleViewMode, viewMode]
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}

      {commandOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard command search and shortcuts"
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-16 px-4"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-xl border border-[var(--ink)] bg-[var(--paper)] rounded-[2px] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b px-4 py-3 flex items-center gap-2 bg-[var(--paper-elevated)]">
              <span className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                CMD //
              </span>
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveIndex((prev) =>
                      filtered.length > 0 ? (prev + 1) % filtered.length : 0
                    );
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveIndex((prev) =>
                      filtered.length > 0
                        ? (prev - 1 + filtered.length) % filtered.length
                        : 0
                    );
                  } else if (e.key === "Enter" && filtered[activeIndex]) {
                    e.preventDefault();
                    filtered[activeIndex].run();
                  }
                }}
                placeholder="Search sheets, rules (SEO-001, PERF-012), or actions..."
                aria-label="Command palette search"
                className="w-full bg-transparent text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none font-mono-ledger"
              />
              <button
                type="button"
                onClick={() => setCommandOpen(false)}
                className="font-mono-ledger text-xs border px-2 py-0.5 rounded-[2px] hover:bg-[var(--paper)]"
              >
                ESC
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y">
              {filtered.length === 0 ? (
                <p className="p-4 font-mono-ledger text-xs text-[var(--ink-muted)]">
                  No matching commands or rules.
                </p>
              ) : (
                filtered.map((item, idx) => {
                  const selected = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.run}
                      className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer ${
                        selected
                          ? "bg-[var(--paper-elevated)] border-l-2 border-l-[var(--signal)]"
                          : "hover:bg-[var(--paper-elevated)]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5 rounded-[2px] text-[var(--ink-muted)]">
                            {item.group}
                          </span>
                          <span className="text-sm font-medium text-[var(--ink)] truncate">
                            {item.title}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--ink-muted)] truncate mt-0.5">
                          {item.subtitle}
                        </p>
                      </div>
                      {item.shortcut && (
                        <kbd className="font-mono-ledger text-[11px] border px-1.5 py-0.5 rounded-[2px] bg-[var(--paper)] shrink-0">
                          {item.shortcut}
                        </kbd>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="border-t bg-[var(--paper-elevated)] px-4 py-2 flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-[11px] text-[var(--ink-muted)]">
              <span>
                Shortcuts: / or ⌘K Command · V Simple/Dev · G+O Overview · G+I Issues
              </span>
              <span>↑/↓ Move · ↵ Run</span>
            </div>
          </div>
        </div>
      )}
    </WorkspaceContext.Provider>
  );
}
