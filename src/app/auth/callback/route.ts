import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { sanitizeNextPath } from "@/features/auth/validation";
import { claimGuestDataForUser, GUEST_COOKIE_NAME } from "@/features/guest/quota";
import { getCanonicalSiteUrl, getSupabasePublicEnv } from "@/lib/env";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const otpType = searchParams.get("type") as EmailOtpType | null;
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const hostHeader =
    request.headers.get("x-forwarded-host") || request.headers.get("host");
  const protoHeader =
    request.headers.get("x-forwarded-proto") ||
    origin.replace(/:.*$/, "") ||
    "https";
  const requestOrigin = hostHeader ? `${protoHeader}://${hostHeader}` : origin;
  const baseOrigin = getCanonicalSiteUrl(requestOrigin);

  const publicEnv = getSupabasePublicEnv();
  if (!publicEnv) {
    return NextResponse.redirect(`${baseOrigin}/sign-in?error=supabase_not_configured`);
  }

  const cookieStore = await cookies();
  const pendingCookies: Array<{
    name: string;
    value: string;
    options: CookieOptions;
  }> = [];

  const supabase = createServerClient(publicEnv.url, publicEnv.publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        for (const cookie of cookiesToSet) {
          pendingCookies.push(cookie);
        }
      },
    },
  });

  let authError: string | null = null;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      authError = error.message;
    }
  } else if (tokenHash && otpType) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: otpType,
    });
    if (error) {
      authError = error.message;
    }
  } else {
    authError = "missing_auth_code";
  }

  if (authError) {
    return NextResponse.redirect(
      `${baseOrigin}/sign-in?error=${encodeURIComponent(authError)}`
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const guestCookie = cookieStore.get(GUEST_COOKIE_NAME)?.value;
  let claimedCount = 0;

  if (user && guestCookie) {
    const claimResult = await claimGuestDataForUser(user.id, guestCookie);
    claimedCount = claimResult.claimedAudits;
  }

  const targetUrl = new URL(nextPath, baseOrigin);
  if (claimedCount > 0) {
    targetUrl.searchParams.set("claimed", String(claimedCount));
  }

  const response = NextResponse.redirect(targetUrl.toString());
  for (const { name, value, options } of pendingCookies) {
    response.cookies.set(name, value, options);
  }
  if (claimedCount > 0) {
    response.cookies.delete(GUEST_COOKIE_NAME);
  }
  return response;
}
