import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { sanitizeNextPath } from "@/features/auth/validation";
import { claimGuestDataForUser, GUEST_COOKIE_NAME } from "@/features/guest/quota";
import { getCanonicalSiteUrl } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const otpType = searchParams.get("type") as EmailOtpType | null;
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const baseOrigin = getCanonicalSiteUrl(origin);

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(`${baseOrigin}/sign-in?error=supabase_not_configured`);
  }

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

  const cookieStore = await cookies();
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
  if (claimedCount > 0) {
    response.cookies.delete(GUEST_COOKIE_NAME);
  }
  return response;
}
