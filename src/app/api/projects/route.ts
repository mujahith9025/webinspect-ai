import { NextResponse, type NextRequest } from "next/server";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { getOrgQuotaUsage, getUserOrgRole } from "@/features/orgs/store";
import {
  CreateProjectSchema,
  normalizeProjectOrigin,
} from "@/features/projects/schemas";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      {
        error: "SUPABASE_NOT_CONFIGURED",
        happened: "Supabase public URL or publishable key is not configured.",
        nextAction:
          "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
      },
      { status: 503 }
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: LEDGER_ERRORS.AUTH_REQUIRED.nextAction,
      },
      { status: 401 }
    );
  }

  const { data: projects, error } = await supabase
    .from("projects")
    .select(
      `
      id,
      name,
      origin,
      normalized_host,
      org_id,
      folder_id,
      tags,
      last_audited_at,
      created_at,
      audits (
        id,
        target_url,
        status,
        progress,
        scoring_version,
        lighthouse_version,
        is_guest,
        max_pages,
        overall_score,
        created_at
      )
    `
    )
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      {
        error: "PROJECTS_FETCH_FAILED",
        happened: error.message,
        nextAction: "Refresh the ledger sheet to retry.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({ projects: projects ?? [] });
}

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      {
        error: "SUPABASE_NOT_CONFIGURED",
        happened: "Supabase public URL or publishable key is not configured.",
        nextAction: "Configure Supabase env keys and retry.",
      },
      { status: 503 }
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.AUTH_REQUIRED.code,
        happened: LEDGER_ERRORS.AUTH_REQUIRED.happened,
        nextAction: LEDGER_ERRORS.AUTH_REQUIRED.nextAction,
      },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_JSON",
        happened: "Project payload was not valid JSON.",
        nextAction: "Send { url, name } and retry.",
      },
      { status: 400 }
    );
  }

  const parsed = CreateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_PROJECT_INPUT",
        happened: parsed.error.issues[0]?.message ?? "Invalid project input.",
        nextAction: "Enter a valid website URL and optional name (1–120 characters).",
      },
      { status: 400 }
    );
  }

  const normalized = normalizeProjectOrigin(parsed.data.url);
  if (!normalized.ok) {
    return NextResponse.json(
      {
        error: normalized.code,
        happened: normalized.happened,
        nextAction: normalized.nextAction,
      },
      { status: 400 }
    );
  }

  const projectName = parsed.data.name?.trim() || normalized.defaultName;
  const orgId = parsed.data.orgId ?? null;
  const folderId = parsed.data.folderId ?? null;
  const tags = parsed.data.tags ?? [];

  if (orgId) {
    const role = await getUserOrgRole(supabase, orgId, user.id);
    if (!hasOrgPermission(role, "manageFolders")) {
      return NextResponse.json(
        {
          error: "FORBIDDEN",
          happened: "Only organization owners, admins, or analysts can add websites.",
          nextAction: "Switch to a role with write access.",
        },
        { status: 403 }
      );
    }
    const usage = await getOrgQuotaUsage(supabase, orgId);
    if (usage && usage.websitesUsed >= usage.maxWebsites) {
      return NextResponse.json(
        {
          error: "ORG_QUOTA_EXCEEDED",
          happened: `Organization website limit (${usage.maxWebsites}) reached.`,
          nextAction: "Adjust organization website limits in /team.",
        },
        { status: 429 }
      );
    }
  }

  const { data: created, error } = await supabase
    .from("projects")
    .insert({
      user_id: user.id,
      org_id: orgId,
      folder_id: orgId ? folderId : null,
      tags,
      name: projectName,
      origin: normalized.origin,
      normalized_host: normalized.normalizedHost,
      is_guest: false,
    })
    .select(
      "id, name, origin, normalized_host, org_id, folder_id, tags, last_audited_at, created_at"
    )
    .single();

  if (error) {
    const isDuplicate = error.code === "23505";
    return NextResponse.json(
      {
        error: isDuplicate ? "PROJECT_EXISTS" : "SAVE_FAILED",
        happened: isDuplicate
          ? `${normalized.origin} is already registered in your projects ledger.`
          : error.message,
        nextAction: isDuplicate
          ? "Select the existing project row or enter a different website origin."
          : LEDGER_ERRORS.SAVE_FAILED.nextAction,
      },
      { status: isDuplicate ? 409 : 500 }
    );
  }

  return NextResponse.json(
    {
      project: {
        ...created,
        audits: [],
      },
    },
    { status: 201 }
  );
}
