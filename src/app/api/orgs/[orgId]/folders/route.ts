import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/features/auth/session";
import {
  AssignFolderViewerSchema,
  CreateClientFolderSchema,
  hasOrgPermission,
  slugifyOrgOrFolder,
} from "@/features/orgs/schemas";
import { getUserOrgRole, recordOrgActivity } from "@/features/orgs/store";
import { isTeamsPortfoliosEnabled } from "@/flags";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orgId: string }> }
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

  const { orgId } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = CreateClientFolderSchema.safeParse(body);
  if (!parsed.success || !z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_FOLDER" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const role = await getUserOrgRole(supabase, orgId, user.id);
  if (!hasOrgPermission(role, "manageFolders")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const slug = slugifyOrgOrFolder(parsed.data.name);
  const { data: created, error } = await supabase
    .from("client_folders")
    .insert({
      org_id: orgId,
      name: parsed.data.name,
      slug,
      tags: parsed.data.tags,
      contact_name: parsed.data.contactName ?? null,
      created_by: user.id,
    })
    .select("*")
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: "FOLDER_CREATE_FAILED", happened: error?.message },
      { status: error?.code === "23505" ? 409 : 500 }
    );
  }

  await recordOrgActivity(supabase, {
    orgId,
    actorUserId: user.id,
    folderId: created.id as string,
    action: "folder.created",
    targetLabel: created.name as string,
  });

  return NextResponse.json({ ok: true, folder: created }, { status: 201 });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ orgId: string }> }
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

  const { orgId } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = AssignFolderViewerSchema.safeParse(body);
  if (!parsed.success || !z.string().uuid().safeParse(orgId).success) {
    return NextResponse.json({ error: "INVALID_ASSIGNMENT" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const role = await getUserOrgRole(supabase, orgId, user.id);
  if (!hasOrgPermission(role, "assignFolders")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  if (parsed.data.assign) {
    const { error } = await supabase.from("client_folder_members").upsert(
      {
        org_id: orgId,
        folder_id: parsed.data.folderId,
        user_id: parsed.data.userId,
        assigned_by: user.id,
      },
      { onConflict: "folder_id,user_id" }
    );
    if (error) {
      return NextResponse.json(
        { error: "ASSIGN_FAILED", happened: error.message },
        { status: 500 }
      );
    }
  } else {
    await supabase
      .from("client_folder_members")
      .delete()
      .eq("org_id", orgId)
      .eq("folder_id", parsed.data.folderId)
      .eq("user_id", parsed.data.userId);
  }

  await recordOrgActivity(supabase, {
    orgId,
    actorUserId: user.id,
    folderId: parsed.data.folderId,
    action: parsed.data.assign ? "folder.member_assigned" : "folder.member_unassigned",
    targetLabel: parsed.data.userId,
  });

  return NextResponse.json({ ok: true });
}
