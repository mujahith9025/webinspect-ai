import { isBlockedIp } from "@/features/crawler/ip-ranges";

export type ErrorCode =
  | "URL_REQUIRED"
  | "UNSUPPORTED_SCHEME"
  | "TARGET_BLOCKED_SSRF"
  | "INVALID_URL_SYNTAX"
  | "TARGET_UNREACHABLE"
  | "CRAWL_DISALLOWED"
  | "PSI_NOT_MEASURED"
  | "SANDBOX_NOT_MEASURED"
  | "AI_SYNTHESIS_NOT_MEASURED"
  | "RATE_LIMIT_REACHED"
  | "AUTH_REQUIRED"
  | "SAVE_FAILED"
  | "NOT_FOUND";

export interface MicrocopyNotice {
  code: ErrorCode;
  happened: string;
  nextAction: string;
}

export const LEDGER_ERRORS: Record<ErrorCode, MicrocopyNotice> = {
  URL_REQUIRED: {
    code: "URL_REQUIRED",
    happened: "Enter a website address first.",
    nextAction:
      "Type or paste a public website address (for example, https://example.com).",
  },
  UNSUPPORTED_SCHEME: {
    code: "UNSUPPORTED_SCHEME",
    happened: "Only standard web addresses (http:// or https://) can be checked.",
    nextAction:
      "Remove ftp://, file://, or javascript: and enter a normal website link.",
  },
  TARGET_BLOCKED_SSRF: {
    code: "TARGET_BLOCKED_SSRF",
    happened: "This address points to a local, private, or reserved network host.",
    nextAction:
      "Only public websites on the open internet can be checked (for example, https://example.com).",
  },
  INVALID_URL_SYNTAX: {
    code: "INVALID_URL_SYNTAX",
    happened: "The URL syntax could not be parsed as a public domain.",
    nextAction:
      "Check for typos in the domain name (for example, https://example.com) and try again.",
  },
  TARGET_UNREACHABLE: {
    code: "TARGET_UNREACHABLE",
    happened: "That website did not respond within the timeout window.",
    nextAction: "Make sure the page opens normally in your browser, then check again.",
  },
  CRAWL_DISALLOWED: {
    code: "CRAWL_DISALLOWED",
    happened: "This website blocked automated reading via robots.txt or access rules.",
    nextAction:
      "Blocked pages remain marked Not measured; check another page or permit WebInspectAI.",
  },
  PSI_NOT_MEASURED: {
    code: "PSI_NOT_MEASURED",
    happened: "Speed measurements could not be retrieved right now.",
    nextAction:
      "Performance stays marked Not measured rather than estimated; try again in a few minutes.",
  },
  SANDBOX_NOT_MEASURED: {
    code: "SANDBOX_NOT_MEASURED",
    happened:
      "Interactive browser checks were paused due to high load, so rendered checks were skipped.",
    nextAction:
      "Basic page checks finished cleanly; browser-dependent checks stay marked Not measured.",
  },
  AI_SYNTHESIS_NOT_MEASURED: {
    code: "AI_SYNTHESIS_NOT_MEASURED",
    happened: "AI summary help is temporarily unavailable or hit a usage cap.",
    nextAction:
      "Your health scores and plain-English fix steps are still complete. Click Retry AI Synthesis later.",
  },
  RATE_LIMIT_REACHED: {
    code: "RATE_LIMIT_REACHED",
    happened: "You reached the check rate cap (1 active check or 10 checks per hour).",
    nextAction: "Wait for the current check to finish before starting a new one.",
  },
  AUTH_REQUIRED: {
    code: "AUTH_REQUIRED",
    happened:
      "Sign in to save your check history, compare progress over time, and share private links.",
    nextAction:
      "Sign in with your email on /sign-in, or continue reading the example report.",
  },
  SAVE_FAILED: {
    code: "SAVE_FAILED",
    happened: "Your changes could not be saved just yet.",
    nextAction: "Keep this page open and click Retry Save in a few seconds.",
  },
  NOT_FOUND: {
    code: "NOT_FOUND",
    happened: "No report or check exists at this address.",
    nextAction: "Return to the home page (/) to start a new check, or browse /design.",
  },
};

export const LEDGER_STATE_COPY = {
  sampleStamp: "EXAMPLE REPORT — SAMPLE WEBSITE (NOT A LIVE CHECK)",
  samplePreviewBanner: "SAMPLE PREVIEW — EXAMPLE WEBSITE DATA",
  notMeasuredLabel: "NOT MEASURED",
  emptyIdle:
    "No website selected yet — enter a public website link or browse the example report.",
  loadingLedger: "Loading website report...",
  partialRun:
    "Partial check complete — any skipped checks stay clearly marked Not measured.",
} as const;

export function validatePublicUrlInput(
  raw: string
): { ok: true; normalizedUrl: string } | { ok: false; notice: MicrocopyNotice } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, notice: LEDGER_ERRORS.URL_REQUIRED };
  }

  if (/^(javascript|data|file|ftp|mailto):/i.test(trimmed)) {
    return { ok: false, notice: LEDGER_ERRORS.UNSUPPORTED_SCHEME };
  }

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    if (/[\u0000-\u001f\u007f\s]/.test(withScheme)) {
      return { ok: false, notice: LEDGER_ERRORS.INVALID_URL_SYNTAX };
    }

    const schemeSep = withScheme.indexOf("://");
    if (schemeSep > 0) {
      const rest = withScheme.slice(schemeSep + 3);
      const authorityEnd = rest.search(/[/?#]/);
      const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
      if (authority.includes("@")) {
        return {
          ok: false,
          notice: {
            code: "TARGET_BLOCKED_SSRF",
            happened:
              "Embedded URL credentials (user:pass@) are rejected by the SSRF guard.",
            nextAction:
              "Remove credentials from the address and enter a plain public http:// or https:// URL.",
          },
        };
      }
    }

    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, notice: LEDGER_ERRORS.UNSUPPORTED_SCHEME };
    }

    if (parsed.username || parsed.password) {
      return {
        ok: false,
        notice: {
          code: "TARGET_BLOCKED_SSRF",
          happened:
            "Embedded URL credentials (user:pass@) are rejected by the SSRF guard.",
          nextAction:
            "Remove credentials from the address and enter a plain public http:// or https:// URL.",
        },
      };
    }

    const host = parsed.hostname.toLowerCase();
    const unbracketedHost =
      host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

    const isLocalHostname =
      unbracketedHost === "localhost" ||
      unbracketedHost.endsWith(".localhost") ||
      unbracketedHost.endsWith(".local") ||
      unbracketedHost.endsWith(".internal") ||
      unbracketedHost === "metadata.google.internal";

    if (isLocalHostname) {
      return { ok: false, notice: LEDGER_ERRORS.TARGET_BLOCKED_SSRF };
    }

    const isLiteralIp =
      /^[0-9.]+$/.test(unbracketedHost) || unbracketedHost.includes(":");
    if (isLiteralIp && isBlockedIp(unbracketedHost).blocked) {
      return { ok: false, notice: LEDGER_ERRORS.TARGET_BLOCKED_SSRF };
    }

    if (
      parsed.port !== "" &&
      !(
        (parsed.protocol === "http:" && parsed.port === "80") ||
        (parsed.protocol === "https:" && parsed.port === "443")
      )
    ) {
      return {
        ok: false,
        notice: {
          code: "TARGET_BLOCKED_SSRF",
          happened: `Port :${parsed.port} is disallowed. Only standard web ports 80 (http) and 443 (https) are permitted.`,
          nextAction:
            "Remove the custom port and inspect a public http:// (80) or https:// (443) target.",
        },
      };
    }

    if (!unbracketedHost || (!isLiteralIp && !unbracketedHost.includes("."))) {
      return { ok: false, notice: LEDGER_ERRORS.INVALID_URL_SYNTAX };
    }

    return { ok: true, normalizedUrl: parsed.toString() };
  } catch {
    return { ok: false, notice: LEDGER_ERRORS.INVALID_URL_SYNTAX };
  }
}
