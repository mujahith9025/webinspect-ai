import { collectPlaywrightPageTelemetry } from "@/analyzers/telemetry";
import type { RenderedPageTelemetry } from "@/analyzers/types";
import {
  assertUrlSafeForBrowserSubrequest,
  guardTargetUrl,
} from "@/features/crawler/guard";
import {
  type BrowserRenderOptions,
  type BrowserRenderResult,
  CRAWLER_USER_AGENT,
  DEFAULT_CRAWLER_LIMITS,
  type GuardBlockReason,
  type RedirectHop,
} from "@/features/crawler/types";

const MAX_REDIRECT_HOPS = 10;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;

const SAFE_INLINE_DATA_URL_RE =
  /^data:(?:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|font\/(?:woff2?|ttf|otf));/i;

const PRIVATE_AND_METADATA_CIDRS: string[] = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
  "::ffff:127.0.0.0/104",
  "::ffff:10.0.0.0/104",
  "::ffff:172.16.0.0/108",
  "::ffff:192.168.0.0/112",
  "::ffff:169.254.0.0/112",
];

function clampTimeout(timeoutMs: number | undefined): number {
  const raw = timeoutMs ?? DEFAULT_CRAWLER_LIMITS.requestTimeoutMs;
  if (!Number.isFinite(raw)) return DEFAULT_CRAWLER_LIMITS.requestTimeoutMs;
  return Math.max(MIN_TIMEOUT_MS, Math.min(Math.trunc(raw), MAX_TIMEOUT_MS));
}

function normalizeHeaders(
  headers: Record<string, string> | undefined
): Record<string, string> {
  if (!headers) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      result[key.toLowerCase()] = value;
    }
  }
  return result;
}

function parseUrlSafe(rawUrl: string, baseUrl?: string): URL | null {
  try {
    return baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
  } catch {
    return null;
  }
}

function isVercelSandboxConfigured(): boolean {
  return Boolean(process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL_TOKEN);
}

function buildVercelSandboxRunnerScript(): string {
  return `
import { chromium } from "playwright";

const targetUrl = process.env.TARGET_URL;
const userAgent = process.env.CRAWLER_USER_AGENT;
const timeoutMs = Number(process.env.TIMEOUT_MS || "12000");
let blockedSubrequests = 0;

function isPrivateIpOrHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\\[|\\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h === "::" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
  const parts = h.split(".").map(Number);
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

async function main() {
  const startedAt = Date.now();
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const context = await browser.newContext({
      userAgent,
      javaScriptEnabled: true,
      bypassCSP: false,
      serviceWorkers: "block"
    });
    try {
      const page = await context.newPage();
      await context.route("**/*", async (route) => {
        const reqUrl = route.request().url();
        if (reqUrl === "about:blank") {
          await route.continue().catch(() => {});
          return;
        }
        if (reqUrl.startsWith("data:")) {
          if (/^data:(?:image\\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon)|font\\/(?:woff2?|ttf|otf));/i.test(reqUrl)) {
            await route.continue().catch(() => {});
          } else {
            blockedSubrequests += 1;
            await route.abort("blockedbyclient").catch(() => {});
          }
          return;
        }
        let parsed;
        try {
          parsed = new URL(reqUrl);
        } catch {
          blockedSubrequests += 1;
          await route.abort("blockedbyclient").catch(() => {});
          return;
        }
        if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || isPrivateIpOrHost(parsed.hostname)) {
          blockedSubrequests += 1;
          await route.abort("blockedbyclient").catch(() => {});
          return;
        }
        try {
          const fetched = await route.fetch({ maxRedirects: 0, timeout: timeoutMs });
          const status = fetched.status();
          if (status >= 300 && status < 400) {
            const loc = fetched.headers()["location"];
            if (loc) {
              const target = new URL(loc, reqUrl);
              if ((target.protocol !== "http:" && target.protocol !== "https:") || isPrivateIpOrHost(target.hostname)) {
                blockedSubrequests += 1;
                await fetched.dispose().catch(() => {});
                await route.abort("blockedbyclient").catch(() => {});
                return;
              }
            }
          }
          await route.fulfill({ response: fetched }).catch(() => {});
          await fetched.dispose().catch(() => {});
        } catch {
          await route.abort("failed").catch(() => {});
        }
      });

      const response = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      try {
        await page.waitForLoadState("networkidle", { timeout: Math.min(2500, timeoutMs) });
      } catch {}
      const html = await page.content();
      const headers = response ? await response.allHeaders().catch(() => response.headers()) : {};
      process.stdout.write(JSON.stringify({
        ok: true,
        finalUrl: page.url(),
        status: response ? response.status() : 200,
        headers,
        html,
        redirectChain: [],
        blockedSubrequests,
        renderMode: "browser",
        loadMs: Date.now() - startedAt
      }));
    } finally {
      await context.close().catch(() => {});
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((err) => {
  process.stdout.write(JSON.stringify({
    ok: false,
    code: /timeout/i.test(err?.message || "") ? "TIMEOUT" : "SANDBOX_UNAVAILABLE",
    reason: err?.message || "Vercel sandbox browser render failed",
    blockedSubrequests
  }));
  process.exitCode = 1;
});
`;
}

async function renderInVercelSandbox(
  guardedUrl: string,
  timeoutMs: number
): Promise<BrowserRenderResult | null> {
  try {
    const { Sandbox } = await import("@vercel/sandbox");
    const sandbox = await Sandbox.create({
      timeout: Math.max(30_000, timeoutMs + 15_000),
      networkPolicy: {
        allow: ["*"],
        subnets: {
          deny: PRIVATE_AND_METADATA_CIDRS,
        },
      },
    });

    try {
      await sandbox.writeFiles([
        {
          path: "/tmp/webinspect-render.mjs",
          content: buildVercelSandboxRunnerScript(),
        },
      ]);

      const cmd = await sandbox.runCommand({
        cmd: "node",
        args: ["/tmp/webinspect-render.mjs"],
        env: {
          TARGET_URL: guardedUrl,
          CRAWLER_USER_AGENT,
          TIMEOUT_MS: String(timeoutMs),
        },
      });

      const stdout = (await cmd.stdout()).trim();
      if (!stdout) return null;

      const parsed = JSON.parse(stdout) as BrowserRenderResult;
      if (parsed.ok) {
        return parsed;
      }
      if (parsed.code === "SANDBOX_UNAVAILABLE") {
        return null;
      }
      return parsed;
    } finally {
      await sandbox.stop().catch(() => {});
    }
  } catch {
    return null;
  }
}

async function loadPlaywrightChromium() {
  try {
    const pw = await import("playwright");
    if (pw?.chromium) return pw.chromium;
  } catch {
    // Fall through to @playwright/test
  }

  try {
    const pwTest = await import("@playwright/test");
    if (pwTest?.chromium) return pwTest.chromium;
  } catch {
    // Unavailable
  }

  return null;
}

async function renderInLocalPlaywright(
  guardedUrl: string,
  initialResolvedIp: string,
  timeoutMs: number,
  options: BrowserRenderOptions,
  startedAt: number
): Promise<BrowserRenderResult> {
  const chromium = await loadPlaywrightChromium();
  if (!chromium) {
    return {
      ok: false,
      code: "SANDBOX_UNAVAILABLE",
      reason: "Playwright Chromium runtime is not available in this environment.",
      blockedSubrequests: 0,
    };
  }

  let blockedSubrequests = 0;
  let blockedMainNavigation: {
    code: GuardBlockReason;
    reason: string;
  } | null = null;

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-background-networking",
        "--disable-default-apps",
        "--disable-extensions",
        "--disable-sync",
        "--metrics-recording-only",
      ],
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to launch sandboxed Chromium browser.";
    return {
      ok: false,
      code: "SANDBOX_UNAVAILABLE",
      reason: message,
      blockedSubrequests: 0,
    };
  }

  try {
    const context = await browser.newContext({
      userAgent: CRAWLER_USER_AGENT,
      javaScriptEnabled: true,
      bypassCSP: false,
      ignoreHTTPSErrors: false,
      serviceWorkers: "block",
    });

    try {
      const page = await context.newPage();
      const redirectChain: RedirectHop[] = [];
      const resolvedIpsByUrl = new Map<string, string>([
        [guardedUrl, initialResolvedIp],
      ]);
      const pendingRouteChecks = new Set<Promise<void>>();

      page.on("response", (response) => {
        const req = response.request();
        if (!req.isNavigationRequest() || req.frame() !== page.mainFrame()) {
          return;
        }
        const status = response.status();
        if (status >= 300 && status < 400) {
          const fromUrl = response.url();
          const location = response.headers()["location"] ?? "";
          const toUrl = location
            ? (parseUrlSafe(location, fromUrl)?.toString() ?? location)
            : "";
          redirectChain.push({
            fromUrl,
            toUrl,
            status,
            resolvedIp: resolvedIpsByUrl.get(fromUrl) ?? initialResolvedIp,
          });
        }
      });

      await context.route("**/*", (route) => {
        const task = (async () => {
          const request = route.request();
          const reqUrl = request.url();
          const isMainNav =
            request.isNavigationRequest() && request.frame() === page.mainFrame();

          if (reqUrl === "about:blank") {
            await route.continue().catch(() => {});
            return;
          }

          if (reqUrl.startsWith("data:")) {
            if (SAFE_INLINE_DATA_URL_RE.test(reqUrl)) {
              await route.continue().catch(() => {});
              return;
            }
            blockedSubrequests += 1;
            if (isMainNav && !blockedMainNavigation) {
              blockedMainNavigation = {
                code: "UNSUPPORTED_SCHEME",
                reason: "Blocked unsupported data: URL navigation.",
              };
            }
            await route.abort("blockedbyclient").catch(() => {});
            return;
          }

          if (reqUrl.startsWith("blob:")) {
            const innerUrl = reqUrl.slice("blob:".length);
            const blobCheck = await assertUrlSafeForBrowserSubrequest(
              innerUrl,
              options.guardOptions
            );
            if (!blobCheck.ok) {
              blockedSubrequests += 1;
              if (isMainNav && !blockedMainNavigation) {
                blockedMainNavigation = {
                  code: blobCheck.code,
                  reason: blobCheck.reason,
                };
              }
              await route.abort("blockedbyclient").catch(() => {});
              return;
            }
            await route.continue().catch(() => {});
            return;
          }

          const parsed = parseUrlSafe(reqUrl);
          if (
            !parsed ||
            (parsed.protocol !== "http:" && parsed.protocol !== "https:")
          ) {
            blockedSubrequests += 1;
            if (isMainNav && !blockedMainNavigation) {
              blockedMainNavigation = {
                code: "UNSUPPORTED_SCHEME",
                reason: `Blocked unsupported browser scheme for ${reqUrl}`,
              };
            }
            await route.abort("blockedbyclient").catch(() => {});
            return;
          }

          // Count redirect hops on main-frame navigation to prevent redirect loops
          if (isMainNav) {
            let hops = 0;
            let cursor = request.redirectedFrom();
            while (cursor) {
              hops += 1;
              cursor = cursor.redirectedFrom();
            }
            if (hops > MAX_REDIRECT_HOPS) {
              blockedSubrequests += 1;
              if (!blockedMainNavigation) {
                blockedMainNavigation = {
                  code: "TOO_MANY_REDIRECTS",
                  reason: `Exceeded maximum redirect hops (${MAX_REDIRECT_HOPS}).`,
                };
              }
              await route.abort("blockedbyclient").catch(() => {});
              return;
            }
          }

          const check = await assertUrlSafeForBrowserSubrequest(
            reqUrl,
            options.guardOptions
          );

          if (!check.ok) {
            blockedSubrequests += 1;
            if (isMainNav && !blockedMainNavigation) {
              blockedMainNavigation = {
                code: check.code,
                reason: check.reason,
              };
            }
            await route.abort("blockedbyclient").catch(() => {});
            return;
          }

          resolvedIpsByUrl.set(reqUrl, check.target.resolvedIp);

          const remainingMs = Math.max(500, timeoutMs - (Date.now() - startedAt));
          let fetched: Awaited<ReturnType<typeof route.fetch>>;
          try {
            fetched = await route.fetch({
              maxRedirects: 0,
              timeout: remainingMs,
            });
          } catch {
            await route.abort("failed").catch(() => {});
            return;
          }

          const status = fetched.status();
          if (status >= 300 && status < 400) {
            const location = fetched.headers()["location"];
            if (location) {
              const redirectTarget = parseUrlSafe(location, reqUrl);
              if (!redirectTarget) {
                blockedSubrequests += 1;
                if (isMainNav && !blockedMainNavigation) {
                  blockedMainNavigation = {
                    code: "INVALID_URL_SYNTAX",
                    reason: `Invalid redirect Location URL: ${location}`,
                  };
                }
                await fetched.dispose().catch(() => {});
                await route.abort("blockedbyclient").catch(() => {});
                return;
              }

              const redirectCheck = await assertUrlSafeForBrowserSubrequest(
                redirectTarget.toString(),
                options.guardOptions
              );
              if (!redirectCheck.ok) {
                blockedSubrequests += 1;
                if (isMainNav && !blockedMainNavigation) {
                  blockedMainNavigation = {
                    code: redirectCheck.code,
                    reason: redirectCheck.reason,
                  };
                }
                await fetched.dispose().catch(() => {});
                await route.abort("blockedbyclient").catch(() => {});
                return;
              }
            }
          }

          await route.fulfill({ response: fetched }).catch(() => {});
          await fetched.dispose().catch(() => {});
        })().finally(() => {
          pendingRouteChecks.delete(task);
        });

        pendingRouteChecks.add(task);
      });

      const response = await page.goto(guardedUrl, {
        waitUntil: "domcontentloaded",
        timeout: timeoutMs,
      });

      const elapsedMs = Date.now() - startedAt;
      const settleBudget = Math.max(250, Math.min(2_500, timeoutMs - elapsedMs));
      try {
        await page.waitForLoadState("networkidle", { timeout: settleBudget });
      } catch {
        // Long-polling or aborted subrequests may keep network busy; continue safely.
      }

      await page.waitForTimeout(50).catch(() => {});
      if (pendingRouteChecks.size > 0) {
        await Promise.allSettled(Array.from(pendingRouteChecks));
      }

      if (blockedMainNavigation !== null) {
        const navErr = blockedMainNavigation as {
          code: GuardBlockReason;
          reason: string;
        };
        return {
          ok: false,
          code: navErr.code,
          reason: navErr.reason,
          blockedSubrequests,
        };
      }

      const finalUrl = page.url();
      if (finalUrl && finalUrl !== "about:blank") {
        const finalGuard = await assertUrlSafeForBrowserSubrequest(
          finalUrl,
          options.guardOptions
        );
        if (!finalGuard.ok) {
          return {
            ok: false,
            code: finalGuard.code,
            reason: finalGuard.reason,
            blockedSubrequests: blockedSubrequests + 1,
          };
        }
      }

      const html = await page.content();
      const status = response?.status() ?? 200;
      const rawHeaders = response
        ? await response.allHeaders().catch(() => response.headers())
        : {};

      let telemetry: RenderedPageTelemetry | null = null;
      if (options.collectTelemetry) {
        telemetry = await collectPlaywrightPageTelemetry(page, {
          includeScreenshot: true,
        }).catch(() => null);
      }

      return {
        ok: true,
        finalUrl: finalUrl || guardedUrl,
        status,
        headers: normalizeHeaders(rawHeaders),
        html,
        redirectChain,
        blockedSubrequests,
        renderMode: "browser",
        loadMs: Date.now() - startedAt,
        telemetry,
      };
    } catch (err) {
      if (blockedMainNavigation !== null) {
        const navErr = blockedMainNavigation as {
          code: GuardBlockReason;
          reason: string;
        };
        return {
          ok: false,
          code: navErr.code,
          reason: navErr.reason,
          blockedSubrequests,
        };
      }

      const message =
        err instanceof Error ? err.message : "Sandboxed browser render failed.";

      if (
        err instanceof Error &&
        (err.name === "TimeoutError" || /timeout/i.test(message))
      ) {
        return {
          ok: false,
          code: "TIMEOUT",
          reason: message,
          blockedSubrequests,
        };
      }

      if (
        /Executable doesn't exist|browserType\.launch|Cannot find module|ERR_MODULE_NOT_FOUND/i.test(
          message
        )
      ) {
        return {
          ok: false,
          code: "SANDBOX_UNAVAILABLE",
          reason: message,
          blockedSubrequests,
        };
      }

      return {
        ok: false,
        code: "NETWORK_ERROR",
        reason: message,
        blockedSubrequests,
      };
    } finally {
      await context.close().catch(() => {});
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * Renders a target URL in an isolated browser sandbox with strict SSRF subrequest
 * interception and redirect validation. Uses @vercel/sandbox when configured in
 * production, falling back to an ephemeral sandboxed Playwright Chromium context.
 */
export async function renderPageInSandbox(
  options: BrowserRenderOptions
): Promise<BrowserRenderResult> {
  const startedAt = Date.now();
  const initialGuard = await guardTargetUrl(options.url, options.guardOptions);

  if (!initialGuard.ok) {
    return {
      ok: false,
      code: initialGuard.code,
      reason: initialGuard.reason,
      blockedSubrequests: 0,
    };
  }

  const guardedUrl = initialGuard.target.normalizedUrl;
  const timeoutMs = clampTimeout(options.timeoutMs);

  const shouldTryVercelSandbox =
    options.useVercelSandbox !== false &&
    !options.guardOptions?.allowLoopbackForTestOnly &&
    isVercelSandboxConfigured();

  if (shouldTryVercelSandbox) {
    const sandboxResult = await renderInVercelSandbox(guardedUrl, timeoutMs);
    if (sandboxResult) {
      return sandboxResult;
    }
  }

  return renderInLocalPlaywright(
    guardedUrl,
    initialGuard.target.resolvedIp,
    timeoutMs,
    options,
    startedAt
  );
}
