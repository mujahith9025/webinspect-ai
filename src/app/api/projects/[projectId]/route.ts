import { NextResponse, type NextRequest } from "next/server";
import { RenameProjectSchema } from "@/features/projects/schemas";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      {
        error: "SUPABASE_NOT_CONFIGURED",
        happened: "Supabase is not configured.",
        nextAction: "Check NEXT_PUBLIC_SUPABASE_URL and retry.",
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
        happened: "Rename payload was not valid JSON.",
        nextAction: "Submit { name } and retry.",
      },
      { status: 400 }
    );
  }

  const parsed = RenameProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_PROJECT_NAME",
        happened: parsed.error.issues[0]?.message ?? "Invalid project name.",
        nextAction: "Enter a name between 1 and 120 characters.",
      },
      { status: 400 }
    );
  }

  const { data: updated, error } = await supabase
    .from("projects")
    .update({ name: parsed.data.name })
    .eq("id", projectId)
    .select("id, name, origin, normalized_host, last_audited_at, created_at")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      {
        error: "SAVE_FAILED",
        happened: error.message,
        nextAction: LEDGER_ERRORS.SAVE_FAILED.nextAction,
      },
      { status: 500 }
    );
  }

  if (!updated) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: "No project matching this ID exists under your account.",
        nextAction: "Refresh /projects to inspect active records.",
      },
      { status: 404 }
    );
  }

  return NextResponse.json({ project: updated });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      {
        error: "SUPABASE_NOT_CONFIGURED",
        happened: "Supabase is not configured.",
        nextAction: "Check environment settings and retry.",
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

  const { data: deleted, error } = await supabase
    .from("projects")
    .delete()
    .eq("id", projectId)
    .select("id")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      {
        error: "DELETE_FAILED",
        happened: error.message,
        nextAction: "Wait a moment and retry deleting the project.",
      },
      { status: 500 }
    );
  }

  if (!deleted) {
    return NextResponse.json(
      {
        error: LEDGER_ERRORS.NOT_FOUND.code,
        happened: "Project not found or already deleted.",
        nextAction: "Refresh /projects to view current websites.",
      },
      { status: 404 }
    );
  }

  return NextResponse.json({ deletedId: deleted.id });
}
