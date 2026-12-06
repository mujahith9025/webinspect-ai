import crypto from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { LIGHTHOUSE_ENGINE_VERSION, SCORING_VERSION } from "@/analyzers/contracts";
import { createInitialCheckpoint } from "@/features/crawler/discovery";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import { runCrawlStep } from "@/features/crawler/runner";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { getOrgQuotaUsage, getUserOrgRole } from "@/features/orgs/store";
import { normalizeProjectOrigin } from "@/features/projects/schemas";
import { LEDGER_ERRORS, validatePublicUrlInput } from "@/lib/microcopy";
import {
  emitProductionMetric,
  logOperationalEvent,
  withServerSpan,
} from "@/lib/observability/telemetry";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MEMBER_AUDIT_POLICY } from "@/workers/contracts";

const CreateAuditInputSchema = z
  .object({
    url: z.string().trim().min(1).optional(),
    projectId: z.string().uuid().optional(),
    maxPages: z.number().int().min(1).max(MEMBER_AUDIT_POLICY.maxPages).optional(),
    maxDepth: z.number().int().min(1).max(MEMBER_AUDIT_POLICY.maxDepth).optional(),
    autoStart: z.boolean().optional(),
  })
  .refine((value) => Boolean(value.url || value.projectId), {
    message: "Provide a website URL or projectId.",
  });

export async function GET(request: NextRequest) {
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
        nextAction:
          "Sign in on /sign-in, or use POST /api/audits/guest for a single guest inspection.",
      },
      { status: 401 }
    );
  }

  const projectId = request.nextUrl.searchParams.get("projectId");
  let query = supabase
    .from("audits")
    .select(
      "id, project_id, target_url, status, progress, scoring_version, lighthouse_version, is_guest, max_pages, max_depth, pages_discovered, pages_crawled, pages_blocked, overall_score, error_code, blocked_reason, started_at, completed_at, created_at, updated_at"
    )
    .order("created_at", { ascending: false })
    .limit(50);

  if (projectId) {
    if (!z.string().uuid().safeParse(projectId).success) {
      return NextResponse.json(
        {
          error: "INVALID_PROJECT_ID",
          happened: "The projectId query parameter is not a valid UUID.",
          nextAction: "Pass a valid project UUID or omit projectId.",
        },
        { status: 400 }
      );
    }
    query = query.eq("project_id", projectId);
  }

  const { data: audits, error } = await query;
  if (error) {
    return NextResponse.json(
      {
        error: "AUDITS_FETCH_FAILED",
        happened: error.message,
        nextAction: "Refresh the ledger sheet to retry.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({ audits: audits ?? [] });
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
        nextAction:
          "Sign in on /sign-in, or use POST /api/audits/guest for a guest audit (10 pages max).",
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
        happened: "Request payload was not valid JSON.",
        nextAction: "Send { url } or { projectId } and retry.",
      },
      { status: 400 }
    );
  }

  const parsed = CreateAuditInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.URL_REQUIRED.code,
        happened:
          parsed.error.issues[0]?.message ?? LEDGER_ERRORS.URL_REQUIRED.happened,
        nextAction: LEDGER_ERRORS.URL_REQUIRED.nextAction,
      },
      { status: 400 }
    );
  }

  let existingProject: {
    id: string;
    name: string;
    origin: string;
    normalized_host: string;
    org_id?: string | null;
  } | null = null;

  if (parsed.data.projectId) {
    const { data: projectRow, error: projErr } = await supabase
      .from("projects")
      .select("id, name, origin, normalized_host, org_id")
      .eq("id", parsed.data.projectId)
      .maybeSingle();

    if (projErr) {
      return NextResponse.json(
        {
          error: "SAVE_FAILED",
          happened: projErr.message,
          nextAction: LEDGER_ERRORS.SAVE_FAILED.nextAction,
        },
        { status: 500 }
      );
    }

    if (!projectRow) {
      return NextResponse.json(
        {
          error: LEDGER_ERRORS.NOT_FOUND.code,
          happened: "Project not found under your account.",
          nextAction: "Select an active project from /projects or pass a URL.",
        },
        { status: 404 }
      );
    }

    if (projectRow.org_id) {
      const role = await getUserOrgRole(supabase, projectRow.org_id as string, user.id);
      if (!hasOrgPermission(role, "runAudits")) {
        return NextResponse.json(
          {
            error: "FORBIDDEN",
            happened: "Client viewers cannot start or re-run organization audits.",
            nextAction: "Request an analyst, admin, or owner role.",
          },
          { status: 403 }
        );
      }
      const usage = await getOrgQuotaUsage(supabase, projectRow.org_id as string);
      if (usage && usage.monthlyAuditsUsed >= usage.monthlyAuditLimit) {
        return NextResponse.json(
          {
            error: "ORG_QUOTA_EXCEEDED",
            happened: `Monthly organization audit quota (${usage.monthlyAuditLimit}) reached.`,
            nextAction: "Adjust organization limits or wait until the next UTC month.",
          },
          { status: 429 }
        );
      }
    }

    existingProject = projectRow;
  }

  const rawUrl = parsed.data.url ?? existingProject?.origin ?? "";
  const normalized = normalizeProjectOrigin(rawUrl);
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

  const urlCheck = validatePublicUrlInput(rawUrl);
  const targetUrl = urlCheck.ok ? urlCheck.normalizedUrl : normalized.origin;

  if (!existingProject) {
    const { data: matchedProject } = await supabase
      .from("projects")
      .select("id, name, origin, normalized_host")
      .eq("origin", normalized.origin)
      .maybeSingle();

    if (matchedProject) {
      existingProject = matchedProject;
    } else {
      const { data: createdProject, error: createProjErr } = await supabase
        .from("projects")
        .insert({
          user_id: user.id,
          name: normalized.defaultName,
          origin: normalized.origin,
          normalized_host: normalized.normalizedHost,
          is_guest: false,
        })
        .select("id, name, origin, normalized_host")
        .single();

      if (createProjErr || !createdProject) {
        return NextResponse.json(
          {
            error: "SAVE_FAILED",
            happened: createProjErr?.message ?? LEDGER_ERRORS.SAVE_FAILED.happened,
            nextAction: LEDGER_ERRORS.SAVE_FAILED.nextAction,
          },
          { status: 500 }
        );
      }
      existingProject = createdProject;
    }
  }

  const maxPages = parsed.data.maxPages ?? MEMBER_AUDIT_POLICY.maxPages;
  const maxDepth = parsed.data.maxDepth ?? MEMBER_AUDIT_POLICY.maxDepth;

  const { data: auditRow, error: auditErr } = await supabase
    .from("audits")
    .insert({
      project_id: existingProject.id,
      org_id: existingProject.org_id ?? null,
      user_id: user.id,
      target_url: targetUrl,
      status: "queued",
      progress: 0,
      scoring_version: SCORING_VERSION,
      lighthouse_version: LIGHTHOUSE_ENGINE_VERSION,
      is_guest: false,
      max_pages: maxPages,
      max_depth: maxDepth,
    })
    .select("*")
    .single();

  if (auditErr || !auditRow) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: auditErr?.message ?? LEDGER_ERRORS.SAVE_FAILED.happened,
        nextAction: LEDGER_ERRORS.SAVE_FAILED.nextAction,
      },
      { status: 500 }
    );
  }

  const initialCheckpoint = createInitialCheckpoint(targetUrl, normalized.origin);

  const { data: jobRow, error: jobErr } = await supabase
    .from("audit_jobs")
    .insert({
      audit_id: auditRow.id,
      user_id: user.id,
      status: "queued",
      attempt_count: 0,
      max_attempts: 3,
      checkpoint: initialCheckpoint,
    })
    .select("*")
    .single();

  if (jobErr) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: jobErr.message,
        nextAction: LEDGER_ERRORS.SAVE_FAILED.nextAction,
      },
      { status: 500 }
    );
  }

  await supabase.from("audit_logs").insert({
    audit_id: auditRow.id,
    user_id: user.id,
    level: "info",
    stage: "queued",
    url: targetUrl,
    message: `Audit queued for ${targetUrl} (max ${maxPages} pages, depth ${maxDepth}).`,
  });

  await supabase
    .from("projects")
    .update({ last_audited_at: new Date().toISOString() })
    .eq("id", existingProject.id);

  emitProductionMetric("audit.queued", 1, { actor: "authenticated" });
  logOperationalEvent("info", "audit.queued", {
    auditId: auditRow.id,
    actor: "authenticated",
    targetOrigin: normalized.origin,
    maxPages,
  });

  const admin = createSupabaseAdminClient();
  if (admin && parsed.data.autoStart !== false) {
    try {
      after(async () => {
        await withServerSpan(
          "audit.kickoff.authenticated",
          { audit_id: auditRow.id, target_origin: normalized.origin },
          async () => {
            const store = createSupabaseAuditStore(admin);
            await runCrawlStep({
              store,
              auditId: auditRow.id,
              workerId: `after-${crypto.randomUUID()}`,
              batchSize: 5,
              collectRenderedTelemetry: true,
              runAnalyzers: true,
            });
          }
        );
      });
    } catch {
      // Outside Next.js request lifecycle (e.g., direct unit test invocation); client can drive /step.
    }
  }

  return NextResponse.json(
    {
      audit: auditRow,
      job: jobRow,
      project: existingProject,
    },
    { status: 201 }
  );
}
