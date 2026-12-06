import { NextResponse, type NextRequest } from "next/server";
import { hasOrgPermission } from "@/features/orgs/schemas";
import { canUserAccessFolder } from "@/features/orgs/store";
import {
  SignedUrlRequestSchema,
  validateTenantStoragePath,
} from "@/features/storage/signed-urls";
import { LEDGER_ERRORS } from "@/lib/microcopy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      {
        error: "SUPABASE_NOT_CONFIGURED",
        happened: "Supabase Storage is not configured in this environment.",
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_JSON",
        happened: "Storage request was not valid JSON.",
        nextAction: "Submit { bucket, path, mode, expiresInSeconds }.",
      },
      { status: 400 }
    );
  }

  const parsed = SignedUrlRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_STORAGE_REQUEST",
        happened: parsed.error.issues[0]?.message ?? "Invalid signed URL parameters.",
        nextAction:
          "Use bucket 'audit-screenshots' or 'audit-reports' with expiry 60–300 seconds.",
      },
      { status: 400 }
    );
  }

  const pathCheck = validateTenantStoragePath(user.id, parsed.data.path);
  if (!pathCheck.ok) {
    return NextResponse.json(
      {
        error: "FORBIDDEN_STORAGE_PATH",
        happened: pathCheck.reason,
        nextAction:
          "Prefix object paths with your authenticated user ID or accessible org folder.",
      },
      { status: 403 }
    );
  }

  if (pathCheck.parsed.kind === "org") {
    const access = await canUserAccessFolder(
      supabase,
      pathCheck.parsed.orgId,
      user.id,
      pathCheck.parsed.folderId
    );
    if (!access.allowed) {
      return NextResponse.json(
        {
          error: "FORBIDDEN_STORAGE_PATH",
          happened: "Organization folder permissions exclude access to this file.",
          nextAction: "Verify your organization role and client folder assignment.",
        },
        { status: 403 }
      );
    }
    if (
      parsed.data.mode === "upload" &&
      !hasOrgPermission(access.role, "editFindings")
    ) {
      return NextResponse.json(
        {
          error: "FORBIDDEN_STORAGE_UPLOAD",
          happened: "Client viewers have read-only storage access.",
          nextAction: "Request an analyst, admin, or owner role to upload files.",
        },
        { status: 403 }
      );
    }
  }

  const normalizedPath = pathCheck.parsed.normalizedPath;

  if (parsed.data.mode === "upload") {
    const { data, error } = await supabase.storage
      .from(parsed.data.bucket)
      .createSignedUploadUrl(normalizedPath);

    if (error || !data) {
      return NextResponse.json(
        {
          error: "STORAGE_SIGN_FAILED",
          happened: error?.message ?? "Could not create signed upload URL.",
          nextAction: "Confirm the bucket policy allows uploads to your user folder.",
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      signedUrl: data.signedUrl,
      token: data.token,
      path: data.path,
      expiresInSeconds: 120,
    });
  }

  const { data, error } = await supabase.storage
    .from(parsed.data.bucket)
    .createSignedUrl(normalizedPath, parsed.data.expiresInSeconds);

  if (error || !data) {
    return NextResponse.json(
      {
        error: "STORAGE_SIGN_FAILED",
        happened: error?.message ?? "Object not found or signing denied.",
        nextAction: "Confirm the file exists in your folder and retry.",
      },
      { status: 404 }
    );
  }

  return NextResponse.json({
    signedUrl: data.signedUrl,
    path: normalizedPath,
    expiresInSeconds: parsed.data.expiresInSeconds,
  });
}
