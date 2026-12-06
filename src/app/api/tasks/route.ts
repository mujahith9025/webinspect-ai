import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { CreateTaskSchema, hasOrgPermission } from "@/features/orgs/schemas";
import { getUserOrgRole, recordOrgActivity } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }
  if (!(await isTeamsPortfoliosEnabled({ userId: user.id, email: user.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const orgId = request.nextUrl.searchParams.get("orgId") ?? "";
  if (!z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_ORG_ID" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const role = await getUserOrgRole(supabase, orgId, user.id);
  if (!role) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const { data: tasks, error } = await supabase
    .from("project_tasks")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json(
      { error: "TASKS_FETCH_FAILED", happened: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, tasks: tasks ?? [] });
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: LEDGER_ERRORS.AUTH_REQUIRED.code },
      { status: 401 }
    );
  }
  if (!(await isTeamsPortfoliosEnabled({ userId: user.id, email: user.email }))) {
    return NextResponse.json({ error: "FEATURE_DISABLED" }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const parsed = CreateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_TASK", happened: parsed.error.issues[0]?.message },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const role = await getUserOrgRole(supabase, parsed.data.orgId, user.id);
  if (!hasOrgPermission(role, "manageTasks")) {
    return NextResponse.json(
      {
        error: "FORBIDDEN",
        happened: "Client viewers cannot assign or create organization tasks.",
      },
      { status: 403 }
    );
  }

  const { data: task, error } = await supabase
    .from("project_tasks")
    .insert({
      org_id: parsed.data.orgId,
      folder_id: parsed.data.folderId ?? null,
      project_id: parsed.data.projectId ?? null,
      audit_id: parsed.data.auditId ?? null,
      finding_id: parsed.data.findingId ?? null,
      rule_id: parsed.data.ruleId ?? null,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      assignee_user_id: parsed.data.assigneeUserId ?? null,
      created_by: user.id,
      due_at: parsed.data.dueAt ?? null,
      status: "open",
    })
    .select("*")
    .single();

  if (error || !task) {
    return NextResponse.json(
      { error: "TASK_CREATE_FAILED", happened: error?.message },
      { status: 500 }
    );
  }

  await recordOrgActivity(supabase, {
    orgId: parsed.data.orgId,
    actorUserId: user.id,
    folderId: parsed.data.folderId ?? null,
    projectId: parsed.data.projectId ?? null,
    action: "task.assigned",
    targetLabel: parsed.data.title,
    metadata: { assigneeUserId: parsed.data.assigneeUserId ?? null },
  });

  return NextResponse.json({ ok: true, task }, { status: 201 });
}
