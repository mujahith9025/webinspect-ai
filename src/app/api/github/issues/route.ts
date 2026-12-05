import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getRuleMeta } from "@/analyzers/registry";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  buildBatchIssuePreviews,
  exportFindingsToGitHub,
  GitHubIntegrationError,
} from "@/features/github/client";
import type { ExportableFindingInput } from "@/features/github/formatter";
import { isGitHubIssuesEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import {
  emitProductionMetric,
  logOperationalEvent,
} from "@/lib/observability/telemetry";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const GitHubIssuesActionSchema = z.object({
  action: z.enum(["preview", "export"]),
  auditId: z.string().uuid(),
  projectId: z.string().uuid().optional(),
  findingIds: z.array(z.string().uuid()).min(1).max(60),
  mode: z.enum(["single", "grouped", "batch"]).default("single"),
  aiRewrite: z.boolean().optional().default(false),
  confirmPublicRepoExport: z.boolean().optional().default(false),
});

export async function POST(request: NextRequest) {
  const featureEnabled = await isGitHubIssuesEnabled();
  if (!featureEnabled) {
    return NextResponse.json(
      {
        error: "FEATURE_DISABLED",
        happened: "GitHub Issues integration is disabled by feature flag.",
        nextAction: "Enable github-issues-enabled before exporting findings.",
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
        nextAction: "Sign in on /sign-in before exporting findings to GitHub.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened: "Database admin credentials unavailable.",
        nextAction: "Configure SUPABASE_SECRET_KEY and retry.",
      },
      { status: 503 }
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = GitHubIssuesActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_REQUEST",
        happened: parsed.error.issues[0]?.message || "Invalid GitHub export request.",
        nextAction: "Select at least one valid persisted finding and try again.",
      },
      { status: 400 }
    );
  }

  const { data: audit } = await admin
    .from("audits")
    .select("id, user_id, project_id, target_url")
    .eq("id", parsed.data.auditId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!audit) {
    return NextResponse.json(
      {
        error: "AUDIT_NOT_FOUND",
        happened: "Audit was not found or belongs to another account.",
        nextAction: "Run or select one of your own audits before exporting.",
      },
      { status: 404 }
    );
  }

  const projectId = parsed.data.projectId ?? audit.project_id;
  if (!projectId) {
    return NextResponse.json(
      {
        error: "PROJECT_REQUIRED",
        happened: "This audit is not attached to a saved project yet.",
        nextAction:
          "Assign the audit to a project in /projects and map a repository in /settings.",
      },
      { status: 400 }
    );
  }

  // Verify user owns the target project.
  const { data: project } = await admin
    .from("projects")
    .select("id, name, user_id")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!project) {
    return NextResponse.json(
      {
        error: "PROJECT_NOT_FOUND",
        happened: "Project not found for the authenticated user.",
        nextAction: "Choose a valid project in /projects.",
      },
      { status: 404 }
    );
  }

  // Load selected findings strictly scoped to this audit; when mode === "grouped", expand to all audit occurrences of the selected rule(s).
  const { data: selectedRows, error: findingErr } = await admin
    .from("findings")
    .select(
      "id, audit_id, rule_id, category, severity, page_url, source_pages, selector, snippet, evidence, why_it_matters, how_to_fix"
    )
    .eq("audit_id", audit.id)
    .in("id", parsed.data.findingIds);

  if (findingErr || !selectedRows || selectedRows.length === 0) {
    return NextResponse.json(
      {
        error: "FINDINGS_NOT_FOUND",
        happened: "None of the selected findings exist on this audit.",
        nextAction: "Refresh the inspection ledger and re-select findings.",
      },
      { status: 404 }
    );
  }

  let rowsForExport = selectedRows;
  if (parsed.data.mode === "grouped") {
    const ruleIds = Array.from(new Set(selectedRows.map((row) => row.rule_id)));
    const { data: groupedRows } = await admin
      .from("findings")
      .select(
        "id, audit_id, rule_id, category, severity, page_url, source_pages, selector, snippet, evidence, why_it_matters, how_to_fix"
      )
      .eq("audit_id", audit.id)
      .in("rule_id", ruleIds);
    if (groupedRows && groupedRows.length > 0) {
      rowsForExport = groupedRows;
    }
  }

  const exportableFindings: ExportableFindingInput[] = rowsForExport.map((row) => ({
    findingId: row.id,
    projectId: project.id,
    auditId: audit.id,
    ruleId: row.rule_id,
    ruleTitle: getRuleMeta(row.rule_id)?.title,
    category: row.category,
    severity: row.severity,
    pageUrl: row.page_url,
    sourcePages: Array.isArray(row.source_pages) ? row.source_pages : [],
    selector: row.selector,
    snippet: row.snippet,
    evidence: row.evidence,
    whyItMatters: row.why_it_matters,
    howToFix: row.how_to_fix,
    targetUrl: audit.target_url,
  }));

  const [{ data: integration }, { data: repoLink }, { data: existingIssueLinks }] =
    await Promise.all([
      admin
        .from("integrations")
        .select("id, account_login, status, auth_mode, scopes")
        .eq("user_id", user.id)
        .eq("provider", "github")
        .maybeSingle(),
      admin
        .from("repo_links")
        .select(
          "id, full_name, repo_owner, repo_name, is_private, default_labels, warn_public_confirmed_at"
        )
        .eq("user_id", user.id)
        .eq("project_id", project.id)
        .maybeSingle(),
      admin
        .from("issue_links")
        .select(
          "rule_id, fingerprint, github_issue_number, github_issue_url, issue_state, sync_status"
        )
        .eq("user_id", user.id)
        .eq("project_id", project.id),
    ]);

  if (parsed.data.action === "preview") {
    const drafts = await buildBatchIssuePreviews({
      findings: exportableFindings,
      mode: parsed.data.mode,
      requestOrigin: request.nextUrl.origin,
      aiRewrite: parsed.data.aiRewrite,
      defaultLabels: repoLink?.default_labels ?? [],
    });

    return NextResponse.json({
      project: { id: project.id, name: project.name },
      integration: integration ?? null,
      repoLink: repoLink
        ? {
            id: repoLink.id,
            fullName: repoLink.full_name,
            isPrivate: repoLink.is_private,
            requiresPublicConfirmation: !repoLink.is_private,
          }
        : null,
      existingLinks: existingIssueLinks ?? [],
      drafts,
    });
  }

  try {
    const summary = await exportFindingsToGitHub(admin, {
      userId: user.id,
      projectId: project.id,
      findings: exportableFindings,
      mode: parsed.data.mode,
      confirmPublicRepoExport: parsed.data.confirmPublicRepoExport,
      aiRewrite: parsed.data.aiRewrite,
      requestOrigin: request.nextUrl.origin,
    });

    emitProductionMetric("github.export.completed", 1, {
      outcome: summary.failedCount > 0 ? "partial_failure" : "success",
      mode: parsed.data.mode,
    });

    if (summary.failedCount > 0) {
      await admin.from("usage_events").insert({
        user_id: user.id,
        event_type: "github_export_error",
        metadata: {
          code: "PARTIAL_BATCH_FAILURE",
          failedCount: summary.failedCount,
          projectId: project.id,
        },
      });
    }

    return NextResponse.json(summary);
  } catch (err) {
    if (err instanceof GitHubIntegrationError) {
      if (err.code !== "public_repo_confirmation_required") {
        emitProductionMetric("github.export.error", 1, { code: err.code });
        logOperationalEvent("warn", "github.export_failed", {
          code: err.code,
          statusCode: err.statusCode,
          projectId: project.id,
        });
        await admin.from("usage_events").insert({
          user_id: user.id,
          event_type: "github_export_error",
          metadata: {
            code: err.code,
            statusCode: err.statusCode,
            projectId: project.id,
          },
        });
      }
      return NextResponse.json(
        {
          error: err.code.toUpperCase(),
          happened: err.message,
          retryAfterSeconds: err.retryAfterSeconds ?? null,
          resetAtIso: err.resetAtIso ?? null,
          nextAction:
            err.code === "public_repo_confirmation_required"
              ? "Confirm the public-repository privacy warning before exporting."
              : err.code === "not_connected" || err.code === "access_revoked"
                ? "Connect or reconnect your GitHub account in /settings."
                : err.code === "repo_not_mapped"
                  ? "Map this project to a repository in /settings before exporting."
                  : "Resolve the repository error and retry.",
        },
        { status: err.statusCode }
      );
    }
    throw err;
  }
}
