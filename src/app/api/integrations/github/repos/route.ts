import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  GitHubIntegrationError,
  listUserGitHubRepos,
  upsertProjectRepoLink,
} from "@/features/github/client";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const MapRepoSchema = z.object({
  projectId: z.string().uuid(),
  repoFullName: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/, "Must be owner/repo format."),
  defaultLabels: z.array(z.string().trim().min(1).max(32)).max(6).optional(),
});

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in to list GitHub repositories.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database credentials unavailable.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
      },
      { status: 503 }
    );
  }

  try {
    const repos = await listUserGitHubRepos(admin, user.id);
    return NextResponse.json({ repos });
  } catch (err) {
    if (err instanceof GitHubIntegrationError) {
      return NextResponse.json(
        {
          error: err.code.toUpperCase(),
          happened: err.message,
          retryAfterSeconds: err.retryAfterSeconds ?? null,
          resetAtIso: err.resetAtIso ?? null,
          nextAction:
            err.code === "rate_limited"
              ? "Wait until the GitHub rate-limit window resets."
              : "Check or reconnect your GitHub integration in /settings.",
        },
        { status: err.statusCode }
      );
    }
    throw err;
  }
}

export async function PUT(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: "Sign in on /sign-in to map a project repository.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database credentials unavailable.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
      },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = MapRepoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_REQUEST",
        happened:
          parsed.error.issues[0]?.message || "Invalid repository mapping payload.",
        nextAction: "Choose a valid project and owner/repo repository.",
      },
      { status: 400 }
    );
  }

  try {
    const repoLink = await upsertProjectRepoLink(admin, {
      userId: user.id,
      projectId: parsed.data.projectId,
      repoFullName: parsed.data.repoFullName,
      defaultLabels: parsed.data.defaultLabels,
    });
    return NextResponse.json({ repoLink });
  } catch (err) {
    if (err instanceof GitHubIntegrationError) {
      return NextResponse.json(
        {
          error: err.code.toUpperCase(),
          happened: err.message,
          nextAction: "Verify the repository exists and your GitHub token has access.",
        },
        { status: err.statusCode }
      );
    }
    throw err;
  }
}
