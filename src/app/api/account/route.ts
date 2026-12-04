import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/features/auth/session";
import { GUEST_COOKIE_NAME } from "@/features/guest/quota";
import { PRIVATE_STORAGE_BUCKETS } from "@/features/storage/signed-urls";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function DELETE() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: "AUTH_REQUIRED",
        happened: "No active authenticated session was found.",
        nextAction: "Sign in on /sign-in before deleting your account.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error: "SERVER_SECRET_REQUIRED",
        happened:
          "Account deletion is unavailable because SUPABASE_SECRET_KEY is not configured on the server.",
        nextAction:
          "Configure SUPABASE_SECRET_KEY in environment variables and retry deletion.",
      },
      { status: 503 }
    );
  }

  // Delete all private storage files owned by the user across buckets first.
  for (const bucket of PRIVATE_STORAGE_BUCKETS) {
    const { data: listed } = await admin.storage
      .from(bucket)
      .list(user.id, { limit: 100 });
    if (listed && listed.length > 0) {
      const paths = listed.map((item) => `${user.id}/${item.name}`);
      await admin.storage.from(bucket).remove(paths);
    }
  }

  // Deleting auth user cascades to profiles, projects, audits, pages, links, images, findings, scores, ai_explanations, reports, schedules, usage_events.
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    return NextResponse.json(
      {
        error: "DELETE_ACCOUNT_FAILED",
        happened: deleteError.message,
        nextAction: "Wait a moment and retry deleting your account.",
      },
      { status: 500 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (supabase) {
    await supabase.auth.signOut();
  }

  const response = NextResponse.json({ deleted: true });
  response.cookies.delete(GUEST_COOKIE_NAME);
  return response;
}
