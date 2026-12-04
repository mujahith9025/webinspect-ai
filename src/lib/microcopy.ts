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
    happened: "No website URL was entered.",
    nextAction: "Enter a public http:// or https:// website URL to inspect.",
  },
  UNSUPPORTED_SCHEME: {
    code: "UNSUPPORTED_SCHEME",
    happened: "Only http:// and https:// web addresses can be inspected.",
    nextAction: "Remove ftp://, file://, or javascript: and enter a standard web URL.",
  },
  TARGET_BLOCKED_SSRF: {
    code: "TARGET_BLOCKED_SSRF",
    happened: "This address points to a local, private, or reserved network host.",
    nextAction:
      "Enter a publicly reachable domain name (for example, https://example.com).",
  },
  INVALID_URL_SYNTAX: {
    code: "INVALID_URL_SYNTAX",
    happened: "The URL syntax could not be parsed as a public domain.",
    nextAction:
      "Check for typos in the host name (e.g., https://example.com) and try again.",
  },
  TARGET_UNREACHABLE: {
    code: "TARGET_UNREACHABLE",
    happened: "The target host did not answer within the request timeout.",
    nextAction: "Confirm the URL loads in a browser, then run the inspection again.",
  },
  CRAWL_DISALLOWED: {
    code: "CRAWL_DISALLOWED",
    happened: "The target disallowed automated crawling via robots.txt or HTTP 403.",
    nextAction:
      "Uninspected routes remain marked Not measured; inspect public routes or permit WebInspectAI.",
  },
  PSI_NOT_MEASURED: {
    code: "PSI_NOT_MEASURED",
    happened: "PageSpeed Insights telemetry could not be retrieved.",
    nextAction:
      "Performance is recorded as Not measured; wait a few minutes and retry.",
  },
  SANDBOX_NOT_MEASURED: {
    code: "SANDBOX_NOT_MEASURED",
    happened:
      "Browser rendering quota is paused, so rendered DOM checks could not run.",
    nextAction:
      "Static HTML checks completed; browser-dependent rules stay marked Not measured.",
  },
  AI_SYNTHESIS_NOT_MEASURED: {
    code: "AI_SYNTHESIS_NOT_MEASURED",
    happened: "AI explanation synthesis is unavailable or hit a credit/rate limit.",
    nextAction:
      "Deterministic scores and rule instructions remain intact; click Retry AI Synthesis later.",
  },
  RATE_LIMIT_REACHED: {
    code: "RATE_LIMIT_REACHED",
    happened: "You reached the inspection rate cap (1 active run or 10 runs per hour).",
    nextAction: "Wait for the active inspection to finish before starting a new run.",
  },
  AUTH_REQUIRED: {
    code: "AUTH_REQUIRED",
    happened:
      "Saving history, comparing runs, and creating share links require an account session.",
    nextAction:
      "Sign in with your email on /sign-in, or continue reading the public sample ledger.",
  },
  SAVE_FAILED: {
    code: "SAVE_FAILED",
    happened: "Changes could not be saved to Supabase.",
    nextAction: "Keep this ledger sheet open and click Retry Save in a few seconds.",
  },
  NOT_FOUND: {
    code: "NOT_FOUND",
    happened: "No ledger sheet or inspection run exists at this address.",
    nextAction: "Return to the Intake Ledger (/) or open /design to browse components.",
  },
};

export const LEDGER_STATE_COPY = {
  sampleStamp: "SAMPLE REPORT — ILLUSTRATIVE FIXTURE (NOT A LIVE CRAWL)",
  samplePreviewBanner:
    "PHASE 1 DESIGN PREVIEW — ILLUSTRATIVE SAMPLE DATASET (LIVE CRAWL ENGINE ARRIVES IN PHASE 2)",
  notMeasuredLabel: "NOT MEASURED",
  emptyIdle:
    "No inspection run selected — enter a public URL or inspect the clearly labelled SAMPLE report.",
  loadingLedger: "Loading ledger sheet...",
  partialRun:
    "Partial inspection complete — unexecuted layers remain marked Not measured.",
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
