import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  connectGitHubIntegration,
  disconnectGitHubIntegration,
  getGitHubOAuthAuthorizeUrl,
  GitHubIntegrationError,
  MINIMAL_GITHUB_APP_PERMISSIONS,
} from "@/features/github/client";
import { isGitHubIssuesEnabled } from "@/flags";
import { getCanonicalSiteUrl } from "@/lib/env";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ConnectBodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("oauth_start"),
    includePrivateRepos: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal("connect_token"),
    accessToken: z.string().trim().min(10).max(512),
    authMode: z.enum(["oauth", "app", "connector"]).optional().default("app"),
    webhookSecret: z.string().trim().min(8).max(256).optional().nullable(),
    scopes: z.array(z.string().trim().min(1)).optional(),
  }),
]);

export async function GET() {
  const featureEnabled = await isGitHubIssuesEnabled();
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in to connect your GitHub integration.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database admin credentials are unavailable.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
      },
      { status: 503 }
    );
  }

  const [
    { data: integration },
    { data: projects },
    { data: repoLinks },
    { data: webhookEvents },
  ] = await Promise.all([
    admin
      .from("integrations")
      .select(
        "id, provider, account_login, account_id, installation_id, auth_mode, scopes, status, last_error, created_at, updated_at"
      )
      .eq("user_id", user.id)
      .eq("provider", "github")
      .maybeSingle(),
    admin
      .from("projects")
      .select("id, name, origin, normalized_host")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false }),
    admin
      .from("repo_links")
      .select(
        "id, project_id, repo_owner, repo_name, full_name, is_private, default_labels, warn_public_confirmed_at, updated_at"
      )
      .eq("user_id", user.id),
    admin
      .from("webhook_events")
      .select(
        "id, repo_full_name, event_type, action, issue_number, verified, signature_valid, processing_status, error_message, received_at"
      )
      .eq("user_id", user.id)
      .order("received_at", { ascending: false })
      .limit(15),
  ]);

  const oauthConfigured = Boolean(
    process.env.GITHUB_CLIENT_ID?.trim() || process.env.GITHUB_APP_SLUG?.trim()
  );

  return NextResponse.json({
    featureEnabled,
    oauthConfigured,
    requestedPermissions: [...MINIMAL_GITHUB_APP_PERMISSIONS],
    integration: integration ?? null,
    projects: projects ?? [],
    repoLinks: repoLinks ?? [],
    recentWebhooks: webhookEvents ?? [],
  });
}

export async function POST(request: NextRequest) {
  const featureEnabled = await isGitHubIssuesEnabled();
  if (!featureEnabled) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "GitHub Issues integration is currently disabled by feature flag.",
        nextAction: "Enable github-issues-enabled to connect GitHub.",
      },
      { status: 503 }
    );
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in before connecting GitHub.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database admin credentials are unavailable.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
      },
      { status: 503 }
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = ConnectBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_REQUEST",
        happened: parsed.error.issues[0]?.message || "Invalid GitHub connect request.",
        nextAction: "Supply a valid action and token.",
      },
      { status: 400 }
    );
  }

  if (parsed.data.action === "oauth_start") {
    const state = crypto.randomBytes(24).toString("hex");
    const origin = getCanonicalSiteUrl(request.nextUrl.origin);
    const authorizeUrl = getGitHubOAuthAuthorizeUrl({
      state,
      redirectUri: `${origin}/api/integrations/github/callback`,
      includePrivateRepos: parsed.data.includePrivateRepos,
    });

    if (!authorizeUrl) {
      return NextResponse.json(
        {
          error: "OAUTH_NOT_CONFIGURED",
          happened:
            "GITHUB_CLIENT_ID / GITHUB_APP_SLUG is not configured in deployment env. Use a least-privilege personal/installation token (`issues:write`, `metadata:read`) or configure your GitHub App.",
          nextAction:
            "Connect using a scoped user token in Settings or add GITHUB_CLIENT_ID.",
        },
        { status: 400 }
      );
    }

    const res = NextResponse.json({ authorizeUrl });
    res.cookies.set("gh_oauth_state", state, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/api/integrations/github",
      maxAge: 600,
    });
    return res;
  }

  try {
    const integration = await connectGitHubIntegration(admin, {
      userId: user.id,
      accessToken: parsed.data.accessToken,
      authMode: parsed.data.authMode,
      scopes: parsed.data.scopes,
      webhookSecret: parsed.data.webhookSecret,
    });

    return NextResponse.json({ integration }, { status: 201 });
  } catch (err) {
    if (err instanceof GitHubIntegrationError) {
      return NextResponse.json(
        {
          error: err.code.toUpperCase(),
          happened: err.message,
          nextAction:
            "Check your token permissions (issues:write, metadata:read) and try again.",
        },
        { status: err.statusCode }
      );
    }
    throw err;
  }
}

export async function DELETE() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in to disconnect GitHub.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database admin credentials are unavailable.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
      },
      { status: 503 }
    );
  }

  try {
    const result = await disconnectGitHubIntegration(admin, user.id);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof GitHubIntegrationError) {
      return NextResponse.json(
        {
          error: err.code.toUpperCase(),
          happened: err.message,
          nextAction: "Retry disconnecting GitHub.",
        },
        { status: err.statusCode }
      );
    }
    throw err;
  }
}
