import type { ReactNode } from "react";
import type { MicrocopyNotice } from "@/lib/microcopy";
import type { ExtendedFindingSeverity } from "@/types/inspection";

export function LedgerWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg
        width="26"
        height="26"
        viewBox="0 0 36 36"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="34"
          height="34"
          rx="2"
          fill="var(--paper)"
          stroke="var(--ink)"
          strokeWidth="2"
        />
        <rect x="6" y="6" width="24" height="5" fill="var(--ink)" />
        <rect x="6" y="13" width="16" height="5" fill="var(--ink)" />
        <rect x="24" y="13" width="6" height="5" fill="var(--signal)" />
        <rect x="6" y="20" width="24" height="4" fill="var(--ink)" />
        <rect x="6" y="26" width="10" height="4" fill="var(--ink-muted)" />
      </svg>
      <span className="flex flex-col leading-none">
        <span className="text-base sm:text-lg font-semibold tracking-tight">
          WebInspect AI
        </span>
        {!compact && (
          <span className="font-mono-ledger text-[10px] uppercase tracking-widest text-[var(--ink-muted)] mt-0.5">
            THE INSPECTION LEDGER
          </span>
        )}
      </span>
    </span>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost";

export function LedgerButton({
  children,
  variant = "secondary",
  type = "button",
  onClick,
  disabled = false,
  className = "",
  ariaLabel,
}: {
  children: ReactNode;
  variant?: ButtonVariant;
  type?: "button" | "submit" | "reset";
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const variantClasses: Record<ButtonVariant, string> = {
    primary:
      "bg-[var(--signal)] text-[var(--signal-ink)] border border-[var(--signal)] font-semibold hover:opacity-90",
    secondary:
      "bg-[var(--paper)] text-[var(--ink)] border border-[var(--ink)] font-medium hover:bg-[var(--paper-elevated)]",
    ghost:
      "bg-transparent text-[var(--ink)] border border-[var(--rule)] font-medium hover:bg-[var(--paper-elevated)]",
  };

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className={`ledger-btn min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed ${variantClasses[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

const SEVERITY_META: Record<
  ExtendedFindingSeverity,
  { shape: string; label: string; classes: string }
> = {
  critical: {
    shape: "◆",
    label: "CRITICAL",
    classes: "border-[var(--signal)] text-[var(--signal)] font-semibold",
  },
  high: {
    shape: "▲",
    label: "HIGH",
    classes: "border-[var(--ink)] text-[var(--ink)] font-semibold",
  },
  medium: {
    shape: "◧",
    label: "MEDIUM",
    classes: "border-[var(--ink-muted)] text-[var(--ink)]",
  },
  low: {
    shape: "○",
    label: "LOW",
    classes: "border-[var(--rule)] text-[var(--ink-muted)]",
  },
  info: {
    shape: "i",
    label: "INFO",
    classes: "border-[var(--rule)] text-[var(--ink-muted)]",
  },
};

export function SeverityMark({ severity }: { severity: ExtendedFindingSeverity }) {
  const meta = SEVERITY_META[severity];
  return (
    <span
      className={`inline-flex items-center gap-1.5 border px-2 py-0.5 rounded-[2px] font-mono-ledger text-[11px] uppercase tracking-wider whitespace-nowrap ${meta.classes}`}
    >
      <span aria-hidden="true">{meta.shape}</span>
      <span>{meta.label}</span>
    </span>
  );
}

export function NotMeasuredBadge({ label = "Not measured" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 border border-[var(--rule)] px-2 py-0.5 rounded-[2px] font-mono-ledger text-[11px] uppercase tracking-wider text-[var(--ink-muted)] whitespace-nowrap">
      <span
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 rounded-[1px] border border-[var(--ink-muted)] hatch-unmeasured"
      />
      <span>{label}</span>
    </span>
  );
}

export function SampleBanner({ stamp, meta }: { stamp: string; meta?: string }) {
  return (
    <div
      role="note"
      className="flex flex-wrap items-center justify-between gap-2 border border-[var(--ink)] bg-[var(--paper-elevated)] px-4 py-2.5 rounded-[2px]"
    >
      <span className="font-mono-ledger text-xs font-semibold uppercase tracking-wider">
        {stamp}
      </span>
      {meta && (
        <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">{meta}</span>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="border rounded-[2px] bg-[var(--paper-elevated)] p-6 space-y-2">
      <p className="font-mono-ledger text-xs uppercase tracking-wider">{title}</p>
      <p className="text-sm text-[var(--ink-muted)] max-w-[65ch]">{description}</p>
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function LoadingState({
  label = "Loading ledger sheet...",
  rows = 4,
}: {
  label?: string;
  rows?: number;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border rounded-[2px] p-4 space-y-3"
    >
      <div className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
        {label}
      </div>
      <div className="space-y-2.5" aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className="h-9 border border-[var(--rule)] bg-[var(--paper-elevated)] rounded-[2px]"
          />
        ))}
      </div>
    </div>
  );
}

export function PartialState({
  measuredCount,
  totalCount,
  detail,
}: {
  measuredCount: number;
  totalCount: number;
  detail: string;
}) {
  return (
    <div
      role="status"
      className="border border-[var(--ink)] bg-[var(--paper-elevated)] p-4 rounded-[2px] flex flex-wrap items-center justify-between gap-3"
    >
      <div className="space-y-1">
        <div className="font-mono-ledger text-xs font-semibold uppercase tracking-wider">
          PARTIAL MEASUREMENT // {measuredCount} OF {totalCount} LAYERS MEASURED
        </div>
        <p className="text-xs text-[var(--ink-muted)]">{detail}</p>
      </div>
      <NotMeasuredBadge label="Unmeasured checks preserved" />
    </div>
  );
}

export function ErrorState({
  notice,
  action,
}: {
  notice: MicrocopyNotice;
  action?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="border-l-2 border-[var(--signal)] bg-[var(--paper-elevated)] p-4 rounded-[2px] space-y-1.5"
    >
      <div className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--signal)] font-semibold">
        ◆ {notice.code}
      </div>
      <p className="text-sm font-medium">{notice.happened}</p>
      <p className="text-xs text-[var(--ink-muted)]">{notice.nextAction}</p>
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}
