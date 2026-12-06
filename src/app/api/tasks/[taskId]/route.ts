import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import { hasOrgPermission, UpdateTaskSchema } from "@/features/orgs/schemas";
import { getUserOrgRole, recordOrgActivity } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ taskId: string }> }
) {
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

  const { taskId } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = UpdateTaskSchema.safeParse(body);
  if (!parsed.success || !z.string().uuid().safeParse(taskId).success) {
    return NextResponse.json({ error: "INVALID_TASK_UPDATE" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const { data: existing } = await supabase
    .from("project_tasks")
    .select("*")
    .eq("id", taskId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const role = await getUserOrgRole(supabase, existing.org_id as string, user.id);
  if (!hasOrgPermission(role, "manageTasks")) {
    return NextResponse.json(
      { error: "FORBIDDEN", happened: "Client viewers cannot modify task status." },
      { status: 403 }
    );
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.status !== undefined) patch.status = parsed.data.status;
  if (parsed.data.assigneeUserId !== undefined) {
    patch.assignee_user_id = parsed.data.assigneeUserId;
  }
  if (parsed.data.dueAt !== undefined) patch.due_at = parsed.data.dueAt;
  if (parsed.data.title !== undefined) patch.title = parsed.data.title;
  if (parsed.data.description !== undefined) {
    patch.description = parsed.data.description;
  }

  const { data: updated, error } = await supabase
    .from("project_tasks")
    .update(patch)
    .eq("id", taskId)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "UPDATE_FAILED", happened: error?.message },
      { status: 500 }
    );
  }

  await recordOrgActivity(supabase, {
    orgId: existing.org_id as string,
    actorUserId: user.id,
    folderId: (existing.folder_id as string | null) ?? null,
    projectId: (existing.project_id as string | null) ?? null,
    action: parsed.data.status === "done" ? "task.completed" : "task.updated",
    targetLabel: updated.title as string,
  });

  return NextResponse.json({ ok: true, task: updated });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ taskId: string }> }
) {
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

  const { taskId } = await context.params;
  if (!z.string().uuid().safeParse(taskId).success) {
    return NextResponse.json({ error: "INVALID_TASK_ID" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const { data: existing } = await supabase
    .from("project_tasks")
    .select("id, org_id, folder_id, project_id, title")
    .eq("id", taskId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: LEDGER_ERRORS.NOT_FOUND.code }, { status: 404 });
  }

  const role = await getUserOrgRole(supabase, existing.org_id as string, user.id);
  if (!hasOrgPermission(role, "manageTasks")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { error } = await supabase.from("project_tasks").delete().eq("id", taskId);
  if (error) {
    return NextResponse.json(
      { error: "DELETE_FAILED", happened: error.message },
      { status: 500 }
    );
  }

  await recordOrgActivity(supabase, {
    orgId: existing.org_id as string,
    actorUserId: user.id,
    folderId: (existing.folder_id as string | null) ?? null,
    projectId: (existing.project_id as string | null) ?? null,
    action: "task.deleted",
    targetLabel: existing.title as string,
  });

  return NextResponse.json({ ok: true });
}
