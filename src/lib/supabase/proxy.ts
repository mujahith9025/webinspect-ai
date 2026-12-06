import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicEnv } from "@/lib/env";

export const PROTECTED_PAGE_PREFIXES = [
  "/projects",
  "/settings",
  "/compare",
  "/reports",
  "/schedules",
  "/alerts",
  "/portfolio",
  "/team",
] as const;

export const PROTECTED_API_PREFIXES = [
  "/api/projects",
  "/api/account",
  "/api/storage",
  "/api/audits/claim",
  "/api/schedules",
  "/api/alerts",
  "/api/notifications/channels",
  "/api/integrations",
  "/api/github",
  "/api/orgs",
  "/api/portfolio",
  "/api/tasks",
  "/api/reports/approvals",
  "/api/ml",
] as const;

export const LEDGER_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self' https://github.com",
  "script-src 'self' 'unsafe-inline' https://vercel.live",
  "style-src 'self' 'unsafe-inline' https://vercel.live",
  "img-src 'self' data: blob: https://*.supabase.co https://vercel.live https://vercel.com",
  "font-src 'self' data: https://vercel.live https://assets.vercel.com",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://ai-gateway.vercel.sh https://vercel.live wss://ws-us3.pusher.com",
  "frame-src 'self' https://vercel.live",
].join("; ");

export function applyLedgerSecurityHeaders(
  response: NextResponse,
  requestId: string
): NextResponse {
  response.headers.set("x-request-id", requestId);
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  response.headers.set(
    "Strict-Transport-Security",
    "max-age=63072000; includeSubDomains; preload"
  );
  response.headers.set("Content-Security-Policy", LEDGER_CONTENT_SECURITY_POLICY);
  return response;
}

export function isProtectedPagePath(pathname: string): boolean {
  return PROTECTED_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isProtectedApiPath(pathname: string): boolean {
  return PROTECTED_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isPrivateBrandedReportPath(pathname: string): boolean {
  return (
    pathname.startsWith("/r/") ||
    pathname.startsWith("/reports") ||
    pathname.startsWith("/api/reports") ||
    pathname.startsWith("/api/r/")
  );
}

export function extractCustomDomainHeader(request: NextRequest): string | null {
  const hostRaw = (
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    ""
  )
    .split(",")[0]
    ?.trim()
    .toLowerCase()
    .replace(/:\d+$/, "");
  if (
    !hostRaw ||
    hostRaw === "localhost" ||
    hostRaw === "127.0.0.1" ||
    hostRaw.endsWith(".vercel.app")
  ) {
    return null;
  }
  return hostRaw;
}

export async function handleProxySession(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || crypto.randomUUID();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);
  const customHost = extractCustomDomainHeader(request);
  if (customHost) {
    requestHeaders.set("x-webinspect-custom-domain", customHost);
  }

  let response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  const pathname = request.nextUrl.pathname;
  const publicEnv = getSupabasePublicEnv();
  let isAuthenticated = false;

  if (publicEnv) {
    const supabase = createServerClient(publicEnv.url, publicEnv.publishableKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          response = NextResponse.next({
            request: {
              headers: requestHeaders,
            },
          });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    });

    // Always verify session claims on server boundary rather than trusting unverified cookie payloads.
    const { data, error } = await supabase.auth.getClaims();
    if (!error && data?.claims?.sub) {
      isAuthenticated = true;
    }
  }

  if (!isAuthenticated && isProtectedApiPath(pathname)) {
    const unauthorized = NextResponse.json(
      {
        error: "AUTH_REQUIRED",
        happened: "This endpoint requires an authenticated session.",
        nextAction: "Sign in on /sign-in and retry the request.",
      },
      { status: 401 }
    );
    return applyLedgerSecurityHeaders(unauthorized, requestId);
  }

  if (!isAuthenticated && isProtectedPagePath(pathname)) {
    const signInUrl = request.nextUrl.clone();
    signInUrl.pathname = "/sign-in";
    signInUrl.searchParams.set("next", pathname);
    const redirectResponse = NextResponse.redirect(signInUrl);
    return applyLedgerSecurityHeaders(redirectResponse, requestId);
  }

  if (isPrivateBrandedReportPath(pathname)) {
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
    response.headers.set("CDN-Cache-Control", "no-store");
    response.headers.set("Vary", "Cookie, Authorization, Host");
  }

  return applyLedgerSecurityHeaders(response, requestId);
}
