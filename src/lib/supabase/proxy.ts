import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicEnv } from "@/lib/env";

export const PROTECTED_PAGE_PREFIXES = [
  "/projects",
  "/settings",
  "/compare",
  "/reports",
] as const;

export const PROTECTED_API_PREFIXES = [
  "/api/projects",
  "/api/account",
  "/api/storage",
  "/api/audits/claim",
] as const;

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

export async function handleProxySession(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || crypto.randomUUID();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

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

  return applyLedgerSecurityHeaders(response, requestId);
}
