import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import {
  CRAWLER_USER_AGENT,
  DEFAULT_CRAWLER_LIMITS,
  type DnsLookupFn,
  type GuardBlockReason,
  type GuardCheckResult,
  type GuardLookupAddress,
  type GuardOptions,
  type PinnedFetchOptions,
  type PinnedFetchResult,
  type RedirectHop,
} from "@/features/crawler/types";
import { isBlockedIp } from "@/features/crawler/ip-ranges";

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

export type UrlSyntaxValidationResult =
  | {
      ok: true;
      normalizedUrl: string;
      protocol: "http:" | "https:";
      hostname: string;
      port: number;
      hostHeader: string;
      url: URL;
    }
  | {
      ok: false;
      code: GuardBlockReason;
      reason: string;
      normalizedUrl?: string;
    };

function resolveEffectiveGuardFlags(options?: GuardOptions): {
  allowLoopback: boolean;
  allowedTestPorts: number[];
} {
  // Security invariant: NEVER honor test loopback/port overrides in production.
  if (process.env.NODE_ENV === "production") {
    return { allowLoopback: false, allowedTestPorts: [] };
  }

  const allowLoopback = options?.allowLoopbackForTestOnly === true;
  const allowedTestPorts =
    allowLoopback && Array.isArray(options?.allowedTestPorts)
      ? options.allowedTestPorts.filter(
          (port) => Number.isInteger(port) && port >= 1 && port <= 65535
        )
      : [];

  return { allowLoopback, allowedTestPorts };
}

function isBlockedInternalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "local" ||
    hostname.endsWith(".local") ||
    hostname === "internal" ||
    hostname.endsWith(".internal") ||
    hostname === "metadata.goog" ||
    hostname.endsWith(".metadata.goog") ||
    hostname === "localdomain" ||
    hostname.endsWith(".localdomain") ||
    hostname === "home.arpa" ||
    hostname.endsWith(".home.arpa") ||
    hostname === "ip6-localhost" ||
    hostname === "ip6-loopback"
  );
}

function extractRawAuthority(trimmedUrl: string): string | null {
  const schemeSep = trimmedUrl.indexOf("://");
  if (schemeSep === -1) return null;
  const afterScheme = trimmedUrl.slice(schemeSep + 3);
  const match = afterScheme.match(/^([^/?#]*)/);
  return match ? match[1] : "";
}

/**
 * Normalizes and validates URL syntax, scheme, embedded credentials, port,
 * and obvious local/internal hostnames before any DNS or socket activity.
 */
export function normalizeAndValidateUrlSyntax(
  rawUrl: string,
  options?: GuardOptions
): UrlSyntaxValidationResult {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return {
      ok: false,
      code: "URL_REQUIRED",
      reason: "A target URL is required.",
    };
  }

  const trimmed = rawUrl.trim();

  // Reject ASCII control characters (tabs/newlines/NUL) before WHATWG URL strips them.
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_URL_SYNTAX",
      reason: "URL contains invalid control characters.",
    };
  }

  // Require explicit `//` after `http:` or `https:` to prevent scheme-relative confusion.
  if (/^https?:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_URL_SYNTAX",
      reason: "HTTP/HTTPS URLs must use an explicit `://` authority separator.",
    };
  }

  const rawAuthority = extractRawAuthority(trimmed);
  if (rawAuthority !== null) {
    // Reject backslashes in authority to prevent parser-differential @ confusion.
    if (rawAuthority.includes("\\")) {
      return {
        ok: false,
        code: "INVALID_URL_SYNTAX",
        reason: "URL authority contains disallowed backslash characters.",
      };
    }
    if (rawAuthority.includes("@")) {
      return {
        ok: false,
        code: "CREDENTIALS_NOT_ALLOWED",
        reason: "Embedded credentials or `@` in URL authority are not allowed.",
      };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: "INVALID_URL_SYNTAX",
      reason: "The provided URL is not syntactically valid.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "UNSUPPORTED_SCHEME",
      reason: `Unsupported URL scheme: ${parsed.protocol}`,
    };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      code: "CREDENTIALS_NOT_ALLOWED",
      reason: "Embedded URL credentials are not allowed.",
    };
  }

  const rawHost = parsed.hostname.toLowerCase();
  if (!rawHost) {
    return {
      ok: false,
      code: "INVALID_URL_SYNTAX",
      reason: "URL must include a valid hostname.",
    };
  }

  const isIpv6Bracketed = rawHost.startsWith("[") && rawHost.endsWith("]");
  let hostname = isIpv6Bracketed ? rawHost.slice(1, -1) : rawHost;
  if (!isIpv6Bracketed) {
    hostname = hostname.replace(/\.+$/, "");
  }

  if (!hostname) {
    return {
      ok: false,
      code: "INVALID_URL_SYNTAX",
      reason: "URL hostname cannot be empty.",
    };
  }

  // Strip fragment and apply normalized hostname without trailing dots.
  parsed.hash = "";
  if (!isIpv6Bracketed && parsed.hostname !== hostname) {
    parsed.hostname = hostname;
  }

  const protocol = parsed.protocol;
  const defaultPort = protocol === "https:" ? 443 : 80;
  const parsedPort = parsed.port === "" ? defaultPort : Number(parsed.port);

  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    return {
      ok: false,
      code: "DISALLOWED_PORT",
      reason: `Invalid or disallowed port: ${parsed.port}`,
    };
  }

  const { allowLoopback, allowedTestPorts } = resolveEffectiveGuardFlags(options);
  const isStandardPort = parsedPort === defaultPort;
  const isAllowedTestPort = allowLoopback && allowedTestPorts.includes(parsedPort);

  if (!isStandardPort && !isAllowedTestPort) {
    return {
      ok: false,
      code: "DISALLOWED_PORT",
      reason: `Port ${parsedPort} is not permitted for ${protocol} targets.`,
    };
  }

  const hostForHeader = isIpv6Bracketed ? `[${hostname}]` : hostname;
  const hostHeader =
    parsedPort === defaultPort ? hostForHeader : `${hostForHeader}:${parsedPort}`;
  parsed.host = hostHeader;
  const normalizedUrl = parsed.toString();

  if (isBlockedInternalHostname(hostname)) {
    const isPermittedLocalhost = allowLoopback && hostname === "localhost";
    if (!isPermittedLocalhost) {
      return {
        ok: false,
        code: "TARGET_BLOCKED_SSRF",
        reason: `Internal or local hostname "${hostname}" is blocked.`,
        normalizedUrl,
      };
    }
  }

  return {
    ok: true,
    normalizedUrl,
    protocol,
    hostname,
    port: parsedPort,
    hostHeader,
    url: parsed,
  };
}

export const defaultDnsLookup: DnsLookupFn = async (
  hostname: string
): Promise<GuardLookupAddress[]> => {
  const entries = await dns.lookup(hostname, { all: true, verbatim: true });
  return entries.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }));
};

function isPermittedTestLoopbackAddress(
  canonicalIp: string,
  hostname: string,
  allowLoopback: boolean
): boolean {
  if (!allowLoopback) return false;
  if (canonicalIp !== "127.0.0.1" && canonicalIp !== "::1") return false;
  return hostname === "127.0.0.1" || hostname === "::1" || hostname === "localhost";
}

/**
 * Validates syntax, resolves all DNS A/AAAA records, verifies every returned IP
 * against SSRF blocklists, and returns a single pinned IP for safe connection.
 */
export async function guardTargetUrl(
  rawUrl: string,
  options?: GuardOptions
): Promise<GuardCheckResult> {
  const syntax = normalizeAndValidateUrlSyntax(rawUrl, options);
  if (!syntax.ok) {
    return {
      ok: false,
      code: syntax.code,
      reason: syntax.reason,
      ...(syntax.normalizedUrl ? { normalizedUrl: syntax.normalizedUrl } : {}),
    };
  }

  const { allowLoopback } = resolveEffectiveGuardFlags(options);
  const literalFamily = net.isIP(syntax.hostname);

  if (literalFamily === 4 || literalFamily === 6) {
    const ipCheck = isBlockedIp(syntax.hostname, { allowLoopback });
    const permittedTestLoopback =
      ipCheck.category === "loopback" &&
      isPermittedTestLoopbackAddress(
        ipCheck.canonicalIp,
        syntax.hostname,
        allowLoopback
      );

    if (
      ipCheck.blocked ||
      (ipCheck.category === "loopback" && !permittedTestLoopback)
    ) {
      return {
        ok: false,
        code: "TARGET_BLOCKED_SSRF",
        reason: `Target IP ${ipCheck.canonicalIp} is blocked (${ipCheck.category ?? "restricted"}).`,
        blockedIp: ipCheck.canonicalIp,
        normalizedUrl: syntax.normalizedUrl,
      };
    }

    return {
      ok: true,
      target: {
        normalizedUrl: syntax.normalizedUrl,
        hostname: syntax.hostname,
        port: syntax.port,
        protocol: syntax.protocol,
        resolvedIp: ipCheck.canonicalIp,
        family: literalFamily,
        hostHeader: syntax.hostHeader,
      },
    };
  }

  const lookupFn = options?.lookup ?? defaultDnsLookup;
  let addresses: GuardLookupAddress[];
  try {
    addresses = await lookupFn(syntax.hostname);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: "DNS_RESOLUTION_FAILED",
      reason: `DNS resolution failed for ${syntax.hostname}: ${message}`,
      normalizedUrl: syntax.normalizedUrl,
    };
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    return {
      ok: false,
      code: "DNS_RESOLUTION_FAILED",
      reason: `DNS lookup returned no addresses for ${syntax.hostname}.`,
      normalizedUrl: syntax.normalizedUrl,
    };
  }

  let pinned: { ip: string; family: 4 | 6 } | null = null;

  for (const record of addresses) {
    const rawAddr = typeof record?.address === "string" ? record.address.trim() : "";
    const detectedFamily = net.isIP(rawAddr);
    if (!rawAddr || (detectedFamily !== 4 && detectedFamily !== 6)) {
      return {
        ok: false,
        code: "DNS_RESOLUTION_FAILED",
        reason: `DNS returned an invalid IP address for ${syntax.hostname}.`,
        normalizedUrl: syntax.normalizedUrl,
      };
    }

    const ipCheck = isBlockedIp(rawAddr, { allowLoopback });
    const permittedTestLoopback =
      ipCheck.category === "loopback" &&
      isPermittedTestLoopbackAddress(
        ipCheck.canonicalIp,
        syntax.hostname,
        allowLoopback
      );

    if (
      ipCheck.blocked ||
      (ipCheck.category === "loopback" && !permittedTestLoopback)
    ) {
      return {
        ok: false,
        code: "TARGET_BLOCKED_SSRF",
        reason: `Resolved IP ${ipCheck.canonicalIp} for ${syntax.hostname} is blocked (${ipCheck.category ?? "restricted"}).`,
        blockedIp: ipCheck.canonicalIp,
        normalizedUrl: syntax.normalizedUrl,
      };
    }

    if (!pinned) {
      pinned = {
        ip: ipCheck.canonicalIp,
        family: detectedFamily,
      };
    }
  }

  if (!pinned) {
    return {
      ok: false,
      code: "DNS_RESOLUTION_FAILED",
      reason: `No usable addresses resolved for ${syntax.hostname}.`,
      normalizedUrl: syntax.normalizedUrl,
    };
  }

  return {
    ok: true,
    target: {
      normalizedUrl: syntax.normalizedUrl,
      hostname: syntax.hostname,
      port: syntax.port,
      protocol: syntax.protocol,
      resolvedIp: pinned.ip,
      family: pinned.family,
      hostHeader: syntax.hostHeader,
    },
  };
}

/**
 * Validates browser sub-requests (page navigation, XHR/fetch, frames, assets).
 * Strictly enforces safe public http/https targets; non-http(s) URLs are rejected.
 */
export async function assertUrlSafeForBrowserSubrequest(
  rawUrl: string,
  options?: GuardOptions
): Promise<GuardCheckResult> {
  return guardTargetUrl(rawUrl, options);
}

type SingleHopOutcome =
  | {
      kind: "response";
      status: number;
      headers: Record<string, string>;
      body: string;
      byteLength: number;
    }
  | {
      kind: "redirect";
      status: number;
      location: string;
      headers: Record<string, string>;
    }
  | {
      kind: "error";
      code: "TIMEOUT" | "RESPONSE_TOO_LARGE" | "NETWORK_ERROR";
      reason: string;
      status?: number;
    };

function executePinnedHop(params: {
  target: Extract<GuardCheckResult, { ok: true }>["target"];
  method: "GET" | "HEAD";
  headers: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
}): Promise<SingleHopOutcome> {
  const { target, method, headers, timeoutMs, maxBytes } = params;

  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let tooLarge = false;
    let req: http.ClientRequest | null = null;

    const finish = (outcome: SingleHopOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      req?.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
      finish({
        kind: "error",
        code: "TIMEOUT",
        reason: `Request timed out after ${timeoutMs}ms.`,
      });
    }, timeoutMs);

    const parsedTarget = new URL(target.normalizedUrl);
    const transport = target.protocol === "https:" ? https : http;

    const pinnedLookup = (
      _hostname: string,
      lookupOpts: unknown,
      callback?: unknown
    ) => {
      const cb = (typeof lookupOpts === "function" ? lookupOpts : callback) as (
        err: Error | null,
        address: string | Array<{ address: string; family: 4 | 6 }>,
        family?: 4 | 6
      ) => void;

      const wantAll =
        typeof lookupOpts === "object" &&
        lookupOpts !== null &&
        "all" in lookupOpts &&
        Boolean((lookupOpts as { all?: unknown }).all);

      if (wantAll) {
        cb(null, [{ address: target.resolvedIp, family: target.family }]);
      } else {
        cb(null, target.resolvedIp, target.family);
      }
    };

    const requestOptions: https.RequestOptions = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      path: `${parsedTarget.pathname}${parsedTarget.search}`,
      method,
      agent: false,
      headers,
      lookup: pinnedLookup as unknown as https.RequestOptions["lookup"],
      ...(target.protocol === "https:"
        ? {
            servername: net.isIP(target.hostname) ? undefined : target.hostname,
          }
        : {}),
    };

    req = transport.request(requestOptions, (res) => {
      const status = res.statusCode ?? 0;
      const normalizedHeaders: Record<string, string> = {};

      for (const [key, value] of Object.entries(res.headers)) {
        if (typeof value === "string") {
          normalizedHeaders[key.toLowerCase()] = value;
        } else if (Array.isArray(value)) {
          normalizedHeaders[key.toLowerCase()] = value.join(", ");
        }
      }

      const locationHeader = normalizedHeaders["location"];
      if (REDIRECT_STATUS_CODES.has(status) && locationHeader) {
        res.destroy();
        req?.destroy();
        finish({
          kind: "redirect",
          status,
          location: locationHeader,
          headers: normalizedHeaders,
        });
        return;
      }

      const contentLengthHeader = normalizedHeaders["content-length"];
      if (method !== "HEAD" && contentLengthHeader) {
        const declaredBytes = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
          tooLarge = true;
          res.destroy();
          req?.destroy();
          finish({
            kind: "error",
            code: "RESPONSE_TOO_LARGE",
            reason: `Response Content-Length (${declaredBytes} bytes) exceeds maxBytes (${maxBytes}).`,
            status,
          });
          return;
        }
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      res.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;

        if (totalBytes > maxBytes) {
          tooLarge = true;
          res.destroy();
          req?.destroy();
          finish({
            kind: "error",
            code: "RESPONSE_TOO_LARGE",
            reason: `Response exceeded maxBytes limit of ${maxBytes} bytes.`,
            status,
          });
          return;
        }

        chunks.push(buf);
      });

      res.on("end", () => {
        if (settled) return;
        const buffer = Buffer.concat(chunks, totalBytes);
        finish({
          kind: "response",
          status,
          headers: normalizedHeaders,
          body: buffer.toString("utf8"),
          byteLength: totalBytes,
        });
      });

      res.on("error", (err) => {
        if (timedOut) {
          finish({
            kind: "error",
            code: "TIMEOUT",
            reason: `Request timed out after ${timeoutMs}ms.`,
          });
        } else if (tooLarge) {
          finish({
            kind: "error",
            code: "RESPONSE_TOO_LARGE",
            reason: `Response exceeded maxBytes limit of ${maxBytes} bytes.`,
            status,
          });
        } else {
          finish({
            kind: "error",
            code: "NETWORK_ERROR",
            reason: err.message || "Response stream error.",
            status,
          });
        }
      });
    });

    req.on("error", (err) => {
      if (timedOut) {
        finish({
          kind: "error",
          code: "TIMEOUT",
          reason: `Request timed out after ${timeoutMs}ms.`,
        });
      } else if (tooLarge) {
        finish({
          kind: "error",
          code: "RESPONSE_TOO_LARGE",
          reason: `Response exceeded maxBytes limit of ${maxBytes} bytes.`,
        });
      } else {
        finish({
          kind: "error",
          code: "NETWORK_ERROR",
          reason: err.message || "Network request error.",
        });
      }
    });

    req.end();
  });
}

/**
 * Executes an HTTP/HTTPS fetch with per-hop SSRF validation, IP-pinned sockets
 * (preventing DNS rebinding / TOCTOU), manual redirect handling, timeout, and
 * strict response size caps.
 */
export async function pinnedFetch(
  fetchOptions: PinnedFetchOptions
): Promise<PinnedFetchResult> {
  const maxRedirects = fetchOptions.maxRedirects ?? 8;
  const timeoutMs = fetchOptions.timeoutMs ?? DEFAULT_CRAWLER_LIMITS.requestTimeoutMs;
  const maxBytes = fetchOptions.maxBytes ?? DEFAULT_CRAWLER_LIMITS.maxResponseBytes;
  let method: "GET" | "HEAD" = fetchOptions.method ?? "GET";

  const redirectChain: RedirectHop[] = [];
  let currentUrl = fetchOptions.url;
  const deadlineMs = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const checked = await guardTargetUrl(currentUrl, fetchOptions.guardOptions);
    if (!checked.ok) {
      return {
        ok: false,
        code: checked.code,
        reason: checked.reason,
        redirectChain,
      };
    }

    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      return {
        ok: false,
        code: "TIMEOUT",
        reason: `Request timed out after ${timeoutMs}ms.`,
        redirectChain,
      };
    }

    const requestHeaders: Record<string, string> = {};
    if (fetchOptions.headers) {
      for (const [key, value] of Object.entries(fetchOptions.headers)) {
        const lower = key.toLowerCase();
        if (lower === "host") continue;
        requestHeaders[lower] = value;
      }
    }
    if (!requestHeaders["user-agent"]) {
      requestHeaders["user-agent"] = CRAWLER_USER_AGENT;
    }
    requestHeaders["host"] = checked.target.hostHeader;

    const outcome = await executePinnedHop({
      target: checked.target,
      method,
      headers: requestHeaders,
      timeoutMs: remainingMs,
      maxBytes,
    });

    if (outcome.kind === "error") {
      return {
        ok: false,
        code: outcome.code,
        reason: outcome.reason,
        ...(outcome.status !== undefined ? { status: outcome.status } : {}),
        redirectChain,
      };
    }

    if (outcome.kind === "redirect") {
      if (hop >= maxRedirects) {
        return {
          ok: false,
          code: "TOO_MANY_REDIRECTS",
          reason: `Exceeded maximum redirect limit (${maxRedirects}).`,
          status: outcome.status,
          redirectChain,
        };
      }

      let nextUrl: string;
      try {
        nextUrl = new URL(outcome.location, checked.target.normalizedUrl).toString();
      } catch {
        return {
          ok: false,
          code: "INVALID_URL_SYNTAX",
          reason: `Invalid redirect Location header: ${outcome.location}`,
          status: outcome.status,
          redirectChain,
        };
      }

      redirectChain.push({
        fromUrl: checked.target.normalizedUrl,
        toUrl: nextUrl,
        status: outcome.status,
        resolvedIp: checked.target.resolvedIp,
      });

      if (outcome.status === 303) {
        method = "GET";
      }
      currentUrl = nextUrl;
      continue;
    }

    return {
      ok: true,
      finalUrl: checked.target.normalizedUrl,
      status: outcome.status,
      headers: outcome.headers,
      body: outcome.body,
      byteLength: outcome.byteLength,
      redirectChain,
      resolvedIp: checked.target.resolvedIp,
      truncated: false,
    };
  }

  return {
    ok: false,
    code: "TOO_MANY_REDIRECTS",
    reason: `Exceeded maximum redirect limit (${maxRedirects}).`,
    redirectChain,
  };
}
