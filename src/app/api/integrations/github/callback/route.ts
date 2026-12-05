import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  connectGitHubIntegration,
  exchangeGitHubOAuthCode,
  GitHubIntegrationError,
} from "@/features/github/client";
import { getCanonicalSiteUrl } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(request: NextRequest) {
  const origin = getCanonicalSiteUrl(request.nextUrl.origin);
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.redirect(`${origin}/sign-in?redirectTo=/settings`);
  }

  const code = request.nextUrl.searchParams.get("code")?.trim();
  const state = request.nextUrl.searchParams.get("state")?.trim();
  const expectedState = request.cookies.get("gh_oauth_state")?.value?.trim();
  const installationId =
    request.nextUrl.searchParams.get("installation_id")?.trim() || null;

  if (!code || !state || !expectedState || state !== expectedState) {
    const res = NextResponse.redirect(
      `${origin}/settings?github_error=invalid_oauth_state`
    );
    res.cookies.delete("gh_oauth_state");
    return res;
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    const res = NextResponse.redirect(
      `${origin}/settings?github_error=server_unavailable`
    );
    res.cookies.delete("gh_oauth_state");
    return res;
  }

  try {
    const tokenResult = await exchangeGitHubOAuthCode(code);
    await connectGitHubIntegration(admin, {
      userId: user.id,
      accessToken: tokenResult.accessToken,
      authMode: installationId ? "app" : "oauth",
      installationId,
      scopes: tokenResult.scope,
    });

    const res = NextResponse.redirect(`${origin}/settings?github=connected`);
    res.cookies.delete("gh_oauth_state");
    return res;
  } catch (err) {
    const reason =
      err instanceof GitHubIntegrationError
        ? encodeURIComponent(err.code)
        : "oauth_failed";
    const res = NextResponse.redirect(`${origin}/settings?github_error=${reason}`);
    res.cookies.delete("gh_oauth_state");
    return res;
  }
}
